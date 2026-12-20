# Trading Journal — Architecture

> Living document. Updated at the end of every phase.
> Source-of-truth repos inspected in Phase 1 (paths relative to `~/Downloads`):
> `int-setu-2` (Setu backend, Quarkus + GraalJS), `int-ui-2` and `int-client-ui2` (existing Nuxt 2 frontends).
> `$S` = `int-setu-2/src/main/java/com/fareyeconnect`.

## 1. High-level architecture

```
Browser (Nuxt 3 SPA, ssr:false like int-client-ui)
  pages → useApi().call('<operation>')            composables/useApi.ts
        → services/local/*  (all business logic, analytics, reports, import, risk checks)
        → services/repo.ts  (cached records per type)
        → POST /api/journal                        server/api/journal.post.ts
Nuxt Nitro server
        → GET  {gatewayUrl}setu/blueyonder/v1/get-data?type=…     (reads)
        → POST {gatewayUrl}setu/blueyonder/v1/save-data           (save/saveMany/delete/upload)
          Authorization: Bearer <NUXT_SETU_TOKEN>
FarEye gateway → Setu connector "blueyonder" (built by the user) → PostgreSQL
```

- **One Setu connector, two services** (`docs/SETU_API.md`, `shared/records.ts`): `get-data` reads records by type; `save-data` handles save, saveMany, delete and upload. There are no chart or analytics APIs.
- **Same call shape as int-client-ui:** `gatewayUrl + "setu/<connector>/v1/<service>"` with a Bearer header. The environments in `server/config/env.ts` are copied from `int-client-ui/static/js/env.js`. Pick one with `NUXT_FAREYE_ENV`, or override it with `NUXT_GATEWAY_URL`.
- **Records store inputs only.** Trade aggregates (avg price, P&L, status, R) come from `services/derive.ts`, which uses `utils/finance.ts` (weighted-average cost, scaled decimals, unit-tested). They're recomputed on read, so they can't drift.
- **Single-user, no login.** The token lives only in server env.
- **Design system:** `design-system/ledger/MASTER.md`, generated with ui-ux-pro-max (dark OLED, dense app shell, Fira Sans/Code) plus the project decisions recorded at the end of that file.
- `dev/stub/` is a dev-only stand-in for the Setu service, using the same protocol.

## 2. Verified Setu runtime facts

| Topic | Verified fact | Evidence |
|---|---|---|
| Engine | GraalVM Polyglot JS 24.1, new `Context` per request, `allowAllAccess(true)` | `pom.xml:40-49`, `$S/tool/service/FlowExecutionService.java:394-399` |
| Script wrapper | System-task scripts run inside `async function(){…}` → top-level `await` works | `$S/tool/task/SystemTask.java:64` |
| Globals | `req` (parsed JSON), `res` (response body), `status` (HTTP code, default 200), `res_headers`, `method`, `headers`, `query`, `params` (path params), `variable`, `prop`, `env`, `temp`, `connectorCode`, `serviceCode`, `testRun`; helpers `fd` (DB), `fu` (utils), `fc` (Redis), `fk` (Kafka), `fs` (Azure storage) | `FlowExecutionService.java:400-437`, `$S/constant/AppConstant.java:554-578` |
| `_response` | **Not a global.** Only a parameter inside a RestCall task's response handler (with `_status`, `_headers`), and that wrapper overwrites global `status` | `$S/tool/task/RestCall.java:291` |
| Do not redeclare | `req res status res_headers method headers query params variable prop env temp fd fu fc fk fs` | — |
| Response | Body = `JSON.stringify(res)`; status from `status`; headers from `res_headers` | `FlowExecutionService.java:461-494,549` |
| Thrown error | Becomes `TaskException` → HTTP 500 JSON. **To return 4xx, set `status` + `res` and return; don't throw.** | `$S/exception/RestExceptionMapper.java:72-78` |
| Request validation | Optional `reqSchema` on the service → 400 on mismatch | `FlowExecutionService.java:310-315` |
| Routing | `{connectorCode}/v{N}/{serviceCode}/{pathParams…}`; methods GET/POST/PUT/PATCH/DELETE; method mismatch → 405 | `AppConstant.java:115-117`, `FlowExecutionService.java:283,621-645` |
| Query/headers | Only the first value of each query param / header is kept | `FlowExecutionService.java:170-171` |

