/** Environment for e2e tests. Imported first by every e2e file (before the app module). */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://fifti:fifti@localhost:5432/fifti_test';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  JWT_SECRET: 'test-jwt-secret-0123456789abcdef0123456789',
  RECOVERY_KEY_PEPPER: 'test-recovery-pepper-0123456789abcdef0123',
  BOOTSTRAP_ADMIN_EMAIL: 'owner@test.local',
  BOOTSTRAP_ADMIN_PASSWORD: 'owner-password-123',
  JOBS_ENABLED: 'false',
  LOG_LEVEL: 'silent',
  THROTTLE_SENSITIVE_LIMIT: '1000',
  THROTTLE_DEFAULT_LIMIT: '100000',
  ANTHROPIC_API_KEY: '',
});
