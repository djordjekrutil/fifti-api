# Fifti API Contract (v1)

Shared contract between the Flutter app, the CMS (`fifti-cms`) and the NestJS API (`fifti-api`, this repository). The API is authoritative for usage, money and authorization. When this file and the code disagree, fix one of them in the same PR. The running API also serves the generated OpenAPI spec at `/docs` and `/docs/openapi.json`; this file explains the intent behind it.

Base URL: `/v1` (health check: `GET /health`, no prefix). JSON, UTF-8, `camelCase`. Timestamps ISO 8601 UTC (`2026-12-09T13:32:00Z`); the client shows local time.

**Nullability:** optional fields are always present in responses and are `null` when empty (`subtitle: null`, `expiresAt: null`), never omitted. Request bodies may omit them.

---

## 1. Core rules

### Money
- All amounts are **integers in minor units** (`*Minor`), plus an ISO currency (`"RSD"`). 50.000,00 RSD = `5000000`.
- `unitCostMinor = totalPriceMinor / capacity` as an exact rational on the server. It is returned rounded half-up only for display.
- Savings for one usage: `regularPriceMinor × quantity − round(totalPriceMinor × quantity / capacity)`.
- Aggregates (member, share, user) are computed from totals: `Σ(regular × qty) − round(totalPriceMinor × Σqty / capacity)`. They are **not** sums of rounded per-entry values, so they never drift.
- Negative savings are returned as negative. Never clamp to zero.
- `regularPriceMinor` is **snapshotted** on the usage when it is recorded, so later menu price changes do not rewrite history.
- If no regular price is known (no item price and no `share.regularUnitPriceMinor`), savings for that usage are `null` and are excluded from savings totals (counted in `usageWithoutPrice`).

### Capacity and concurrency
- `remaining = capacity − Σ quantity × unitCost` over non-deleted usages. `unitCost` is the item's `unitCost` **snapshotted on the usage** (1 without an item), so later item changes do not change history. `used` in all views counts units.
- Money with units: a usage's paid cost is `round(totalPriceMinor × quantity × unitCost / capacity)`. `totals.paidMinor` covers all units; `savingsMinor` covers only usages with a known regular price (so `savingsMinor = regularMinor − paidMinor` exactly when `usageWithoutPrice = 0`).
- Creating or editing a usage locks the share row in a transaction and rejects if `remaining` would go below 0 (`409 INSUFFICIENT_CAPACITY`).
- Every create carries a client-generated `clientId` (UUID v4). The same `clientId` from the same user returns the original result (`200`) instead of a duplicate (`201`). Safe to retry after network errors, also in parallel.
- Every share response has `version` (integer, increments on any change) and an `ETag`. Clients poll `GET /shares/:id` with `If-None-Match` (`304` when unchanged). Treat the ETag as opaque: it also changes when the server changes the response format (e.g. image links), not only when `version` does.

### Identity
- No passwords for app users. A **User** is created anonymously on first launch and owns **Devices** (refresh tokens) and **Members** (one per share joined).
- On creation the API returns a one-time **recovery key** (e.g. `K7QF-2M9X-PL4D`). The app stores it in secure storage and shows it in Profile ("Ključ za novi telefon"). The server keeps only a hash.
- A new device restores the same User with the recovery key, or an admin issues a one-time **reconnect code** bound to one member from the CMS.
- A nickname is never proof of identity.

### Errors
```json
{ "error": { "code": "INSUFFICIENT_CAPACITY", "message": "Not enough remaining uses.", "details": { "remaining": 0 } } }
```
`message` is for logs. Clients map `code` to localized text and never show `message` to users.

