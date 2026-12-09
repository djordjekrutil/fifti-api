import type { AccessCode, Share } from '../../generated/prisma/client';
import { AppError } from '../common/errors';

/** Throws the contract error when a share code can no longer be used. */
export function assertUsableCode(code: AccessCode & { share: Share }, now = Date.now()): void {
  if (code.revokedAt) throw new AppError('CODE_REVOKED', 'Code revoked.');
  if (code.expiresAt && code.expiresAt.getTime() < now) throw new AppError('CODE_EXPIRED', 'Code expired.');
  if (code.maxUses !== null && code.usedCount >= code.maxUses) {
    throw new AppError('CODE_EXHAUSTED', 'Code already used up.');
  }
  const { share } = code;
  if (share.status === 'draft' || share.status === 'archived') {
    throw new AppError('SHARE_NOT_ACTIVE', 'Share is not active.');
  }
  if (share.expiresAt && share.expiresAt.getTime() < now) {
    throw new AppError('SHARE_EXPIRED', 'Share has expired.');
  }
}