### 2.1 Database helper `fd` (`$S/tool/helpers/DataStoreHelper.java`)

- **Use:** `const rows = await fd.executeQuery(sql, [p1, p2])` — runs on the Setu DB in the caller's tenant schema (line 126).
- **Placeholders: PostgreSQL positional `$1, $2, …`** (Vert.x reactive PG client, `preparedQuery(q).execute(Tuple.tuple(params))`, lines 126-131). No `?` and no `:named`.
- **Returns** a Promise of an array of row objects. There is **no rowCount**, so DML needs `RETURNING` to report anything.
- **Overload trap:** `fd.executeQuery("a", "b")` (two strings) resolves to `(database, query)`. **Always pass the params array**, even if it is empty: `fd.executeQuery(sql, [])`.
- `fd.execute(connId, params)` takes a **saved connection id**, not SQL, and appears unusable as written (no query is set → "Query cannot be null"). **Not used.**
- `fd.executeBatchQuery(sql, [[…],[…]])` is available for bulk inserts (line 210).
- **Connection:** each call creates a new `PgPool(maxSize=1)` via pgbouncer, runs `SET search_path TO schema_<org>`, runs the query, then closes the pool (lines 435-451).

### 2.2 Transactions — NOT supported across calls

There is no transaction helper, and each `fd` call uses its own short-lived connection, so `BEGIN`/`COMMIT` cannot
span calls. Prepared statements are single-statement.
**Decision:** every multi-step write (trade + executions + charges, recalculating trade aggregates, import commit)
is either **one CTE statement with `RETURNING`** or a **PL/pgSQL function** called with one `SELECT fn($1,…)`.
Trade aggregates (avg entry, realized P&L, status) are recalculated inside the DB function, so they are never
computed in two places.

### 2.3 Utilities `fu` (`$S/tool/helpers/UtilHelper.java`) — the ones relevant to this app

- `fu.uuid()`; `fu.userId()`, `fu.user()`, `fu.username()`, `fu.org()` (from gateway headers).
- Dates: `fu.dateTime(fmt, tz)` and related. Note: IST bucketing is done in SQL (`AT TIME ZONE 'Asia/Kolkata'`), not in JS.
- Hashing: `fu.generateHash(msg, 'SHA-256')`, `fu.generateHMACSignature(alg, data, key)`. **There is no bcrypt/scrypt/argon2/PBKDF2 helper**, so these are not suitable on their own for password storage.
- JWT: `fu.generateJwt` / `fu.decodeJwt` (asymmetric PEM keys only).
- S3: `fu.uploadBase64(dataUri, path, meta)`, `fu.upload(...)`, `fu.presignedUrl(key, bucket, contentType, private, method, expiry, meta)`, `fu.download(path)` (300 s link), `fu.deleteFileFromBucket`.
- Azure: `fs.uploadToAzure(...)` (int-setu-2 only).
- Redis: `fc.get/set/setWithExpiry/delete/...` (`$S/tool/helpers/CacheHelper.java:87-249`).

### 2.4 Authentication in Setu (background; the app itself has no login)

- Setu does **not** authenticate end users. `SecurityFilter` trusts headers injected by the FarEye API gateway:
  `gateway-id` and `gateway-organizationId` are required (otherwise 401); it also reads `gateway-email`, `gateway-permission`, etc.
  (`$S/config/security/SecurityFilter.java:70-100`, `AppConstant.java:102-110`).
- `/public/{orgId}/…` routes skip authentication entirely, so they **must not** be used for user data.
- There is no built-in login, session, or password-hashing support.
- With a gateway Bearer token, scripts can read the identity via `fu.userId()` if per-user scoping is ever needed.

### 2.5 File uploads

