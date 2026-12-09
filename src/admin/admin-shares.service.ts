import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { AppError, notFound } from '../common/errors';
import { toNum } from '../common/money';
import type { AdminShareView } from '../contract/admin.schemas';
import { PrismaService } from '../prisma/prisma.service';
import { lockShare, usedUnits } from '../shares/capacity';
import { ShareContext, ShareViewService } from '../shares/share-view.service';

export interface ShareInput {
  name?: string;
  subtitle?: string | null;
  category?: 'food' | 'fitness' | 'carwash' | 'sport' | 'coffee' | 'wellness' | 'other';
  imageUrl?: string | null;
  unit?: { one: string; few: string; many: string };
  capacity?: number;
  totalPriceMinor?: number;
  currency?: string;
  regularUnitPriceMinor?: number | null;
  startsAt?: string;
  expiresAt?: string | null;
  memberLimit?: number | null;
  allowLogForOthers?: boolean;
  status?: 'draft' | 'active' | 'completed' | 'archived';
}

const toData = (i: ShareInput) => ({
  name: i.name,
  subtitle: i.subtitle,
  category: i.category,
  imageUrl: i.imageUrl,
  unitOne: i.unit?.one,
  unitFew: i.unit?.few,
  unitMany: i.unit?.many,
  capacity: i.capacity,
  totalPriceMinor: i.totalPriceMinor !== undefined ? BigInt(i.totalPriceMinor) : undefined,
  currency: i.currency,
  regularUnitPriceMinor:
    i.regularUnitPriceMinor === undefined ? undefined : i.regularUnitPriceMinor === null ? null : BigInt(i.regularUnitPriceMinor),
  startsAt: i.startsAt ? new Date(i.startsAt) : undefined,
  expiresAt: i.expiresAt === undefined ? undefined : i.expiresAt === null ? null : new Date(i.expiresAt),
  memberLimit: i.memberLimit,
  allowLogForOthers: i.allowLogForOthers,
  status: i.status,
});

