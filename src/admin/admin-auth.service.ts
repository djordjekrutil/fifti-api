import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import type { Admin } from '../../generated/prisma/client';
import { AuditService } from '../audit/audit.service';
import { TokenService } from '../auth/token.service';
import { newRefreshToken, refreshTokenSessionId, sha256 } from '../common/crypto';
import { AppError, notFound } from '../common/errors';
import { AppConfig } from '../config/config.module';
import { PrismaService } from '../prisma/prisma.service';

const DAY = 24 * 60 * 60 * 1000;
// Same work whether or not the email exists, so response time does not reveal accounts.
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=3,p=4$uE7kfwa9h0I9u7CC+V+QRQ$sYJX7DyIB7wjjBjYTwCEkTHOl5ltF7C3PbKivejj3zE';

export const adminView = (a: Admin) => ({
  id: a.id,
  email: a.email,
  name: a.name,
  role: a.role,
  active: a.disabledAt === null,
  createdAt: a.createdAt.toISOString(),
});

@Injectable()
export class AdminAuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  hashPassword(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  /** Creates the first OWNER from BOOTSTRAP_ADMIN_* when there are no admins yet. */
  async onApplicationBootstrap(): Promise<void> {
    const email = this.config.get('BOOTSTRAP_ADMIN_EMAIL');
    const password = this.config.get('BOOTSTRAP_ADMIN_PASSWORD');
    if (!email || !password) return;
    if ((await this.prisma.admin.count()) > 0) return;
    const admin = await this.prisma.admin.create({
      data: { email: email.toLowerCase(), passwordHash: await this.hashPassword(password), role: 'OWNER', name: 'Owner' },
    });
    await this.audit.log({ actor: 'system', entity: 'Admin', entityId: admin.id, action: 'bootstrap_owner' });
    this.logger.log(`Bootstrap OWNER admin created: ${admin.email}`);
  }

  async login(email: string, password: string) {
    const admin = await this.prisma.admin.findUnique({ where: { email: email.toLowerCase() } });
    const ok = await argon2.verify(admin?.passwordHash ?? DUMMY_HASH, password).catch(() => false);
    if (!admin || !ok || admin.disabledAt) throw new AppError('INVALID_CREDENTIALS', 'Wrong email or password.');
    const sessionId = randomUUID();
    const refreshToken = newRefreshToken(sessionId);
    await this.prisma.adminSession.create({
      data: { id: sessionId, adminId: admin.id, refreshTokenHash: sha256(refreshToken) },
    });
    await this.audit.log({ actor: { kind: 'admin', adminId: admin.id, sessionId, role: admin.role }, entity: 'Admin', entityId: admin.id, action: 'login' });
    return {
      accessToken: this.tokens.adminAccessToken(admin.id, sessionId, admin.role),
      refreshToken,
      admin: adminView(admin),
    };
  }

  async refresh(refreshToken: string) {
    const id = refreshTokenSessionId(refreshToken);
    const session = id ? await this.prisma.adminSession.findUnique({ where: { id }, include: { admin: true } }) : null;
    if (!session || session.revokedAt || session.admin.disabledAt) {
      throw new AppError('UNAUTHENTICATED', 'Invalid refresh token.');
    }
    if (session.refreshTokenHash !== sha256(refreshToken)) {
      await this.prisma.adminSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw new AppError('UNAUTHENTICATED', 'Refresh token reused; session closed.');
    }
    if (session.lastSeenAt.getTime() + this.config.get('ADMIN_REFRESH_TTL_DAYS') * DAY < Date.now()) {
      throw new AppError('TOKEN_EXPIRED', 'Session expired.');
    }
    const next = newRefreshToken(session.id);
    await this.prisma.adminSession.update({
      where: { id: session.id },
      data: { refreshTokenHash: sha256(next), lastSeenAt: new Date() },
    });
    return {
      accessToken: this.tokens.adminAccessToken(session.adminId, session.id, session.admin.role),
      refreshToken: next,
    };
  }

  async logout(refreshToken: string): Promise<void> {
    const id = refreshTokenSessionId(refreshToken);
    if (!id) return;
    await this.prisma.adminSession.updateMany({
      where: { id, refreshTokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(adminId: string) {
    const admin = await this.prisma.admin.findUnique({ where: { id: adminId } });
    if (!admin) throw notFound('Admin');
    return adminView(admin);
  }
}
