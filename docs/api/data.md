# Records: accounts, capital, settings, import (+ the report shape)

There is **one Setu API** (`docs/SETU_API.md` / `shared/records.ts`): `POST setu/blueyonder/v1/save` with
`{ action: list|save|saveMany|delete|upload, type, data|id }`. Setu only stores and returns these JSON records.
Validation, balances, duplicate detection and reports all run in the browser (`services/local/data.ts`, `services/local/analytics.ts`).

Conventions:
- Money and quantities are **strings**: accounts and transactions use 2 dp, while prices and quantities are canonical decimals.
- Timestamps are UTC ISO. Every record carries `id`, `createdAt` and `updatedAt` (set by the UI).
- `delete` is a soft delete: Setu sets `deletedAt` and stops returning the record from `list`.

---

## `type: "account"`
```json
{ "id": "acc-zerodha", "name": "Zerodha · Main", "broker": "Zerodha", "currency": "INR",
  "openingBalance": "500000.00", "isDefault": true,
  "createdAt": "2026-01-02T03:30:00Z", "updatedAt": "2026-12-14T06:00:00Z" }
```
Rules enforced by the UI:
- `name` is required, at most 80 characters, and unique (case-insensitive).
- `openingBalance` must be ≥ 0, with at most 2 decimals.
- Only one account is the default. Saving a default account re-saves the previous default with `isDefault: false`, as a separate `save` call.
- The first account is always the default.

**Derived, never stored** (`account.list` adds these to each account):
- `deposits`, `withdrawals`, `adjustments`
- `capital = openingBalance + deposits − withdrawals + adjustments`
- `realizedPnl`: the sum of trade net P&L for the account. Open trades with partial exits are included; cancelled trades are not.
- `balance = capital + realizedPnl`

## `type: "accountTxn"`
```json
{ "id": "uuid", "accountId": "acc-zerodha", "type": "DEPOSIT", "amount": "50000.00",
  "occurredAt": "2026-12-01T06:30:00Z", "note": null, "createdAt": "…", "updatedAt": "…" }
```
- `type` is one of `DEPOSIT`, `WITHDRAWAL` or `ADJUSTMENT`.
- `amount` is positive for DEPOSIT and WITHDRAWAL. For ADJUSTMENT it is signed and non-zero.
- `occurredAt` is not in the future. The UI saves it as 12:00 IST on the chosen date.
- Capital transactions **never** count as trading P&L, ROI or drawdown.

## `type: "settings"` (singleton, `id: "settings"`)
```json
{ "id": "settings", "defaultAccountId": "acc-zerodha", "defaultRiskPct": "1", "currency": "INR", "timezone": "Asia/Kolkata",
  "theme": "dark", "niftyLotSize": "75",
  "chargeTemplate": [ { "kind": "BROKERAGE", "mode": "FLAT", "value": "40" }, { "kind": "STT", "mode": "PCT_TURNOVER", "value": "0.05" } ],
  "createdAt": "…", "updatedAt": "…" }
```
- If no record exists, the UI uses defaults: risk 1, dark theme, no default account, and an empty template.
- `defaultRiskPct` must be in (0, 100].
- `niftyLotSize` is a whole number > 0, or `null` (not set). It prefills Add Trade, the import and the risk calculator; every trade stores its own `lotSize`.
- `chargeTemplate[].kind` is a charge kind (`BROKERAGE|STT|EXCHANGE|GST|STAMP|SEBI|OTHER`).
- `mode` is `FLAT` (₹ per trade) or `PCT_TURNOVER`, and `value` must be ≥ 0.
- `currency` and `timezone` are fixed.

