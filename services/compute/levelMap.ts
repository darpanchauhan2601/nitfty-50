/**
 * The full support/resistance map of one session (pure), built before it opens and updated as candles close:
 * - pre-open: the scanner's zones as they stood at 09:15 (PDH/PDL/PDC, last week H/L, pivots R1/S1/R2/S2, daily and
 *   15m swings, round numbers), the CPR band and the daily/15m/5m trendlines;
 * - intraday, added when they exist: opening range (first 15m), the day's high/low, and today's new 15m and 5m swings
 *   (a swing counts once the 3 candles after it have closed);
 * - every level's status today with the same rule as the backtest (side from where price started, a break is a 5m
 *   close past the band): untested, held, broken at HH:MM, or broken and reclaimed.
 */
import { aggregate, buildZones, istClock, istDay, istMinute, lineAt, sessions, swings, trendlinesAll, withDailySwings, withX, zoneTfs, SESSION_MIN, type Bar, type DailyLevels } from './levels'
import { judge, type Band } from './dailyExplanation'

export type MapStatus = 'UNTESTED' | 'HELD' | 'BROKEN' | 'RECLAIMED'

export interface MapLevel {
  id: string
  low: number; high: number; mid: number
  /** what the level is, e.g. "PDH · 2 turns · round no." */
  what: string
  /** where it comes from: D (daily/weekly levels and swings), 15m, 5m, TL (trendline), Today (opening range, day H/L) */
  tf: string[]
  /** 1–5 for zones (more confirmations = stronger), 0 for intraday references */
  strength: number
  /** 'pre-open' or the IST time the level came into existence today */
  since: string
  sideAtStart: 'support' | 'resistance'
  /** after a break that was not reclaimed the level flips (broken support = resistance now) */
  roleNow: 'support' | 'resistance'
  status: MapStatus
  tests: number
  firstTestAt: string | null
  brokeAt: string | null
  reclaimedAt: string | null
  reason: string | null
}

export interface LevelMap {
  day: string
  /** PRE_OPEN: nothing traded yet, the map is what's known before 09:15 */
  phase: 'PRE_OPEN' | 'LIVE' | 'DONE'
  /** IST time of the last closed 5m candle used */
  asOf: string | null
  price: number
  daily: DailyLevels | null
  levels: MapLevel[]
}

const r2 = (v: number) => Math.round(v * 100) / 100
const M15 = 15 * 60

/** Daily candles with any session missing from them (e.g. today's, before Upstox publishes it) built from 5m bars. */
function withSessionDays(daily: Bar[], ss: { day: string; bars: Bar[] }[]): Bar[] {
  const have = new Set(daily.map(b => istDay(b.t)))
  const extra = ss.filter(s => !have.has(s.day) && s.bars.length).map(s => ({
    t: s.bars[0]!.t, o: s.bars[0]!.o, h: Math.max(...s.bars.map(b => b.h)), l: Math.min(...s.bars.map(b => b.l)), c: s.bars.at(-1)!.c,
  }))
  return extra.length ? [...daily, ...extra].sort((a, b) => a.t - b.t) : daily
}

/**
 * @param bars5 closed 5m candles of the sessions before `day` (at least ~10) and of `day` so far (none before the open)
 * @param done  the session is over (15:30 passed)
 */
