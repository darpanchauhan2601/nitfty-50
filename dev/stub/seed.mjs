/**
 * DEV-ONLY: fills the stub (or any journal API) with realistic sample records through the same single-API protocol.
 *   node dev/stub/seed.mjs [baseUrl=http://localhost:4010/]
 * Core data is here (accounts, capital, strategies, setups, ~100 NIFTY option trades with journals, several per day).
 * Extra modules in dev/stub/seed.d/*.mjs (default export async ({ post, ctx }) => void) add watchlists, notes and so on.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

const base = (process.argv[2] ?? 'http://localhost:4010/').replace(/\/?$/, '/')
const servicePath = /save: \{ method: 'POST', path: '([^']+)'/.exec(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../shared/records.ts'), 'utf8'))[1]
const url = `${base}${servicePath}`
export async function post(body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}
let seed = 7
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }
const pick = a => a[Math.floor(rnd() * a.length)]
const r2 = n => (Math.round(n * 100) / 100).toFixed(2)
const now = new Date().toISOString()
const stamp = o => ({ createdAt: now, updatedAt: now, ...o })

const ACCOUNTS = [
  { id: 'acc-zerodha', name: 'Zerodha · Main', broker: 'Zerodha', currency: 'INR', openingBalance: '500000.00', isDefault: true, createdAt: '2026-01-02T03:30:00Z' },
  { id: 'acc-upstox', name: 'Upstox · Options', broker: 'Upstox', currency: 'INR', openingBalance: '200000.00', isDefault: false, createdAt: '2026-03-10T03:30:00Z' },
]
const TXNS = [
  { id: randomUUID(), accountId: 'acc-zerodha', type: 'DEPOSIT', amount: '100000.00', occurredAt: '2026-08-01T04:30:00Z', note: 'Bonus top-up' },
  { id: randomUUID(), accountId: 'acc-upstox', type: 'DEPOSIT', amount: '50000.00', occurredAt: '2026-10-05T04:30:00Z', note: null },
  { id: randomUUID(), accountId: 'acc-zerodha', type: 'WITHDRAWAL', amount: '40000.00', occurredAt: '2026-11-20T04:30:00Z', note: 'Profit withdrawal' },
]
const STRATEGIES = [
  { id: 'st-orb', name: 'Opening Range Breakout', description: 'Buy CE/PE on the break of the first 15-min NIFTY range.', entryRules: 'NIFTY 5-min close outside the range on rising volume.', exitRules: 'Trail below 5-min swing lows of the premium.', stopLossRules: '30% of premium or back inside the range.', targetRules: '1.6× premium, trail the rest.', marketConditions: 'Trending, gap days.', isActive: true },
  { id: 'st-vwap', name: 'VWAP Pullback', description: 'Buy the first pullback to VWAP in a trend, ATM strike.', entryRules: 'Rejection candle at VWAP.', exitRules: 'Prior high.', stopLossRules: 'Below VWAP by 15 points.', targetRules: '1.5–2R.', marketConditions: 'Trend days.', isActive: true },
  { id: 'st-expiry', name: 'Expiry-day Momentum', description: '0 DTE momentum on expiry Tuesday.', entryRules: 'Break of day high/low after 11:00.', exitRules: 'Exit by 15:00.', stopLossRules: '40% of premium.', targetRules: '2×.', marketConditions: 'Expiry day.', isActive: true },
  { id: 'st-short', name: 'Option Selling', description: 'Sell OTM premium on range days.', entryRules: 'IV high, range-bound.', exitRules: '50% decay.', stopLossRules: '1.5× premium.', targetRules: '50–70% decay.', marketConditions: 'Range, low VIX.', isActive: true },
].map(stamp)
const SETUPS = [
  { id: 'su-orb15', name: '15-min ORB', strategyId: 'st-orb', description: null, isActive: true },
  { id: 'su-orb5', name: '5-min ORB', strategyId: 'st-orb', description: null, isActive: true },
  { id: 'su-vwap-rej', name: 'VWAP rejection', strategyId: 'st-vwap', description: null, isActive: true },
  { id: 'su-dayhigh', name: 'Day-high break', strategyId: 'st-expiry', description: null, isActive: true },
  { id: 'su-otm-sell', name: 'OTM strangle leg', strategyId: 'st-short', description: null, isActive: true },
].map(stamp)
const MISTAKES = ['FOMO', 'REVENGE', 'OVERTRADING', 'EARLY_EXIT', 'LATE_ENTRY', 'SL_VIOLATION', 'OVERCONFIDENCE', 'FEAR', 'GREED']
const LOT = 75 // sample data only; the app takes lot size from Settings / each trade

/* NIFTY helpers (mirror utils/nifty.ts) */
const ymd = d => d.toISOString().slice(0, 10)
export const contractKey = (expiry, strike, optionType) => `NIFTY ${expiry} ${Number(strike)} ${optionType}`
/** Weekly NIFTY expiry: the Tuesday on or after the IST trade date (exchange holidays ignored in sample data). */
const nextTuesday = (day, weeks = 0) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + ((2 - d.getUTCDay() + 7) % 7) + weeks * 7); return ymd(d) }
const istDay = ms => ymd(new Date(ms + 330 * 60000))
/** IST wall time → UTC ISO. */
const ist = (day, h, m) => new Date(Date.parse(`${day}T00:00:00Z`) + ((h * 60 + m) - 330) * 60000).toISOString()

