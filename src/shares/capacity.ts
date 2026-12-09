import { AppError } from '../common/errors';
import type { Tx } from '../prisma/prisma.service';

export interface LockedShare {
  id: string;
  capacity: number;
  status: 'draft' | 'active' | 'completed' | 'archived';
  expiresAt: Date | null;
  startsAt: Date;
  version: number;
}

/** SELECT … FOR UPDATE on the share row: serializes every usage write of one share. */
export async function lockShare(tx: Tx, shareId: string): Promise<LockedShare> {
  const rows = await tx.$queryRaw<LockedShare[]>`
    SELECT "id", "capacity", "status"::text AS "status", "expiresAt", "startsAt", "version"
    FROM "Share" WHERE "id" = ${shareId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Share not found.');
  return rows[0];
}

/** Units used by non-deleted usages, optionally excluding one usage (for edits). */
export async function usedUnits(tx: Tx, shareId: string, excludeUsageId?: string): Promise<number> {
  const rows = excludeUsageId
    ? await tx.$queryRaw<{ used: bigint }[]>`
        SELECT COALESCE(SUM("quantity" * "unitCost"), 0)::bigint AS "used" FROM "Usage"
        WHERE "shareId" = ${shareId}::uuid AND "deletedAt" IS NULL AND "id" <> ${excludeUsageId}::uuid`
    : await tx.$queryRaw<{ used: bigint }[]>`
        SELECT COALESCE(SUM("quantity" * "unitCost"), 0)::bigint AS "used" FROM "Usage"
        WHERE "shareId" = ${shareId}::uuid AND "deletedAt" IS NULL`;
  return Number(rows[0]?.used ?? 0);
}

/** Rejects writes to shares that are not open for usage. */
export function assertShareWritable(share: LockedShare, now = new Date()): void {
  if (share.status === 'draft' || share.status === 'archived') {
    throw new AppError('SHARE_NOT_ACTIVE', 'Share is not active.', { status: share.status });
  }
  if (share.expiresAt && share.expiresAt.getTime() < now.getTime()) {
    throw new AppError('SHARE_EXPIRED', 'Share has expired.', { expiresAt: share.expiresAt.toISOString() });
  }
}

export function assertCapacity(capacity: number, usedWithoutThis: number, units: number): void {
  const remaining = capacity - usedWithoutThis;
  if (units > remaining) {
    throw new AppError('INSUFFICIENT_CAPACITY', 'Not enough remaining uses.', {
      remaining: Math.max(remaining, 0),
    });
  }
}

/**
 * After a usage change: completed when nothing is left, back to active when an undo frees
 * capacity. Always bumps the version (ETag).
 */
export async function settleShare(tx: Tx, share: LockedShare): Promise<void> {
  const used = await usedUnits(tx, share.id);
  let status = share.status;
  if (status === 'active' && used >= share.capacity) status = 'completed';
  else if (status === 'completed' && used < share.capacity) status = 'active';
  await tx.share.update({
    where: { id: share.id },
    data: { status, version: { increment: 1 } },
  });
}

export async function bumpShareVersion(tx: Tx, shareId: string): Promise<void> {
  await tx.share.update({ where: { id: shareId }, data: { version: { increment: 1 } } });
}
