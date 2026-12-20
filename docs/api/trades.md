# Trades module: stored record and local operations

There is **no per-endpoint trade API**. The UI talks to Setu through the connector `blueyonder` (see `docs/SETU_API.md`):

| What | Setu call |
|---|---|
| Read every trade | `GET setu/blueyonder/v1/get-data?type=trade` |
| Create / edit / restore a trade | `POST setu/blueyonder/v1/save-data` `{ "action": "save", "type": "trade", "data": { …whole trade… } }` |
| Delete a trade (soft) | `POST setu/blueyonder/v1/save-data` `{ "action": "delete", "type": "trade", "id": "…" }` |
| Upload a screenshot | `POST setu/blueyonder/v1/save-data` `{ "action": "upload", "type": "file", "data": { fileName, contentType, base64 } }` → `{ url, key }` |

Everything else (average price, P&L, status, R-multiple, filters, sorting, paging) is computed in the browser by
`services/local/trades.ts` and `services/derive.ts` (weighted-average cost via `utils/finance.ts`, covered by `tests/finance.test.ts`).

## 1. The stored `trade` record

A trade is **one JSON document**. Executions, charges, journal and attachments are arrays and objects inside it.
**Derived numbers are never stored.** Setu must store and return the document as-is, and on `save` **replace** it
completely (never merge or append arrays). That's what keeps edits from duplicating executions or charges.

```json
{
  "id": "d58ae0ac-2722-4f08-817a-c26d4fb3d1a9",
  "accountId": "acc-upstox",
  "underlying": "NIFTY",
  "expiry": "2026-12-15",
  "strike": "24500",
  "optionType": "CE",
  "symbol": "NIFTY 2026-12-15 24500 CE",
  "direction": "BUY",
  "strategyId": "st-orb",
  "setupId": "su-orb15",
  "lotSize": "75",
  "stopLoss": "84.00",
  "target": "190.00",
  "plannedRisk": null,
  "plannedReward": null,
  "currentMarketPrice": "141.50",
  "notes": "Clean ORB retest.",
  "tags": ["expiry-day"],
  "cancelled": false,
  "executions": [
    { "id": "1f…", "side": "ENTRY", "executedAt": "2026-12-12T04:30:00.000Z", "price": "120.00", "quantity": "150", "lots": "2", "fees": "0", "note": null },
    { "id": "2a…", "side": "EXIT",  "executedAt": "2026-12-12T05:30:00.000Z", "price": "156.00", "quantity": "75",  "lots": "1", "fees": "0", "note": "Partial at 1R" }
  ],
  "charges": [
    { "id": "c1…", "kind": "BROKERAGE", "amount": "40.00" },
    { "id": "c2…", "kind": "STT", "amount": "11.03" }
  ],
  "journal": {
    "id": "j1…",
    "entryReason": "ORB retest with volume", "marketCondition": "TRENDING_UP", "strategyFollowed": "Opening Range Breakout",
    "entryConfirmation": "5-min close above range high", "exitReason": "Trailed stop",
    "followedPlan": true, "movedStopLoss": false, "exitedEarly": false, "fomo": true, "revenge": false, "emotionallyStable": true,
    "confidence": 7, "fearGreed": 6,
    "mistakes": ["FOMO"],
    "lessons": "Wait for the retest.", "improvements": "Size down on news days.",
    "notesHtml": "<p>Gap-up open…</p>",
    "updatedAt": "2026-12-14T00:11:00.000Z"
  },
  "attachments": [
    { "id": "a1…", "kind": "ENTRY_CHART", "fileName": "chart.png", "contentType": "image/png", "sizeBytes": 10342,
      "url": "https://…/chart.png", "key": "trades/…/chart.png", "caption": null, "createdAt": "2026-12-14T00:12:00.000Z" }
  ],
  "importHash": null,
  "createdAt": "2026-12-12T04:31:00.000Z",
  "updatedAt": "2026-12-14T00:12:00.000Z"
}
```

Field rules:
- **NIFTY options only:** `underlying` is always `NIFTY`; `expiry` is `YYYY-MM-DD`; `strike` is a multiple of 50; `optionType` ∈ `CE|PE`; `direction` (position) ∈ `BUY|SELL`. `symbol` is the canonical key `NIFTY <expiry> <strike> <CE|PE>`, written by the UI (the screens show a short label such as "NIFTY 15 Dec 24500 CE").
- **Lot size:** `lotSize` is stored on every trade (prefilled from Settings → `niftyLotSize`, editable). Changing the setting never changes old trades.
- **Numbers:** money, price (option premium) and quantity are **strings** (exact decimals). `quantity` is always the total quantity in units; `lots` is for reference only (`quantity = lots × lotSize`).
- **Planned risk/reward:** `null` = derived as `|avg entry − stopLoss| × entry qty` and `|target − avg entry| × entry qty`. A value is a manual override.
- **Times:** ISO-8601 UTC. The UI enters and shows them in IST.
- **Enums:**
  - `direction` ∈ `BUY|SELL`; `optionType` ∈ `CE|PE`; `side` ∈ `ENTRY|EXIT`
  - `kind` (charge) ∈ `BROKERAGE|STT|EXCHANGE|GST|STAMP|SEBI|OTHER`
  - attachment `kind` ∈ `ENTRY_CHART|EXIT_CHART|BEFORE|AFTER|OTHER`
