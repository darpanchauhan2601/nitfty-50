# Analytics, calendar, risk status and reports (computed in the browser)

**There is no analytics API.** Setu only stores records through the single journal service (`shared/records.ts`, `docs/SETU_API.md`).
The handlers `analytics.*`, `risk.status` and `report.get` (`services/local/analytics.ts`) load records through the repo cache and compute
everything with the pure functions in `services/compute/analytics.ts`, covered by `tests/analytics.test.ts`.

## Inputs (record types and the fields actually read)

| Record type | Fields used |
|---|---|
| `trade` | `accountId, expiry, strike, optionType, direction, strategyId, setupId, plannedRisk, plannedReward, currentMarketPrice, cancelled, executions[] (side, executedAt, price, quantity, fees), charges[] (amount), journal` |
| `trade.journal` | `mistakes[]`, `fomo`, `revenge`, `movedStopLoss`, `exitedEarly`, `followedPlan` |
| `strategy`, `setup` | `name` (labels only) |
| `account` | `id, openingBalance` |
| `accountTxn` | `accountId, type (DEPOSIT / WITHDRAWAL / ADJUSTMENT), amount, occurredAt` |
| `risk` (id `risk`) | `riskPerTradePct, maxDailyLoss, maxWeeklyLoss, maxMonthlyLoss, maxTradesPerDay, maxConsecutiveLosses, minRiskReward, maxDrawdownPct` |

Each trade is first derived by `services/derive.ts` (weighted-average cost via `utils/finance.replayFills`). That gives `status`,
`openedAt` (first fill), `closedAt` (last fill when open qty reaches 0), `grossPnl`, `charges` (charge rows + fill fees), `netPnl`,
`unrealizedPnl` (open qty at LTP) and `rMultiple` (net ÷ planned risk, closed trades only).

## Shared rules

- **Trade statistics use CLOSED trades only.** OPEN trades only feed unrealized P&L, open-trade count and risk checks. CANCELLED trades are ignored.
- **Trade day** = IST date of `closedAt` for closed trades (`tradeDay()`), so 18:30Z is the next IST day. `from`/`to` are inclusive IST dates.
- **Hour and weekday** use the IST entry time (`openedAt`). Weekdays run Monday = 1 to Sunday = 7.
- **Outcome**: |net| ≤ ₹0.005 is breakeven. It counts in totals and win-rate denominators, and breaks streaks (`utils/finance.outcome`).
- **Cash flows** (deposits, withdrawals, adjustments) change capital and balance only. They never touch P&L, return, or drawdown, and appear on the equity chart as markers.
- **Account filter**: `accountId` restricts trades, opening balances and transactions to one account.
- **Rounding**: outputs are 2-dp strings, rounding halves away from zero (same as PostgreSQL `round(numeric, 2)`).

## `analytics.summary` (query `from?, to?, accountId?`)

| Field | Computation |
|---|---|
| `capital.openingBalance` | Σ `account.openingBalance` |
| `capital.deposits / withdrawals / adjustments` | Σ transactions with IST date ≤ `to` (all time when `to` is empty) |
| `capital.netCapital` | opening + deposits − withdrawals + adjustments |
| `capital.realizedPnl` | Σ net of closed trades with trade day ≤ `to` |
| `capital.currentBalance` | netCapital + realizedPnl |
| `capital.unrealizedPnl` | Σ unrealized of OPEN trades that have an LTP; `null` if none has one |
| `periods.today / week / month` | Realized net for today, Monday to today, and the 1st to today (IST). Ignores `from`/`to`. |
| `stats.*` | `utils/finance.summarize` over closed trades in range: win/loss rate, gross profit, gross loss (positive), average win, average loss (positive), largest win/loss, profit factor (`null` with no losses), expectancy = P(win)·avgWin − P(loss)·avgLoss |
| `stats.avgR` | mean `rMultiple` of trades that have planned risk |
| `stats.maxWinStreak / maxLossStreak / currentStreak` | chronological runs (close order) |
| `stats.maxDrawdown / maxDrawdownPct` | `utils/finance.maxDrawdown(startingCapital(from), nets in close order)`, peak to trough per trade; % of that peak |
| `stats.recoveryFactor` | net ÷ maxDrawdown; `null` without drawdown |
| `stats.tradingDays / dailyAvg / monthlyAvg / bestDay / worstDay` | from the per-day rows below; monthly average = net ÷ distinct IST months with trades |

`startingCapital(from)` = opening balances + cash flows before `from` + realized net of trades closed before `from`.
With no `from` it is the opening balance.

