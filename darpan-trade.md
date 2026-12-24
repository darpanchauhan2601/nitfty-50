# darpan-trade: NIFTY Options Trading Journal

A personal, single-user trading journal for **NIFTY index options**. You record each trade after the market closes: the contract, your entries and exits, charges, stop loss and target, and a journal. The site then shows your outcome, your profit and loss, and graphs of how you make and lose money.

All data is saved permanently in **PostgreSQL** through **two FarEye Setu services**. Every number and chart is calculated in the browser from your saved trades, so there are no separate analytics APIs.

- **Location:** `~/Downloads/trading-journal`
- **Status (14 Dec 2026):** the trade workflow is tested against the real staging Setu. Screenshots need a small Setu script change (see §7.4).

---

## 1. Quick start

```bash
cd ~/Downloads/trading-journal
npm install            # first time only
npm run dev            # open http://localhost:3000
```

Settings live in `.env`. It's read by the Nuxt server only and never sent to the browser:

| Variable | Value now | Meaning |
|---|---|---|
| `NUXT_FAREYE_ENV` | `staging` | FarEye environment (same names as int-client-ui `env.js`) |
| `NUXT_GATEWAY_URL` | *(empty)* | Optional gateway override, e.g. a local Setu or the stub |
| `NUXT_SETU_ORG_ID` | `fe2f86a3-…65af` | Org id for **public** Setu paths: `setu/public/<orgId>/…`. When set, no token is needed |
| `NUXT_SETU_TOKEN` | *(empty)* | Bearer token, only for non-public paths |
| `NUXT_SETU_IPV4` | `true` | Uses IPv4-only DNS. Needed on this network, where IPv6 lookups take about 15 s and Node calls fail with "fetch failed" |

Other commands:

| Command | What it does |
|---|---|
| `npm run build` then `node .output/server/index.mjs` | Production build and run |
| `npm test` | Unit tests (65 tests) |
| `npm run typecheck` | TypeScript check |
| `node dev/check-setu.mjs` | Tests the **real** Setu services end to end (save → read → edit → delete, plus a screenshot) |
| `node dev/stub/server.mjs 4010` + `node dev/stub/seed.mjs http://localhost:4010/` | Local stand-in Setu with about 120 sample NIFTY trades, for trying the site without Setu |

---

## 2. What the website does: page by page

The sidebar has four groups: **Trading**, **Overview**, **Discipline** and **Data**. There is no login; it's for you only.

### Trading

**Add Trade** (`/trades/new`) is the main screen. You fill it in after the trade is over.

- **NIFTY option:**
  - Position **BUY / SELL**, option type **CE / PE** and **Strike** (must be a multiple of 50).
  - **Expiry is automatic** for intraday: the nearest weekly expiry for your entry date (Tuesday; the same day on expiry day). Chips give This week / Next week / Month end, and a date field covers holiday-shifted expiries.
  - **Lot size** is prefilled from Settings, or else from your last trade. It's never hardcoded and can be edited per trade.
  - The underlying is always NIFTY. There's no instrument, exchange or segment to choose.
- **Entries & exits:**
  - Any number of entries (averaging) and exits (partial booking), each with date and time (IST), premium and quantity.
  - Quantity can be in **lots** or **units**. Lots are converted to units automatically (lots × lot size).
- **Stop loss & target:** in premium. **Planned risk**, **planned reward** and **R:R** are calculated automatically.
- **Advanced details** (collapsed by default):
  - manual risk/reward overrides;
  - LTP for open trades;
  - strategy and setup;
  - "Cancelled" (excludes the trade from P&L).
- **Charges:** brokerage, STT, exchange, GST, stamp duty, SEBI and other. Each is entered once for the whole trade, so nothing is counted twice. "Use my template" fills them in from Settings.
- **Outcome & notes:** an optional **"How did it end?"** choice (Target hit / Stop loss hit / Trailing SL / Exited early / Time or expiry), trade notes and tags.
- **Live preview:** average entry and exit, quantity in/out, open quantity, realized gross, charges, **net P&L** and R-multiple, updated as you type.
- **Validation and saving:**
  - Strikes in 50-point steps; no exits larger than the open quantity; the first fill must be an entry; no fills in the future.
  - Warnings for a stop loss on the wrong side and for a missing stop loss.
  - Every error is listed under the Save button.
- **Default account:** the first trade you save creates a default "Main" account automatically.

