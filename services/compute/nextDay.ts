/**
 * Next-session outlook for NIFTY from daily candles, India VIX and the US session in between (pure, no I/O).
 *
 * - Direction (close above today's close?), gap up / gap down at the 9:15 open, and the day's size (range, how far
 *   above / below today's close it is likely to reach).
 * - Simple, inspectable models: logistic regression for the yes/no questions, least squares for the size.
 * - Walk-forward record: every past day is predicted with a model fitted ONLY on the days before it (refitted each
 *   month), so the record is what you would have seen at the time, not a fit to the past.
 *
 * Markets are close to random day to day; expect direction hit-rates in the low-to-mid 50s and say so. The size of
 * the move (volatility) is far more predictable than its direction.
 */
import type { Bar } from './levels'

export const IST = 19_800
const dayOf = (t: number, off = IST) => new Date((t + off) * 1000).toISOString().slice(0, 10)

/* ------------------------------------------------------------------ features */

export const FEATURES = ['chg1', 'chg5', 'pos', 'ema20', 'ema50', 'range', 'vix', 'vixChg', 'us', 'mon'] as const
export type Feature = (typeof FEATURES)[number]
export const FEATURE_LABEL: Record<Feature, string> = {
  chg1: "Today's change", chg5: 'Last 5 days change', pos: 'Close within the day range', ema20: 'Close vs 20-day EMA', ema50: 'Close vs 50-day EMA',
  range: "Today's range vs normal", vix: 'India VIX level', vixChg: 'India VIX change', us: 'US market (S&P 500) after our close', mon: 'Next day is Monday',
}

export interface DayRow {
  day: string
  close: number
  x: Record<Feature, number>
  /** US session after this close is known (it ends 2:30 am IST) */
  usKnown: boolean
  /** outcome of the next session, if it has happened */
  next: { day: string; up: boolean; gapUp: boolean; gapDown: boolean; open: number; high: number; low: number; close: number; range: number; upMove: number; downMove: number } | null
  /** normal day size used to scale: 14-day average range in points */
  atr: number
  vixDayPts: number
}

function emaSeries(v: number[], n: number) {
  const k = 2 / (n + 1)
  let e = v[0]!
  return v.map((x) => (e = x * k + e * (1 - k)))
}

/**
 * One row per NIFTY session (from the 60th, to warm the EMAs up). `us` = S&P 500 daily bars: the session dated the
 * same calendar day as our close (it trades after our close) gives the overnight cue for our next open.
 */
