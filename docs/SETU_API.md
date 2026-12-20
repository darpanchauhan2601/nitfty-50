# Setu integration: connector `blueyonder`, two services

The UI uses **one Setu connector** (`blueyonder`, version 1) with **two services**. Setu only stores and returns JSON records.
Every P&L figure, chart, stat, calendar, risk check and report is computed in the browser (`services/local/*`).

| Service | Method | Purpose |
|---|---|---|
| `setu/blueyonder/v1/get-data` | `POST ?type=<type>` (body `{type}` too) | Return all live (not deleted) records of one type |
| `setu/blueyonder/v1/save-data` | `POST` JSON body | `save` / `saveMany` / `delete` / `upload` |

- **Where it's configured:** paths in `shared/records.ts` (`SETU_SERVICES`); gateway from `NUXT_FAREYE_ENV` or `NUXT_GATEWAY_URL`; token from `NUXT_SETU_TOKEN`. All three are server-side env, never in frontend code.
- **Auth headers:** the Nuxt server adds `Authorization: Bearer <token>` (the same pattern as int-client-ui), plus `Content-Type: application/json` and `Accept: application/json`.
- **Status: tested against the real staging Setu (public paths) on 2026-12-14. `check-setu.mjs` passes all checks.** Public paths need `NUXT_SETU_ORG_ID` and no token.

---

## 1. Requests and responses

### get-data
```
POST {gateway}setu/public/<orgId>/blueyonder/v1/get-data?type=trade
```
**200 response:** a JSON array of the stored `data` objects, excluding soft-deleted ones. Order doesn't matter.
```json
[ { "id": "5f0c…", "symbol": "NIFTY 2026-12-16 24500 CE", "direction": "BUY", "executions": [ … ], "charges": [ … ], "journal": { … }, … } ]
```
`{ "items": [ … ] }` is also accepted. An empty type returns `[]`, not an error.

### save-data: `save` (create **and** edit)
```json
POST {gateway}setu/public/<orgId>/blueyonder/v1/save-data
{ "action": "save", "type": "trade", "data": { "id": "5f0c…", …the whole trade… } }
```
**200 response:** the saved `data` object, exactly as stored.

**Upsert by (`type`, `data.id`) and replace the whole document.** Editing a trade sends the full trade again, with its current executions and charges. **Do not merge or append arrays**; replace them. That's how edits avoid duplicated executions or charges. If the record was soft-deleted, saving it again restores it.

### save-data: `saveMany` (CSV import)
```json
{ "action": "saveMany", "type": "trade", "data": [ { "id": "…", … }, { "id": "…", … } ] }
```
**200 response:** an array of the saved objects. **All or nothing**, so use a single SQL statement (Setu has no multi-call transactions).

### save-data: `delete` (soft delete)
```json
{ "action": "delete", "type": "trade", "id": "5f0c…" }
```
**200 response:** `{ "id": "5f0c…", "deleted": true }`. Set `deleted_at`; never hard-delete. Unknown id: 404.

### Screenshots: `file` records
A screenshot is saved like any record, `{ "action": "save", "type": "file", "data": { "id", "tradeId", "fileName", "contentType", "sizeBytes", "dataUrl" } }`.
The browser compresses images to JPEG (≤ 1600 px, usually 150–400 KB) and PDFs are capped at 5 MB. The trade keeps only `attachments[].fileId`.
The UI reads one file at a time: `get-data?type=file&id=<fileId>` → `[ { …file… } ]`. **get-data must support the optional `id` filter.**

### save-data: `upload` (legacy, no longer used)
```json
{ "action": "upload", "type": "file", "data": { "fileName": "entry.png", "contentType": "image/png", "base64": "iVBORw0…" } }
```
**200 response:** `{ "url": "https://…", "key": "…" }`. The `url` must load in an `<img>` tag. The browser limits files to 10 MB.

### Errors (both services)
Set `status` and `res`; don't `throw` (a thrown script error becomes a generic 500):
```json
HTTP 400 / 404 / 409 / 500
{ "error": { "code": "VALIDATION", "message": "Human-readable text" } }
```
The UI shows `error.message` in a toast.

### Valid `type` values
`trade` (needed now) · `file` (screenshots) · `strategy` · `setup` · `watchlist` · `watchlistItem` · `account` · `accountTxn` · `dailyNote` · `risk` · `settings` · `importJob`.
For the current trade workflow, the service must at least support `trade`. The Add Trade form also reads `account`, `strategy` and `setup` to fill its dropdowns; if they're empty it still works, but you'll want at least one `account`.

---

