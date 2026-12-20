# Progress

## Scope (decided 2026-12-13/14)
- **This repo is the UI only** (Nuxt 3). The user builds the Setu service and the PostgreSQL side.
- **Single-user, no login.** The Nuxt server sends one Bearer token (`NUXT_SETU_TOKEN`).
- **One Setu connector `blueyonder` with two services:** `get-data` (GET) and `save-data` (POST) (`docs/SETU_API.md`). Everything else is computed in the browser.
- **Priority (2026-12-14): the daily trade workflow** (Add → Save → List → Edit → Delete) against the real Setu. Other modules are kept but are secondary.
- **int-client-ui call pattern and environments** (`server/config/env.ts`).
- **ui-ux-pro-max design system** (`design-system/ledger/MASTER.md`).

## Status
| Step | Status |
|---|---|
| Repo inspection (Setu runtime, int-ui-2, int-client-ui) | ✅ |
| Foundation: shell, theme, finance utils + tests | ✅ |
| Auth removed | ✅ |
| All module screens (first pass, per-endpoint design) | ✅ superseded by the single-API port |
| Single-API core: protocol, proxy, record store, trade derivation, dev stub + seed | ✅ |
| Design system applied to tokens, fonts and global a11y rules | ✅ |
| Port: Trades / Analytics+Reports / Planning / Data to local handlers + per-page design pass | 🔨 in progress |
| Integration pass, typecheck, build, tests, visual QA | ⏳ |

## Known limitations
1. Screens are verified against `dev/stub/` (same protocol as the real service), not real Setu yet.
2. Setu facts for the backend (ARCHITECTURE §2): `$1` placeholders, no multi-call transactions (`saveMany` must be one statement), `_response` isn't a global, `fd.execute` takes a connection id, and errors must set `status` rather than throw.
4. All records of a type are loaded into the browser. That's fine for a personal journal (thousands of trades), but not built for millions.
3. The single shared token means anyone who can reach the Nuxt server can use the app. Run it locally or behind your own network or basic auth.

## 2026-12-14: NIFTY-options-only redesign
- Scope is NIFTY index options only. Contract = expiry + strike (50-pt steps) + CE/PE; position = BUY/SELL. Lot size is per trade, prefilled from Settings `niftyLotSize`, else the last trade. Never hardcoded.
- Setu connector `blueyonder`: `GET setu/blueyonder/v1/get-data?type=` and `POST setu/blueyonder/v1/save-data`. Copy-ready table and scripts are in `docs/setu/` (`schema.sql`, `get-data.js`, `save-data.js`).
- Removed: instrument/exchange/segment/asset/product fields, symbol search, instrument.list, the "stop from risk" calculator.
- Analytics breakdowns: BUY/SELL × CE/PE, CE vs PE, BUY vs SELL, days to expiry, strategy, setup, hour, weekday.
- Import: broker symbol (parseNiftySymbol) or expiry/strike/CE-PE columns; non-NIFTY rows are rejected with a reason.
- First trade auto-creates a default "Main" account.
- Verified on the local stand-in: typecheck clean, vitest 60/60, build OK.
  - Browser E2E (/tmp/tj-e2e/flow.mjs): 31/31 checks pass. Covers add, save, raw get-data check, journal, 2 trades on the same day, list, edit without duplicates, unchanged re-save, delete.
  - check-setu.mjs passes against the stand-in.
- 2026-12-14: real staging Setu (public paths, org id in NUXT_SETU_ORG_ID) passes check-setu.mjs. get-data is POST ?type=. Records come back as JSON strings, which the app accepts. This machine needs NUXT_SETU_IPV4=true (slow IPv6 DNS).
- Known gap: the watchlist → Add Trade prefill doesn't carry lots.

## 2026-12-14: "How I make & lose" + screenshots in Postgres
- New page /insights (services/compute/insights.ts, tests/insights.test.ts). It shows:
  - plain-language findings and the groups where you make and lose money;
  - a chart of every closed trade, plus charts by position, exit type, entry hour, DTE, weekday and strategy;
  - holding time, losses past plan, winners closed before target, and the cost of journal mistakes.
- Trade form: optional "How did it end?" (exitType: TARGET | STOP_LOSS | TRAILING_SL | EARLY | TIME), stored on the trade.
- Screenshots: the browser compresses images (JPEG ≤ 1600 px). Each file is saved as its own `file` record via save-data; the trade keeps `attachments[].fileId`; get-data `?type=file&id=` fetches one file.
  - The old `upload` action (fu.uploadBase64 returns an expiring pre-signed URL) is no longer used.
  - **The user's Setu scripts need 'file' added to TYPES, plus the id filter in get-data** (docs/setu/*.js).
- Verified on the stub: vitest 65/65, E2E 31/31, upload → reload → image shown, check-setu (incl. the file step) passes.

## 2026-12-14: Upgrade Phase 1 (backup/restore + fixes). Awaiting approval for Phase 2
- **Backup & restore** (Settings → Backup & restore):
  - Export downloads `darpan-trade-backup-YYYY-MM-DD.json` with every record type; screenshots are optional.
  - Restore validates the file, previews counts per type, and upserts via saveMany in size-limited batches, keeping timestamps. It's idempotent.
