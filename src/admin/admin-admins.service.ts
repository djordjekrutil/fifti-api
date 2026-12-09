import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { AppError, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthService, adminView } from './admin-auth.service';

@Injectable()
export class AdminAdminsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AdminAuthService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    return (await this.prisma.admin.findMany({ orderBy: { createdAt: 'asc' } })).map(adminView);
  }

  async create(actor: AdminPrincipal, input: { email: string; password: string; name?: string; role: 'OWNER' | 'ADMIN' }) {
    const email = input.email.toLowerCase();
    if (await this.prisma.admin.findUnique({ where: { email } })) throw new AppError('ALREADY_EXISTS', 'Email already in use.');
    const admin = await this.prisma.admin.create({
      data: { email, name: input.name ?? null, role: input.role, passwordHash: await this.auth.hashPassword(input.password) },
    });
    await this.audit.log({ actor, entity: 'Admin', entityId: admin.id, action: 'create', diff: { email, role: input.role } });
    return adminView(admin);
  }

  async update(
    actor: AdminPrincipal,
    adminId: string,
    input: { name?: string | null; role?: 'OWNER' | 'ADMIN'; password?: string; active?: boolean },
  ) {
    const target = await this.prisma.admin.findUnique({ where: { id: adminId } });
    if (!target) throw notFound('Admin');
    const disabled = input.active === undefined ? undefined : !input.active;
    if (adminId === actor.adminId && (disabled === true || (input.role && input.role !== target.role))) {
      throw new AppError('CANNOT_CHANGE_SELF', 'You cannot change your own role or deactivate yourself.');
    }
    const demotesOrDisablesOwner =
      target.role === 'OWNER' && ((input.role && input.role !== 'OWNER') || disabled === true);
    if (demotesOrDisablesOwner) {
      const owners = await this.prisma.admin.count({ where: { role: 'OWNER', disabledAt: null } });
      if (owners <= 1) throw new AppError('CONFLICT', 'At least one active OWNER must remain.');
    }
    const admin = await this.prisma.admin.update({
      where: { id: adminId },
      data: {
        name: input.name,
        role: input.role,
        passwordHash: input.password ? await this.auth.hashPassword(input.password) : undefined,
        disabledAt: disabled === undefined ? undefined : disabled ? (target.disabledAt ?? new Date()) : null,
      },
    });
    if (input.password || disabled) {
      await this.prisma.adminSession.updateMany({ where: { adminId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await this.audit.log({
      actor,
      entity: 'Admin',
      entityId: adminId,
      action: 'update',
      diff: { name: input.name, role: input.role, active: input.active, passwordChanged: Boolean(input.password) },
    });
    return adminView(admin);
  }

  async auditLog(q: { shareId?: string; entity?: string; entityId?: string; cursor?: string; limit: number }) {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(q.shareId ? { shareId: q.shareId } : {}),
        ...(q.entity ? { entity: q.entity } : {}),
        ...(q.entityId ? { entityId: q.entityId } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, q.limit);
    const ids = (type: 'admin' | 'user') => [...new Set(page.filter((r) => r.actorType === type && r.actorId).map((r) => r.actorId!))];
    const [admins, users, shares] = await Promise.all([
      this.prisma.admin.findMany({ where: { id: { in: ids('admin') } }, select: { id: true, name: true, email: true } }),
      this.prisma.user.findMany({ where: { id: { in: ids('user') } }, select: { id: true, displayName: true } }),
      this.prisma.share.findMany({
        where: { id: { in: [...new Set(page.map((r) => r.shareId).filter((x): x is string => Boolean(x)))] } },
        select: { id: true, name: true },
      }),
    ]);
    const actorName = (type: string, id: string | null): string => {
      if (type === 'system') return 'Sistem';
      if (type === 'admin') {
        const a = admins.find((x) => x.id === id);
        return a?.name ?? a?.email ?? 'Admin';
      }
      return users.find((x) => x.id === id)?.displayName ?? 'Korisnik';
    };
    return {
      items: page.map((r) => ({
        id: r.id,
        at: r.createdAt.toISOString(),
        actor: { type: r.actorType, id: r.actorId, name: actorName(r.actorType, r.actorId) },
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        shareId: r.shareId,
        shareName: shares.find((x) => x.id === r.shareId)?.name ?? null,
        summary: `${r.entity}.${r.action}`,
        diff: r.diff,
      })),
      nextCursor: rows.length > q.limit ? page[page.length - 1].id : null,
    };
  }
}