## 2. The trade record: NIFTY options (exact JSON the UI sends and expects back)

The UI generates `id`, `createdAt` and `updatedAt`. Prices, quantities and money are **strings** (no float rounding); timestamps are UTC ISO-8601.
Average entry/exit, open quantity, gross/net P&L, status, planned risk/reward (when not overridden) and R-multiple are **not stored**; the browser derives them from `executions`, `charges`, `stopLoss`/`target` and `lotSize`.

```json
{
  "id": "5f0c2a1e-8d1b-4b7a-9f0e-3c2d1a0b9e8f",
  "accountId": "acc-main",
  "underlying": "NIFTY",
  "expiry": "2026-12-16",
  "strike": "24500",
  "optionType": "CE",
  "symbol": "NIFTY 2026-12-16 24500 CE",
  "direction": "BUY",
  "lotSize": "75",
  "stopLoss": "95.00",
  "target": "180.00",
  "plannedRisk": null,
  "plannedReward": null,
  "currentMarketPrice": null,
  "strategyId": null,
  "setupId": null,
  "notes": "Breakout above 24450 with OI unwinding.",
  "tags": ["expiry-day"],
  "cancelled": false,
  "executions": [
    { "id": "e1…", "side": "ENTRY", "executedAt": "2026-12-16T04:00:00.000Z", "price": "120.50", "quantity": "150", "lots": "2", "fees": "0", "note": null },
    { "id": "e2…", "side": "EXIT",  "executedAt": "2026-12-16T04:40:00.000Z", "price": "150.00", "quantity": "75",  "lots": "1", "fees": "0", "note": "partial" },
    { "id": "e3…", "side": "EXIT",  "executedAt": "2026-12-16T05:25:00.000Z", "price": "171.25", "quantity": "75",  "lots": "1", "fees": "0", "note": null }
  ],
  "charges": [
    { "id": "c1…", "kind": "BROKERAGE", "amount": "60.00" },
    { "id": "c2…", "kind": "STT",       "amount": "12.10" },
    { "id": "c3…", "kind": "EXCHANGE",  "amount": "17.40" },
    { "id": "c4…", "kind": "GST",       "amount": "13.94" }
  ],
  "journal": null,
  "attachments": [],
  "createdAt": "2026-12-16T06:00:00.000Z",
  "updatedAt": "2026-12-16T06:00:00.000Z"
}
```