export function buildRows(nifty: Bar[], vix: Bar[], us: Bar[], gapPct = 0.003): DayRow[] {
  const vixBy = new Map(vix.map(b => [dayOf(b.t), b.c]))
  // US bars: date in New York time
  const usDays = us.map(b => ({ d: dayOf(b.t, -5 * 3600), c: b.c }))
  const usRet = new Map<string, number>()
  for (let i = 1; i < usDays.length; i++) usRet.set(usDays[i]!.d, usDays[i]!.c / usDays[i - 1]!.c - 1)
  const lastUs = usDays.at(-1)?.d ?? ''
  const closes = nifty.map(b => b.c)
  const e20 = emaSeries(closes, 20)
  const e50 = emaSeries(closes, 50)
  const rows: DayRow[] = []
  for (let i = 60; i < nifty.length; i++) {
    const b = nifty[i]!
    const p = nifty[i - 1]!
    const day = dayOf(b.t)
    const ranges = nifty.slice(i - 14, i).map(x => x.h - x.l)
    const atr = ranges.reduce((a, r) => a + r, 0) / ranges.length
    const v = vixBy.get(day) ?? null
    const vp = vixBy.get(dayOf(p.t)) ?? null
    const n = nifty[i + 1]
    // US session dated `day` (after our close). Holiday in the US that day = no move.
    const usKnown = day <= lastUs
    const usMove = usRet.get(day) ?? 0
    const nextDate = n ? new Date(`${dayOf(n.t)}T00:00:00Z`) : null
    const wd = nextDate ? nextDate.getUTCDay() : new Date(`${day}T00:00:00Z`).getUTCDay() === 5 ? 1 : -1
    const vixLevel = v ?? 15
    rows.push({
      day,
      close: b.c,
      atr,
      vixDayPts: (b.c * vixLevel) / 100 / Math.sqrt(252),
      usKnown,
      x: {
        chg1: (b.c / p.c - 1) * 100,
        chg5: (b.c / nifty[i - 5]!.c - 1) * 100,
        pos: b.h > b.l ? (b.c - b.l) / (b.h - b.l) - 0.5 : 0,
        ema20: (b.c / e20[i]! - 1) * 100,
        ema50: (b.c / e50[i]! - 1) * 100,
        range: (b.h - b.l) / atr - 1,
        vix: vixLevel,
        vixChg: v !== null && vp !== null ? (v / vp - 1) * 100 : 0,
        us: usMove * 100,
        mon: wd === 1 ? 1 : 0,
      },
      next: n ? {
        day: dayOf(n.t), up: n.c > b.c, gapUp: n.o > b.c * (1 + gapPct), gapDown: n.o < b.c * (1 - gapPct),
        open: n.o, high: n.h, low: n.l, close: n.c, range: n.h - n.l, upMove: Math.max(0, n.h - b.c), downMove: Math.max(0, b.c - n.l),
      } : null,
    })
  }
  return rows
}

/* ------------------------------------------------------------------ models */

export interface Scaler { mean: number[]; sd: number[] }
const vec = (r: DayRow, f: readonly Feature[]) => f.map(k => r.x[k])
function fitScaler(X: number[][]): Scaler {
  const m = X[0]!.map((_, j) => X.reduce((a, x) => a + x[j]!, 0) / X.length)
  const s = X[0]!.map((_, j) => Math.sqrt(X.reduce((a, x) => a + (x[j]! - m[j]!) ** 2, 0) / X.length) || 1)
  return { mean: m, sd: s }
}
const scale = (x: number[], s: Scaler) => x.map((v, j) => (v - s.mean[j]!) / s.sd[j]!)

export interface Logit { features: readonly Feature[]; w: number[]; b: number; scaler: Scaler }

/** L2-regularised logistic regression by gradient descent (small data, a few features: fast and stable). */
export function fitLogit(rows: DayRow[], features: readonly Feature[], y: (r: DayRow) => boolean, l2 = 0.05, iters = 400, lr = 0.3): Logit {
  const X0 = rows.map(r => vec(r, features))
  const scaler = fitScaler(X0)
  const X = X0.map(x => scale(x, scaler))
  const Y = rows.map(r => (y(r) ? 1 : 0))
  const n = X.length
  let w = features.map(() => 0)
  const base = Y.reduce((a: number, v) => a + v, 0) / n
  let b = Math.log(base / (1 - base))
  for (let it = 0; it < iters; it++) {
    const gw = w.map(() => 0)
    let gb = 0
    for (let i = 0; i < n; i++) {
      const z = b + w.reduce((a, wj, j) => a + wj * X[i]![j]!, 0)
      const e = 1 / (1 + Math.exp(-z)) - Y[i]!
      gb += e
      for (let j = 0; j < w.length; j++) gw[j]! += e * X[i]![j]!
    }
    w = w.map((wj, j) => wj - lr * (gw[j]! / n + l2 * wj))
    b -= lr * (gb / n)
  }
  return { features, w, b, scaler }
}
export const predictLogit = (m: Logit, r: DayRow) => { const x = scale(vec(r, m.features), m.scaler); return 1 / (1 + Math.exp(-(m.b + m.w.reduce((a, wj, j) => a + wj * x[j]!, 0)))) }

