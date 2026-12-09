import { Injectable } from '@nestjs/common';
import { Prisma, type Usage } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { Principal } from '../common/auth/auth.types';
import { AppError, notFound, validation } from '../common/errors';
import { PrismaService, Tx } from '../prisma/prisma.service';
import {
  assertCapacity,
  assertShareWritable,
  LockedShare,
  lockShare,
  settleShare,
  usedUnits,
} from '../shares/capacity';

const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export interface CreateUsageArgs {
  actor: Principal;
  shareId: string;
  memberId: string;
  createdByMemberId: string | null;
  clientId: string;
  itemId?: string | null;
  quantity: number;
  usedAt?: string;
}

export interface UpdateUsageArgs {
  actor: Principal;
  usageId: string;
  itemId?: string | null;
  quantity?: number;
  usedAt?: string;
  /** optimistic concurrency; admins may omit it */
  version?: number;
  /** throws when the caller may not touch this usage (checked under the share lock) */
  authorize: (usage: Usage, tx: Tx) => Promise<void>;
}

/**
 * The only code path that writes usages. Every write locks the share row, re-checks
 * capacity, settles the share status and version, and writes an audit entry.
 */
@Injectable()
export class UsageWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(args: CreateUsageArgs): Promise<{ usageId: string; replayed: boolean }> {
    const userId = args.actor.kind === 'user' ? args.actor.userId : null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const share = await lockShare(tx, args.shareId);
        if (userId) {
          const existing = await tx.usage.findUnique({
            where: { createdByUserId_clientId: { createdByUserId: userId, clientId: args.clientId } },
          });
          if (existing) return { usageId: existing.id, replayed: true };
        }
        if (args.actor.kind === 'user') assertShareWritable(share);

        const member = await tx.member.findFirst({
          where: { id: args.memberId, shareId: args.shareId },
        });
        if (!member || member.status !== 'active') throw validation('Member is not active in this share.');

        const usedAt = this.parseUsedAt(args.usedAt, share);
        const { unitCost, regularPriceMinor } = await this.pricing(tx, args.shareId, args.itemId ?? null);
        const units = args.quantity * unitCost;
        assertCapacity(share.capacity, await usedUnits(tx, share.id), units);