- **Mistakes:** `journal.mistakes` ⊆ `FOMO|FEAR|GREED|REVENGE|OVERTRADING|EARLY_EXIT|LATE_ENTRY|SL_VIOLATION|OVERCONFIDENCE`.
- **Optional parts:** `journal` may be `null`; `attachments` may be `[]` or missing.
- **Status is not stored:** `cancelled: true` → CANCELLED. Otherwise the trade is CLOSED when the open quantity reaches 0, and OPEN while it's above 0.

## 2. Derived fields (computed in the browser, never sent)

`status, daysToExpiry (IST entry date → expiry; 0 = expiry day), symbol (display label), plannedRisk/plannedReward (when not overridden), openedAt (first fill), closedAt (last fill when closed), avgEntryPrice, avgExitPrice, totalEntryQty, totalExitQty,
openQty, grossPnl, charges (= sum of charge rows + per-fill fees), netPnl, unrealizedPnl (open qty × (LTP − avg), sign by direction),
rMultiple (net ÷ plannedRisk, closed trades only), strategyName, setupName, accountName`.

**Weighted-average cost:**
- **ENTRY:** `avg = (avg×open + price×qty)/(open+qty)`.
- **EXIT:** realizes `(price − avg)×qty` for BUY, `(avg − price)×qty` for SELL, and leaves the average unchanged.
- **Reset:** once `open` returns to 0, the next entry starts a fresh average.

## 3. Local operations (what each screen call does)

`useApi().call(key, …)` runs these in the browser (`services/local/trades.ts`). Errors are `{ statusCode, data: { error: { code, message, fields? } } }`.

| Key | Input | Does | Returns |
|---|---|---|---|
| `trade.list` | `page, size (≤500), sort (openedAt\|closedAt\|expiry\|strike\|optionType\|status\|netPnl\|grossPnl\|rMultiple\|direction), order, accountId, status, direction, optionType, expiry, strike, strategyId, setupId, outcome (WIN\|LOSS\|BREAKEVEN), from, to` (YYYY-MM-DD IST, inclusive), `all=true` (no size cap) | Filters and sorts the derived trades. **Date rule:** CLOSED trades by IST exit date, OPEN/CANCELLED by IST entry date. | `Paged<Trade>` |
| `trade.get` | `id` | – | `TradeDetail` (Trade + `executions[]` + `chargesBreakdown[]`) |
| `trade.save` | trade fields, `charges[]`, `executions[]`, optional `id`, `status: 'CANCELLED'`, `watchlistItemId` | **Create** needs ≥1 ENTRY. **Edit** (`id` present) **replaces** `executions` if sent (ids kept for rows that still exist) and **always replaces** `charges`; `journal` and `attachments` are kept. Rejects exits larger than the open quantity (409 `OVER_EXIT`). On create from a watchlist plan, marks that `watchlistItem` CONVERTED. | `TradeDetail` |
| `trade.delete` | `{ id }` | `delete` action (soft) | `{ id, deleted: true }` |
| `trade.ltp` | `{ id, currentMarketPrice > 0 }` | Saves LTP | `Trade` (with `unrealizedPnl`) |
| `execution.save` | `{ tradeId, id?, side, executedAt, price, quantity, lots?, fees?, note? }` | Adds or edits one fill (409 `OVER_EXIT`) | `TradeDetail` |
| `execution.delete` | `{ id }` | Removes one fill. 409 `LAST_EXECUTION` if it's the last fill or the last entry. | `TradeDetail` |
| `journal.get` | `tradeId` | – | `trade.journal + tradeId`, or `null` |
| `journal.save` | journal fields + `tradeId` | Replaces `trade.journal`. `confidence` and `fearGreed` must be 1–10 or null. | saved journal |
| `attachment.upload` | `{ tradeId, kind, fileName, contentType, sizeBytes, caption?, base64 }` (≤10 MB) | `upload` action, then appends to `trade.attachments` and saves the trade | attachment + `viewUrl` |
| `attachment.list` | `tradeId` | – | attachments + `viewUrl` |
| `attachment.delete` | `{ id }` | Removes it from `trade.attachments` (the file in storage is left in place) | `{ id, deleted: true }` |

Validation errors (`400 VALIDATION`) carry `fields`: `accountId, expiry, strike, optionType, direction, lotSize, stopLoss, target,
plannedRisk, plannedReward, currentMarketPrice, charges.<i>, executions, executions.<i>.(side|price|quantity|executedAt|fees)`,
for single fills `price, quantity, executedAt, fees, side`, and for the journal `confidence, fearGreed`.