- Multipart bodies are converted into JSON in `req`. Each file part becomes `{fileName, contentType, size, encoding, content}` with `encoding` = `base64|text|parsed` (`$S/util/FormDataUtil.java:60-75,236-247`).
- Existing UI pattern (`int-ui-2/components/core/input/Upload.vue:77-81`): request a presigned URL, then the browser PUTs the file directly to S3.
  **What the app does now:** the browser sends base64 through `save-data` `{action:'upload'}`. Setu stores the file (e.g. `fu.uploadBase64`) and returns `{url, key}`, and the metadata lives in `trade.attachments[]`.

## 3. Frontend conventions

- Nuxt 3, Vue 3 `<script setup lang="ts">`, strict TS, Tailwind with CSS-variable theme tokens (`assets/css/main.css`; dark by default, light optional), Pinia for shared state only (`stores/ui.ts` for toasts, confirm, loader and theme; `stores/filters.ts` for the global IST date range and account).
- Operations: `useApi().call(key, { query | body, save, delete, message, loader, hideSnackbar })`. Keys are in `services/keys.ts`. Each one runs a local handler, not an HTTP endpoint. The flags copy int-client-ui's axios plugin.
- Shared components: `UiDataTable` (server-side paging/sort), `UiStatTile`, `UiPnl`, `UiChart` (ECharts, theme-aware, colors from `utils/chartColors.ts`), `UiModal` (dialog/drawer), `UiEmptyState`, `UiIcon`.
- Numbers: `.num` (tabular figures). Money formatting is in `utils/format.ts` (en-IN, ₹, signed). All date bucketing uses IST.
- Finance math for previews and calculators is in `utils/finance.ts`, using scaled-bigint decimals and weighted-average cost basis, tested in `tests/finance.test.ts`. The backend stays the source of truth for stored numbers.

## 4. API contracts

See `docs/SETU_API.md` for the single API and a reference script. `docs/api/*.md` holds the stored record JSON per type and how each local operation computes its result.

## 5. Modules added after the NIFTY redesign

| Module | Purpose |
|---|---|
| `services/compute/insights.ts` | "How I make & lose" (`analytics.insights`): makers/leaks, habit checks, plain-language sentences |
| `services/backup.ts` | Pure backup helpers: `buildBackup`, `validateBackup`, `batches`, `RESTORE_ORDER` (tests: `tests/backup.test.ts`) |
| `components/settings/BackupPanel.vue` | Settings → Backup & restore (export via get-data, restore via save-data `saveMany`) |
| `services/repo.ts` additions | `fetchOne` (single record by id), `put` (save without loading the list), `fetchAll` (fresh list, uncached), `putMany` (saveMany keeping timestamps, then cache drop), `removeOne` |
| `utils/nifty.ts` additions | `parseExpiryDate` (day-first Indian formats), `monthlyExpiryGuess` (last Tue from 2025-09, last Thu before) |
| `server/plugins/ipv4-dns.ts` | Opt-in (`NUXT_SETU_IPV4`) IPv4-only DNS for networks with slow AAAA lookups |

**Backup file (v1):** `{ app: "darpan-trade", kind: "backup", version: 1, exportedAt, includesFiles, counts, records: { <type>: [...] } }`.
Restore upserts by (type, id) in batches of ≤ 4 MB / 200 records (files: ≤ 3 MB / 20), in `RESTORE_ORDER`.
No new record types or Setu changes. It uses the existing `saveMany`.

**Record fields added (all optional):**
- `trade.exitType`: TARGET | STOP_LOSS | TRAILING_SL | EARLY | TIME.
- `trade.attachments[].fileId`: reference to a `file` record.

### Phase 2 additions

