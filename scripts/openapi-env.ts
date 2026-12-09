/** Placeholder env for the OpenAPI export. Imported before AppModule, which validates env on load. */
process.env.DATABASE_URL ??= 'postgresql://openapi:openapi@localhost:5432/openapi';
process.env.JWT_SECRET ??= 'openapi-export-only-secret-0123456789abcdef';
process.env.RECOVERY_KEY_PEPPER ??= 'openapi-export-only-pepper-0123456789abcdef';
process.env.JOBS_ENABLED = 'false';