- **Watchlist "Open in form"** now passes `lots`; the first entry row is prefilled.
- **Import:**
  - Expiry columns accept day-first Indian formats (16-12-2026, 16/12/26, 16-Dec-2026).
  - Monthly symbols without a day are rejected with a clear message by default. An opt-in "Assume monthly expiry" toggle resolves them to the month's last expiry weekday and flags each row.
- **Verified on the stub:**
  - typecheck 0 errors; tests 81/81 (5 files: +10 backup, +6 nifty); build OK; trade-workflow E2E 31/31.
  - Backup → restore into an empty DB: 170/170 records identical; a second restore left 170 (no duplicates).
  - Monthly import with the toggle off/on; watchlist lots prefill (3 lots).
- **Not yet run against real Setu:** restore uses `saveMany`, which `check-setu.mjs` doesn't exercise.
- **Auto expiry for intraday** (same day, user request):
  - New trades default to the nearest weekly expiry on/after the first entry's IST date (`weeklyExpiry`: Tue from Sep 2025, Thu before), and follow the entry date until you pick one.
  - Chips: This week / Next week / Month end, plus a date field for holiday-shifted expiries. A DTE hint is shown.
  - Edits keep the saved expiry. Tests 86/86, E2E 32/32 (new check: a trade saved without touching expiry gets Tue 15 Dec for a Fri 11 Dec entry).
## 2026-12-14: Upgrade Phase 2 (price-action confluence + pre-market plan + themes). Awaiting approval for Phase 3
- **Trade "Chart context & setup"** (Add/Edit, all optional):
  - Setup grade, NIFTY vs 200 EMA, confluences (12 presets + custom tags), entry trigger, "at a pre-marked level?", market open, chart timeframe.
  - Spot at entry/exit and MFE/MAE premiums.
  - Live badges show moneyness (±pts), 200 EMA alignment, confluence count and spot points captured.
- **Pre-market battle plan** (Trading Journal page):
  - PDC/PDH/PDL, S1–S6/R1–R6, 200 EMA bias, open type, VIX, no-trade zones and plan notes, plus "Copy last plan's levels".
  - Stored as `dailyNote.preMarket`.
  - Add Trade shows the plan as a banner for the entry day and prefills market open from it.
- **Trade detail:** a badges row (grade, moneyness, EMA alignment, confluences) and a context card (spot entry → exit, spot pts, trigger, timeframe, open type, level, MFE/MAE + capture %, chips).
- **Trade list filters:** Grade, Confluence, 200 EMA alignment and Moneyness (kept in the URL).
- **Themes:** 12 palettes from the ui-ux-pro-max colours DB (`utils/themes.ts`). Dark: Ledger Dark (default), Navy Pro, Midnight Gold, Terminal, OLED Black, Violet Night, Ember. Light: Ledger Light, Banking, Analytics Blue, Slate Minimal, Paper Journal.
  - Every text colour is ≥ 4.5:1 on cards; this is unit-tested.
  - The Settings → Preferences picker uses swatches, and the sun/moon button flips to the last theme of the other mode.
  - Charts follow the theme. A head script prevents a flash on load.
  - Old `'dark'`/`'light'` values map to the Ledger themes.
- **No Setu / schema changes; no derived fields stored.** Unknown or old enum values read as null.
- **Verified on the stub:**
  - typecheck 0 errors; tests **119/119** (8 files: +25 priceAction, +3 preMarket, +5 themes); build OK.
  - Regression E2E 32/32; Phase 2 E2E **23/23**: plan saved, banner, open prefill, live badges, raw record (strings, no derived), detail badges, edit prefill + partial change, list filters, theme pick/save/reload/toggle.
- **Not yet run against real Setu.** No new types are needed. Your current scripts store the new fields as-is because the record is the whole JSON document.
- **Review feedback (same day):**
  - You enter as soon as price touches S/R, without waiting for a breakout or confirmation candle. Added entry trigger `LEVEL_TOUCH` ("Touch of S/R (no wait)") as the first option.
  - New trades now start with your last trade's trigger, with the hint "Same as your last trade", so logging is one tap less. Verified in the browser: saved as `LEVEL_TOUCH`, shown on detail, preselected on the next trade.
