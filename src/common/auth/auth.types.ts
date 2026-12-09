import type { Request } from 'express';

export type AdminRoleName = 'OWNER' | 'ADMIN';

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  deviceId: string;
}

export interface AdminPrincipal {
  kind: 'admin';
  adminId: string;
  sessionId: string;
  role: AdminRoleName;
}

export type Principal = UserPrincipal | AdminPrincipal;

export interface AccessTokenPayload {
  sub: string;
  typ: 'user' | 'admin';
  sid: string; // device id or admin session id
  role?: AdminRoleName;
}

export type AuthedRequest = Request & { principal?: Principal };
