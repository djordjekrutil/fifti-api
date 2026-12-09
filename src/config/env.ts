import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : ['1', 'true', 'yes'].includes(v.toLowerCase())));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  RECOVERY_KEY_PEPPER: z.string().min(32, 'RECOVERY_KEY_PEPPER must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(15 * 60),
  DEVICE_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(180),
  ADMIN_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

  APP_PUBLIC_URL: z.string().url().default('https://fifti.app'),
  CORS_ORIGINS: optionalString,
  TRUST_PROXY: bool(true),

  BOOTSTRAP_ADMIN_EMAIL: optionalString,
  BOOTSTRAP_ADMIN_PASSWORD: optionalString,
  /** One-off recovery: on the next start, set the bootstrap admin's password from env. Remove afterwards. */
  BOOTSTRAP_ADMIN_RESET: bool(false),

  JOBS_ENABLED: bool(true),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),

  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_PUBLIC_URL: optionalString,
  S3_FORCE_PATH_STYLE: bool(false),
  /** Public base URL of this API; used for /v1/files links when the bucket is private. Railway: set automatically. */
  API_PUBLIC_URL: optionalString,
  RAILWAY_PUBLIC_DOMAIN: optionalString,

  THROTTLE_DEFAULT_LIMIT: z.coerce.number().int().positive().default(300),
  THROTTLE_SENSITIVE_LIMIT: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
