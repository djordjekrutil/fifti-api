# Fifti API

NestJS + Prisma + PostgreSQL backend for **Fifti**: prepaid packages (e.g. 90 meals for 50.000 RSD) shared by several people. Serves the Flutter app and the CMS (`fifti-cms`).

- Contract: [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) · OpenAPI: [`openapi.json`](openapi.json), live at `/docs` and `/docs/openapi.json`
- Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md) · Agent rules: [`CLAUDE.md`](CLAUDE.md)

## Stack
Node 22, pnpm, TypeScript (strict), NestJS 11, Prisma 7 (`@prisma/adapter-pg`), PostgreSQL 16, Zod 4 + `nestjs-zod` (validation and OpenAPI), JWT + rotating refresh tokens, argon2id, `@nestjs/throttler`, `nestjs-pino`, `@nestjs/terminus`, `pg-boss` (jobs in Postgres), S3-compatible storage, `@anthropic-ai/sdk` (menu import).

## Local setup
```bash
pnpm install
docker compose up -d db          # Postgres on :5432 with databases fifti and fifti_test
cp .env.example .env
pnpm db:deploy                   # apply migrations
pnpm db:seed                     # dev data: admin, "Salad bar Niš" (code SALAD-7K2Q), "Teretana"
pnpm start:dev                   # http://localhost:3000, Swagger UI at /docs
```
Seed logins: admin `admin@fifti.local` / `fifti-admin-dev`; app users via `POST /v1/auth/recover` with `DJRD-0000-0001` (Đorđe) or `K1KE-0000-0002` (Kile).

Images (optional): `docker compose up -d minio minio-init` and keep the `S3_*` values from `.env.example`.

## Scripts
| Script | What it does |
|---|---|
| `pnpm start:dev` | watch mode |
| `pnpm build` / `pnpm start` | production build / run `dist/src/main.js` |
| `pnpm db:migrate --name x` | create a migration after editing `prisma/schema.prisma` |
| `pnpm db:deploy` | apply migrations |
| `pnpm db:seed` | wipe and seed dev data (refuses `NODE_ENV=production`) |
| `pnpm lint` | ESLint + `tsc --noEmit` |
| `pnpm test` | unit tests (money, capacity, forecast, codes, CSV, URL guard, stats buckets) |
| `pnpm test:e2e` | end-to-end against a real Postgres (`TEST_DATABASE_URL`, name must end in `_test`; recreated each run) |
| `pnpm openapi` | regenerate `openapi.json` (no database needed); CI fails if it is stale |

## Environment variables
| Variable | Required | Default | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | | Postgres connection string |
| `JWT_SECRET` | yes | | ≥ 32 chars. Signs access tokens; changing it signs everyone out of the current access token only |
| `RECOVERY_KEY_PEPPER` | yes | | ≥ 32 chars. **Never change after launch**: recovery keys stop working |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | first deploy | | Creates the first OWNER when no admin exists; ignored afterwards (the start log says so). Password ≥ 10 chars |
| `BOOTSTRAP_ADMIN_RESET` | no | `false` | Recovery: `true` sets that admin's password from `BOOTSTRAP_ADMIN_PASSWORD` on the next start, re-enables it as OWNER and closes its sessions. Remove it after one deploy |
| `CORS_ORIGINS` | production | any origin | Comma-separated, e.g. the CMS URL |
| `APP_PUBLIC_URL` | recommended | `https://fifti.app` | Base of join links and QR codes (`/join/<code>`) |
| `API_PUBLIC_URL` | no | `https://$RAILWAY_PUBLIC_DOMAIN` | Base of image links when the bucket is private |
| `ANTHROPIC_API_KEY` | for menu import | | Without it imports fail with a readable error |
| `ANTHROPIC_MODEL` | no | `claude-opus-5-5` | |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | for images | region `auto` | Any S3-compatible store (Railway bucket, R2, S3, MinIO) |
| `S3_PUBLIC_URL` | no | | Only for public buckets; otherwise images go through `/v1/files/...` redirects |
| `S3_FORCE_PATH_STYLE` | no | `false` | `true` for MinIO |
| `PORT` | no | `3000` | Railway sets it |
| `LOG_LEVEL` | no | `info` | |
| `TRUST_PROXY` | no | `true` | Real client IPs behind Railway's proxy (rate limits) |
| `JOBS_ENABLED` | no | `true` | pg-boss worker for menu imports |
| `ACCESS_TOKEN_TTL_SECONDS`, `DEVICE_REFRESH_TTL_DAYS`, `ADMIN_REFRESH_TTL_DAYS` | no | 900, 180, 30 | |
| `THROTTLE_DEFAULT_LIMIT`, `THROTTLE_SENSITIVE_LIMIT` | no | 300, 10 | Requests per minute (sensitive = join, recover, logins) |

## Deploying to Railway (project "fifti")
The repository builds with its `Dockerfile`; the container applies pending migrations and then starts. Nothing is deployed automatically from this repo until you connect it.

1. **Database:** in the project, *New → Database → PostgreSQL*.
2. **API service:** *New → GitHub Repo → `djordjekrutil/fifti-api`* (branch `main`). Railway detects the `Dockerfile`.
3. **Variables** on the API service (*Variables → Raw Editor*):
   ```
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   JWT_SECRET=<openssl rand -base64 48>
   RECOVERY_KEY_PEPPER=<openssl rand -base64 48>
   BOOTSTRAP_ADMIN_EMAIL=<your email>
   BOOTSTRAP_ADMIN_PASSWORD=<strong password, ≥ 10 chars>
   CORS_ORIGINS=<CMS URL, e.g. https://fifti-cms.up.railway.app>
   APP_PUBLIC_URL=<app/deep-link domain>
   ANTHROPIC_API_KEY=<optional, for menu import>
   ```
4. **Settings → Networking → Generate Domain** (public URL for the app and CMS). **Settings → Deploy → Healthcheck Path:** `/health`.
5. **Images (optional):** *New → Bucket*, then add to the API service:
   ```
   S3_ENDPOINT=${{Bucket.ENDPOINT}}
   S3_BUCKET=${{Bucket.BUCKET}}
   S3_ACCESS_KEY_ID=${{Bucket.ACCESS_KEY_ID}}
   S3_SECRET_ACCESS_KEY=${{Bucket.SECRET_ACCESS_KEY}}
   S3_REGION=${{Bucket.REGION}}
   ```
   (use the bucket's actual service name instead of `Bucket`; if its *Credentials* tab says path-style, also set `S3_FORCE_PATH_STYLE=true`). Railway buckets are private, so image links are served through `GET /v1/files/...` redirects to presigned URLs.
6. **Deploy**, then check `https://<domain>/health` and `https://<domain>/docs`, and log in to the CMS with the bootstrap admin.

Do not run `pnpm db:seed` against production; it wipes the tables (and refuses unless `SEED_ALLOW_PRODUCTION=true`).
