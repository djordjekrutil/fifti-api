import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { Principal } from '../common/auth/auth.types';
import { PrismaService, Tx } from '../prisma/prisma.service';

export interface AuditEntry {
  actor: Principal | 'system';
  shareId?: string | null;
  entity: string;
  entityId: string;
  action: string;
  diff?: Record<string, unknown>;
}

/** JSON-safe copy: bigint → number, Date → ISO string. */
function jsonSafe(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(value ?? {}, (_k, v: unknown) => (typeof v === 'bigint' ? Number(v) : v)),
  ) as Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry, tx?: Tx): Promise<void> {
    const db = tx ?? this.prisma;
    const actor = entry.actor;
    await db.auditLog.create({
      data: {
        actorType: actor === 'system' ? 'system' : actor.kind,
        actorId: actor === 'system' ? null : actor.kind === 'admin' ? actor.adminId : actor.userId,
        shareId: entry.shareId ?? null,
        entity: entry.entity,
        entityId: entry.entityId,
        action: entry.action,
        diff: jsonSafe(entry.diff),
      },
    });
  }
}