| Module | Purpose |
|---|---|
| `shared/records.ts` constants | `EMA_POSITIONS`, `CHART_TIMEFRAMES`, `CONFLUENCES`, `ENTRY_TRIGGERS`, `MARKET_OPEN_TYPES`, `SETUP_GRADES`, `EMA_BIASES`, `PreMarketPlan` |
| `utils/nifty.ts` additions | `tradeBias`, `moneyness` (ATM = within 50 pts), `spotPointsCaptured`, `emaAlignment`, `excursion` (MFE/MAE pts, ₹, capture %); scaled-bigint maths (tests: `tests/priceAction.test.ts`) |
| `services/compute/preMarket.ts` | `cleanPreMarket` validation (levels > 0, ≤ 2 dp, ≤ 6 S/R each, PDH ≥ PDL) |
| `components/journal/PreMarketPlan.vue` | Pre-market plan card on the Trading Journal page |
| `utils/themes.ts` | 12 themes (tokens as hex), `applyTheme` (CSS vars on `<html>`), `themeById` (legacy dark/light), `pairedTheme` (tests: `tests/themes.test.ts`) |
| `utils/chartStyles.ts` | 7 chart styles + `applyChartStyle(option, style, colors)` (pure; used by `UiChart`). `settings.chartStyle` (optional) overrides the theme default (tests: `tests/chartStyles.test.ts`) |
| `utils/fonts.ts` + `assets/css/fonts.css` | 10 font sets (text/heading/numbers), `applyFont` sets `--font-*` vars; `settings.font` (optional) overrides the theme default (tests: `tests/fonts.test.ts`) |
| `utils/chartColors.ts` | Now takes a theme id and returns that theme's hex values for ECharts |

**Record fields added in Phase 2 (all optional; sanitized on read; derived values computed in `deriveTrade`, never stored):**
- `trade.entryTrigger`: LEVEL_TOUCH | BREAKOUT_RETEST | DIRECT_BREAKOUT | REJECTION_WICK | ENGULFING | PULLBACK.
- `trade`: `spotAtEntry`, `spotAtExit`, `mfePrice`, `maePrice` (decimal strings); `ema200Position` ABOVE|AT|BELOW; `chartTimeframe` 1m|3m|5m|15m|1h|1D; `confluences: string[]` (≤ 20, preset codes or custom text); `entryTrigger`; `marketOpenType` GAP_UP|FLAT|GAP_DOWN; `atPreMarkedLevel: boolean`; `setupGrade` A+|A|B|C.
- `dailyNote.preMarket`: `{ pdc, pdh, pdl, supports[], resistances[], ema200Bias, marketOpenType, indiaVix, noTradeZones, planNotes }`.
- `settings.font`, `settings.chartStyle`: optional overrides (null = follow the theme).
- `settings.theme`: a theme id from `utils/themes.ts` (older `'dark'`/`'light'` still accepted).
- Derived on read: `bias`, `moneyness`, `moneynessPoints`, `spotPoints`, `emaAlignment`, `confluenceCount`, `mfePoints`, `maePoints`, `mfePnl`, `maePnl`, `captureEfficiency`.
- Saving is partial-safe: only keys present in the request body are written, so an older client can't wipe them.

### AI coach + chart images (Dec 2026)

| Module | Purpose |
|---|---|
| `shared/ai.ts` | Task ids, request/response types, result shapes (`CoachResult`, `TradeReviewResult`, `NextTradeResult`), `SavedAi` |
| `services/compute/aiContext.ts` | Pure: `historyStats` (grouped exact stats), `similarSetups`, `todayState`, `planText`, `rulesText`, `tradeLine` (tests: `tests/aiContext.test.ts`) |
| `services/local/ai.ts` | `ai.*` handlers: build the context, collect images, save results into existing records |
| `server/api/ai.post.ts` | The only Claude call. Validates (≤12 MB, ≤3 images), adds prompt + schema, maps errors, returns parsed + normalised JSON and cost |
| `server/utils/ai.ts` | System prompt, task intros, JSON schemas, `extractJson`, `normalize`, `schemaHint` |
| `server/utils/aiKey.ts` | Provider + key resolution (anthropic / openrouter); `NUXT_AI_BASE_URL` for tests only |
| `components/trade/ChartImage.vue`, `ChartImages.vue` | One image slot (upload/drop/paste, shrink); detail-page pair that saves each change |

**New record fields (optional, never derived):** `trade.aiReview`, `dailyNote.aiCoach`, `dailyNote.aiNext[]` (each a `SavedAi {at, model, usage, result, input?}`).
**New columns (user-added):** `tj_records.start_trade_image`, `end_trade_image` (TEXT data URLs).
- Handled by save-data/get-data (`docs/setu/*.js`).
- In the app they are only sent by `trade.save` / `trade.images.save` when changed, read by `trade.images` via `repo.fetchOne`, and stripped from every cached record (`repo.lean`).