function tradingDays(n) {
  const out = []
  for (let d = Date.now(); out.length < n; d -= 86400000) {
    const day = istDay(d), dow = new Date(`${day}T00:00:00Z`).getUTCDay()
    if (dow !== 0 && dow !== 6) out.push(day)
  }
  return out // newest first
}

function makeTrades() {
  const out = []
  let spot = 24600
  const days = tradingDays(48).reverse() // oldest first, so the spot walk is chronological
  days.forEach((day, di) => {
    spot = Math.min(26000, Math.max(23500, spot + (rnd() - 0.48) * 180))
    const perDay = 1 + Math.floor(rnd() * 4) // 1–4 trades a day
    let minute = 9 * 60 + 20
    for (let k = 0; k < perDay; k++) {
      minute += 15 + Math.floor(rnd() * 70)
      if (minute > 14 * 60 + 30) break
      const optionType = rnd() > 0.5 ? 'CE' : 'PE'
      const st = pick(STRATEGIES), sus = SETUPS.filter(s => s.strategyId === st.id)
      const dir = st.id === 'st-short' ? 'SELL' : rnd() > 0.85 ? 'SELL' : 'BUY'
      const expiry = nextTuesday(day, st.id === 'st-short' && rnd() > 0.5 ? 1 : 0)
      const dte = Math.round((Date.parse(expiry) - Date.parse(day)) / 86400000)
      const atm = Math.round(spot / 50) * 50
      const otmSteps = dir === 'SELL' ? 3 + Math.floor(rnd() * 4) : Math.floor(rnd() * 3) - 1
      const strike = optionType === 'CE' ? atm + otmSteps * 50 : atm - otmSteps * 50
      const otm = optionType === 'CE' ? strike - spot : spot - strike
      const entry = Math.max(6, (35 + dte * 22) * Math.exp(-Math.max(0, otm) / 220) + Math.max(0, -otm))
      const sl = dir === 'BUY' ? entry * 0.7 : entry * 1.5
      const tg = dir === 'BUY' ? entry * 1.6 : entry * 0.4
      const win = rnd() < 0.5
      const exit = dir === 'BUY'
        ? (win ? entry * (1.1 + rnd() * 0.7) : entry * (0.62 + rnd() * 0.33))
        : (win ? entry * (0.3 + rnd() * 0.55) : entry * (1.1 + rnd() * 0.5))
      const lots = 1 + Math.floor(rnd() * 4)
      const isOpen = di === days.length - 1 && k < 2
      const executions = []
      let t = minute
      const ex = (side, price, l) => { executions.push({ id: randomUUID(), side, executedAt: ist(day, Math.floor(t / 60), t % 60), price: r2(price), quantity: String(l * LOT), lots: String(l), fees: '0', note: null }) }
      // 1–2 entries (averaging), then 1–3 exits that add up to the entered lots.
      if (lots >= 2 && rnd() > 0.7) { const a = Math.floor(lots / 2); ex('ENTRY', entry, a); t += 6; ex('ENTRY', entry * (dir === 'BUY' ? 0.95 : 1.05), lots - a) } else ex('ENTRY', entry, lots)
      if (!isOpen || k === 1) {
        const parts = Math.min(lots, 1 + Math.floor(rnd() * 3))
        let left = lots
        for (let p = 0; p < parts; p++) {
          const l = p === parts - 1 ? left : Math.max(1, Math.floor(left / (parts - p)))
          if (isOpen && p === parts - 1 && lots > 1) break // leave the last part open
          t += 8 + Math.floor(rnd() * 40)
          ex('EXIT', entry + (exit - entry) * ((p + 1) / parts), l)
          left -= l
        }
      }
      const buyTurnover = executions.filter(e => (e.side === 'ENTRY') === (dir === 'BUY')).reduce((s, e) => s + Number(e.price) * Number(e.quantity), 0)
      const sellTurnover = executions.filter(e => (e.side === 'ENTRY') !== (dir === 'BUY')).reduce((s, e) => s + Number(e.price) * Number(e.quantity), 0)
      const turnover = buyTurnover + sellTurnover
      const brk = executions.length * 20, exch = turnover * 0.0003503, sebi = turnover * 0.000001
      const loss = dir === 'BUY' ? exit < entry : exit > entry
      const mistakes = loss ? MISTAKES.filter(() => rnd() > 0.82) : rnd() > 0.85 ? ['EARLY_EXIT'] : []
      const opened = executions[0].executedAt
      out.push({
        id: randomUUID(), accountId: rnd() > 0.25 ? 'acc-zerodha' : 'acc-upstox',
        underlying: 'NIFTY', expiry, strike: String(strike), optionType, symbol: contractKey(expiry, strike, optionType),
        direction: dir, strategyId: st.id, setupId: sus.length ? pick(sus).id : null, lotSize: String(LOT),
        stopLoss: r2(sl), target: r2(tg), plannedRisk: null, plannedReward: null,
        currentMarketPrice: isOpen ? r2(entry * (1 + (rnd() - 0.4) * 0.2)) : null,
        notes: rnd() > 0.6 ? `NIFTY at ${Math.round(spot)}; took the ${strike} ${optionType} at the retest.` : null,
        tags: dte === 0 ? ['expiry-day'] : rnd() > 0.85 ? ['gap-up'] : [], cancelled: false,
        exitType: isOpen ? null : rnd() > 0.85 ? null : loss ? (rnd() > 0.45 ? 'STOP_LOSS' : rnd() > 0.5 ? 'EARLY' : 'TIME') : (rnd() > 0.5 ? 'TARGET' : rnd() > 0.5 ? 'TRAILING_SL' : 'EARLY'),
        executions,
        charges: [
          { id: randomUUID(), kind: 'BROKERAGE', amount: r2(brk) },
          { id: randomUUID(), kind: 'STT', amount: r2(sellTurnover * 0.001) },
          { id: randomUUID(), kind: 'EXCHANGE', amount: r2(exch) },
          { id: randomUUID(), kind: 'SEBI', amount: r2(sebi) },
          { id: randomUUID(), kind: 'STAMP', amount: r2(buyTurnover * 0.00003) },
          { id: randomUUID(), kind: 'GST', amount: r2((brk + exch + sebi) * 0.18) },
        ],
        journal: isOpen || rnd() > 0.75 ? null : {
          entryReason: `NIFTY broke ${optionType === 'CE' ? 'above the opening range high' : 'below the opening range low'} with OI unwinding at ${strike}.`,
          marketCondition: pick(['TRENDING_UP', 'TRENDING_DOWN', 'RANGING', 'VOLATILE']),
          strategyFollowed: st.name, entryConfirmation: '5-min close beyond the level, premium above VWAP.',
          exitReason: loss ? 'Stop loss hit.' : 'Trailed below the 5-min swing low of the premium.',
          followedPlan: mistakes.length === 0, movedStopLoss: mistakes.includes('SL_VIOLATION'), exitedEarly: mistakes.includes('EARLY_EXIT'),
          fomo: mistakes.includes('FOMO'), revenge: mistakes.includes('REVENGE'), emotionallyStable: rnd() > 0.3,
          confidence: 4 + Math.floor(rnd() * 6), fearGreed: 3 + Math.floor(rnd() * 6), mistakes,
          lessons: loss ? 'Wait for the retest instead of chasing the first candle.' : 'Patience on the trail paid off.',
          improvements: dte === 0 ? 'Size down on expiry day; premium decays fast.' : 'Size down on news days.',
          notesHtml: '<p>NIFTY opened <strong>gap-up</strong>; first 15 min were choppy.</p>', updatedAt: opened,
        },
        attachments: [],
        createdAt: opened, updatedAt: opened,
      })
    }
  })
  return out
}

const ctx = { ACCOUNTS, STRATEGIES, SETUPS, LOT, contractKey, nextTuesday, rnd, pick, r2, randomUUID }
await post({ action: 'saveMany', type: 'account', data: ACCOUNTS })
await post({ action: 'saveMany', type: 'accountTxn', data: TXNS.map(stamp) })
await post({ action: 'saveMany', type: 'strategy', data: STRATEGIES })
await post({ action: 'saveMany', type: 'setup', data: SETUPS })
const trades = makeTrades()
await post({ action: 'saveMany', type: 'trade', data: trades })
ctx.trades = trades
const dir = join(dirname(fileURLToPath(import.meta.url)), 'seed.d')
for (const f of readdirSync(dir).filter(f => f.endsWith('.mjs')).sort()) await (await import(pathToFileURL(join(dir, f)).href)).default({ post, ctx })
console.log(`seeded ${trades.length} trades, ${ACCOUNTS.length} accounts, ${STRATEGIES.length} strategies into ${url}`)