## `type: "importJob"`
```json
{ "id": "uuid", "fileName": "zerodha-dec.csv", "accountId": "acc-zerodha", "status": "COMMITTED",
  "totalRows": 5, "validRows": 4, "invalidRows": 0, "duplicateRows": 1, "importedRows": 4,
  "committedAt": "2026-12-14T00:10:12Z",
  "warnings": ["No matching strategy for: My Secret Setup. Those trades were imported without a strategy."],
  "rows": [
    { "rowNumber": 2, "status": "VALID", "hash": "e4134d11…", "reasons": [],
      "data": { "rowNumber": 2, "symbol": "NIFTY26D0224300CE", "expiry": "2026-12-02", "strike": "24300", "optionType": "CE", "direction": "BUY",
                "entryAt": "2026-12-02T04:01:00.000Z", "exitAt": "2026-12-02T05:35:00.000Z",
                "entryPrice": "88.5", "exitPrice": "121.25", "lots": "2", "lotSize": "75", "quantity": "150", "charges": "58.20", "strategy": "VWAP Pullback" } },
    { "rowNumber": 7, "status": "DUPLICATE", "hash": "e4134d11…", "reasons": ["Repeated within this file"], "data": { "…": "…" }, "duplicateOfTradeId": null }
  ],
  "createdAt": "…", "updatedAt": "…" }
```
- `status` is `PREVIEWED` (after validation) or `COMMITTED`.
- `rows` holds only the rows that passed the browser pre-check, so `totalRows` counts sent rows.
- After a commit, at most **500 rows** are kept, problem rows first, so job records stay small.
- A preview can hold up to 5000 rows. That's roughly 2–3 MB of JSON, and the Nuxt proxy allows 12 MB.

