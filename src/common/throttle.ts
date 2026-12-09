import { Throttle } from '@nestjs/throttler';
import type { AuthedRequest } from './auth/auth.types';

export const ipTracker = (req: Record<string, unknown>): Promise<string> => {
  const r = req as unknown as AuthedRequest;
  return Promise.resolve(`ip:${r.ip ?? r.socket?.remoteAddress ?? 'unknown'}`);
};

export const principalTracker = (req: Record<string, unknown>): Promise<string> => {
  const p = (req as unknown as AuthedRequest).principal;
  if (p?.kind === 'user') return Promise.resolve(`user:${p.userId}`);
  if (p?.kind === 'admin') return Promise.resolve(`admin:${p.adminId}`);
  return ipTracker(req);
};

/** Very high default for the "sensitive" throttlers; lowered per route with @SensitiveThrottle(). */
export const UNLIMITED = 1_000_000;

/** Join and recovery: limited per IP and per user. */
export const SensitiveThrottle = () => {
  const limit = Number(process.env.THROTTLE_SENSITIVE_LIMIT ?? 10);
  return Throttle({
    sensitiveIp: { limit: limit * 3, ttl: 60_000 },
    sensitiveUser: { limit, ttl: 60_000 },
  });
};
