/**
 * Today's trend so far from NIFTY 5m candles (pure): UP, DOWN or SIDEWAYS, with how strong and why, and a record of
 * what the rest of the day did after each call on past sessions. Built only from candles that have closed.
 *
 * Inputs per call: today's closed 5m bars, the previous close and a "normal day" range (average high-low of the
 * previous 14 sessions). Measures:
 * - move: price now vs today's open, in normal-day units
 * - efficiency: |net move| ÷ total path of the 5m closes (1 = straight line, ~0 = chop)
 * - average price: price above / below the session's average (typical) price
 * - slope: 5m EMA 9 vs EMA 21, and where price sits in today's range
 */
import type { Bar } from './levels'

type Session = { bars: Bar[] }
import { istMinute } from './levels'

export type Trend = 'UP' | 'DOWN' | 'SIDEWAYS'

export interface TrendCall {
  trend: Trend
  /** 0–100: how clear the trend is */
  strength: number
  move: number
  movePts: number
  efficiency: number
  aboveAvg: boolean
  avgPrice: number
  rangePos: number
  emaUp: boolean | null
  fromPrevClose: number
  why: string[]
}

const ema = (v: number[], n: number) => { const k = 2 / (n + 1); let e = v[0]!; return v.map(x => (e = x * k + e * (1 - k))) }

export function trendAt(bars: Bar[], prevClose: number | null, normalDay: number): TrendCall | null {
  if (bars.length < 3 || normalDay <= 0) return null
  const open = bars[0]!.o
  const last = bars.at(-1)!
  const closes = bars.map(b => b.c)
  const path = closes.reduce((a, c, i) => a + (i ? Math.abs(c - closes[i - 1]!) : Math.abs(c - open)), 0)
  const net = last.c - open
  const efficiency = path ? Math.abs(net) / path : 0
  const avgPrice = bars.reduce((a, b) => a + (b.h + b.l + b.c) / 3, 0) / bars.length
  const hi = Math.max(...bars.map(b => b.h))
  const lo = Math.min(...bars.map(b => b.l))
  const rangePos = hi > lo ? (last.c - lo) / (hi - lo) : 0.5
  const e9 = ema(closes, 9).at(-1)!
  const e21 = ema(closes, 21).at(-1)!
  const emaUp = bars.length >= 12 ? e9 > e21 : null
  const move = net / normalDay
  const up = move > 0
  // agreement of the four pieces, each with the move's sign
  const votes = [efficiency >= 0.25, up ? last.c > avgPrice : last.c < avgPrice, emaUp === null ? true : emaUp === up, up ? rangePos >= 0.6 : rangePos <= 0.4]
  const agree = votes.filter(Boolean).length
  const trending = Math.abs(move) >= 0.3 && agree >= 3
  const trend: Trend = trending ? (up ? 'UP' : 'DOWN') : 'SIDEWAYS'
  const strength = Math.round(Math.min(100, trending ? 40 + Math.abs(move) * 40 + efficiency * 40 : 30 + (1 - Math.min(1, Math.abs(move) / 0.3)) * 40 + (1 - efficiency) * 30))
  const pts = Math.round(net)
  const why: string[] = [
    `${pts >= 0 ? '+' : ''}${pts} pts from the open (${Math.round(Math.abs(move) * 100)}% of a normal ${Math.round(normalDay)}-pt day)`,
    efficiency >= 0.4 ? 'Moving in a clean line' : efficiency >= 0.25 ? 'Moving with pullbacks' : 'Choppy: back and forth',
    `${last.c > avgPrice ? 'Above' : 'Below'} the day's average price (${Math.round(avgPrice)})`,
    rangePos >= 0.7 ? 'Near the day high' : rangePos <= 0.3 ? 'Near the day low' : 'Middle of the day range',
  ]
  if (emaUp !== null) why.push(emaUp ? '5m EMA 9 above EMA 21 (short-term up)' : '5m EMA 9 below EMA 21 (short-term down)')
  return {
    trend, strength, move: Math.round(move * 100) / 100, movePts: pts, efficiency: Math.round(efficiency * 100) / 100,
    aboveAvg: last.c > avgPrice, avgPrice: Math.round(avgPrice * 100) / 100, rangePos: Math.round(rangePos * 100) / 100, emaUp,
    fromPrevClose: prevClose ? Math.round(last.c - prevClose) : 0, why,
  }
}