| HTTP | code |
|---|---|
| 400 | `VALIDATION_FAILED` |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 401 | `INVALID_CREDENTIALS` (admin login only) |
| 409 | `INSUFFICIENT_CAPACITY`, `SHARE_NOT_ACTIVE`, `SHARE_EXPIRED`, `MEMBER_LIMIT_REACHED`, `COLOR_TAKEN`, `ALREADY_MEMBER`, `VERSION_CONFLICT`, `CONFLICT` (generic race, retry) |
| 409 (admin) | `ALREADY_EXISTS`, `INVALID_STATUS_TRANSITION`, `IMPORT_NOT_READY`, `CANNOT_CHANGE_SELF` |
| 410 | `CODE_INVALID`, `CODE_EXPIRED`, `CODE_REVOKED`, `CODE_EXHAUSTED` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL` |
| 503 | `STORAGE_NOT_CONFIGURED` (admin uploads without S3) |

`VALIDATION_FAILED` carries `details.issues: { path, message, code }[]`.

---

## 2. Auth (app)

Access token: short-lived JWT (15 min) in `Authorization: Bearer`; an expired one returns `401 TOKEN_EXPIRED`. Refresh token: opaque, rotating, stored hashed, one per device. **Refresh one at a time:** presenting an already-rotated refresh token is treated as theft and revokes the device, so two parallel refreshes with the same token sign the device out. The app must serialize refreshes.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/auth/anonymous` | `{ platform: "ios"\|"android"\|"web", deviceName? }` (lenient: platform is lowercased and anything else becomes `web`; deviceName is cut to 80 chars; same for `/auth/recover`). On every app input body an optional field may also be `null`, which means the same as leaving it out | `{ accessToken, refreshToken, user, recoveryKey }` |
| POST | `/auth/refresh` | `{ refreshToken }` | `{ accessToken, refreshToken }` |
| POST | `/auth/recover` | `{ recoveryKey, platform?, deviceName? }`. `recoveryKey` takes the user's recovery key (`K7QF-2M9X-PL4D`) **or** a one-time `RECONNECT` code from the CMS (`RC-7K2Q-XM4D`); both match ignoring case, spaces and dashes | `{ accessToken, refreshToken, user, recoveryKey? }` (rate limited). No token, nickname or join step: the device signs in as the user behind the key or behind the code's member, and `GET /shares` lists all their shares. `recoveryKey` is returned only when a `RECONNECT` code created a new user (member that had none); show it once. Errors are never `401`: `400 RECOVERY_KEY_INVALID`; `400 NOT_A_RECOVERY_KEY` (`details.codeType: JOIN`) when a join code was typed here; `410 CODE_EXHAUSTED`/`CODE_EXPIRED`/`CODE_REVOKED` for a used or old `RECONNECT` code |
| POST | `/auth/logout` | `{ refreshToken }` | `204` |

## 3. Me

| Method | Path | Notes |
|---|---|---|
| GET | `/me` | `{ id, displayName, createdAt, totals: { activeShares, savingsMinor, currency } }` (savings summed over shares in the currency of the most recently joined share) |
| PATCH | `/me` | `{ displayName }` (default nickname for new joins) |
| GET | `/me/devices` | list with `current: true` |
| DELETE | `/me/devices/:id` | revoke a device |
| POST | `/me/recovery-key/rotate` | returns a new `recoveryKey` once |

## 4. Join

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/join/preview` | `{ code }` | `SharePreview` |
| POST | `/join` | `{ code, nickname?, color? }` | `201 { shareId, member: MemberStat }` |

`code` is normalized server-side (uppercase, dashes and spaces ignored). For `JOIN` codes `color` is required and `nickname` defaults to the user's `displayName`. A user without a `displayName` gets the member's nickname as `displayName` on their first successful join (JOIN or RECONNECT). A `RECONNECT` code binds the caller's User to its pre-set member and ignores `nickname`/`color`. Rate limited per IP and per user. Code formats: `JOIN` codes look like `SALAD-7K2QXM` (prefix from the share name), `RECONNECT` codes like `RC-7K2Q-XM4D`; always display them as received.

```ts
SharePreview {
  name: string; subtitle: string | null;     // "Salad bar Niš", "Jesen"
  imageUrl: string | null;
  category: "food"|"fitness"|"carwash"|"sport"|"coffee"|"wellness"|"other";
  unit: { one: string; few: string; many: string };   // obrok / obroka / obroka
  capacity: number; totalPriceMinor: number; currency: string;
  memberLimit: number | null;
  members: { nickname: string; color: MemberColor }[];
  takenColors: MemberColor[];
  codeType: "JOIN" | "RECONNECT";
  reconnectMember: { nickname: string; color: MemberColor } | null;   // RECONNECT: who the caller becomes
}
MemberColor = "aqua"|"lime"|"lavender"|"peach"|"coral"|"green"
```

## 5. Shares

| Method | Path | Notes |
|---|---|---|
| GET | `/shares?status=active\|archived` | `ShareSummary[]` for Home and Arhiva |
| GET | `/shares/:id` | `ShareDetail` (ETag, `If-None-Match`) |
| PATCH | `/shares/:id/membership` | `{ archived?, nickname?, color? }` (archive is per user, not global) |
| DELETE | `/shares/:id/membership` | leave; history stays, member marked `left` |

```ts
ShareSummary {
  id; name; subtitle: string | null; category; unit; imageUrl: string | null;
  capacity: number; used: number; remaining: number;
  status: "active"|"completed"|"expired"|"archived";
  expiresAt: string | null;
  members: MemberStat[];              // active members plus former members with usage              // ordered by joinedAt, stable
  me: { memberId: string };
  savingsMinor: number | null; currency: string;
  version: number;
}
ShareDetail extends ShareSummary {
  totalPriceMinor: number; unitCostMinor: number; regularUnitPriceMinor: number | null;
  allowLogForOthers: boolean;
  forecast: { weeklyAverage: number; estimatedEndDate: string } | null;   // null when data is thin
  totals: { regularMinor: number; paidMinor: number; savingsMinor: number; usageWithoutPrice: number };
  recentUsages: Usage[];              // last 5
}
MemberStat {
  id; nickname; color: MemberColor; status: "active"|"left"|"removed";
  used: number; savingsMinor: number | null; entitlement: number | null;   // entitlement = capacity share, null = equal
}
```

Forecast rule: at least 5 usages over at least 7 days. `weeklyAverage` from the last 28 days. `estimatedEndDate = today + remaining / weeklyAverage × 7`. If `expiresAt` is earlier, the client shows both.

## 6. Items (menu or catalog)

| Method | Path | Notes |
|---|---|---|
| GET | `/shares/:id/items?search=&category=` | `{ categories: string[], frequent: Item[], items: Item[] }` |

Only available items are returned. `frequent` = up to 6 items the caller used most in this share (`myCount`), then the share's most used. Shares with no items return empty lists and the app skips item selection.

```ts
Item { id; name; description: string | null; category: string | null; imageUrl: string | null; regularPriceMinor: number | null; unitCost: number; available: boolean; myCount: number; totalCount: number }