**Chart Scanner** (`/scanner`): NIFTY candles from Upstox's public API (NSE feed, the same prints Groww charts; no login): 5m history, today's 1m candles (rolled up to 3m/5m/15m) and daily candles, refreshed every 30 s while the market is open. Yahoo Finance is only a fallback (it lags and misses special sessions such as Budget day and Muhurat). The chart has 1m / 3m / 5m / 15m, shows the forming candle dashed, keeps your zoom across refreshes, and goes **full screen** with the button or the F key (Esc to leave). After 3:30 the price is NSE's official close (a 30-minute average), as on Groww, so it can differ from the last candle. **Levels on every timeframe:** the *Levels* toggles show Daily (previous day/week high-low, pivots, daily swings, round numbers), 15m and 5m support/resistance and trendlines. Trendlines: thick = daily, thin = 15m, dotted = 5m, each labelled at its end. 5m swings away from bigger zones are thin dotted lines; the rule itself still trades only its 15m/daily zones and 15m trendlines, so its record doesn't change. **Hover a zone** to see how often zones of that strength held when touched (e.g. "46%, held 90 of 197 touches, ~6 months"), plain words for it, which timeframes it comes from, and how price reacted there in the last 10 sessions. Most zones hold 43–50%: a coin flip, so the stop matters more than the level. **EMA 200** (toggle, purple) is computed on the chart's timeframe, warmed up on older candles; the candle read-out shows the gap to it. Add Trade and Next trade check fill *NIFTY vs 200 EMA* (5m) and tag *200 EMA* when the zone sits on it. Logic in `services/compute/levels.ts` (tests: `tests/levels.test.ts`), API in `server/api/scanner/`. **Today's market** (top of Chart Scanner): the trend so far from closed 5m candles (UP / DOWN / SIDEWAYS, strength, why: move from the open vs a normal day, how straight, price vs the day's average price, place in the day range, 5m EMA 9/21) and what else says the same or the opposite: news since the last close, option writers' OI change today, India VIX, the pre-open outlook. 2-year record (453 sessions): an UP/DOWN call at 10:00–14:00 kept going to the close only 51–60% of the time, by 0–15 pts on average, so it describes the day, it doesn't forecast it; a sideways day at 13:00–14:00 stayed small for the rest of the day 67–77% of the time. Code: `services/compute/trendNow.ts`, `server/api/scanner/trend.get.ts`, `components/scanner/TodayTrend.vue`.

**Live P&L** (every page, bottom right): open trades with their live premium (Upstox public 1m candles, every 15 s in market hours, up to ~1 min behind Groww), ₹ profit/loss on the open quantity, % move, a bar between stop and target with ₹ at each, and a beep + notice when the premium reaches the stop or target (Groww's bracket/OCO order does the exit; then log it). Trades list and trade detail show the same live value. Nothing is saved: the LTP field stays as you set it. Code: `composables/useLivePnl.ts`, `components/app/LivePositions.vue`, `server/api/scanner/ltp.get.ts`.

**Buyers & sellers** (Chart Scanner): option OI by strike for the nearest expiry (Upstox public candles, ~55 contracts, refreshed every 2 min live): CE writers above the price (resistance), PE writers below (support), what they added or covered today in plain words, PCR and max pain. "OI walls" on the chart draws the two biggest of each; hovering a zone shows the OI of the writers who defend it. NIFTY futures volume profile over 5 sessions (moved to spot by the futures premium): most traded price (POC), the 70% value area, high-volume prices ("Volume" toggle). The live order book needs a broker login, so it isn't shown. **Stop loss & stop hunting**: on ~6 months of zone touches, zones that held wicked past the edge by under 9.5 pts 80% of the time; the rule's stop was hit on 26% of zones that still held; 51% of breaks came back the same day; with two zones close together the first held 47%, price skipped to the second 14%, broke both 22%; wider stops didn't improve the average. The "fake break" entry (buy back above a broken support within 30 min) made +0.05 to +0.08R a trade vs −0.18R for touch entries: better, but a small edge before costs. Code: `services/compute/flows.ts`, `services/compute/stopStudy.ts` (tests: `tests/flows.test.ts`), `server/utils/flows.ts`, `components/scanner/FlowsPanel.vue`, `StopsPanel.vue`.

**Next session outlook** (top of Next session plan, short version on the Dashboard): chance of a gap up / flat / gap down at 9:15, of closing above the last close, and the likely day size (high − low, and how far up/down from the close), with the reasons. Inputs: NIFTY and India VIX daily (Upstox) and the S&P 500 (Yahoo: the US session after our close is the biggest clue for our open). Models: logistic regression (gap, direction) and least squares (size) on 10 features. It refreshes by itself after the NIFTY close (3:30 pm) and after the US close (~2:30 am IST); before the US closes it shows a warning. **5-year walk-forward record** (each day predicted only from the days before it, refitted every quarter, 1,240 days to Dec 2026): close up/down right 58% (always "up" 52.7%); on days it leaned 64% of 563; gap up when it said ≥ 50% came 75% of 112 days (normal 27%); after 9:15 (close vs open) no edge (52.7% vs 51.5%); day size within ±30% on 54% of days. Without the US cue the direction call is a coin flip (52%). Code: `services/compute/nextDay.ts` (tests: `tests/nextDay.test.ts`), `server/utils/nextDay.ts`, `components/market/NextDayOutlook.vue`.

**News alerts:** headlines from the Economic Times, Business Standard and Mint RSS feeds plus Yahoo, checked every minute. Each gets an impact label (HIGH: RBI/Fed decisions, budget, CPI/GDP data, war/attack, election results, SEBI F&O rules, tariffs, crashes; MEDIUM: FII flows, crude, rupee, NIFTY heavyweight results, global markets, sanctions; previews and opinions one level lower; tips/IPO/crypto ignored), the likely direction when the words are clear, a rough size from India VIX (normal day = price × VIX ÷ 100 ÷ √252; HIGH ≈ ½–1 day, MEDIUM ≈ ⅕–½) and what NIFTY actually did 5/15/30 minutes after it. New HIGH (or HIGH + MEDIUM) stories pop up on every page, with sound and an optional desktop notification (settings in the Market news panel). Free feeds come 1–5 minutes after the event and price often moves first. Code: `services/compute/newsImpact.ts` (tests: `tests/newsImpact.test.ts`), `server/utils/news.ts`, `components/app/NewsAlerts.vue`. The method comes from the day-trader-skill repo (scanner → entry → exit → time machine → news).
- **Zones:** support/resistance bands built from daily and 15m swing turns, PDH/PDL/PDC, last week's high/low, pivots and 500-point round numbers. More confirmations = stronger (1–5).
- **Trendlines:** rising support and falling resistance on 15m bars that no candle has closed through.
- **Chart:** 5m or 15m candles with the zones, trendlines, PDH/PDL/PDC (optional pivots) and today's signals.
- **Next setup on each side:** BUY CE at support, BUY PE at resistance, with entry, spot stop and target (the next zone), R:R, ≈ ₹/lot (points × delta × lot size), a warning when the stop exceeds your max loss per lot, and **chances**: how often zones of that strength held when touched over the last ~55 sessions.
- **Rule:** entry on touch (default) or on a 5m close back out of the zone. Skips trades below the minimum R:R. No entries before 9:30 or after 15:00; flat by 15:15.
- **How the open changes the trade:** each day is gap up / flat / gap down (9:15 open ≥ 0.3% from the previous close). For each kind of open: CE vs PE results, how often the gap filled (and by 11:00), whether starting at 9:45 or 10:15 helps, and a short plan. Today's row is highlighted, and the CE/PE cards warn when that side lost on such days. Before 9:15 it shows the price levels that decide the open type.
- **Test the rule:** the same rule replayed on ~6 months of 5m candles (Upstox public history, no login; falls back to Yahoo's 60 days), using the levels as they stood each morning, for both entry styles. You can see every trade and the hold-rate per zone strength.
- **News:** NIFTY/Sensex/Indian market headlines with tags (RBI, FII flows, global…) and India VIX.

**Next session plan** (`/plan`): built after the close (until 15:30 it plans today's session, from levels known before the open).
- Shows the open prices that decide the day type: gap up / gap down at ±0.3% from the last close.
- **Three plans (gap up, flat, gap down):** each one is placed at that type's typical gap. Each has the first CE zone and the first PE zone where the rule would trade, with entry, spot stop, target, R:R, the zone's hold-rate, ₹ risk per lot, and how that side did on such days. Closer zones without room are listed as “skip”, followed by the levels around that open.
- **Day rules:** your Risk Management limits plus the time rules.
- **After 9:15** it shows how the day actually opened and highlights that plan. **Alert me at zones** rings (toast + browser notification) when NIFTY reaches a planned zone, and again at 15:00 and 15:15. Keep the tab open.
- **Copy plan** gives a text version. **Save to pre-market plan** writes PDH/PDL/PDC, supports/resistances and the plan text into that day's journal note, which Add Trade shows the next morning.

**Dashboard → My strategy today** (top of `/`): the strategy at a glance, above the P&L charts.
- NIFTY price, change, market status, and how the session opened (gap up / flat / gap down, gap filled or not). The Touch / 5m close switch is shared with the Scanner and Plan pages.
- **Market open:** the next CE and PE zone with entry, stop, target, R:R, hold %, ₹ risk per lot, and how that side did on days that opened like today. The side history favours is shown first.
- **Market closed / pre-open:** the next session's plan as a table: for each open type, where to buy CE and PE, and which side history favours.
- **The rule, last ~126 sessions:** your entry style next to the other one (R a trade, trades, win %, total R), with a "use it" link if the other did better. The rule's signals for the day are listed below.
- **My trades vs the rule:** your logged trades by "Market open" (net P&L, count, win %) next to the rule's CE/PE record for that open type, plus your touch entries against confirmed entries. Set "Market open" and "Entry trigger" in Add Trade so this fills in. Analytics → breakdown also accepts `openType` and `entryTrigger`.

**Auto-fill from market data** (Add Trade, trade page, Next trade check). Source: Upstox's public candles (NSE feed, no login). Upstox lists the NIFTY option contracts (with lot size and holiday-shifted expiries) and serves 1-minute candles for NIFTY and for each option. Logic: `services/compute/tradeContext.ts` and `riskGate.ts` (tests: `tests/tradeContext.test.ts`). API: `/api/scanner/assist`.
- **Add Trade → "From the market":** set the entry time (and the exit) and it fills these, using the levels as they stood at that minute:
  - the contract (ATM strike if empty, the listed expiry, NSE lot size) and the option premium at the entry and exit minute (1-minute close);
  - NIFTY spot at entry and exit, and the market open type;
  - the zone price was at, the confluence tags, entry trigger (touch, or 5m close = "Rejection wick"), pre-marked level and an A+/A/B/C grade with the reasons;
  - the premium SL/target (from the zone's spot stop/target × the option's delta measured from its own candles), and MFE/MAE;
  - the scanner strategy and setup, and both chart images ("Chart at entry" and "Chart at exit", drawn with zones, trendlines and IN/OUT markers).
  It also says whether the scanner's rule took the same trade. It only fills empty fields (or ones it filled itself) and never overwrites what you typed. Correct the premium to your actual Groww fill.
  Expired contracts drop out of Upstox's list, so log trades before expiry (best the same day).
- **Trade page → "Market at entry":** the same view for a saved trade, plus **Add chart images** if they're missing.
- **Next trade check:** the live scanner setup fills the form (CE/PE, zone, ATM strike, trigger, premium SL/target).
  A **rule gate** (from day-trader-skill's trader-risk + trader-budget) shows PASS / CAREFUL / BLOCK. It checks:
  - the entry window 9:30–15:00, a stop, at a level, min R:R;
  - ₹ loss per lot against your max loss (a stop too far is a BLOCK, not a smaller order);
  - your daily loss limit, trades per day and losses in a row (from Risk Management);
  - an open position, how this side did on days that opened like today, and the zone's hold-rate.
  It also tells you how many lots fit. "Took it: log in Add Trade" carries everything over. PASS means the trade fits your rules, not that it will win.

**Calendar:** each day shows how NIFTY opened (▲ gap up / ▬ flat / ▼ gap down) and the scanner rule's R. The day drawer lists the rule's trades and marks which of yours were rule trades.

**Journal:** **Fill from scanner** in the pre-market plan writes PDH/PDL/PDC, the nearest S/R, VIX, the open type (once open) and a plan per open type. Nothing is saved until you press Save. **Session review** shows any of the last sessions as market vs the rule vs you.

**Trades list:** a Setup column (grade, open type, touch/5m close, tags) and filters for Market open and Entry.

**Strategies:** the scanner rule as a playbook, with its written rules and the 6-month record (touch vs 5m close, CE vs PE by open type). **Add to my strategies** creates it with four setups; Add Trade then tags zone trades with it.

**Chart (scanner):**
- 5m keeps 12 sessions, 15m keeps 20.
- Drag (or Shift + wheel) to scroll; the mouse wheel zooms.
- Empty space on the right shows where the trendlines are heading.
- Drag or scroll on the price axis (or use + / −) to stretch or squeeze the price scale; double-click it for Auto.

**Trades** (`/trades`):
- A list with Opened, **Expiry** (+ days to expiry), **Strike · CE/PE**, **BUY/SELL** and status, quantity, entry → exit, net P&L and R.
- Filters: strike, status, position, CE/PE, expiry, outcome, strategy and date range.
- Edit and delete on each row. Multiple trades on the same day are separate rows.

**Trade page** (`/trades/<id>`):
- **Header:** contract, BUY/SELL, status and tags.
- **Results:** net P&L, R-multiple, average entry → exit, open quantity and unrealized P&L.
- **Plan vs actual:** SL, target, planned risk/reward, planned R:R and actual R.
- **Executions table:** add, edit or delete single fills.
- **Charges breakdown.**
- **Tabs:**
  - **Journal & psychology:** why you entered, market condition, entry confirmation and why you exited; discipline yes/no questions (followed plan, moved SL, exited early, FOMO, revenge, emotionally stable); confidence and fear↔greed 1–10; mistake tags; lessons; rich-text notes.
  - **Screenshots:** drop, browse or paste (Ctrl V). Images are compressed automatically.
  - **Notes.**

**Edit trade** (`/trades/<id>/edit`):
- The same form as Add Trade, prefilled.
- Saving **replaces** the executions and charges with what's on screen, so editing never duplicates anything. The journal and screenshots are kept.

**Trading Journal** (`/journal`): all your journal entries across trades, plus daily notes.

**Watchlist** (`/watchlist`):
- Planned NIFTY contracts: expiry, strike, CE/PE, BUY/SELL, planned entry/SL/target premium and lots.
- "Convert" or "Open in form" turns a plan into a trade.

### Overview

**Dashboard** (`/`):
- Capital and P&L for each period.
- Key stats.
- Charts: equity curve, wins vs losses, daily P&L, monthly P&L, profit vs loss and cumulative return.
- A risk banner and your recent trades.

**How I make & lose** (`/insights`) answers your main question.

- **Headline tiles:** net P&L, total profit, total loss, win rate, and the win rate you need to break even.
- **"What your trades say":** plain sentences, for example:
  - "You win 52%… you need 33% wins to break even."
  - "Your best money comes from 4+ DTE trades…"
  - "You hold losing trades 1.8× longer…"
  - "58 winners were closed before the target, leaving about ₹2,79,170 on the table."
  - "Charges took ₹12,924, 3% of your gross profit."
- **How you make money / How you lose money:** your most profitable and most costly patterns, ranked. They come from position, days to expiry, entry time, exit type, weekday and strategy.
- **Graphs:**
  - **Every closed trade** as a green or red bar.
  - BUY/SELL × CE/PE, how trades ended, entry time (IST), days to expiry, weekday and strategy.
  - Average win vs average loss.
- **Habits:**
  - holding time for winners vs losers;
  - losses that went past your planned risk (and the extra ₹);
  - winners closed before target (₹ left on the table);
  - trades without a stop loss;
  - net P&L for each journal mistake.
- **Period:** use the Today / Week / Month / 30D / 90D / YTD / All / Custom buttons and the account filter at the top.

**Analytics** (`/analytics`):
- Detailed stats: edge, trade size, risk & consistency, and days.
- Month-by-month improvement.
- **Performance breakdown** tabs: Strategy, BUY/SELL × CE/PE, CE vs PE, BUY vs SELL, Days to expiry, Exit, Setup, Time of day and Weekday.
- "Why am I losing money?" (psychology).
- Planned vs actual R:R scatter.

**Calendar** (`/calendar`): month grid of daily P&L. Click a day to see that day's trades.

### Discipline

- **Strategies** (`/strategies`): your strategies and their setups. Link them to trades under Advanced details.
- **Risk Management** (`/risk`):
  - daily/weekly loss limits with live meters;
  - a position-size calculator **in lots**: from premium entry, stop loss and your risk, it gives the maximum lots.

### Data

- **Reports** (`/reports`): daily, weekly, monthly, quarterly, yearly or custom reports, with export to PDF, Excel and CSV.
- **Import Data** (`/import`): CSV import from a broker tradebook.
  - NIFTY symbols such as `NIFTY26D1624500CE` are read automatically, or you can map separate expiry, strike and CE/PE columns.
  - Rows that aren't NIFTY options are rejected with a reason.
  - Re-importing the same file doesn't create duplicates.
- **Settings** (`/settings`):
  - **Backup & restore:** download every record as `darpan-trade-backup-YYYY-MM-DD.json` (screenshots optional), and restore it with a preview first. Restoring is safe to run twice;
  - trading accounts and deposits/withdrawals;
  - preferences: **NIFTY lot size**, the charge template (flat ₹ or % of turnover), default risk % and theme (dark/light).

---

## 3. How the numbers are calculated

| Item | Rule |
|---|---|
| Average entry / exit | **Weighted-average cost**: replaying the fills in time order |
| Quantity | Stored in **units** (lots × lot size); lots are kept for display |
| Gross P&L | Realized: (exit − average entry) × quantity for BUY; reversed for SELL |
| Net P&L | Gross − Σ charges − Σ per-fill fees (each counted once) |
| Status | OPEN while open quantity > 0, CLOSED when it reaches 0, CANCELLED if ticked |
| Planned risk / reward | \|avg entry − SL\| × entry quantity / \|target − avg entry\| × entry quantity (unless overridden) |
| R-multiple | Net P&L ÷ planned risk (closed trades) |
| Win / loss / breakeven | \|net\| ≤ ₹0.005 counts as breakeven |
| Trade day | **IST**. Closed trades count on the exit date, open trades on the entry date |
| Days to expiry | Calendar days from the entry date (IST) to expiry; 0 = expiry day |
| Break-even win rate | 1 ÷ (1 + average win ÷ average loss) |

Money and prices are kept as **strings** and calculated with scaled integers, so there are no floating-point rounding errors. The formulas are in `utils/finance.ts` and covered by tests.

---

## 4. Architecture

```
Browser (Vue 3 SPA)                       Nuxt server (Nitro)                  FarEye Setu (staging)            PostgreSQL
pages/components ─► services/local/* ─► POST /api/journal ─► adds config ─► setu/public/<org>/blueyonder/v1/get-data  ─► tj_records
  (all analytics computed here)          server/api/journal.post.ts         setu/public/<org>/blueyonder/v1/save-data
```

- **Stack:**
  - Nuxt 3 (client-side SPA), Vue 3 `<script setup>` with TypeScript, Pinia, Tailwind CSS (design tokens), ECharts (vue-echarts) and Vitest;
  - Fira Sans and Fira Code fonts; tiptap (rich text); xlsx, papaparse and jsPDF (exports).
- **Design:** follows the `ui-ux-pro-max` design system ("Ledger"), saved in `design-system/ledger/MASTER.md`.
  - Dark and light themes, visible keyboard focus, reduced-motion support, 44 px touch targets.
  - Gains in green and losses in red.
- **Records** are cached in `services/repo.ts` (Pinia) and fetched once per type. Writes go to Setu first, and the cache updates only after Setu accepts them.
- **Derived data is never stored.** `services/derive.ts` turns a stored trade (inputs only) into the view with all totals.
- **Security:** the gateway URL, org id and token are server-side env variables, never in frontend code. The browser only talks to `/api/journal`.

### Main folders

| Path | Contents |
|---|---|
| `pages/` | One file per screen (section 2) |
| `components/trade/` | Form, ExecutionModal, JournalPanel, Attachments, RichText, StatusBadge |
| `components/{analytics,dashboard,calendar,journal,risk,report,settings,strategy,watchlist,import}/` | Page parts |
| `components/ui/` | Chart, DataTable, Modal, StatTile, Pnl, EmptyState, Icon |
| `services/local/` | Handlers for every page action (trades, analytics, planning, data) |
| `services/compute/` | Pure calculations: `analytics.ts`, `insights.ts` |
| `services/derive.ts` | Stored trade → computed trade |
| `utils/finance.ts`, `utils/nifty.ts` | P&L maths; NIFTY contract helpers (labels, DTE, symbol parsing, strike check) |
| `shared/records.ts` | Record types, actions and the **Setu service paths** |
| `server/utils/setu.ts`, `server/api/journal.post.ts`, `server/config/env.ts`, `server/plugins/ipv4-dns.ts` | Setu calls, the API route, the FarEye environment map, the IPv4 DNS fix |
| `dev/stub/` | Local stand-in Setu and sample data |
| `dev/check-setu.mjs` | Real-Setu verification script |
| `docs/` | `SETU_API.md`, `ARCHITECTURE.md`, `PROGRESS.md`, `api/*.md`, `setu/*` |
| `tests/` | finance, nifty, analytics, insights |

---

## 5. Setu services (connector `blueyonder`)

| Service | Method | URL |
|---|---|---|
| **get-data** | POST (`?type=` in the URL, also in the body) | `https://api-staging.fareyeconnect.com/setu/public/<orgId>/blueyonder/v1/get-data?type=trade` |
| **save-data** | POST (JSON body) | `https://api-staging.fareyeconnect.com/setu/public/<orgId>/blueyonder/v1/save-data` |

### Requests

| Purpose | Body |
|---|---|
| Read all of a type | get-data `?type=trade` → array of records |
| Read one record | get-data `?type=file&id=<id>` → `[record]` |
| Create or edit | `{ "action": "save", "type": "trade", "data": { …whole record… } }` → the saved record |
| Bulk (CSV import) | `{ "action": "saveMany", "type": "trade", "data": [ … ] }` → array |
| Delete | `{ "action": "delete", "type": "trade", "id": "…" }` → `{ "id": "…", "deleted": true }` |
| Error | HTTP 400/404/500 with `{ "error": { "code": "…", "message": "…" } }` |

**Record types:** `trade`, `file`, `strategy`, `setup`, `watchlist`, `watchlistItem`, `account`, `accountTxn`, `dailyNote`, `risk`, `settings`, `importJob`.

### Rules
- **Save replaces the whole record:** upsert by (type, id), with no merging of arrays. This is why edits never duplicate executions or charges.
- **Delete is soft:** it sets `deleted_at`. get-data returns only live rows.
- **saveMany is one SQL statement:** Setu has no transactions across calls.
- **Errors:** set `status` and `res`; don't throw.

### Example trade record (exactly what is stored)
```json
{
  "id": "5f0c2a1e-…", "accountId": "acc-main",
  "underlying": "NIFTY", "expiry": "2026-12-16", "strike": "24500", "optionType": "CE",
  "symbol": "NIFTY 2026-12-16 24500 CE", "direction": "BUY", "lotSize": "75",
  "stopLoss": "95.00", "target": "180.00", "plannedRisk": null, "plannedReward": null,
  "currentMarketPrice": null, "strategyId": null, "setupId": null,
  "notes": "Breakout above 24450", "tags": ["expiry-day"], "cancelled": false, "exitType": "TARGET",
  "executions": [
    { "id": "e1", "side": "ENTRY", "executedAt": "2026-12-16T04:00:00.000Z", "price": "120.50", "quantity": "150", "lots": "2", "fees": "0", "note": null },
    { "id": "e2", "side": "EXIT",  "executedAt": "2026-12-16T04:40:00.000Z", "price": "150.00", "quantity": "75",  "lots": "1", "fees": "0", "note": null },
    { "id": "e3", "side": "EXIT",  "executedAt": "2026-12-16T05:25:00.000Z", "price": "171.25", "quantity": "75",  "lots": "1", "fees": "0", "note": null }
  ],
  "charges": [ { "id": "c1", "kind": "BROKERAGE", "amount": "60.00" }, { "id": "c2", "kind": "STT", "amount": "12.10" } ],
  "journal": null,
  "attachments": [ { "id": "a1", "kind": "ENTRY_CHART", "fileName": "entry.jpg", "contentType": "image/jpeg", "sizeBytes": 63000, "fileId": "f1", "caption": null, "createdAt": "…" } ],
  "createdAt": "2026-12-16T06:00:00.000Z", "updatedAt": "2026-12-16T06:00:00.000Z"
}
```

Field notes:
- **Times** are UTC (09:30 IST = `04:00Z`).
- **Prices and amounts** are strings.
- **`exitType`** is `TARGET`, `STOP_LOSS`, `TRAILING_SL`, `EARLY`, `TIME` or `null`.

A screenshot is its own record: `type: "file"` with `{ id, tradeId, fileName, contentType, sizeBytes, dataUrl }`.

---

## 6. Database

One table holds every record type (`docs/setu/schema.sql`):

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

The reference Setu scripts are `docs/setu/get-data.js` and `docs/setu/save-data.js`.

**Chart at entry / exit** (`start_trade_image`, `end_trade_image`) are real columns, not JSON keys, so the trade list stays small. They hold a data URL (`data:image/jpeg;base64,…`, shrunk in the browser to ≤1600px, usually 100–400 KB). The app sends a key only when you change that image (`null` = removed). get-data returns them only when one trade is fetched by id.

---

## 7. What was built, in order (history)

1. **Foundation:** Nuxt 3 project, design system, layout (sidebar, top bar, filters), and every module page (dashboard, trades, journal, calendar, analytics, strategies, watchlist, risk, reports, import, settings).
2. **Scope decisions you made:**
   - UI only; you build Setu yourself.
   - Call Setu the int-client-ui way: `gatewayUrl + setu/<connector>/v1/<service>`.
   - **No login.**
   - **Only one Setu API for data**; all analytics in the browser.
   - Design follows `ui-ux-pro-max`.
3. **Core trade workflow (priority):** Add → Save → List → Edit → Delete, with multiple entries and exits, partial exits, charges, SL/target, notes and journal.
   - Verified that save + fetch returns every execution, charge and the journal, and that editing never duplicates.
4. **Two services:** connector `blueyonder` with `get-data` and `save-data`. A dev stub and `check-setu.mjs` were added.
5. **NIFTY-options-only redesign:**
   - Removed instrument, exchange, segment, asset type and the other selectors.
   - Kept expiry / strike / CE-PE / BUY-SELL; lot size is configurable.
   - Everything else was rebuilt around NIFTY options: list, detail, analytics (CE/PE, BUY/SELL, DTE), import (NIFTY symbol parsing), watchlist, risk calculator in lots, and NIFTY sample data.
6. **Real Setu connection** (public paths):
   - The org id became a server setting; get-data switched to POST.
   - The app accepts records returned as JSON strings.
   - IPv4 DNS fix for this network.
   - **`check-setu.mjs` passed every check against real staging Setu.**
7. **"How I make & lose" page** and the "How did it end?" field.
8. **Screenshots in Postgres:**
   - Images are compressed in the browser and saved as `file` records, fetched one by one.
   - This replaces `fu.uploadBase64`, whose links expire.

9. **Upgrade Phase 1:** backup & restore, day-first expiry import + "Assume monthly expiry", watchlist lots, auto weekly expiry.
10. **Upgrade Phase 2:**
    - **Chart context & setup** on every trade: grade, 200 EMA, confluences, trigger, pre-marked level, open type, timeframe, spot entry/exit, MFE/MAE.
    - Badges are derived automatically: moneyness, EMA alignment, confluence count, spot points, capture %.
    - **Pre-market plan** on the Trading Journal page. It shows on Add Trade and prefills the open type.
    - New trade list filters.
    - **12 colour themes**, each with its own font and chart style; 10 fonts and 7 chart styles can also be picked separately (Settings → Preferences).

### 7.1 Verified (14 Dec 2026)

| Check | Result |
|---|---|
| TypeScript check | 0 errors |
| Unit tests | 119 / 119 pass (after Phase 2) |
| Production build | OK |
| Browser test of the full trade workflow (stub): add, save, raw data check, journal, two trades on the same day, list, edit, unchanged re-save, delete | **31 / 31 pass** |
| `check-setu.mjs` vs the **real staging Setu**: save / read / edit without duplicates / delete | **All pass** (before the screenshot step was added) |
| Phase 2 browser test (stub): pre-market plan, banner + open prefill, chart context saved as strings, badges, edit prefill, filters, themes | **23 / 23 pass** |
| Screenshot upload → reload → image shown (stub) | Pass (81 KB image stored as 62 KB) |

### 7.2 Known limitations

- ~~Watchlist prefill without lots~~: fixed in Upgrade Phase 1.
- **Monthly expiries in CSV import:** map an Expiry column (YYYY-MM-DD or DD-MM-YYYY), or turn on "Assume monthly expiry" (the month's last expiry day, flagged for checking).
- **Old imports:** trades imported before the NIFTY redesign aren't recognised as duplicates if you import them again.

### 7.3 Your Setu scripts: current state

| Item | State |
|---|---|
| Trades | `save-data` and `get-data` work for trades (tested) |
| Records returned as JSON strings | The app handles it. Cleaner fix: `res = rows.map(r => JSON.parse(r.data))` |

### 7.4 To do on your side

0. **Chart images + AI (Dec 2026):** copy the new `docs/setu/get-data.js` and `docs/setu/save-data.js` into Setu. If your two columns aren't TEXT, run the `ALTER TABLE` at the end of `docs/setu/schema.sql` (it is safe to run again). Until the scripts are updated, the images end up inside the JSON and trade lists get heavy.

1. **get-data:** add `'file'` to `TYPES` and support the optional `id` filter. Copy `docs/setu/get-data.js`.
2. **save-data:** add `'file'` to `TYPES`. Copy `docs/setu/save-data.js`.
3. Run `node dev/check-setu.mjs`. It should print `ALL CHECKS PASSED`, including step 5 (screenshots).
4. Optional: delete the old test record `test-trade-id-101` from your table.

---

## 8. Everyday use

1. After the market closes, open **Add Trade** and enter:
   - the contract: expiry, strike, CE/PE and BUY/SELL;
   - your entries and exits (in lots);
   - charges from the contract note;
   - SL and target;
   - "How did it end?";
   - notes.
2. Open the trade and fill in **Journal & psychology**. Add screenshots if you have them.
3. Look at **How I make & lose** weekly or monthly. Do more of what's in "How you make money", and fix what's in "How you lose money".
4. Use the **Dashboard**, **Calendar** and **Reports** for the overall picture and for exports.
