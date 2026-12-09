import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { AppError } from '../errors';
import type { AccessTokenPayload, AdminRoleName, AuthedRequest } from './auth.types';
import { AUTH_KIND, AUTH_ROLES, AuthKind } from './decorators';

/**
 * Global guard. Routes are user-authenticated unless marked @Public() or @AdminAuth().
 * Access tokens are short-lived JWTs; `typ` keeps app and admin tokens apart.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const kind = this.reflector.getAllAndOverride<AuthKind>(AUTH_KIND, targets) ?? 'user';
    const req = context.switchToHttp().getRequest<AuthedRequest>();

    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;

    if (kind === 'public') {
      // Optional identity on public routes (used for per-user rate limits); ignore bad tokens.
      if (token) {
        const payload = await this.verify(token).catch(() => undefined);
        if (payload) this.attach(req, payload);
      }
      return true;
    }

    if (!token) throw new AppError('UNAUTHENTICATED');
    const payload = await this.verify(token);
    if (payload.typ !== kind) throw new AppError('FORBIDDEN', 'Wrong token type for this route.');
    this.attach(req, payload);

    if (kind === 'admin') {
      const roles = this.reflector.getAllAndOverride<AdminRoleName[]>(AUTH_ROLES, targets) ?? [];
      if (roles.length > 0 && !roles.includes(payload.role ?? 'ADMIN')) {
        throw new AppError('FORBIDDEN', 'Insufficient role.');
      }
    }
    return true;
  }

  private async verify(token: string): Promise<AccessTokenPayload> {
    try {
      return await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch (err) {
      if (err instanceof TokenExpiredError) throw new AppError('TOKEN_EXPIRED', 'Access token expired.');
      throw new AppError('UNAUTHENTICATED', 'Invalid access token.');
    }
  }

  private attach(req: AuthedRequest, p: AccessTokenPayload): void {
    req.principal =
      p.typ === 'admin'
        ? { kind: 'admin', adminId: p.sub, sessionId: p.sid, role: p.role ?? 'ADMIN' }
        : { kind: 'user', userId: p.sub, deviceId: p.sid };
  }
}