Images in app responses (`Item.imageUrl`, share `imageUrl`, usage `item.imageUrl`, `topItems[].imageUrl`, join preview) are always absolute links to this API: `GET /v1/images/items/:id?v=…` or `/v1/images/shares/:id?v=…`. Public, no token, CORS like every route, `Cache-Control: public, max-age=604800, immutable`; `v` changes when the image or the served format changes. The API serves the bytes itself, from the bucket or from the source site, so Flutter web (CanvasKit) and plain-http sources work. Always `image/webp`, at most 800 px on the longer side; append `&w=160` or `&w=400` for thumbnails (other values snap to the nearest). Admin responses keep the original link.
```

## 7. Usages

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/shares/:id/usages` | `?memberId=&cursor=&limit=30` | `{ items: Usage[], nextCursor }` newest first |
| POST | `/shares/:id/usages` | `{ clientId, itemId?, quantity: 1..20 = 1, usedAt?, forMemberId? }` | `201 { usage, share: ShareSummary }` (`200` on a `clientId` replay) |
| PATCH | `/usages/:id` | `{ itemId?: string \| null, quantity?, usedAt?, version }` | `{ usage, share }` (`409 VERSION_CONFLICT` when `version` is stale) |
| DELETE | `/usages/:id` | none | `{ share }` (soft delete; also the **Poništi** action) |

```ts
Usage {
  id; clientId; shareId; memberId; createdByMemberId;
  item: { id; name; imageUrl: string | null } | null;
  quantity: number; usedAt: string;
  regularPriceMinor: number | null; savingsMinor: number | null;
  createdAt; updatedAt; version: number;
  canEdit: boolean;
}
```

Authorization: a member records for self; `forMemberId` only when `allowLogForOthers` (else `403`). A member edits or deletes usages they created or that are theirs. Admins can do anything. `usedAt` defaults to now, cannot be in the future (+5 min tolerance) or before the share start. Shares the caller is not an active member of return `404`. A share becomes `completed` when `remaining` hits 0 and `active` again when an undo frees capacity; `DELETE` is idempotent.

## 8. Stats

`GET /shares/:id/stats?period=week|month|all` (default `month`). Buckets are UTC: 7 days for `week`, 5 ISO weeks (Monday start) for `month`, weeks since the share start for `all`.

```ts
{
  totals: { regularMinor, paidMinor, savingsMinor, currency },
  distribution: { memberId, used, entitlement }[],
  buckets: { start: string; perMember: { memberId, used }[] }[],   // days for week, weeks for month/all
  topItems: { itemId, name, imageUrl: string | null, count }[],
  forecast: ShareDetail["forecast"], expiresAt: string | null
}
```

## 9. Admin (CMS)