export interface Linear { features: readonly Feature[]; w: number[]; b: number; scaler: Scaler }
/** Least squares (ridge) for a target measured in "normal day" units (target ÷ ATR). */
export function fitLinear(rows: DayRow[], features: readonly Feature[], y: (r: DayRow) => number, l2 = 0.5): Linear {
  const m = fitLogit(rows, features, () => true, 0, 0) // just for the scaler
  const X = rows.map(r => scale(vec(r, features), m.scaler))
  const Y = rows.map(y)
  const k = features.length
  // normal equations with an intercept column
  const A = Array.from({ length: k + 1 }, () => Array(k + 1).fill(0) as number[])
  const v = Array(k + 1).fill(0) as number[]
  for (let i = 0; i < X.length; i++) {
    const xi = [1, ...X[i]!]
    for (let a = 0; a <= k; a++) { v[a]! += xi[a]! * Y[i]!; for (let c = 0; c <= k; c++) A[a]![c]! += xi[a]! * xi[c]! }
  }
  for (let a = 1; a <= k; a++) A[a]![a]! += l2
  const sol = solve(A, v)
  return { features, b: sol[0]!, w: sol.slice(1), scaler: m.scaler }
}
export const predictLinear = (m: Linear, r: DayRow) => { const x = scale(vec(r, m.features), m.scaler); return m.b + m.w.reduce((a, wj, j) => a + wj * x[j]!, 0) }

function solve(A: number[][], v: number[]): number[] {
  const n = v.length
  const M = A.map((row, i) => [...row, v[i]!])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!]
    const d = M[c]![c]! || 1e-12
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r]![c]! / d
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!
    }
  }
  return M.map((row, i) => row[n]! / (row[i]! || 1e-12))
}

/* ------------------------------------------------------------------ the outlook and its record */

export interface OutlookRecordDay {
  day: string
  forDay: string
  pUp: number
  pGapUp: number
  pGapDown: number
  range: number
  actual: { up: boolean; gapPts: number; closePts: number; range: number; gap: 'UP' | 'DOWN' | 'FLAT' }
}

const q = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]! : 0 }
const pct1 = (v: number) => Math.round(v * 1000) / 10

/** quarterly refits are plenty for daily data and keep the 5-year walk-forward fast */
const periodOf = (day: string) => `${day.slice(0, 4)}Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3)}`

export interface OutlookOpts { testFrom: string; trainMax?: number; confEdge?: number }

/**
 * The outlook for the session after the last row, and the walk-forward record over rows from `testFrom`.
 * Each test day uses models fitted only on rows whose next session ended before it.
 */
