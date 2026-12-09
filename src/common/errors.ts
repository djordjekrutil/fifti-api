import { HttpException } from '@nestjs/common';

export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INSUFFICIENT_CAPACITY: 409,
  SHARE_NOT_ACTIVE: 409,
  SHARE_EXPIRED: 409,
  MEMBER_LIMIT_REACHED: 409,
  COLOR_TAKEN: 409,
  ALREADY_MEMBER: 409,
  VERSION_CONFLICT: 409,
  CONFLICT: 409,
  ALREADY_EXISTS: 409,
  INVALID_STATUS_TRANSITION: 409,
  IMPORT_NOT_READY: 409,
  CANNOT_CHANGE_SELF: 409,
  INVALID_CREDENTIALS: 401,
  RECOVERY_KEY_INVALID: 400,
  NOT_A_RECOVERY_KEY: 400,
  CODE_INVALID: 410,
  CODE_EXPIRED: 410,
  CODE_REVOKED: 410,
  CODE_EXHAUSTED: 410,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  STORAGE_NOT_CONFIGURED: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

const DEFAULT_MESSAGES: Partial<Record<ErrorCode, string>> = {
  NOT_FOUND: 'Resource not found.',
  FORBIDDEN: 'Not allowed.',
  UNAUTHENTICATED: 'Authentication required.',
  INSUFFICIENT_CAPACITY: 'Not enough remaining uses.',
};

/** The only error type services throw. Rendered by the global filter as the contract error shape. */
export class AppError extends HttpException {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? DEFAULT_MESSAGES[code] ?? code, ERROR_STATUS[code]);
  }
}

export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found.`);
export const forbidden = (message?: string) => new AppError('FORBIDDEN', message);
export const validation = (message: string, details?: Record<string, unknown>) =>
  new AppError('VALIDATION_FAILED', message, details);
