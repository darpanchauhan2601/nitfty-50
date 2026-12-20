# Planning records: strategies, setups, watchlists, daily notes, risk

There are **no per-feature APIs**. Everything here is stored through the single Setu service (`docs/SETU_API.md`, `shared/records.ts`):

```
POST setu/blueyonder/v1/save
{ "action": "list" | "save" | "saveMany" | "delete", "type": "<record type>", "data" | "id": … }
```

The browser assigns ids and timestamps and computes everything else (strategy stats, the journal list, R:R).
Setu only has to store and return the JSON exactly as sent, and leave soft-deleted records out of `list`.
The operations below run in the browser (`services/local/planning.ts`).

## Stored records

### `strategy`
```json
{
  "id": "st-orb", "name": "Opening Range Breakout",
  "description": "Trade the break of the first 15-min range with volume.",
  "entryRules": "Close above range high on 1.5× volume.", "exitRules": "Trail below 5-min swing lows.",
  "stopLossRules": "Below range low.", "targetRules": "2R, trail the rest.", "marketConditions": "Trending, gap days.",
  "isActive": true,
  "createdAt": "2026-12-01T04:00:00.000Z", "updatedAt": "2026-12-10T04:00:00.000Z"
}
```
Text fields may be `null`. Names are unique (case-insensitive); the UI checks this before saving.

### `setup`
```json
{ "id": "su-orb15", "strategyId": "st-orb", "name": "15-min ORB", "description": null, "isActive": true,
  "createdAt": "…", "updatedAt": "…" }
```

### `watchlist`
```json
{ "id": "wl-tomorrow", "name": "Tomorrow's setups", "description": null, "createdAt": "…", "updatedAt": "…" }
```

### `watchlistItem`
```json
{
  "id": "6f1c…", "watchlistId": "wl-tomorrow",
  "underlying": "NIFTY", "expiry": "2026-12-15", "strike": "24600", "optionType": "CE",
  "symbol": "NIFTY 2026-12-15 24600 CE", "direction": "BUY", "lots": "2",
  "plannedEntry": "118.00", "plannedStopLoss": "82.00", "plannedTarget": "190.00",
  "strategyId": "st-vwap", "setupId": "su-vwap-rej", "notes": "Wait for first VWAP touch after 10:00.",
  "status": "WATCHING",
  "tradeId": null, "accountId": null,
  "createdAt": "…", "updatedAt": "…"
}
```
- `status` is one of `WATCHING | TRIGGERED | EXPIRED | CONVERTED`.
- After conversion, `tradeId`, `lots` and `accountId` are filled in.
- Prices are option premiums as decimal strings. `lots` is optional (planned size).
- `symbol` is the canonical contract key, written by the UI; screens show a short label.

### `dailyNote`: `id` is the IST date
```json
{
  "id": "2026-12-12", "date": "2026-12-12",
  "preMarketPlan": "Only ORB CE buys above the range; max 3 trades.",
  "postMarketReview": "Followed the plan.", "mood": "GOOD", "lessons": "Patience beats activity.",
  "content": "Free-text note from the calendar day drawer",
  "createdAt": "…", "updatedAt": "…"
}
```
- `mood` is one of `GREAT | GOOD | NEUTRAL | POOR | BAD | null`.
- The journal page writes the structured fields, and the calendar writes `content`. Saves are partial, so neither overwrites the other.

### `risk`: single record, `id` = `"risk"`
```json
{
  "id": "risk", "riskPerTradePct": "1.00", "maxDailyLoss": "6000.00", "maxWeeklyLoss": "15000.00",
  "maxMonthlyLoss": "40000.00", "maxTradesPerDay": 5, "maxConsecutiveLosses": 3,
  "minRiskReward": "1.50", "maxDrawdownPct": "10.00", "createdAt": "…", "updatedAt": "…"
}
```
Any limit can be `null` (disabled). When no record exists the UI uses defaults: 1% risk per trade, everything else off.

## Local operations (what each screen does)

| Operation | Reads | Writes | Notes |
|---|---|---|---|
| `strategy.list` | `strategy`, `trade` (+`setup`, `account` for names) | — | Per-strategy stats from **closed** trades: `trades, winRate, netPnl, avgWin, avgLoss, profitFactor (null = no losses), expectancy` via `utils/finance.summarize`. `includeInactive=true` shows inactive ones. |
| `strategy.save` | `strategy` | `strategy` | Validates the name and checks it is unique. |
| `strategy.delete` | — | `delete strategy` | Soft delete. Trades keep their `strategyId`. |
| `setup.list` / `setup.save` | `setup`, `strategy` | `setup` | Filter by `strategyId`. Setups of deleted strategies are hidden. |
| `watchlist.list` / `watchlist.save` | `watchlist`, `watchlistItem` | `watchlist` | Returns `itemCount`. |
| `watchlist.item.list` | `watchlistItem` | — | Paged; filter by `status`; sort by `expiry`, `strike`, `status` or `createdAt`. |
| `watchlist.item.save` / `.delete` | `watchlistItem` | `watchlistItem` | Converted items are read-only. |
| `watchlist.item.convert` | `watchlistItem`, `account` | **`trade`** + `watchlistItem` | Creates a real OPEN NIFTY option `trade`: one ENTRY at `plannedEntry`, with the `lots`, `accountId` and `executedAt` from the convert dialog and `lotSize` from Settings (`niftyLotSize`, required). It copies the contract, stop, target, strategy, setup and notes; planned risk/reward are left `null` so they're derived. Then it marks the item `CONVERTED` with its `tradeId`. |
| `journal.list` | `trade` (its embedded `journal`) | — | One row per trade that has a journal. Mistakes are the `mistakes[]` tags plus the yes/no answers (`fomo`, `revenge`, `movedStopLoss` = SL_VIOLATION, `exitedEarly` = EARLY_EXIT). Filters: `from`/`to` (IST entry date), `followedPlan`, `mistake`, `strategyId`, `q`. |
| `dailynote.get` / `.save` | `dailyNote` | `dailyNote` | `get` returns `null` when there's no note. |
| `risk.get` / `risk.save` | `risk` | `risk` | Values must be > 0, the two percentages ≤ 100, and the counts whole numbers. |