Separate auth: `POST /admin/auth/login { email, password }` → `{ accessToken, refreshToken, admin }` (`401 INVALID_CREDENTIALS`), `POST /admin/auth/refresh`, `POST /admin/auth/logout { refreshToken }` → `204`, `GET /admin/me`. Roles: `OWNER` (manages admins) and `ADMIN`. The first OWNER is created at startup from `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` when no admin exists.

Exact request and response schemas (AdminShare, AccessCode, AdminMember, AdminItem, AdminUsage, AuditEntry, MenuImport …) are in the OpenAPI spec (`/docs/openapi.json`, also committed as `openapi.json`). Lists are paginated as `{ items, nextCursor }`.

| Method | Path | Notes |
|---|---|---|
| GET, POST | `/admin/shares` | list `?status=&category=&search=&cursor=&limit=` → `{ items: AdminShare[], nextCursor }`; create (starts as `draft` unless `status: "active"`) |
| GET, PATCH | `/admin/shares/:id` | `AdminShare` (includes members, totals, forecast, `expired` flag). PATCH: name, subtitle, category, imageUrl, unit forms, capacity (≥ used), totalPriceMinor, currency, regularUnitPriceMinor, startsAt, expiresAt, memberLimit, allowLogForOthers, status, optional `version` (`409 VERSION_CONFLICT`). Status moves: draft→active/archived, active→completed/archived, completed→active/archived, archived→active; others `409 INVALID_STATUS_TRANSITION` |
| GET, POST | `/admin/shares/:id/codes` | create `{ type: "JOIN"\|"RECONNECT", maxUses?, expiresAt?, memberId?, code? }` (`code` = custom JOIN code); returns `code`, `uses`, `status` (`active\|expired\|revoked\|exhausted`), `memberNickname`, `joinUrl`, `qrSvg`. RECONNECT codes are single-use |
| PATCH | `/admin/codes/:id` | `{ revoked: true }` |
| GET, POST | `/admin/shares/:id/items` | CRUD with image |
| PATCH, DELETE | `/admin/items/:id` | delete = mark unavailable if used |
| POST | `/admin/shares/:id/items/copy-from/:sourceShareId` | copy a menu |
| POST | `/admin/shares/:id/items/import-csv` | multipart field `file`; header row with `name\|naziv, description\|opis, category\|kategorija, price\|cena, unitCost\|krediti, imageUrl\|slika`; `,` or `;`; prices in major units (`890`, `1.250,00`); `slika` is a public `https://` link, copied into the bucket when storage is configured. A row whose name matches an existing item (case-insensitive) updates it with its non-empty cells, so re-importing adds images without duplicates → `{ created, updated, errors: { line, message }[] }` (errors also list warnings for imported rows, e.g. an image that is not a link) |
| POST | `/admin/shares/:id/imports` | `{ query, urls? }` → `202 { importId }` (Claude web research) |
| GET | `/admin/imports/:id` | `{ status: queued\|running\|ready\|failed\|applied, suggestions: ImportSuggestion[], error: { code, message } \| null }` (`IMPORT_NO_RESULTS`, `IMPORT_FAILED`) |
| POST | `/admin/imports/:id/apply` | `{ accept: { suggestionId, overrides? }[] }` → `{ items: AdminItem[] }`; images are copied into our storage when it is configured |
| GET, POST | `/admin/shares/:id/members` | with usage and savings; POST creates a member without a user (for a RECONNECT code) |
| PATCH | `/admin/members/:id` | nickname, color, entitlement, status |
| GET, POST | `/admin/shares/:id/usages` | activity log `?memberId=&itemId=&from=&to=&includeDeleted=&cursor=&limit=`; POST records for a member |
| PATCH, DELETE | `/admin/usages/:id` | corrections (audited), return `{ usage, share }` |
| GET | `/admin/audit-log?shareId=&cursor=` | who changed what |
| POST | `/admin/uploads` | `{ contentType }` → presigned upload `{ uploadUrl, publicUrl, expiresIn }`; `PUT` the file with the same `Content-Type`. `503 STORAGE_NOT_CONFIGURED` without S3 |
| GET, POST, PATCH | `/admin/admins` | OWNER only |

```ts
ImportSuggestion {
  id; name; description: string | null; category: string | null; regularPriceMinor: number | null; currency: string | null;
  imageUrl: string | null; sourceUrl: string; sourceName: string | null;
  confidence: "high"|"medium"|"low"; warnings: string[];   // e.g. "two different prices found"
}
```

## 10. Realtime

MVP: polling `GET /shares/:id` with `ETag` every 30 s while the detail screen is visible, plus refresh on app resume and pull to refresh. A later version may add `GET /shares/:id/events` (SSE) without changing these endpoints.