### Import flow and idempotency
1. **Browser pre-check** (`pages/import.vue`): parse the CSV/XLSX, map columns, and normalise values. IST is assumed when a time has no timezone.
   The contract comes from a broker **symbol** (weekly `NIFTY26D1624500CE`, monthly `NIFTY26DEC24500CE`, or `NIFTY 16 DEC 2026 24500 CE`) and/or **expiry + strike + CE/PE** columns.
   Size is **quantity** (units) or **lots**; lot size is the `lotSize` column, else Settings → `niftyLotSize`.
   **Only NIFTY options are accepted.** BANKNIFTY, FINNIFTY, futures and stocks are rejected per row with a reason; a monthly symbol needs an expiry column (its day isn't in the symbol); quantity must be a multiple of the lot size.
2. **`import.preview`** validates again and computes, for each row:
   `hash = sha256( lower("NIFTY <expiry> <strike> <CE|PE>") | direction | entryAt (UTC ISO) | canon(entryPrice) | canon(quantity) | exitAt | canon(exitPrice) | accountId )`.
   - `canon` strips trailing zeros, so `1880.50` becomes `1880.5`.
   - SHA-256 uses `crypto.subtle`, with a verified pure-JS fallback for plain-HTTP LAN use, so both produce the same hash.
   - A row is DUPLICATE if a stored trade already has `importHash === hash` (then `duplicateOfTradeId` is set), or if the hash appeared earlier in the same file.
   - The result is saved as an `importJob` with status PREVIEWED.
3. **`import.commit {jobId}`** re-reads the trades and **re-checks every hash** before writing.
   - A repeated commit, or two overlapping files, therefore never creates twin trades.
   - Committing a COMMITTED job is rejected with `ALREADY_COMMITTED`.
   - Valid rows become `trade` records through **one `saveMany`** call. Each trade gets:
     - an ENTRY execution, plus an EXIT execution when an exit is given;
     - a single `{ kind: "OTHER", amount }` charge (when the row has charges);
     - `tags: ["imported"]`, `importHash`, `importJobId`, `journal: null` and `attachments: []`;
     - its strategy matched by name (case-insensitive), otherwise `strategyId: null` plus a warning.
   - The job is then saved as COMMITTED.

**Setu side (recommended):** keep a unique index on `(type, data->>'importHash')` where `type = 'trade'`, so the database also refuses duplicates.
`saveMany` must be a **single statement** (multi-row `INSERT … ON CONFLICT (id) DO UPDATE`), because Setu has no multi-call transactions.

---

## REPORT

### `report.get` (computed in the browser by `services/local/analytics.ts`)
Input: `period` (`daily|weekly|monthly|quarterly|yearly|custom`, informational), `from`, `to` (IST dates, inclusive, required), `accountId?` (omit for all accounts). There is **no Setu API** for this. The Reports page depends on this exact result shape.
The UI computes the ranges in IST: weeks run Mon–Sun, quarters are Jan–Mar and so on.

```json
{
  "period": "monthly", "from": "2026-12-01", "to": "2026-12-31", "accountId": null,
  "startingCapital": "805764.00", "endingCapital": "928899.60",
  "deposits": "87035.00", "withdrawals": "0.00", "adjustments": "0.00",
  "grossProfit": "48238.72", "grossLoss": "-12138.12", "charges": "1360.46", "netPnl": "34740.14",
  "totalTrades": 15, "winningTrades": 12, "losingTrades": 3, "breakevenTrades": 0,
  "winRate": "80.00", "avgWin": "4019.89", "avgLoss": "-4046.04", "profitFactor": "3.97",
  "maxDrawdown": "8540.35", "maxDrawdownPct": "1.00", "returnPct": "4.31",
  "daily": [{ "date": "2026-12-01", "netPnl": "-120.50", "trades": 1 }],
  "strategies": [{ "key": "uuid", "label": "Gap fade", "trades": 6, "wins": 5, "losses": 1, "winRate": "83.33", "netPnl": "15870.36", "avgPnl": "2645.06", "profitFactor": "4.64" }],
  "positions": [{ "key": "BUY CE", "label": "BUY CE", "trades": 4, "wins": 4, "losses": 0, "winRate": "100.00", "netPnl": "14335.29", "avgPnl": "3583.82", "profitFactor": null }],
  "mistakes": [{ "code": "SL_MOVED", "label": "Moved stop loss", "count": 2, "netPnl": "-7957.53" }],
  "observations": ["Gap fade was your most profitable strategy (6 trades, ₹15,870.36 net)."],
  "generatedAt": "2026-12-13T18:00:00Z"
}
```

**Definitions** (all trade metrics use **CLOSED, non-deleted trades whose `closed_at` falls in the IST range**):

| Field | Definition |
|---|---|
| `startingCapital` | Opening balance(s) + all `accountTxn` records before `from` + net realized P&L of trades closed before `from`. |
| `deposits` / `withdrawals` / `adjustments` | Sums of transactions with `occurred_at` in range. `withdrawals` is a positive number. |
| `endingCapital` | `startingCapital + deposits − withdrawals + adjustments + netPnl` |
| `grossProfit` / `grossLoss` | Sum of **net** P&L of winning / losing trades (`grossLoss` ≤ 0). |
| `charges` | Sum of the charges and execution fees of those trades. |
| `netPnl` | Sum of trade net P&L (gross − charges, with no double counting). |
| `winRate` | wins ÷ totalTrades × 100 (breakeven, \|net\| ≤ 0.005, counts in the total). `null` if there are no trades. |
| `avgLoss` | Negative. `null` if there are no losses. |
| `profitFactor` | grossProfit ÷ \|grossLoss\|. **`null` when there are no losses.** |
| `maxDrawdown` | Peak-to-trough on the **trading-only** equity curve (start = startingCapital, steps = trade net P&L in close order). Deposits and withdrawals are excluded. `maxDrawdownPct` is relative to that peak. |
| `returnPct` | netPnl ÷ (startingCapital + deposits − withdrawals) × 100. `null` if the denominator is ≤ 0. |
| `daily` | Only days that have trades, grouped by `(closed_at AT TIME ZONE 'Asia/Kolkata')::date`, ascending. |
| `strategies` / `positions` | Group by strategy (label "Unassigned" if null) or by position (`BUY CE`, `BUY PE`, `SELL CE`, `SELL PE`). Sort by netPnl descending. `profitFactor` is `null` when the group has no losses. |
| `mistakes` | From the journal psychology flags (FOMO, REVENGE, EARLY_EXIT, SL_MOVED, OVERTRADING, LATE_ENTRY, OVERCONFIDENCE, FEAR, GREED). `count` is the number of trades flagged; `netPnl` is the sum of those trades' net P&L. Sort by netPnl ascending (costliest first). |
| `observations` | 0–8 short plain-text sentences generated in the browser from the numbers above, e.g. best/worst strategy, costliest mistake, charges as % of gross profit, best/worst day. |

Invalid ranges (missing `from`/`to`, or `from > to`) raise a validation error. An empty period returns zeros, nulls and empty arrays.

### Trade export
"Trades CSV/Excel" on the Reports page pages through `trade.list` (also computed in the browser) with `size=100, sort=openedAt, order=asc, from, to, accountId?` until all rows are fetched.
PDFs use jsPDF's built-in font, which has no ₹ or − glyphs, so PDFs print "Rs" and "-". Embedding a TTF font would fix this, but the installed @fontsource packages ship only woff/woff2.
