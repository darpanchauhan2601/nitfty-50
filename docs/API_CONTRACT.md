# Setu API contract (UI ⇄ Setu)

The UI calls each service through the Nuxt server exactly the way int-client-ui does:

```
{gatewayUrl}setu/trading-journal/v1/<service-code>
Authorization: Bearer <token>
Content-Type: application/json
```

- The connector code and version are set in `shared/endpoints.ts` (`const C`). The environment comes from `NUXT_FAREYE_ENV` (see `server/config/env.ts`).
- The full key → service map lives in `shared/endpoints.ts`. **That file is the source of truth for service codes and HTTP methods.**
- GET services receive filters as query params. POST services receive a JSON body.

## Conventions the Setu services should follow

| Topic | Contract |
|---|---|
| Identity | Single-user app: no login. The Nuxt server sends `Authorization: Bearer <NUXT_SETU_TOKEN>`. The UI never sends `user_id`. |
| Money / price / qty | Return as **strings** (`"1234.50"`), i.e. PostgreSQL `NUMERIC::text`. The UI never does arithmetic on floats that came from the DB. |
| Timestamps | UTC ISO-8601 (`2026-12-13T04:15:00Z`). Date-only filters (`from`, `to`) are `YYYY-MM-DD` **in IST**, inclusive. |
| Field naming | camelCase in JSON. |
| Lists | Query `page` (1-based), `size` (≤100), `sort`, `order` (`asc`/`desc`) → `{ "items": [...], "page": 1, "size": 25, "total": 132 }` |
| Errors | Set `status` to 4xx and `res = { "error": { "code": "VALIDATION", "message": "Human text", "fields": { "entryPrice": "Required" } } }`. The UI shows `error.message` in a toast and maps `fields` to form fields. 404 for not found / not owned, 409 for duplicates. |
| Soft delete | `*-delete` services set `deleted_at`. They return `{ "id": "...", "deleted": true }`. |
| Save | `*-save` is upsert: no `id` means create, with `id` means update. Return the saved entity. |

## Formulas (UI previews use the same rules; see `utils/finance.ts` + `tests/finance.test.ts`)

- Quantity: `lots × lotSize` for derivatives, otherwise the direct quantity. **P&L always uses total quantity.**
- Gross P&L: BUY `(exit − entry) × qty`, SELL `(entry − exit) × qty`. Net = gross − charges.
- **Weighted average cost.** ENTRY: `avg = (avg×open + price×qty)/(open+qty)`. EXIT realizes `(price − avg)×qty` (sign by direction) and leaves avg unchanged. Exits beyond the open quantity are rejected (409).
- Unrealized = `(LTP − avg) × openQty` (sign by direction), only for OPEN trades with an LTP.
- Win/loss/breakeven by net P&L, with |net| ≤ 0.005 counted as breakeven. Win rate = wins ÷ closed trades (breakeven included in the denominator). OPEN and CANCELLED trades are excluded.
- Profit factor = gross wins ÷ |gross losses|. Return `null` when there are no losses (the UI shows ∞).
- Expectancy = P(win)×avgWin − P(loss)×avgLoss.
- Drawdown and ROI use trading P&L only. Deposits and withdrawals change capital/balance but are excluded from performance.
- All day, weekday and hour bucketing in SQL uses `AT TIME ZONE 'Asia/Kolkata'`.

## Endpoints

### ACCOUNT
| Key | Service | Request | Response |
|---|---|---|---|
| account.list | `GET account-list` | — | `TradingAccount[]` = `{ id, name, broker, currency, openingBalance, isDefault, createdAt }` |
| account.save | `POST account-save` | `{ id?, name, broker?, currency, openingBalance, isDefault? }` | `TradingAccount` |
| account.txn.list | `GET account-txn-list` | `accountId?, from?, to?, page, size` | `Paged<{ id, accountId, type: DEPOSIT\|WITHDRAWAL\|ADJUSTMENT, amount, occurredAt, note }>` |
| account.txn.save | `POST account-txn-save` | `{ id?, accountId, type, amount (>0), occurredAt, note? }` | the transaction |
| account.txn.delete | `POST account-txn-delete` | `{ id }` | `{ id, deleted: true }` |

### TRADE / EXECUTION
| Key | Service | Request | Response |
|---|---|---|---|
| trade.list | `GET trade-list` | `page,size,sort,order, from?,to?, accountId?, status?, symbol?, strategyId?, direction?, outcome?` | `Paged<Trade>` (see `types/domain.ts`) |
| trade.get | `GET trade-get` | `id` | `Trade & { executions: Execution[], chargesBreakdown: {kind, amount}[] }` |
| trade.save | `POST trade-save` | trade header fields + (on create) `executions: [{side, executedAt, price, quantity, lots?, fees}]` + `charges: [{kind, amount}]` | `TradeDetail`. Header, executions and charges must be written atomically (one CTE or PL/pgSQL function). |
| trade.delete | `POST trade-delete` | `{ id }` | `{ id, deleted: true }` |
| trade.ltp | `POST trade-update-ltp` | `{ id, currentMarketPrice }` | `Trade` (with `unrealizedPnl` recalculated) |
| execution.save | `POST execution-save` | `{ id?, tradeId, side, executedAt, price, quantity, lots?, fees }` | `TradeDetail` (aggregates recalculated) |
| execution.delete | `POST execution-delete` | `{ id }` | `TradeDetail` |

Trade aggregates (`avgEntryPrice, avgExitPrice, totalEntryQty, totalExitQty, openQty, grossPnl, charges, netPnl, unrealizedPnl, rMultiple, status, openedAt, closedAt`) are **computed by the backend** from executions. The UI never sends them.

### Other modules (request/response detail is added in the UI phase that uses them)
JOURNAL (`journal-get/save/list`, `daily-note-get/save`), STRATEGY (`strategy-list/save/delete`, `setup-list/save`),
WATCHLIST (`watchlist-list/save`, `watchlist-item-save/delete/convert`), ANALYTICS (`analytics-summary/equity/daily/monthly/breakdown/psychology/calendar`, all taking `from, to, accountId`),
RISK (`risk-get/save/status`), REPORT (`report-get`), IMPORT (`import-preview/commit/list`),
ATTACHMENT (`attachment-presign/save/list/delete`), SETTINGS (`settings-get/save`).