- **Chart styles** (user request):
  - Choosing a theme now also changes how charts are drawn: curves, fills, bar shape, grid, markers, tooltip shape, animation.
  - There are 7 styles from ui-ux-pro-max `styles.csv`: Ledger (Financial Dashboard #36), Swiss minimal (#1), HUD / terminal (#51, #41), Soft UI (#19), Ink on paper (#56), Flat (#12), Data-dense (#28).
  - Each theme has a default; Settings → Preferences → Chart style can override it, with a live preview.
  - Implemented once in `utils/chartStyles.ts` → `applyChartStyle()`, which `components/ui/Chart.vue` applies to every chart.
  - Colours are never changed, reference lines are left alone, and bars are rounded only at the value end.
  - Tests: 126/126 (+7 chartStyles). Checked on the dev server with Terminal, Navy Pro and Paper Journal.
- **Fonts** (user request, "style for the letters"):
  - 10 font sets from ui-ux-pro-max `typography.csv`, each with a text, heading and numbers font: Fira (#42, default), Inter (#60), IBM Plex (#31), Plus Jakarta (#13), Space Grotesk (#3/#70), Outfit (#11), Lexend (#16), Atkinson (#48), Terminal mono (#62), HUD mono (#51).
  - Each theme has a default font; Settings → Preferences → Font overrides it. Each option shows a sample of trade text and ₹ numbers.
  - Self-hosted via @fontsource (`assets/css/fonts.css`); the browser downloads only the font in use. Applied as `--font-sans/--font-heading/--font-mono` (Tailwind `font-sans`/`font-mono` read them). The head script applies it before load, so the default font doesn't flash first.
  - Numbers always use tabular figures. Atkinson uses JetBrains Mono for numbers because its own mono has a slashed zero that looked crossed out.
  - Tests: 129/129 (+3 fonts: every theme has a font, and every font is imported and installed).

## 2026-12-14: AI coach + chart images (user request, outside the Phase 3 list). Awaiting review
- **AI (Claude Opus 5.5)** reads exact stats the app computes (`services/compute/aiContext.ts`). It never forecasts price and only describes what is visible in a screenshot.
  - **Coach** (How I make & lose): keep doing / stop doing / patterns / rules to add / next focus. Saved on `dailyNote.aiCoach`.
  - **Trade review** (trade detail): RIGHT / MIXED / WRONG, a pass/fail check per rule, a chart reading, the biggest mistake and the lesson. Reads the plan for that day, your rules, similar past setups (excluding this trade) and up to 3 images: chart at entry, chart at exit, then attachments. Saved on `trade.aiReview`.
  - **Next trade check** (`/next-trade`): FITS / RISKY / DOES_NOT_FIT for a trade you are about to take. An instant history panel works without AI. Saved on `dailyNote.aiNext[]` (last 10).
  - The server route is `POST /api/ai`, and the key stays server-side. Providers:
    - `NUXT_AI_PROVIDER=openrouter`: uses the shell's OpenRouter key (`ANTHROPIC_API_KEY` with `ANTHROPIC_BASE_URL=openrouter.ai`) or `NUXT_AI_API_KEY`; model `anthropic/claude-opus-5.5`. If OpenRouter rejects the enforced JSON schema, the app retries with the schema in the prompt, then without thinking. Replies are parsed leniently and normalised to the expected shape.
    - Anthropic (default): `NUXT_ANTHROPIC_API_KEY`; structured output plus server-side fallbacks (beta).
    - The shell's `ANTHROPIC_BASE_URL` is never inherited.
- **Chart at entry / exit:** the `start_trade_image` / `end_trade_image` columns (added by you).
  - The pickers are on Add/Edit Trade and on the trade detail, where a change saves at once. Upload, drop or paste; images are shrunk to JPEG ≤1600px.
  - Only changed slots are sent (null = remove). Lists never carry images.
  - Backup with "Include screenshots" fetches them per trade; restore writes them back through saveMany.
  - New Setu scripts and an idempotent `ALTER TABLE` are in `docs/setu/`.
- **Verified:**
  - typecheck 0 errors; tests **135/135**; build OK.
  - Mock-Claude E2E: **13/13** (Anthropic mode) and 12/13 in OpenRouter mode. The one difference is expected: no enforced schema after the fallback, and the fenced JSON was still parsed.
  - **One real OpenRouter call** (made-up context, about ₹2) returned a correct RISKY verdict citing the 2 losses today, the max trades and the remaining daily loss.
  - Image E2E on the stub: **10/10**. Columns written, JSON clean, kept on untouched edit, remove clears one slot, list has no images, AI gets chart at entry first.
  - The Setu SQL was run on PostgreSQL 17 (throwaway container): strip, keep, clear and saveMany behave as intended, and the schema is safe to rerun.
- **Not yet run against real Setu.** Copy the two scripts first (darpan-trade.md §7.4).

- **Follow-up (same day): your S3 save-data.**
  - Read back from staging: the trade by id and the list both return `start_trade_image` as a public S3 https link (image/png, no CORS).
  - The app now:
    - shows links as well as data URLs;
    - keeps links in the cached trade, so later saves re-send them;
    - keeps PNG as PNG (JPEG only above ~1.5 MB);
    - lets the server download https images for the AI (hosts in `NUXT_AI_IMAGE_HOSTS`, default amazonaws.com; no redirects; ≤5 MB; checks the image bytes) and tells Claude when an image couldn't be loaded.
  - The stub now emulates this (data URL in → link out).
  - Verified: image E2E 11/11; real S3 PNG downloaded and sent (mock Claude); tests 135/135; build OK.
  - Open questions: your test used `end_image_trade`, the app uses `end_trade_image`. Does save-data keep a re-sent https link, and does `null` clear it?
