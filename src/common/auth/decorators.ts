import { createParamDecorator, ExecutionContext, SetMetadata, applyDecorators } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AppError } from '../errors';
import type { AdminPrincipal, AdminRoleName, AuthedRequest, UserPrincipal } from './auth.types';

export const AUTH_KIND = 'fifti:auth-kind';
export const AUTH_ROLES = 'fifti:auth-roles';
export type AuthKind = 'public' | 'user' | 'admin';

/** No authentication. */
export const Public = () => SetMetadata(AUTH_KIND, 'public');

/** App user (anonymous device identity). This is the default for every route. */
export const UserAuth = () => applyDecorators(SetMetadata(AUTH_KIND, 'user'), ApiBearerAuth('user'));

/** CMS admin, optionally restricted to roles. */
export const AdminAuth = (...roles: AdminRoleName[]) =>
  applyDecorators(
    SetMetadata(AUTH_KIND, 'admin'),
    SetMetadata(AUTH_ROLES, roles),
    ApiBearerAuth('admin'),
  );

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): UserPrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (p?.kind !== 'user') throw new AppError('UNAUTHENTICATED');
  return p;
});

export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminPrincipal => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (p?.kind !== 'admin') throw new AppError('UNAUTHENTICATED');
  return p;
});