export function nextDayOutlook(rows: DayRow[], opts: OutlookOpts) {
  const trainMax = opts.trainMax ?? 2500
  const edge = opts.confEdge ?? 0.07
  const done = rows.filter(r => r.next)
  const fitAll = (train: DayRow[]) => ({
    up: fitLogit(train, FEATURES, r => r.next!.up, 0.05, 250, 0.5),
    gapUp: fitLogit(train, FEATURES, r => r.next!.gapUp, 0.05, 250, 0.5),
    gapDown: fitLogit(train, FEATURES, r => r.next!.gapDown, 0.05, 250, 0.5),
    intraday: fitLogit(train, FEATURES, r => r.next!.close > r.next!.open, 0.05, 250, 0.5),
    range: fitLinear(train, FEATURES, r => r.next!.range / r.atr),
    upMove: fitLinear(train, FEATURES, r => r.next!.upMove / r.atr),
    downMove: fitLinear(train, FEATURES, r => r.next!.downMove / r.atr),
  })

  // walk-forward
  const test = done.filter(r => r.day >= opts.testFrom)
  let period = ''
  let m: ReturnType<typeof fitAll> | null = null
  const rec: (OutlookRecordDay & { pIntra: number; intraUp: boolean; upMove: number; downMove: number; predUp: number; predDown: number })[] = []
  for (const r of test) {
    const p = periodOf(r.day)
    if (p !== period || !m) { period = p; m = fitAll(done.filter(x => x.next!.day <= r.day).slice(-trainMax)) }
    const n = r.next!
    const gapPts = n.open - r.close
    rec.push({
      day: r.day, forDay: n.day,
      pUp: predictLogit(m.up, r), pGapUp: predictLogit(m.gapUp, r), pGapDown: predictLogit(m.gapDown, r), pIntra: predictLogit(m.intraday, r),
      range: Math.max(0.2, predictLinear(m.range, r)) * r.atr,
      predUp: Math.max(0, predictLinear(m.upMove, r)) * r.atr, predDown: Math.max(0, predictLinear(m.downMove, r)) * r.atr,
      upMove: n.upMove, downMove: n.downMove, intraUp: n.close > n.open,
      actual: { up: n.up, gapPts: Math.round(gapPts * 100) / 100, closePts: Math.round((n.close - r.close) * 100) / 100, range: Math.round(n.range * 100) / 100, gap: n.gapUp ? 'UP' : n.gapDown ? 'DOWN' : 'FLAT' },
    })
  }

  // record
  const hit = (xs: typeof rec, p: (x: (typeof rec)[number]) => number, y: (x: (typeof rec)[number]) => boolean) => xs.filter(x => (p(x) >= 0.5) === y(x)).length
  const upBase = rec.filter(x => x.actual.up).length / (rec.length || 1)
  const conf = rec.filter(x => Math.abs(x.pUp - 0.5) >= edge)
  const brier = (p: (x: (typeof rec)[number]) => number, y: (x: (typeof rec)[number]) => boolean) => {
    const b = rec.filter(y).length / (rec.length || 1)
    const s = rec.reduce((a, x) => a + (p(x) - (y(x) ? 1 : 0)) ** 2, 0)
    const s0 = rec.reduce((a, x) => a + (b - (y(x) ? 1 : 0)) ** 2, 0)
    return s0 ? pct1(1 - s / s0) : 0
  }
  const bins = [[0, 0.4], [0.4, 0.47], [0.47, 0.53], [0.53, 0.6], [0.6, 1.01]].map(([a, b]) => {
    const xs = rec.filter(x => x.pUp >= a! && x.pUp < b!)
    return { from: a!, to: Math.min(1, b!), days: xs.length, wentUp: xs.length ? pct1(xs.filter(x => x.actual.up).length / xs.length) : null }
  })
  const called = (p: (x: (typeof rec)[number]) => number, y: (x: (typeof rec)[number]) => boolean, at = 0.5) => {
    const xs = rec.filter(x => p(x) >= at)
    return { days: xs.length, happened: xs.length ? pct1(xs.filter(y).length / xs.length) : null, base: pct1(rec.filter(y).length / (rec.length || 1)) }
  }
  const ratio = rec.map(x => x.actual.range / x.range)
  const mae = (v: number[]) => Math.round(v.reduce((a, x) => a + x, 0) / (v.length || 1))
  const record = {
    from: rec[0]?.day ?? null, to: rec.at(-1)?.day ?? null, days: rec.length,
    direction: {
      hitRate: pct1(hit(rec, x => x.pUp, x => x.actual.up) / (rec.length || 1)),
      alwaysUp: pct1(upBase),
      confident: { days: conf.length, hitRate: conf.length ? pct1(hit(conf, x => x.pUp, x => x.actual.up) / conf.length) : null, edge },
      skill: brier(x => x.pUp, x => x.actual.up),
      bins,
    },
    gapUp: { ...called(x => x.pGapUp, x => x.actual.gap === 'UP'), skill: brier(x => x.pGapUp, x => x.actual.gap === 'UP') },
    gapDown: { ...called(x => x.pGapDown, x => x.actual.gap === 'DOWN'), skill: brier(x => x.pGapDown, x => x.actual.gap === 'DOWN') },
    /** after the open (close vs open): what an intraday trader actually trades */
    intraday: { hitRate: pct1(hit(rec, x => x.pIntra, x => x.intraUp) / (rec.length || 1)), base: pct1(Math.max(rec.filter(x => x.intraUp).length, rec.filter(x => !x.intraUp).length) / (rec.length || 1)), skill: brier(x => x.pIntra, x => x.intraUp) },
    range: {
      mae: mae(rec.map(x => Math.abs(x.range - x.actual.range))),
      naiveMae: mae(rec.map((x, i) => Math.abs(test[i]!.atr - x.actual.range))),
      within30: pct1(ratio.filter(v => v >= 0.7 && v <= 1.3).length / (ratio.length || 1)),
      /** actual ÷ predicted: middle half of days */
      band: [Math.round(q(ratio, 0.25) * 100) / 100, Math.round(q(ratio, 0.75) * 100) / 100] as [number, number],
    },
    reach: {
      up: [Math.round(q(rec.map(x => x.upMove / Math.max(1, x.predUp)), 0.25) * 100) / 100, Math.round(q(rec.map(x => x.upMove / Math.max(1, x.predUp)), 0.75) * 100) / 100] as [number, number],
      down: [Math.round(q(rec.map(x => x.downMove / Math.max(1, x.predDown)), 0.25) * 100) / 100, Math.round(q(rec.map(x => x.downMove / Math.max(1, x.predDown)), 0.75) * 100) / 100] as [number, number],
    },
  }

  // the outlook now: models fitted on everything known
  const last = rows.at(-1)!
  const fm = fitAll(done.slice(-trainMax))
  const pUp = predictLogit(fm.up, last)
  const pGapUp = predictLogit(fm.gapUp, last)
  const pGapDown = predictLogit(fm.gapDown, last)
  const range = Math.max(0.2, predictLinear(fm.range, last)) * last.atr
  const upReach = Math.max(0, predictLinear(fm.upMove, last)) * last.atr
  const downReach = Math.max(0, predictLinear(fm.downMove, last)) * last.atr
  const xs = scale(vec(last, FEATURES), fm.up.scaler)
  const factors = FEATURES.map((f, j) => ({ key: f, label: FEATURE_LABEL[f], value: Math.round(last.x[f] * 100) / 100, push: Math.round(fm.up.w[j]! * xs[j]! * 1000) / 1000 }))
    .sort((a, b) => Math.abs(b.push) - Math.abs(a.push))
  const lean = pUp >= 0.5 + edge ? 'UP' : pUp <= 0.5 - edge ? 'DOWN' : 'NONE'
  const r0 = Math.round
  return {
    asOf: last.day,
    close: last.close,
    usKnown: last.usKnown,
    us: Math.round(last.x.us * 100) / 100,
    vix: last.x.vix,
    normalDay: r0(last.atr),
    outlook: {
      pUp: pct1(pUp), lean: lean as 'UP' | 'DOWN' | 'NONE',
      gap: { up: pct1(pGapUp), down: pct1(pGapDown), flat: pct1(Math.max(0, 1 - pGapUp - pGapDown)) },
      range: { mid: r0(range), lo: r0(range * record.range.band[0]), hi: r0(range * record.range.band[1]) },
      reach: {
        up: { lo: r0(upReach * record.reach.up[0]), hi: r0(upReach * record.reach.up[1]) },
        down: { lo: r0(downReach * record.reach.down[0]), hi: r0(downReach * record.reach.down[1]) },
      },
      factors,
    },
    record,
    recent: rec.slice(-20).reverse().map(x => ({ day: x.day, forDay: x.forDay, pUp: pct1(x.pUp), pGapUp: pct1(x.pGapUp), pGapDown: pct1(x.pGapDown), range: r0(x.range), actual: x.actual })),
  }
}
export type NextDayOutlook = ReturnType<typeof nextDayOutlook>
