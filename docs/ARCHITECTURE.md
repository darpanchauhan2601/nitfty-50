# Trading Journal — Architecture

> Living document. Updated at the end of every phase.
> Source-of-truth repos inspected in Phase 1 (paths relative to `~/Downloads`):
> `int-setu-2` (Setu backend, Quarkus + GraalJS), `int-ui-2` and `int-client-ui2` (existing Nuxt 2 frontends).
> `$S` = `int-setu-2/src/main/java/com/fareyeconnect`.

## 1. High-level architecture

```
Browser (Nuxt 3 SPA/SSR pages, Pinia)
   │  same-origin $fetch to /api/** (httpOnly session cookie)
   ▼
Nuxt 3 Nitro server  (server/api/**)          ← holds Setu URL / credentials in runtimeConfig (server-only)
   │  HTTPS, authenticated
   ▼
FarEye API gateway → Setu services  (/{connector}/v{N}/{service})
   │  fd.executeQuery(sql, [params])   ($1,$2 placeholders)
   ▼
PostgreSQL  (tenant schema: schema_<orgId>)
```

- The browser **never** talks to PostgreSQL and never sees Setu credentials.
- Existing FarEye UIs call Setu directly from the browser with a Bearer token kept in `localStorage`
  (`int-ui-2/plugins/axios.js:4,30-39`, `int-ui-2/store/index.js:16-23`). **We deliberately do not copy this**:
  tokens live in an httpOnly cookie and all calls go through Nitro `server/api/*` proxies (`nuxt.config.ts` → `runtimeConfig`).
- Exports (CSV/Excel/PDF) are generated on the Nuxt side from JSON returned by Setu. (Setu does have
  `fu.jsonToXlsxBase64`, but generating on Nuxt keeps report layout in one place.)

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

### 2.4 Authentication in Setu

- Setu does **not** authenticate end users. `SecurityFilter` trusts headers injected by the FarEye API gateway:
  `gateway-id` and `gateway-organizationId` are required (otherwise 401); it also reads `gateway-email`, `gateway-permission`, etc.
  (`$S/config/security/SecurityFilter.java:70-100`, `AppConstant.java:102-110`).
- `/public/{orgId}/…` routes skip authentication entirely, so they **must not** be used for user data.
- There is no built-in login, session, or password-hashing support.
- **Implication:** the trustworthy server-side identity available to scripts is the gateway identity (`fu.userId()`).
  The Phase 4 auth design depends on this (see open decision in `PROGRESS.md`).

### 2.5 File uploads

- Multipart bodies are converted into JSON in `req`. Each file part becomes `{fileName, contentType, size, encoding, content}` with `encoding` = `base64|text|parsed` (`$S/util/FormDataUtil.java:60-75,236-247`).
- Existing UI pattern (`int-ui-2/components/core/input/Upload.vue:77-81`): request a presigned URL, then the browser PUTs the file directly to S3.
  **Plan:** Setu `ATTACHMENT` service calls `fu.presignedUrl(...)`, the browser uploads directly, and metadata (key, mime, size, kind) goes into `trade_attachments`.

## 3. Frontend conventions (new app)

- Nuxt 3, Vue 3 `<script setup lang="ts">`, strict TS, Tailwind (`darkMode: 'class'`, dark by default), Pinia only for shared state (auth/session, global filters).
- Charts: ECharts via `vue-echarts`.
- Numbers use the `.num` class (`tabular-nums`). Money is formatted with `Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'})`.
- Existing UIs use Vuetify 2 + Lato with a FarEye orange primary color. These are Nuxt 2-only libraries (`vue-browser-acl`, `nuxt-dropzone`, `v-filter`, `vuelidate 0.x`) and are **not** carried over.

## 4. Planned Setu service layout

One connector, `trading-journal`, with services grouped by module (each one small and single-purpose):
`AUTH`, `ACCOUNT`, `TRADE`, `EXECUTION`, `JOURNAL`, `STRATEGY`, `WATCHLIST`, `ANALYTICS`, `REPORT`, `IMPORT`, `ATTACHMENT`, `RISK`, `SETTINGS`.
Script sources are kept in this repo under `setu/<module>/<service>.js` so they are version-controlled, then pasted or deployed into Setu.

Script conventions:
- The first line resolves the user (`const uid = …` from the server-side identity). `user_id` is **never** taken from `req`/`query`.
- Validation failures set `status = 400; res = {error:{code, message, fields}}` and return.
- List endpoints accept `page`, `size` (max 100), `sort`, `order`, and filters, and return `{items, page, size, total}`.

## 5. Database schema

_To be written in Phase 2._

## 6. API contracts

_To be written in Phase 3._
