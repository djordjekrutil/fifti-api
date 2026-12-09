import { defineConfig } from 'prisma/config';

// Prisma CLI does not load .env by itself; Node 22 can.
try {
  process.loadEnvFile();
} catch {
  // no .env file (CI, Railway): variables come from the environment
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'ts-node --transpile-only prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
