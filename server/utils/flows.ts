import { oiChain, volumeProfile, type StrikeOi } from '../../services/compute/flows'
import { istDay, istMinute } from '../../services/compute/levels'
import { cached, niftyDaily, niftyDay1m, niftyToday1m, upstoxFlow, type FlowBar } from './market'
import { expiriesFrom, niftyContracts, niftyFutures } from './options'

const enc = encodeURIComponent
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const marketOpen = (now: number) => { const m = istMinute(now); const wd = new Date((now + 19_800) * 1000).getUTCDay(); return wd >= 1 && wd <= 5 && m >= 9 * 60 + 15 && m < 15 * 60 + 30 }

/** run `fn` over `items`, `n` at a time */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]!) } }))
  return out
}

/**
 * Open interest for NIFTY options of the nearest expiry, strikes within ±2.5% of `spot`: today's OI (live during
 * the session) and the previous session's, from each contract's daily candles. ~55 requests, cached 2 min live.
 */
export async function optionOi(spot: number) {
  const now = Math.floor(Date.now() / 1000)
  const today = istDay(now)
  const live = marketOpen(now)
  const expiry = (await expiriesFrom(today))[0]
  if (!expiry) throw createError({ statusCode: 502, statusMessage: 'No listed NIFTY expiry' })
  const band = spot * 0.025
  const all = (await niftyContracts()).filter(c => c.expiry === expiry && Math.abs(c.strike - spot) <= band)
  const from = ymd(Date.now() - 12 * 86_400_000)
  return cached(`oi:${expiry}:${Math.round(spot / 50)}:${live ? Math.floor(now / 120) : today}`, live ? 120 : 1800, async () => {
    const legs = await pool(all, 8, async (c) => {
      const d = await upstoxFlow(`${enc(c.key)}/days/1/${today}/${from}`, live ? 120 : 1800).catch(() => [] as FlowBar[])
      let last = d.at(-1) ?? null
      let prev = d.length > 1 ? d.at(-2)! : null
      // during the session the daily candle may not include today yet: take the latest 1m candle's OI
      if (live && (!last || istDay(last.t) !== today)) {
        const m1 = await upstoxFlow(`intraday/${enc(c.key)}/minutes/1`, 60).catch(() => [] as FlowBar[])
        if (m1.length) { prev = last; last = { ...m1.at(-1)!, v: m1.reduce((a, b) => a + b.v, 0) } }
      }
      return { c, leg: last ? { oi: last.oi, prevOi: prev?.oi ?? null, volume: last.v, ltp: last.c } : null, day: last ? istDay(last.t) : null }
    })
    const by = new Map<number, StrikeOi>()
    for (const { c, leg } of legs) {
      const r = by.get(c.strike) ?? { strike: c.strike, ce: null, pe: null }
      if (c.type === 'CE') r.ce = leg; else r.pe = leg
      by.set(c.strike, r)
    }
    const asOfDay = legs.map(l => l.day).filter(Boolean).sort().at(-1) ?? null
    return { expiry, asOfDay, live, lotSize: all[0]?.lotSize ?? null, ...oiChain([...by.values()], spot) }
  })
}

/**
 * Volume profile of the nearest NIFTY future over the last `sessions` sessions (1m candles), moved onto the spot
 * scale by the futures premium (basis) measured on the latest session.
 */
export async function futuresProfile(sessions = 5) {
  const now = Math.floor(Date.now() / 1000)
  const today = istDay(now)
  const fut = (await niftyFutures()).find(f => f.expiry >= today)
  if (!fut) throw createError({ statusCode: 502, statusMessage: 'No NIFTY future listed' })
  // the last sessions NSE traded (daily candles), plus today once it has started
  const past = [...new Set((await niftyDaily(today, 1)).map(b => istDay(b.t)))]
  if (marketOpen(now) && !past.includes(today)) past.push(today)
  const days = past.filter(d => d <= today).slice(-sessions)
  const live = marketOpen(now)
  const k = enc(fut.key)
  const parts = await Promise.all(days.map(d => (d === today
    ? upstoxFlow(`intraday/${k}/minutes/1`, 30)
    : upstoxFlow(`${k}/minutes/1/${d}/${d}`, 86_400)).catch(() => [] as FlowBar[])))
  const bars = parts.flat().filter(b => { const m = istMinute(b.t); return m >= 9 * 60 + 15 && m < 15 * 60 + 30 })
  // basis: futures close minus spot close, averaged over the minutes of the latest session
  const lastDay = days.at(-1)!
  const spot = lastDay === today ? await niftyToday1m() : await niftyDay1m(lastDay)
  const sp = new Map(spot.map(b => [b.t, b.c]))
  const diffs = bars.filter(b => istDay(b.t) === lastDay && sp.has(b.t)).map(b => b.c - sp.get(b.t)!)
  const basis = diffs.length ? diffs.reduce((a, x) => a + x, 0) / diffs.length : 0
  const prof = volumeProfile(bars, 5, basis)
  // today's profile on its own, too (where today's buyers and sellers met)
  const todayProf = live ? volumeProfile(bars.filter(b => istDay(b.t) === today), 5, basis) : null
  return { future: fut, sessions: days, basis: Math.round(basis * 10) / 10, ...prof, today: todayProf && { poc: todayProf.poc, valueArea: todayProf.valueArea } }
}
