# Decisions

Short log of architectural and product decisions. Newest on top. Format: date · decision · why.

- 2026-12-09 · API in its own repository (`fifti-api`), code at the root instead of `apps/api` · the project uses separate repositories (`fifti-api`, `fifti-cms`, Flutter app).
- 2026-12-09 · NestJS 11 (not 12), CommonJS build · NestJS 12 is ESM-only and `nestjs-zod`, `@nestjs/jwt` 12 and Jest's CommonJS runtime do not support that yet; Nest 11 is maintained and the move to 12 is mechanical later.
- 2026-12-09 · Prisma 7 with the `prisma-client` generator and `@prisma/adapter-pg`, output in `generated/` (not committed) · Prisma 7 default; the generated client is rebuilt on install and build.
- 2026-12-09 · Zod 4 + `nestjs-zod` for all input and output, OpenAPI generated from the same schemas and committed as `openapi.json` · one schema per DTO; the CMS generates its client from the file, CI fails when it is stale.
- 2026-12-09 · Usage rows snapshot both the regular price and the item's `unitCost` · history and capacity stay correct when the menu changes.
- 2026-12-09 · Share numbers aggregated in memory per share (usages are bounded by capacity), capacity checked with SQL under `SELECT … FOR UPDATE` · simple and exact; a share has at most a few hundred usages.
- 2026-12-09 · Responses use `null` for empty optional fields instead of omitting them · predictable for generated Dart and TypeScript clients.
- 2026-12-09 · Recovery keys hashed with HMAC-SHA256 (server pepper), admin passwords with argon2id · recovery needs a lookup by key; 60-bit keys plus rate limits and the pepper make offline guessing useless.
- 2026-12-09 · First OWNER admin bootstrapped from env on startup; `prisma db seed` is development-only and refuses production · no example data in production.
- 2026-12-09 · Menu import: Claude research call with web search/fetch, then a second call without tools for structured JSON · structured outputs cannot be combined with web-search citations; server-side fallbacks enabled on both calls.
- 2026-12-09 · Images optional (S3-compatible storage); without it, uploads return 503 and imports keep the remote image URL · the API can go live before storage is set up.
- 2026-12-09 · Monorepo `apps/mobile` (Flutter), `apps/api` (NestJS + Prisma + PostgreSQL), `apps/cms` (React + Vite) · one place for docs, contract and agents' rules.
- 2026-12-09 · CMS in React, not Flutter web · data-heavy desktop tables and forms are simpler and lighter on the web stack; it shares tokens, not widgets.
- 2026-12-09 · Anonymous users + recovery key + admin reconnect codes · fast join without registration, secure recovery, nickname is never identity.
- 2026-12-09 · Money in integer minor units, computed on the server · no float errors, one source of truth.
- 2026-12-09 · Polling with ETag for sync in v1 · simplest reliable option; SSE can be added later without changing endpoints.
- 2026-12-09 · Menu import through Claude web search with an admin review step · real data, nothing saved without confirmation.
- 2026-12-09 · Bootstrap admin env never changes an existing admin unless BOOTSTRAP_ADMIN_RESET=true · env stays a one-time seed, but a locked-out owner can recover without database access; every start logs what bootstrap did.
- 2026-12-09 · CSV import matches existing items by name and fills only non-empty cells; images are copied into the bucket when configured · re-importing a menu to add images must not duplicate items, and a copied image does not break when the source site changes it.
- 2026-12-09 · First join sets a missing displayName from the nickname (plus a one-off backfill from the earliest membership) · the app greets the user by name; nickname stays per share and is still not identity.
- 2026-12-09 · App image links go through GET /v1/images/{items|shares}/:id, which serves the bytes from our origin · Flutter web (CanvasKit) loads images via XHR and needs CORS, which other sites and private buckets do not send; one https host also avoids cleartext blocks on mobile.
- 2026-12-09 · /v1/images always returns WebP ≤ 800 px (sharp; ?w=160|400 thumbnails, 64 MB in-memory cache) · sources like Wolt serve AVIF, which Flutter cannot decode on Android/iOS; one small format also saves data.
- 2026-12-09 · /auth/recover also accepts a RECONNECT code and signs in as the user behind its member · one field on the "Već koristiš Fifti" screen for both the user's key and an admin-issued code; the admin is trusted to issue it for the right person.