@Injectable()
export class AdminSharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ShareViewService,
    private readonly audit: AuditService,
  ) {}

  toAdminShare(ctx: ShareContext): AdminShareView {
    const { share, numbers } = ctx;
    return {
      id: share.id,
      name: share.name,
      subtitle: share.subtitle,
      category: share.category,
      imageUrl: share.imageUrl,
      unit: { one: share.unitOne, few: share.unitFew, many: share.unitMany },
      capacity: share.capacity,
      used: numbers.used,
      remaining: numbers.remaining,
      totalPriceMinor: Number(share.totalPriceMinor),
      unitCostMinor: Number(numbers.unitCostMinor),
      currency: share.currency,
      regularUnitPriceMinor: toNum(share.regularUnitPriceMinor),
      startsAt: share.startsAt.toISOString(),
      expiresAt: share.expiresAt?.toISOString() ?? null,
      memberLimit: share.memberLimit,
      allowLogForOthers: share.allowLogForOthers,
      status: share.status,
      expired: Boolean(share.expiresAt && share.expiresAt.getTime() < Date.now()),
      activeMembers: ctx.members.filter((m) => m.status === 'active').length,
      savingsMinor: toNum(numbers.totals.savingsMinor),
      members: this.views.memberStats(ctx),
      totals: {
        regularMinor: Number(numbers.totals.regularMinor),
        paidMinor: Number(numbers.totals.paidMinor),
        savingsMinor: Number(numbers.totals.savingsMinor ?? 0n),
        usageWithoutPrice: numbers.totals.usageWithoutPrice,
      },
      forecast: ctx.forecast,
      version: share.version,
      createdAt: share.createdAt.toISOString(),
      updatedAt: share.updatedAt.toISOString(),
    };
  }

  async adminShare(shareId: string): Promise<AdminShareView> {
    const ctx = (await this.views.loadContexts([shareId])).get(shareId);
    if (!ctx) throw notFound('Share');
    return this.toAdminShare(ctx);
  }

  async list(q: {
    status?: AdminShareView['status'];
    category?: AdminShareView['category'];
    search?: string;
    cursor?: string;
    limit: number;
  }) {
    const where: Prisma.ShareWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(q.search
        ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { subtitle: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
    const rows = await this.prisma.share.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      select: { id: true },
    });
    const page = rows.slice(0, q.limit);
    const ctx = await this.views.loadContexts(page.map((r) => r.id));
    return {
      items: page.map((r) => this.toAdminShare(ctx.get(r.id)!)),
      nextCursor: rows.length > q.limit ? page[page.length - 1].id : null,
    };
  }

  detail(shareId: string) {
    return this.adminShare(shareId);
  }

  async create(admin: AdminPrincipal, input: ShareInput & { name: string; capacity: number; totalPriceMinor: number }) {
    const d = toData(input);
    const share = await this.prisma.share.create({
      data: {
        ...d,
        name: input.name,
        capacity: input.capacity,
        totalPriceMinor: BigInt(input.totalPriceMinor),
        unitOne: d.unitOne ?? 'korišćenje',
        unitFew: d.unitFew ?? 'korišćenja',
        unitMany: d.unitMany ?? 'korišćenja',
      },
    });
    await this.audit.log({ actor: admin, shareId: share.id, entity: 'Share', entityId: share.id, action: 'create', diff: { ...input } });
    return this.detail(share.id);
  }

  async update(admin: AdminPrincipal, shareId: string, body: ShareInput & { version?: number }) {
    const { version, ...input } = body;
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockShare(tx, shareId);
      const before = await tx.share.findUniqueOrThrow({ where: { id: shareId } });
      if (version !== undefined && version !== before.version) {
        throw new AppError('VERSION_CONFLICT', 'Share was changed by someone else.', { currentVersion: before.version });
      }
      if (input.status !== undefined && input.status !== before.status && !ALLOWED_TRANSITIONS[before.status].includes(input.status)) {
        throw new AppError('INVALID_STATUS_TRANSITION', `Cannot change status from ${before.status} to ${input.status}.`, {
          from: before.status,
          to: input.status,
          allowed: ALLOWED_TRANSITIONS[before.status],
        });
      }
      if (input.capacity !== undefined && input.capacity !== locked.capacity) {
        const used = await usedUnits(tx, shareId);
        if (input.capacity < used) {
          throw new AppError('INSUFFICIENT_CAPACITY', 'Capacity cannot be lower than what is already used.', { used });
        }
      }
      const data = toData(input);
      // Keep completed/active in sync with capacity unless the admin sets the status explicitly.
      if (input.status === undefined && input.capacity !== undefined) {
        const used = await usedUnits(tx, shareId);
        if (before.status === 'completed' && used < input.capacity) data.status = 'active';
        if (before.status === 'active' && used >= input.capacity) data.status = 'completed';
      }
      await tx.share.update({ where: { id: shareId }, data: { ...data, version: { increment: 1 } } });
      await this.audit.log(
        { actor: admin, shareId, entity: 'Share', entityId: shareId, action: 'update', diff: { before: pick(before, input), after: input } },
        tx,
      );
    });
    return this.detail(shareId);
  }
}

/** draft → active → completed / archived; archived can be reopened. */
export const ALLOWED_TRANSITIONS: Record<ShareStatusName, ShareStatusName[]> = {
  draft: ['active', 'archived'],
  active: ['completed', 'archived'],
  completed: ['active', 'archived'],
  archived: ['active'],
};
type ShareStatusName = 'draft' | 'active' | 'completed' | 'archived';

function pick(row: Record<string, unknown>, input: ShareInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    out[key] = key === 'unit' ? { one: row.unitOne, few: row.unitFew, many: row.unitMany } : row[key];
  }
  return out;
}
