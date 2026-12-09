# CLAUDE.md: Fifti API

Instructions for AI coding agents (Claude Code, Cursor, Copilot) working in this repository. `AGENTS.md` points here.

## What Fifti is
Fifti tracks a prepaid package shared by several people (e.g. 90 meals for 50.000 RSD shared by two friends). Each person taps **Iskoristi** when they use one. Everyone sees what is left, who used what, history and savings against regular prices. It works for any package (meals, gym, car wash), so domain names stay generic: `Share`, `Member`, `Item`, `Usage`, never `Meal`.

This repository is the NestJS API. The Flutter app and the CMS (`fifti-cms`) are separate and consume `docs/API_CONTRACT.md` and `openapi.json`.

## Sources of truth
- **API:** `docs/API_CONTRACT.md` explains intent; the Zod schemas in `src/contract/` are the exact shapes and generate `openapi.json` (served at `/docs/openapi.json`). Change contract, schemas and `openapi.json` in the same PR, and tell the app and CMS owners.
- **Decisions:** add a short entry to `docs/DECISIONS.md` (date, decision, why) for anything architectural.

## Commands
```bash
pnpm install                     # also generates the Prisma client
docker compose up -d db          # Postgres 16 (+ fifti_test); add minio for images
cp .env.example .env
pnpm db:deploy && pnpm db:seed   # migrations + dev data (code SALAD-7K2Q)
pnpm start:dev                   # http://localhost:3000, docs at /docs
pnpm lint && pnpm test && pnpm test:e2e
pnpm openapi                     # regenerate openapi.json after changing schemas
pnpm db:migrate --name <change>  # new migration after editing prisma/schema.prisma
```
Update this block when scripts change.

## Architecture rules
- One module per domain: `auth`, `me`, `join`, `shares`, `items`, `usages`, `stats`, `admin`, `imports`, `storage`, `audit`, `jobs`, `health`.
- Controller (HTTP only) → service (rules, transactions) → Prisma. No business logic in controllers.
- Validate every input with a Zod DTO from `src/contract/`; annotate responses with `@ZodResponse`. Throw `AppError(code)` only; the global filter renders the contract error shape. Never leak stack traces or Prisma errors.
- Money is integer minor units (`BigInt` in the database, `number` at the edge). Use `src/common/money.ts`; round half-up once at the end; aggregate from totals.
- Every usage write goes through `UsageWriter`: it locks the share row (`SELECT … FOR UPDATE`), checks capacity, settles status and version, and audits. Idempotency by `(createdByUserId, clientId)`.
- Every mutation writes an `AuditLog` entry (`AuditService.log`, inside the transaction when there is one).
- Routes are app-user authenticated by default; mark `@Public()` or `@AdminAuth(...roles)` explicitly.
- `pg-boss` is ESM-only and loaded with a dynamic `import()` in `JobsService`; keep it there.

## Do not
- Hardcode example data (Salad bar, Đorđe, Kile) outside `prisma/seed.ts` and tests.
- Use floats for money or clamp negative savings to zero.
- Trust the client for capacity, authorization or prices.
- Treat a nickname as identity.
- Commit secrets. `.env` is gitignored; document new variables in `.env.example` and the README.
- Skip, disable or weaken tests to get green.

## Definition of done
- `pnpm lint`, `pnpm test` and `pnpm test:e2e` pass locally (report real results).
- `openapi.json` regenerated when schemas change.
- `docs/API_CONTRACT.md` / `docs/DECISIONS.md` updated when affected.