## `analytics.equity`
`startEquity = startingCapital(from)`. Each IST trading day in range adds that day's realized net:
`equity`, `cumReturnPct = cumulative net ÷ startEquity × 100`, `drawdown = running peak − equity`.
`flows[]` lists the in-range transactions as markers `{date, type, amount}`.

## `analytics.daily` / `analytics.monthly` / `analytics.calendar`
- **Daily:** `[{date, netPnl, trades, wins, losses}]` per IST trade day, ascending, only days that have trades.
- **Monthly:** the same stats grouped by IST month of the trade day: net, gross profit, gross loss, charges, counts, win rate, profit factor and expectancy.
- **Calendar** (`month=YYYY-MM`, `accountId?`): the daily rows for that month, plus totals and `tradingDays`.
  The calendar uses only the account filter, not the global date range.

## `analytics.breakdown` (`dimension=position|optionType|direction|dte|strategy|setup|hour|weekday|openType|entryTrigger`)
Closed trades in range, grouped by:
- `position`: `BUY CE` / `BUY PE` / `SELL CE` / `SELL PE`
- `optionType`: `CE` / `PE`; `direction`: `BUY` / `SELL`
- `dte`: days from the IST entry date to expiry: `Expiry day (0 DTE)`, `1 DTE`, `2–3 DTE`, `4+ DTE`
- `strategy`, `setup` ("Unassigned" when null), IST entry hour, or IST weekday.

Each group gets the same stats. DTE, hour and weekday rows are in natural order; the others are sorted by net P&L, best first.

## `analytics.psychology`
- **Tags per trade:** `journal.mistakes[]` ∪ {`fomo` → FOMO, `revenge` → REVENGE, `movedStopLoss` → SL_VIOLATION, `exitedEarly` → EARLY_EXIT, `followedPlan === false` → NO_PLAN ("Didn't follow plan")}.
- **Per tag:** `trades`, `losingTrades`, `netPnl`, and `lossImpact` = Σ |net| of that tag's losing trades. `pctOfLosses` = lossImpact ÷ the total loss of all closed losing trades in range.
- **Rows can overlap**, because one trade can carry several tags. `taggedLoss` counts each tagged losing trade once.
- **`clean`** covers trades with no tags. Rows are sorted by `lossImpact`, largest first.

## `risk.status` (`accountId?`)
One object for both screens. `limits[]` feeds the Risk page meters and `alerts[]` feeds the dashboard banner.

| Limit | `current` |
|---|---|
| `dailyLoss / weeklyLoss / monthlyLoss` | `max(0, −realized net)` for today, Monday to today, and the 1st to today (IST). Realized only, excluding open trades' unrealized P&L. |
| `tradesPerDay` | Trades opened today in IST (CANCELLED excluded) |
| `consecutiveLosses` | Current losing streak of closed trades (breakeven breaks it) |
| `drawdown` | Current % below the peak of the all-time trading-only curve (start = opening balance) |
| `riskPerTrade` | Largest `plannedRisk` among OPEN trades ÷ current balance × 100 |

- **Comparisons:** `pctUsed = current ÷ limit × 100`. `breached` is `current > limit`, except `tradesPerDay` and `consecutiveLosses`, which use `≥`. `warning` is `pctUsed ≥ 80`.
- **Disabled limits:** a null or 0 limit gives `limit: null` and `pctUsed: null`, and never alerts.
- **Alerts:** one per breached or warning limit, breaches first. There's an extra warning when any OPEN trade's planned reward ÷ risk is below `minRiskReward`. `ok` means there are no alerts.

## `report.get` (`period, from, to` required, `accountId?`)
Shape: `types/reports.ts`. Uses closed trades whose trade day is in `[from, to]`.

| Field | Computation |
|---|---|
| `startingCapital` | `startingCapital(from)` |
| `deposits / withdrawals / adjustments` | In-range transactions (withdrawals positive) |
| `endingCapital` | starting + deposits − withdrawals + adjustments + net |
| `grossProfit` / `grossLoss` | Σ net of winners / losers (`grossLoss` ≤ 0); `avgLoss` is negative |
| `maxDrawdown(Pct)` | Trading-only, start = startingCapital, per trade in close order |
| `returnPct` | net ÷ (starting + deposits − withdrawals) × 100; `null` when the denominator ≤ 0 |
| `daily` | Per-IST-day `{date, netPnl, trades}` |
| `strategies` / `positions` | Grouped stats (positions = BUY/SELL × CE/PE) with `avgPnl = net ÷ trades`, sorted by net, best first |
| `mistakes` | Psychology tags above: `{code, label, count, netPnl}`, costliest first |
| `observations` | Up to 8 sentences built only from these numbers (`observations()` in the compute module) |

`from`/`to` missing or `from > to` raises a 400-style validation error. An empty period returns zeros, nulls and empty arrays.