| Field | Values / meaning |
|---|---|
| `underlying` | always `"NIFTY"` |
| `expiry` | `YYYY-MM-DD` (the contract's expiry date) |
| `strike` | NIFTY strike, multiples of 50 |
| `optionType` | `CE` \| `PE` |
| `direction` | position: `BUY` (long option) \| `SELL` (written) |
| `symbol` | canonical key `NIFTY <expiry> <strike> <CE\|PE>`, generated by the UI |
| `lotSize` | units per lot for this contract. Prefilled from Settings, editable per trade (not hardcoded) |
| `executions[].side` | `ENTRY` \| `EXIT`. Any number of each (averaging, partial exits). `quantity` is in **units** (lots × lotSize); `lots` is kept for display |
| `executions[].executedAt` | UTC instant. The UI shows and enters times in IST. 09:30 IST is stored as `04:00:00.000Z` |
| `charges[].kind` | `BROKERAGE` \| `STT` \| `EXCHANGE` \| `GST` \| `STAMP` \| `SEBI` \| `OTHER`. Net P&L = gross − Σ charges − Σ execution fees (each counted once) |
| `plannedRisk` / `plannedReward` | `null` means auto (from SL/target). A value is a manual override (Advanced) |
| `journal` | `null` until the journal tab is saved; then an object (entryReason, followedPlan, fomo, confidence 1–10, mistakes[], lessons, notesHtml …) |
| `attachments` | `[]` or `[{ id, kind, fileName, contentType, sizeBytes, url, key, caption, createdAt }]` |

**Multiple trades per day** are separate records, each with its own `id`. Nothing is keyed by date.

The other record types (account, strategy, setup, watchlistItem …) are documented in `docs/api/planning.md` and `docs/api/data.md`.

---

## 3. Database schema

One generic table holds every record type:

```sql
-- Trading Journal: one generic table for every record type (trade, account, strategy, ...).
CREATE TABLE IF NOT EXISTS tj_records (
  type        TEXT        NOT NULL,
  id          TEXT        NOT NULL,
  data        JSONB       NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ NULL,
  PRIMARY KEY (type, id)
);
CREATE INDEX IF NOT EXISTS tj_records_live ON tj_records (type) WHERE deleted_at IS NULL;

-- Chart screenshots for trades (data URLs: "data:image/jpeg;base64,..."). Safe to run again.
ALTER TABLE tj_records
  ADD COLUMN IF NOT EXISTS start_trade_image TEXT NULL,
  ADD COLUMN IF NOT EXISTS end_trade_image   TEXT NULL;
```

Why JSONB in one table: you asked for a single generic save/get pair, and the record shapes will keep evolving. If you later want relational reporting in SQL, `trade` → `trades`/`trade_executions`/`trade_charges` can be added without changing the UI; the services just map to and from the same JSON.

Notes:
- JSONB **reorders object keys**. That's fine; the UI and `check-setu.mjs` compare by content, not by key order.
- Keep values as strings. Don't cast prices to `float` anywhere.

---

## 4. Service implementation requirements

Verified Setu runtime facts (`ARCHITECTURE.md` §2):
- `req` is the parsed JSON body; `query` holds the query params.
- `fd.executeQuery(sql, [params])` uses **`$1, $2`** placeholders. Always pass the params array. It returns a Promise of an array of rows (`await` it).
- **Don't throw** to report errors. Set `status` and `res` instead.
- **No transactions across calls**, so `saveMany` must be **one statement** for the JSON. (The image-column UPDATE that follows is a second statement; if it ever failed, the JSON is saved and only the image change is lost, and the app shows the error.)
- Don't redeclare these globals: `req res status res_headers method headers query params variable prop env temp fd fu fc fk fs`.

Required behaviour checklist:
- [ ] **get-data:** `GET`; reads `query.type`, validates it against the allowed types (400 if unknown); returns only rows where `deleted_at IS NULL`.
- [ ] **save-data / `save`:** `POST`; 400 if `data.id` is missing; upserts and **replaces** `data` (no array merging); clears `deleted_at`; returns the stored object.
- [ ] **save-data / `saveMany`:** single statement; returns all saved objects.
- [ ] **save-data / `delete`:** soft delete; 404 if not found.
- [ ] **Chart images** (`start_trade_image`, `end_trade_image`). Your save-data (verified 14 Dec 2026 on staging) uploads the data URL to S3 and stores the https link; get-data returns the link (in lists too).
  - The app sends `data:image/png;base64,…` (PNG stays PNG) or `data:image/jpeg;base64,…` only for an image you just picked.
  - Every other save of the trade **re-sends the stored https link unchanged**, so save-data must keep an `https://` value as-is (not upload it again).
  - `null` means removed.
  - (`docs/setu/*.js` is an alternative without S3 that stores the data URL in the columns. The app works with either.)
- [ ] **save-data / `upload`:** optional for now; returns `{url, key}`.
- [ ] Returns JSON on every path, including errors.
- [ ] UTF-8 safe: notes can contain ₹, emoji and HTML.

### Reference script: get-data (GET)
```js
// get-data (POST, also works as GET): ?type=<type>[&id=<id>]  (or the same fields in the JSON body)
// Returns an ARRAY of record OBJECTS (JSON.parse each row; don't return the text).
// With ?id= the chart screenshot columns (start_trade_image, end_trade_image) are added to the record;
// lists never include them, so they stay small.
const TYPES = ['trade','file','strategy','setup','watchlist','watchlistItem','account','accountTxn','dailyNote','risk','settings','importJob'];
const t = (query && query.type) || (req && req.type);
const id = (query && query.id) || (req && req.id);
if (TYPES.indexOf(t) < 0) {
  status = 400; res = { error: { code: 'BAD_TYPE', message: 'unknown or missing type ' + t } };
} else {
  const rows = id
    ? await fd.executeQuery('SELECT data::text AS data, start_trade_image, end_trade_image FROM tj_records WHERE type = $1 AND id = $2 AND deleted_at IS NULL', [t, String(id)])
    : await fd.executeQuery('SELECT data::text AS data FROM tj_records WHERE type = $1 AND deleted_at IS NULL ORDER BY created_at', [t]);
  res = rows.map(function (r) {
    const o = JSON.parse(r.data);
    if (r.start_trade_image) o.start_trade_image = r.start_trade_image;
    if (r.end_trade_image) o.end_trade_image = r.end_trade_image;
    return o;
  });
}
```

### Reference script: save-data (POST)
```js
// save-data (POST): {action: save|saveMany|delete, type, data|id}. Returns record OBJECTS (JSON.parse, not text).
// Screenshots are saved as type 'file' records (action 'save'); the old 'upload' action is no longer used.
const TYPES = ['trade','file','strategy','setup','watchlist','watchlistItem','account','accountTxn','dailyNote','risk','settings','importJob'];
const fail = function (http, code, message) { status = http; res = { error: { code: code, message: message } }; };
const parse = function (rows) { return rows.map(function (r) { return JSON.parse(r.data); }); };
const UPSERT = 'ON CONFLICT (type, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), deleted_at = NULL RETURNING data::text AS data';
// Chart screenshots live in their own columns (start_trade_image, end_trade_image), not in the JSON:
// the JSON is saved WITHOUT those keys; then, only for records that SEND a key, that column is set (null clears it).
// A record that doesn't send the key keeps its stored image.
const STRIP = "e - 'start_trade_image' - 'end_trade_image'";
const SET_IMAGES = 'UPDATE tj_records t SET ' +
  "start_trade_image = CASE WHEN jsonb_exists(e, 'start_trade_image') THEN e->>'start_trade_image' ELSE t.start_trade_image END, " +
  "end_trade_image = CASE WHEN jsonb_exists(e, 'end_trade_image') THEN e->>'end_trade_image' ELSE t.end_trade_image END " +
  'FROM jsonb_array_elements($2::jsonb) AS e ' +
  "WHERE t.type = $1 AND t.id = e->>'id' AND (jsonb_exists(e, 'start_trade_image') OR jsonb_exists(e, 'end_trade_image')) RETURNING t.id";
const upsertMany = async function (type, list) {
  const json = JSON.stringify(list);
  const rows = await fd.executeQuery(
    'INSERT INTO tj_records (type, id, data) SELECT $1, e->>\'id\', ' + STRIP + ' FROM jsonb_array_elements($2::jsonb) AS e ' + UPSERT, [type, json]);
  await fd.executeQuery(SET_IMAGES, [type, json]);
  return parse(rows);
};

if (!req || !req.action) {
  fail(400, 'BAD_REQUEST', 'action is required');
} else if (req.action === 'upload') {
  const f = req.data || {};
  if (!f.base64 || !f.fileName) fail(400, 'BAD_REQUEST', 'fileName and base64 are required');
  else {
    // Check fu.uploadBase64's exact signature and bucket config in your Setu version before using this.
    const key = 'trading-journal/' + fu.uuid() + '-' + String(f.fileName).replace(/[^\w.-]+/g, '_');
    const url = await fu.uploadBase64('data:' + f.contentType + ';base64,' + f.base64, key, {});
    res = { url: url, key: key };
  }
} else if (TYPES.indexOf(req.type) < 0) {
  fail(400, 'BAD_TYPE', 'unknown type ' + req.type);
} else if (req.action === 'save') {
  if (!req.data || !req.data.id) fail(400, 'BAD_REQUEST', 'data.id is required');
  else res = (await upsertMany(req.type, [req.data]))[0];
} else if (req.action === 'saveMany') {
  if (!Array.isArray(req.data) || req.data.some(function (d) { return !d || !d.id; })) fail(400, 'BAD_REQUEST', 'data must be an array of records with id');
  else res = await upsertMany(req.type, req.data);
} else if (req.action === 'delete') {
  const rows = await fd.executeQuery(
    'UPDATE tj_records SET deleted_at = now() WHERE type = $1 AND id = $2 AND deleted_at IS NULL RETURNING id', [req.type, String(req.id)]);
  if (!rows.length) fail(404, 'NOT_FOUND', 'record not found');
  else res = { id: req.id, deleted: true };
} else {
  fail(400, 'BAD_ACTION', 'unknown action ' + req.action);
}
```

---

## 5. Verify the real Setu service

```bash
cp .env.example .env        # set NUXT_FAREYE_ENV (or NUXT_GATEWAY_URL) and NUXT_SETU_TOKEN
node dev/check-setu.mjs
```
The script calls your real `get-data` / `save-data` exactly as the app does. It:
1. Saves a test trade (id `selftest-…`) with 1 entry, 2 partial exits, 3 charges and a journal containing ₹/✓.
2. Lists it back and compares executions, charges, journal and fields by content.
3. Edits it (removes an exit, changes brokerage) and checks there's still **one** record with **2** executions and **3** charges, so nothing was appended.
4. Deletes it and checks it's gone from `get-data`.

It exits with code 0 and prints `ALL CHECKS PASSED` only if every step works.

## 6. Local development without Setu
```bash
node dev/stub/server.mjs 4010          # same two services, stored in dev/stub/data.json
node dev/stub/seed.mjs                 # optional sample data
NUXT_GATEWAY_URL=http://localhost:4010/ npm run dev
```
