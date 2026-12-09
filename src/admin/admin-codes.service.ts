import { Injectable } from '@nestjs/common';
import * as QRCode from 'qrcode';
import type { AccessCode } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../common/auth/auth.types';
import { generateJoinCode, generateReconnectCode, normalizeCode } from '../common/codes';
import { AppError, notFound, validation } from '../common/errors';
import { AppConfig } from '../config/config.module';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
  ) {}

  async view(c: AccessCode & { member?: { nickname: string } | null }) {
    const joinUrl = `${this.config.get('APP_PUBLIC_URL').replace(/\/$/, '')}/join/${encodeURIComponent(c.display)}`;
    const qrSvg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return {
      id: c.id,
      shareId: c.shareId,
      code: c.display,
      type: c.type,
      memberId: c.memberId,
      memberNickname: c.member?.nickname ?? null,
      maxUses: c.maxUses,
      uses: c.usedCount,
      expiresAt: c.expiresAt?.toISOString() ?? null,
      revoked: c.revokedAt !== null,
      status: c.revokedAt
        ? ('revoked' as const)
        : c.expiresAt && c.expiresAt.getTime() < Date.now()
          ? ('expired' as const)
          : c.maxUses !== null && c.usedCount >= c.maxUses
            ? ('exhausted' as const)
            : ('active' as const),
      createdAt: c.createdAt.toISOString(),
      joinUrl,
      qrSvg,
    };
  }

  async list(shareId: string) {
    const codes = await this.prisma.accessCode.findMany({
      where: { shareId },
      orderBy: { createdAt: 'desc' },
      include: { member: { select: { nickname: true } } },
    });
    return Promise.all(codes.map((c) => this.view(c)));
  }

  async create(
    admin: AdminPrincipal,
    shareId: string,
    input: { type: 'JOIN' | 'RECONNECT'; maxUses?: number; expiresAt?: string; memberId?: string; code?: string },
  ) {
    const share = await this.prisma.share.findUnique({ where: { id: shareId } });
    if (!share) throw notFound('Share');
    if (input.type === 'RECONNECT') {
      const member = await this.prisma.member.findFirst({ where: { id: input.memberId, shareId } });
      if (!member) throw validation('memberId does not belong to this share.', { field: 'memberId' });
    }
    if (input.code && input.type === 'RECONNECT') throw validation('Custom codes are only for JOIN codes.');

    let created: (AccessCode & { member: { nickname: string } | null }) | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt++) {
      const display = input.code?.toUpperCase().replace(/\s+/g, '-') ??
        (input.type === 'RECONNECT' ? generateReconnectCode() : generateJoinCode(share.name));
      const code = normalizeCode(display);
      const exists = await this.prisma.accessCode.findUnique({ where: { code } });
      if (exists) {
        if (input.code) throw new AppError('ALREADY_EXISTS', 'This code is already in use.');
        continue;
      }
      created = await this.prisma.accessCode.create({
        data: {
          shareId,
          code,
          display,
          type: input.type,
          memberId: input.type === 'RECONNECT' ? input.memberId : null,
          maxUses: input.type === 'RECONNECT' ? 1 : (input.maxUses ?? null),
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          createdByAdminId: admin.adminId,
        },
        include: { member: { select: { nickname: true } } },
      });
    }
    if (!created) throw new AppError('CONFLICT', 'Could not generate a unique code, try again.');
    await this.audit.log({ actor: admin, shareId, entity: 'AccessCode', entityId: created.id, action: 'create', diff: { type: created.type, code: created.display } });
    return this.view(created);
  }

  async setRevoked(admin: AdminPrincipal, codeId: string, revoked: boolean) {
    const code = await this.prisma.accessCode.findUnique({ where: { id: codeId } });
    if (!code) throw notFound('Code');
    const updated = await this.prisma.accessCode.update({
      where: { id: codeId },
      data: { revokedAt: revoked ? (code.revokedAt ?? new Date()) : null },
      include: { member: { select: { nickname: true } } },
    });
    await this.audit.log({ actor: admin, shareId: code.shareId, entity: 'AccessCode', entityId: code.id, action: revoked ? 'revoke' : 'unrevoke' });
    return this.view(updated);
  }
}