        const usage = await tx.usage.create({
          data: {
            clientId: args.clientId,
            shareId: args.shareId,
            memberId: args.memberId,
            createdByMemberId: args.createdByMemberId,
            createdByUserId: userId,
            createdByAdminId: args.actor.kind === 'admin' ? args.actor.adminId : null,
            itemId: args.itemId ?? null,
            quantity: args.quantity,
            unitCost,
            usedAt,
            regularPriceMinor,
          },
        });
        await settleShare(tx, share);
        await this.audit.log(
          {
            actor: args.actor,
            shareId: share.id,
            entity: 'Usage',
            entityId: usage.id,
            action: 'create',
            diff: { memberId: usage.memberId, itemId: usage.itemId, quantity: usage.quantity, usedAt },
          },
          tx,
        );
        return { usageId: usage.id, replayed: false };
      });
    } catch (err) {
      // Same clientId raced in a parallel request (another share): return the winner.
      if (userId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.usage.findUnique({
          where: { createdByUserId_clientId: { createdByUserId: userId, clientId: args.clientId } },
        });
        if (existing) return { usageId: existing.id, replayed: true };
      }
      throw err;
    }
  }

  async update(args: UpdateUsageArgs): Promise<Usage> {
    const found = await this.prisma.usage.findUnique({ where: { id: args.usageId } });
    if (!found || found.deletedAt) throw notFound('Usage');

    return this.prisma.$transaction(async (tx) => {
      const share = await lockShare(tx, found.shareId);
      const usage = await tx.usage.findUniqueOrThrow({ where: { id: args.usageId } });
      if (usage.deletedAt) throw notFound('Usage');
      await args.authorize(usage, tx);
      if (args.actor.kind === 'user') assertShareWritable(share);
      if (args.version !== undefined && args.version !== usage.version) {
        throw new AppError('VERSION_CONFLICT', 'Usage was changed by someone else.', {
          currentVersion: usage.version,
        });
      }

      const itemChanged = args.itemId !== undefined && args.itemId !== usage.itemId;
      const itemId = args.itemId !== undefined ? args.itemId : usage.itemId;
      const quantity = args.quantity ?? usage.quantity;
      const pricing = itemChanged
        ? await this.pricing(tx, usage.shareId, itemId)
        : { unitCost: usage.unitCost, regularPriceMinor: usage.regularPriceMinor };
      const usedAt = args.usedAt ? this.parseUsedAt(args.usedAt, share) : usage.usedAt;

      const newUnits = quantity * pricing.unitCost;
      if (newUnits > usage.quantity * usage.unitCost) {
        assertCapacity(share.capacity, await usedUnits(tx, share.id, usage.id), newUnits);
      }

      const updated = await tx.usage.update({
        where: { id: usage.id },
        data: {
          itemId,
          quantity,
          unitCost: pricing.unitCost,
          regularPriceMinor: pricing.regularPriceMinor,
          usedAt,
          version: { increment: 1 },
        },
      });
      await settleShare(tx, share);
      await this.audit.log(
        {
          actor: args.actor,
          shareId: share.id,
          entity: 'Usage',
          entityId: usage.id,
          action: 'update',
          diff: {
            before: { itemId: usage.itemId, quantity: usage.quantity, usedAt: usage.usedAt },
            after: { itemId, quantity, usedAt },
          },
        },
        tx,
      );
      return updated;
    });
  }

  async remove(actor: Principal, usageId: string, authorize: UpdateUsageArgs['authorize']): Promise<Usage> {
    const found = await this.prisma.usage.findUnique({ where: { id: usageId } });
    if (!found) throw notFound('Usage');

    return this.prisma.$transaction(async (tx) => {
      const share = await lockShare(tx, found.shareId);
      const usage = await tx.usage.findUniqueOrThrow({ where: { id: usageId } });
      await authorize(usage, tx);
      if (usage.deletedAt) return usage; // undo is idempotent
      if (actor.kind === 'user' && (share.status === 'draft' || share.status === 'archived')) {
        throw new AppError('SHARE_NOT_ACTIVE', 'Share is not active.');
      }
      const deleted = await tx.usage.update({
        where: { id: usage.id },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      await settleShare(tx, share);
      await this.audit.log(
        { actor, shareId: share.id, entity: 'Usage', entityId: usage.id, action: 'delete' },
        tx,
      );
      return deleted;
    });
  }

  private parseUsedAt(raw: string | undefined, share: LockedShare): Date {
    const now = Date.now();
    const usedAt = raw ? new Date(raw) : new Date(now);
    if (Number.isNaN(usedAt.getTime())) throw validation('usedAt is not a valid date.', { field: 'usedAt' });
    if (usedAt.getTime() > now + FUTURE_TOLERANCE_MS) {
      throw validation('usedAt cannot be in the future.', { field: 'usedAt' });
    }
    if (usedAt.getTime() < share.startsAt.getTime()) {
      throw validation('usedAt is before the share start.', { field: 'usedAt' });
    }
    return usedAt;
  }

  /** unitCost and the regular price snapshot for a usage of `itemId` (or of the share itself). */
  private async pricing(tx: Tx, shareId: string, itemId: string | null) {
    const share = await tx.share.findUniqueOrThrow({
      where: { id: shareId },
      select: { regularUnitPriceMinor: true },
    });
    if (!itemId) return { unitCost: 1, regularPriceMinor: share.regularUnitPriceMinor };
    const item = await tx.item.findFirst({ where: { id: itemId, shareId } });
    if (!item) throw validation('Item does not belong to this share.', { field: 'itemId' });
    if (!item.available) throw validation('Item is not available.', { field: 'itemId' });
    return {
      unitCost: item.unitCost,
      regularPriceMinor: item.regularPriceMinor ?? share.regularUnitPriceMinor,
    };
  }
}