/** strength from which a trend call counts as strong */
export const STRONG = 80

/** Average high-low of the sessions before `i` (up to 14). */
const normalAt = (days: Session[], i: number) => {
  const prev = days.slice(Math.max(0, i - 14), i).map(d => Math.max(...d.bars.map(b => b.h)) - Math.min(...d.bars.map(b => b.l)))
  return prev.length ? prev.reduce((a, x) => a + x, 0) / prev.length : 0
}

/**
 * For past sessions: the call at each checkpoint (IST minutes), and what NIFTY did from then to the close.
 * "Continued" = the rest of the day moved the same way as the call; for SIDEWAYS, how big the rest of the day was.
 */
export function trendRecord(days: Session[], checkpoints = [10 * 60, 10 * 60 + 30, 11 * 60, 12 * 60, 13 * 60, 14 * 60]) {
  const rows = checkpoints.map(cp => ({ at: cp, up: { n: 0, cont: 0, pts: 0 }, down: { n: 0, cont: 0, pts: 0 }, strong: { n: 0, cont: 0, pts: 0 }, side: { n: 0, small: 0, absPts: 0 }, all: { n: 0, absPts: 0 } }))
  for (let i = 14; i < days.length; i++) {
    const d = days[i]!
    const nd = normalAt(days, i)
    const close = d.bars.at(-1)!.c
    const prevClose = days[i - 1]!.bars.at(-1)!.c
    rows.forEach((r, k) => {
      const cp = checkpoints[k]!
      const sofar = d.bars.filter(b => istMinute(b.t) + 5 <= cp)
      const c = trendAt(sofar, prevClose, nd)
      if (!c) return
      const rest = close - sofar.at(-1)!.c
      r.all.n++; r.all.absPts += Math.abs(rest)
      if (c.trend !== 'SIDEWAYS' && c.strength >= STRONG) { r.strong.n++; const w = c.trend === 'UP' ? rest : -rest; if (w > 0) r.strong.cont++; r.strong.pts += w }
      if (c.trend === 'UP') { r.up.n++; if (rest > 0) r.up.cont++; r.up.pts += rest }
      else if (c.trend === 'DOWN') { r.down.n++; if (rest < 0) r.down.cont++; r.down.pts += -rest }
      else { r.side.n++; r.side.absPts += Math.abs(rest); if (Math.abs(rest) < nd * 0.3) r.side.small++ }
    })
  }
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null)
  const avg = (a: number, b: number) => (b ? Math.round(a / b) : null)
  return {
    sessions: Math.max(0, days.length - 14),
    rows: rows.map(r => ({
      at: r.at,
      up: { days: r.up.n, continued: pct(r.up.cont, r.up.n), avgRestPts: avg(r.up.pts, r.up.n) },
      down: { days: r.down.n, continued: pct(r.down.cont, r.down.n), avgRestPts: avg(r.down.pts, r.down.n) },
      /** UP or DOWN calls with strength ≥ STRONG, either way: points in the call's favour */
      strong: { days: r.strong.n, continued: pct(r.strong.cont, r.strong.n), avgRestPts: avg(r.strong.pts, r.strong.n) },
      sideways: { days: r.side.n, stayedSmall: pct(r.side.small, r.side.n), avgRestPts: avg(r.side.absPts, r.side.n) },
      allAvgRestPts: avg(r.all.absPts, r.all.n),
    })),
  }
}
export type TrendRecord = ReturnType<typeof trendRecord>