export function levelMap(input: { daily: Bar[]; bars5: Bar[]; day: string; price: number; done: boolean }): LevelMap {
  const ss = sessions(input.bars5.filter(b => istDay(b.t) <= input.day))
  const before = ss.filter(s => s.day < input.day)
  const cur = ss.find(s => s.day === input.day)?.bars ?? []
  const daily = withSessionDays(input.daily, before)
  const days = [...before.map(s => s.day), input.day]
  const startPrice = cur[0]?.o ?? before.at(-1)?.bars.at(-1)?.c ?? input.price
  const prior15 = withX(aggregate(before.slice(-10).flatMap(s => s.bars), 15), days)
  const built = buildZones(daily, prior15, input.day, startPrice)
  const levels = built.levels
  const zones = withDailySwings(built.zones, daily, input.day, startPrice)
  const curX = withX(cur, days)
  const dayStartX = (days.length - 1) * SESSION_MIN

  type Raw = { id: string; low: number; high: number; what: string; tf: string[]; strength: number; from: number; band?: Band['band'] }
  const raw: Raw[] = zones.map(z => ({ id: `z${z.id}`, low: z.low, high: z.high, what: z.label, tf: zoneTfs(z.kinds), strength: z.strength, from: 0 }))
  if (levels && Math.abs(levels.tc - levels.bc) >= 1) {
    raw.push({ id: 'cpr', low: r2(Math.min(levels.tc, levels.bc)), high: r2(Math.max(levels.tc, levels.bc)), what: `CPR (pivot ${Math.round(levels.pivot)})`, tf: ['D'], strength: 2, from: 0 })
  }
  const lines = trendlinesAll({ daily, bars15: prior15, bars5: withX(before.slice(-2).flatMap(s => s.bars), days), days })
  for (const l of lines) {
    const v0 = r2(lineAt(l, dayStartX))
    if (Math.abs(v0 - startPrice) > startPrice * 0.03) continue
    const tf = l.tf === 'D' ? 'Daily' : l.tf ?? '15m'
    raw.push({
      id: `tl${l.id}`, low: v0, high: v0, what: `${tf} ${l.side === 'support' ? 'rising' : 'falling'} trendline (${l.touches} touches)`, tf: ['TL'], strength: 0, from: 0,
      band: (i) => { const v = lineAt(l, curX[i]?.x ?? dayStartX); return [v, v] },
    })
  }

  // intraday levels, from the closed candles of the day
  const tol = startPrice * 0.0006
  const half = startPrice * 0.00016
  const lastEnd = cur.length ? cur.at(-1)!.t + 300 : 0
  const t15 = aggregate(cur, 15).filter(b => b.t + M15 <= lastEnd)
  /** index of the first candle that starts at or after `t`: a level made at `t` is judged from there on */
  const at = (t: number) => { const i = cur.findIndex(b => b.t >= t); return i < 0 ? cur.length : i }
  /** an intraday level joins a level already at that price (its label is added once), else becomes its own row */
  const addIntraday = (p: number, label: string, tf: '15m' | '5m' | 'Today', madeAt: number) => {
    // only into a narrow level: a wide band (the CPR) would swallow the opening range and day high/low
    const into = raw.find(r => !r.band && r.id !== 'cpr' && r.high - r.low <= 2 * tol && p >= r.low - tol / 2 && p <= r.high + tol / 2)
    if (into) {
      if (!into.tf.includes(tf)) into.tf.push(tf)
      if (!into.what.includes(label)) into.what += ` · ${label}`
      return
    }
    raw.push({ id: `${tf}-${label}-${Math.round(p)}`, low: tf === 'Today' ? p : r2(p - half), high: tf === 'Today' ? p : r2(p + half), what: label[0]!.toUpperCase() + label.slice(1), tf: [tf], strength: tf === 'Today' ? 0 : 1, from: at(madeAt) })
  }
  if (t15.length) {
    const or = t15[0]!
    addIntraday(or.h, 'opening range high (09:15–09:30)', 'Today', or.t + M15)
    addIntraday(or.l, 'opening range low (09:15–09:30)', 'Today', or.t + M15)
  }
  if (cur.length >= 2) {
    const hi = cur.reduce((a, b) => (b.h > a.h ? b : a))
    const lo = cur.reduce((a, b) => (b.l < a.l ? b : a))
    addIntraday(hi.h, `day high (${istClock(hi.t)})`, 'Today', hi.t + 300)
    addIntraday(lo.l, `day low (${istClock(lo.t)})`, 'Today', lo.t + 300)
  }
  // a swing counts once the 3 candles after it have closed; the previous session gives 15m swings near the open context
  const ctx = aggregate([...before.slice(-1).flatMap(s => s.bars), ...cur], 15).filter(b => b.t + M15 <= lastEnd)
  for (const sw of swings(ctx, 3)) if (istDay(sw.t) === input.day) addIntraday(sw.p, `today's 15m swing ${sw.kind === 'H' ? 'high' : 'low'}`, '15m', sw.t + 4 * M15)
  for (const sw of swings(cur, 3)) addIntraday(sw.p, `today's 5m swing ${sw.kind === 'H' ? 'high' : 'low'}`, '5m', sw.t + 4 * 300)

  const out = raw.map((r): MapLevel => {
    const slice = cur.slice(r.from)
    const band = r.band ? (i: number) => r.band!(i + r.from) : () => [r.low, r.high] as [number, number]
    const ref = slice[0]?.o ?? (r.from ? cur.at(-1)!.c : startPrice)
    const j = slice.length ? judge(slice, { type: r.band ? 'TRENDLINE' : 'ZONE', name: r.what, why: '', band }) : null
    const [lo, hi] = slice.length ? band(slice.length - 1) : band(0)
    const sideAtStart = j?.side ?? (ref >= (r.low + r.high) / 2 ? 'support' : 'resistance')
    const status: MapStatus = !j ? 'UNTESTED' : j.held ? 'HELD' : j.reclaimedAt ? 'RECLAIMED' : 'BROKEN'
    return {
      id: r.id, low: r2(lo), high: r2(hi), mid: r2((lo + hi) / 2), what: r.what, tf: r.tf, strength: r.strength,
      since: r.from === 0 ? 'pre-open' : istClock(r.from < cur.length ? cur[r.from]!.t : lastEnd),
      sideAtStart, roleNow: status === 'BROKEN' ? (sideAtStart === 'support' ? 'resistance' : 'support') : sideAtStart,
      status, tests: j?.timesTested ?? 0, firstTestAt: j?.firstTestAt ?? null, brokeAt: j?.brokeAt ?? null, reclaimedAt: j?.reclaimedAt ?? null, reason: j?.reason ?? null,
    }
  })

  return {
    day: input.day,
    phase: !cur.length ? 'PRE_OPEN' : input.done ? 'DONE' : 'LIVE',
    asOf: cur.length ? istClock(lastEnd) : null,
    price: input.price,
    daily: levels,
    levels: out.sort((a, b) => b.mid - a.mid),
  }
}

/** IST minute of the next 15m candle close after `now` (for "next update"). */
export const next15 = (now: number) => { const m = istMinute(now); const n = Math.min(15 * 60 + 30, Math.max(9 * 60 + 30, Math.ceil((m + 1) / 15) * 15)); return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}` }
