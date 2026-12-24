/**
 * NIFTY support/resistance zones, trendlines and one trade rule, as pure functions over OHLC bars.
 * Method adapted from day-trader-skill (scanner → entry → exit → time machine):
 *   - a level is a ZONE built from where price actually turned (daily + 15m swings) plus PDH/PDL/PDC, last week's
 *     high/low, floor pivots and round numbers; more confirmations = stronger zone;
 *   - the entry is a COMPLETED 5m candle that trades into a zone and closes back out of it (a wick is not an entry);
 *   - stop beyond the zone, target at the next zone, and the trade is skipped when the room is under the minimum R:R;
 *   - flat by 15:15 IST, no new entries before 09:30 or after 15:00.
 * The backtest replays exactly this rule on past sessions with levels as they stood at that day's open.
 */

export interface Bar { t: number; o: number; h: number; l: number; c: number } // t = bar start, unix seconds
export interface XBar extends Bar { x: number } // x = trading minutes on a continuous session axis

export const IST_OFFSET = 19_800
export const OPEN_MIN = 9 * 60 + 15
export const SESSION_MIN = 375

export const istDay = (t: number) => new Date((t + IST_OFFSET) * 1000).toISOString().slice(0, 10)
export const istMinute = (t: number) => Math.floor(((t + IST_OFFSET) % 86_400) / 60)
export const istClock = (t: number) => {
  const m = istMinute(t)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export function sessions<T extends Bar>(bars: T[]): { day: string; bars: T[] }[] {
  const out: { day: string; bars: T[] }[] = []
  for (const b of bars) {
    const d = istDay(b.t)
    if (out.at(-1)?.day !== d) out.push({ day: d, bars: [] })
    out.at(-1)!.bars.push(b)
  }
  return out
}

/** 5m → 15m (or any multiple), buckets aligned to 09:15 IST. */
export function aggregate(bars: Bar[], minutes: number): Bar[] {
  const out: Bar[] = []
  let key = ''
  for (const b of bars) {
    const m = istMinute(b.t) - OPEN_MIN
    if (m < 0 || m >= SESSION_MIN) continue
    const k = `${istDay(b.t)}:${Math.floor(m / minutes)}`
    const last = out.at(-1)
    if (k === key && last) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c
    } else {
      out.push({ t: b.t - (m % minutes) * 60, o: b.o, h: b.h, l: b.l, c: b.c })
      key = k
    }
  }
  return out
}

/** Puts bars on one continuous trading-time axis so a trendline drawn on 15m bars projects onto 5m bars. */
export function withX<T extends Bar>(bars: T[], days: string[]): (T & { x: number })[] {
  const idx = new Map(days.map((d, i) => [d, i]))
  return bars.map(b => ({ ...b, x: (idx.get(istDay(b.t)) ?? 0) * SESSION_MIN + (istMinute(b.t) - OPEN_MIN) }))
}

export interface Swing { i: number; t: number; x: number; p: number; kind: 'H' | 'L' }

/**
 * Exponential moving average of closes (seeded with the simple average of the first `n`), null until then.
 * Same formula brokers' charts use for "EMA 200".
 */
export function ema(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = Array.from({ length: values.length }, () => null)
  if (values.length < n) return out
  const k = 2 / (n + 1)
  let e = values.slice(0, n).reduce((a, v) => a + v, 0) / n
  out[n - 1] = e
  for (let i = n; i < values.length; i++) { e = values[i]! * k + e * (1 - k); out[i] = e }
  return out.map(v => (v === null ? null : Math.round(v * 100) / 100))
}

/** Where price is against the EMA: within 0.05% (≈12 NIFTY points) counts as AT. */
export const emaPosition = (price: number, e: number): 'ABOVE' | 'AT' | 'BELOW' => (Math.abs(price - e) <= price * 0.0005 ? 'AT' : price > e ? 'ABOVE' : 'BELOW')

/** Fractal swings: a high above the k bars before it and not below the k bars after it (lows mirrored). */
export function swings(bars: (Bar & { x?: number })[], k: number): Swing[] {
  const out: Swing[] = []
  for (let i = k; i < bars.length - k; i++) {
    const b = bars[i]!
    let hi = true
    let lo = true
    for (let j = i - k; j <= i + k && (hi || lo); j++) {
      if (j === i) continue
      const o = bars[j]!
      if (j < i ? o.h >= b.h : o.h > b.h) hi = false
      if (j < i ? o.l <= b.l : o.l < b.l) lo = false
    }
    if (hi) out.push({ i, t: b.t, x: b.x ?? i, p: b.h, kind: 'H' })
    if (lo) out.push({ i, t: b.t, x: b.x ?? i, p: b.l, kind: 'L' })
  }
  return out
}

/* ------------------------------------------------------------------ daily reference levels */

export interface DailyLevels {
  day: string
  pdh: number; pdl: number; pdc: number
  pwh: number | null; pwl: number | null
  pivot: number; bc: number; tc: number
  r1: number; s1: number; r2: number; s2: number
}

const mondayOf = (ymd: string, weeksBack = 0) => {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7 * weeksBack)
  return d.toISOString().slice(0, 10)
}

/** Previous session's high/low/close, floor pivots and CPR, and last week's high/low, for the session `day`. */
export function dailyLevels(daily: Bar[], day: string): DailyLevels | null {
  const past = daily.filter(b => istDay(b.t) < day)
  const prev = past.at(-1)
  if (!prev) return null
  const { h, l, c } = prev
  const pivot = (h + l + c) / 3
  const bc = (h + l) / 2
  const lastWeek = mondayOf(day, 1)
  const wk = past.filter(b => mondayOf(istDay(b.t)) === lastWeek)
  return {
    day: istDay(prev.t), pdh: h, pdl: l, pdc: c,
    pwh: wk.length ? Math.max(...wk.map(b => b.h)) : null,
    pwl: wk.length ? Math.min(...wk.map(b => b.l)) : null,
    pivot, bc, tc: 2 * pivot - bc,
    r1: 2 * pivot - l, s1: 2 * pivot - h, r2: pivot + (h - l), s2: pivot - (h - l),
  }
}

/* ------------------------------------------------------------------ zones */

export type LevelKind = 'PDH' | 'PDL' | 'PDC' | 'PWH' | 'PWL' | 'CPR' | 'R1' | 'S1' | 'R2' | 'S2' | 'DAILY_SWING' | 'SWING' | 'SWING_5' | 'ROUND' | 'TRENDLINE'

const WEIGHT: Record<LevelKind, number> = {
  PDH: 3, PDL: 3, PWH: 3, PWL: 3, PDC: 2, CPR: 2, R1: 1.5, S1: 1.5, R2: 1, S2: 1, DAILY_SWING: 2, SWING: 1, SWING_5: 0, ROUND: 1.5, TRENDLINE: 0,
}
export const KIND_LABEL: Record<LevelKind, string> = {
  PDH: 'PDH', PDL: 'PDL', PDC: 'PDC', PWH: 'Last week high', PWL: 'Last week low', CPR: 'Pivot',
  R1: 'R1', S1: 'S1', R2: 'R2', S2: 'S2', DAILY_SWING: 'Daily swing', SWING: '15m swing', SWING_5: '5m swing', ROUND: 'Round number', TRENDLINE: 'Trendline',
}

export interface Zone {
  id: string
  low: number; high: number; mid: number
  score: number
  strength: 1 | 2 | 3 | 4 | 5
  kinds: LevelKind[]
  /** How many swing turns (daily + 15m) sit inside the zone. */
  turns: number
  label: string
}

const strengthOf = (s: number): Zone['strength'] => (s < 2 ? 1 : s < 3 ? 2 : s < 4.5 ? 3 : s < 6.5 ? 4 : 5)

export function zoneLabel(kinds: LevelKind[], turns: number): string {
  const named = kinds.filter(k => !['DAILY_SWING', 'SWING', 'SWING_5', 'ROUND', 'TRENDLINE'].includes(k)).map(k => KIND_LABEL[k])
  const parts = [...named]
  if (turns) parts.push(`${turns} turn${turns > 1 ? 's' : ''}`)
  if (kinds.includes('ROUND')) parts.push('round no.')
  if (kinds.includes('TRENDLINE')) parts.push('trendline')
  return parts.join(' · ') || 'Level'
}

/**
 * Zones within ±3% of `price` for the session `day`: daily levels and daily swings strictly before `day`,
 * plus every 15m swing in `intra15` (pass only what was known at the time you are evaluating).
 */
export function buildZones(daily: Bar[], intra15: Bar[], day: string, price: number): { zones: Zone[]; levels: DailyLevels | null } {
  const levels = dailyLevels(daily, day)
  const pts: { p: number; kind: LevelKind }[] = []
  if (levels) {
    pts.push({ p: levels.pdh, kind: 'PDH' }, { p: levels.pdl, kind: 'PDL' }, { p: levels.pdc, kind: 'PDC' }, { p: levels.pivot, kind: 'CPR' },
      { p: levels.r1, kind: 'R1' }, { p: levels.s1, kind: 'S1' }, { p: levels.r2, kind: 'R2' }, { p: levels.s2, kind: 'S2' })
    if (levels.pwh !== null) pts.push({ p: levels.pwh, kind: 'PWH' })
    if (levels.pwl !== null) pts.push({ p: levels.pwl, kind: 'PWL' })
  }
  for (const s of swings(daily.filter(b => istDay(b.t) < day).slice(-250), 3)) pts.push({ p: s.p, kind: 'DAILY_SWING' })
  for (const s of swings(intra15, 3)) pts.push({ p: s.p, kind: 'SWING' })
  const range = price * 0.03
  for (let r = Math.ceil((price - range) / 500) * 500; r <= price + range; r += 500) pts.push({ p: r, kind: 'ROUND' })

  const tol = price * 0.0006
  const minHalf = price * 0.00016
  const near = pts.filter(q => Math.abs(q.p - price) <= range).sort((a, b) => a.p - b.p)
  const groups: (typeof near)[] = []
  for (const q of near) {
    const g = groups.at(-1)
    if (g && q.p - g[0]!.p <= tol) g.push(q)
    else groups.push([q])
  }
  const zones = groups.map((g): Zone => {
    let low = g[0]!.p
    let high = g.at(-1)!.p
    const mid = (low + high) / 2
    if (high - low < 2 * minHalf) { low = mid - minHalf; high = mid + minHalf }
    const kinds = [...new Set(g.map(q => q.kind))]
    let score = g.reduce((s, q) => s + WEIGHT[q.kind], 0)
    // a 100-point round number inside the zone is a small extra confirmation
    for (let r = Math.ceil(low / 100) * 100; r <= high; r += 100) {
      if (r % 500 !== 0) { score += 0.5; if (!kinds.includes('ROUND')) kinds.push('ROUND') }
    }
    const turns = g.filter(q => q.kind === 'SWING' || q.kind === 'DAILY_SWING').length
    return { id: String(Math.round(mid)), low: rnd(low), high: rnd(high), mid: rnd(mid), score, strength: strengthOf(score), kinds, turns, label: zoneLabel(kinds, turns) }
  })
  return { zones, levels }
}

const rnd = (v: number) => Math.round(v * 100) / 100

/* ------------------------------------------------------------------ timeframes */

export type LevelTf = 'D' | '15m' | '5m'
export const TF_LABEL: Record<LevelTf, string> = { D: 'Daily', '15m': '15 min', '5m': '5 min' }

/** Which chart timeframes a zone comes from: daily levels/swings (and round numbers), 15m swings, 5m swings. */
export function zoneTfs(kinds: LevelKind[]): LevelTf[] {
  const out: LevelTf[] = []
  if (kinds.some(k => k !== 'SWING' && k !== 'SWING_5' && k !== 'TRENDLINE')) out.push('D')
  if (kinds.includes('SWING')) out.push('15m')
  if (kinds.includes('SWING_5')) out.push('5m')
  return out
}

/**
 * Adds 5-minute swing highs/lows (the last `sessions` sessions of `bars5`) to the zones, for display: a 5m swing
 * inside a zone tags it '5m'; one away from every zone becomes its own weak 5m zone (strength 1, score 0).
 * Scores, strengths and edges of existing zones are left untouched, so the rule and its odds don't change.
 */
export function with5mSwings(zones: Zone[], bars5: Bar[], price: number, sessionsBack = 2): Zone[] {
  const days = [...new Set(bars5.map(b => istDay(b.t)))].slice(-sessionsBack)
  const recent = bars5.filter(b => days.includes(istDay(b.t)))
  const tol = price * 0.0006
  const minHalf = price * 0.00016
  const out = zones.map(z => ({ ...z, kinds: [...z.kinds] }))
  const extra: number[] = []
  for (const sw of swings(recent, 3)) {
    if (Math.abs(sw.p - price) > price * 0.015) continue
    const z = out.find(q => sw.p >= q.low - tol / 2 && sw.p <= q.high + tol / 2)
    if (z) { if (!z.kinds.includes('SWING_5')) z.kinds.push('SWING_5') }
    else extra.push(sw.p)
  }
  extra.sort((a, b) => a - b)
  const groups: number[][] = []
  for (const p of extra) {
    const g = groups.at(-1)
    if (g && p - g[0]! <= tol) g.push(p)
    else groups.push([p])
  }
  for (const g of groups) {
    const mid = (g[0]! + g.at(-1)!) / 2
    const half = Math.max(minHalf, (g.at(-1)! - g[0]!) / 2)
    out.push({ id: `m5-${Math.round(mid)}`, low: rnd(mid - half), high: rnd(mid + half), mid: rnd(mid), score: 0, strength: 1, kinds: ['SWING_5'], turns: g.length, label: `5m swing${g.length > 1 ? ` · ${g.length} turns` : ''}` })
  }
  return out.sort((a, b) => a.mid - b.mid)
}

/**
 * Adds 2-day daily swing highs/lows (the last `back` sessions before `day`) for display: a day whose high (low) beat
 * the 2 sessions on each side. Inside a zone it only tags nothing (the zone already covers it); away from every zone
 * it becomes a weak daily level (strength 1, score 0) labelled with its dates. The rule's zones are untouched.
 */
export function withDailySwings(zones: Zone[], daily: Bar[], day: string, price: number, back = 120): Zone[] {
  const tol = price * 0.0006
  const minHalf = price * 0.00016
  const prior = daily.filter(b => istDay(b.t) < day).slice(-back)
  const pts = swings(prior, 2)
    .filter(s => Math.abs(s.p - price) <= price * 0.03 && !zones.some(z => s.p >= z.low - tol / 2 && s.p <= z.high + tol / 2))
    .sort((a, b) => a.p - b.p)
  const groups: typeof pts[] = []
  for (const s of pts) {
    const g = groups.at(-1)
    if (g && s.p - g[0]!.p <= tol) g.push(s)
    else groups.push([s])
  }
  const date = (t: number) => new Date((t + IST_OFFSET) * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const extra = groups.map((g): Zone => {
    const lo = g[0]!.p
    const hi = g.at(-1)!.p
    const mid = (lo + hi) / 2
    const half = Math.max(minHalf, (hi - lo) / 2)
    const kind = g.every(s => s.kind === 'L') ? 'low' : g.every(s => s.kind === 'H') ? 'high' : 'high/low'
    return { id: `d2-${Math.round(mid)}`, low: rnd(mid - half), high: rnd(mid + half), mid: rnd(mid), score: 0, strength: 1, kinds: ['DAILY_SWING'], turns: g.length, label: `Daily ${kind} ${g.map(s => date(s.t)).join(', ')}` }
  })
  return [...zones, ...extra].sort((a, b) => a.mid - b.mid)
}

/**
 * Daily bars as points on the intraday x axis (trading minutes, the middle of each session), so daily trendlines
 * can be drawn on the 5m chart. `days` are the chart's sessions; daily bars before them get negative x.
 */
export function dailyOnAxis(daily: Bar[], days: string[]): XBar[] {
  const lastChart = days.length - 1
  const lastDay = days.at(-1)!
  const prior = daily.filter(b => istDay(b.t) < lastDay)
  return prior.map((b, j) => ({ ...b, x: (lastChart - (prior.length - j)) * SESSION_MIN + Math.floor(SESSION_MIN / 2) }))
}

/** Trendlines on every timeframe: daily (last ~6 months), 15m (last 6 sessions), 5m (last 2 sessions). */
export function trendlinesAll(input: { daily: Bar[]; bars15: XBar[]; bars5: XBar[]; days: string[] }): Trendline[] {
  const tag = (ls: Trendline[], tf: LevelTf) => ls.map(l => ({ ...l, id: `${tf}:${l.id}`, tf }))
  const d = dailyOnAxis(input.daily, input.days).slice(-120)
  const lastDays = input.days.slice(-2)
  const out: Trendline[] = []
  // a lower-timeframe line that is the same line as a higher one (same value now, similar slope) is dropped
  const same = (a: Trendline, b: Trendline) => a.side === b.side && Math.abs(a.valueNow - b.valueNow) < a.valueNow * 0.0008 && Math.abs(a.slope - b.slope) <= Math.abs(b.slope) * 0.35 + 0.01
  for (const l of [
    ...tag(trendlines(d, 2, { maxSlopePct: 0.02, within: 0.04, tolPct: 0.0015 }), 'D'),
    ...tag(trendlines(input.bars15.slice(-6 * 25)), '15m'),
    ...tag(trendlines(input.bars5.filter(b => lastDays.includes(istDay(b.t)))), '5m'),
  ]) if (!out.some(o => same(l, o))) out.push(l)
  return out
}

/* ------------------------------------------------------------------ trendlines */

export interface Trendline {
  id: string
  side: 'support' | 'resistance'
  x1: number; t1: number; p1: number
  x2: number; t2: number; p2: number
  /** Points per trading minute. */
  slope: number
  /** timeframe the line was drawn on (the rule trades 15m lines) */
  tf?: LevelTf
  touches: number
  valueNow: number
}

export const lineAt = (l: Pick<Trendline, 'x1' | 'p1' | 'slope'>, x: number) => l.p1 + l.slope * (x - l.x1)

/**
 * Rising support lines through swing lows and falling resistance lines through swing highs (15m bars).
 * A line is kept only if no candle has CLOSED through it since its first point, it is not steeper than
 * 1.2% a session, and it is within 2% of the price now. Ranked by touches, then by how recent it is.
 */
export function trendlines(bars: XBar[], max = 2, o: { maxSlopePct?: number; within?: number; tolPct?: number } = {}): Trendline[] {
  const n = bars.length
  if (n < 12) return []
  const price = bars[n - 1]!.c
  const tol = price * (o.tolPct ?? 0.0005)
  const maxSlope = (price * (o.maxSlopePct ?? 0.012)) / SESSION_MIN
  const xNow = bars[n - 1]!.x
  const sw = swings(bars, 3)
  const out: Trendline[] = []
  for (const side of ['support', 'resistance'] as const) {
    const pts = sw.filter(s => s.kind === (side === 'support' ? 'L' : 'H'))
    const cands: (Trendline & { score: number })[] = []
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        const A = pts[a]!
        const B = pts[b]!
        if (B.i - A.i < 3) continue
        const slope = (B.p - A.p) / (B.x - A.x)
        if (side === 'support' ? slope <= 0 : slope >= 0) continue
        if (Math.abs(slope) > maxSlope) continue
        let intact = true
        for (let j = A.i + 1; j < n && intact; j++) {
          const v = A.p + slope * (bars[j]!.x - A.x)
          if (side === 'support' ? bars[j]!.c < v - tol : bars[j]!.c > v + tol) intact = false
        }
        if (!intact) continue
        const valueNow = A.p + slope * (xNow - A.x)
        if (Math.abs(valueNow - price) > price * (o.within ?? 0.02)) continue
        const touches = pts.filter(s => s.i >= A.i && Math.abs(s.p - (A.p + slope * (s.x - A.x))) <= tol).length
        cands.push({ id: `${side[0]}${A.t}-${B.t}`, side, x1: A.x, t1: A.t, p1: A.p, x2: B.x, t2: B.t, p2: B.p, slope, touches, valueNow: rnd(valueNow), score: touches * 10 + (B.i / n) * 5 })
      }
    }
    cands.sort((p, q) => q.score - p.score)
    const picked: Trendline[] = []
    for (const c of cands) {
      if (picked.length >= max) break
      if (picked.some(p => Math.abs(p.valueNow - c.valueNow) < tol * 2)) continue
      const { score: _s, ...line } = c
      picked.push(line)
    }
    out.push(...picked)
  }
  return out
}

/* ------------------------------------------------------------------ the rule */

export type Side = 'LONG' | 'SHORT'
export interface RuleOpts {
  /** TOUCH: limit entry the moment price reaches the zone edge. CLOSE: wait for a 5m candle to close back out of it. */
  entry: 'TOUCH' | 'CLOSE'
  minRR: number
  /** Extra NIFTY points of stop room beyond the zone (on top of the 0.03% buffer). */
  extraStop: number
  /** Zones scoring under this are drawn but never traded. */
  minScore: number
  firstEntryMin: number
  lastEntryMin: number
  flatMin: number
}
export const DEFAULT_RULE: RuleOpts = { entry: 'TOUCH', minRR: 1.5, extraStop: 0, minScore: 2, firstEntryMin: 9 * 60 + 30, lastEntryMin: 15 * 60, flatMin: 15 * 60 + 15 }

export const stopBuffer = (price: number) => price * 0.0003

export interface Trade {
  side: Side
  day: string
  /** Start of the 5m candle that triggered; the entry is its close. */
  t: number
  kind: 'BOUNCE' | 'BREAKOUT'
  basis: string
  /** 1–5 strength of the zone traded (trendlines: touches + 1). */
  strength: number
  zoneLow: number; zoneHigh: number
  entry: number; stop: number; target: number
  targetBasis: string
  risk: number; rr: number
  status: 'SKIPPED' | 'OPEN' | 'TARGET' | 'STOP' | 'TIME'
  note: string | null
  exitT: number | null; exit: number | null
  /** Result in R (points ÷ risk), signed. */
  r: number | null
  points: number | null
}

type TradeZone = Pick<Zone, 'id' | 'low' | 'high' | 'label' | 'strength'>

function lineZones(lines: Trendline[], side: Trendline['side'], x: number, price: number): TradeZone[] {
  const h = price * 0.00025
  return lines.filter(l => l.side === side).map(l => {
    const v = lineAt(l, x)
    return { id: `TL${l.id}`, low: v - h, high: v + h, label: `${side === 'support' ? 'Rising' : 'Falling'} trendline (${l.touches} touches)`, strength: Math.min(5, l.touches + 1) as Zone['strength'] }
  })
}

function finish(tr: Trade, t: number, price: number, status: Trade['status']) {
  const pts = tr.side === 'LONG' ? price - tr.entry : tr.entry - price
  Object.assign(tr, { status, exitT: t, exit: rnd(price), points: rnd(pts), r: Math.round((pts / tr.risk) * 100) / 100 })
}

/**
 * Walks one session's CLOSED 5m candles. TOUCH (default): buy CE at the top of a support zone (or rising trendline)
 * when price comes down into it; buy PE at the bottom of a resistance zone. CLOSE: wait for a candle to trade into
 * the zone and close back out of it, without breaking the stop. One trade per zone per side per session and
 * one open trade per side at a time. Stop and target in the same candle count as the stop (conservative).
 */
export function runSession(bars: XBar[], zones: Zone[], lines: Trendline[], opts: RuleOpts = DEFAULT_RULE, sessionComplete = true): Trade[] {
  const out: Trade[] = []
  const usable = zones.filter(z => z.score >= opts.minScore)
  const used = new Set<string>()
  const open: Record<Side, Trade | null> = { LONG: null, SHORT: null }
  for (let j = 0; j < bars.length; j++) {
    const b = bars[j]!
    const closeMin = istMinute(b.t) + 5
    for (const side of ['LONG', 'SHORT'] as const) {
      const tr = open[side]
      if (!tr) continue
      const hitStop = side === 'LONG' ? b.l <= tr.stop : b.h >= tr.stop
      const hitTarget = side === 'LONG' ? b.h >= tr.target : b.l <= tr.target
      if (hitStop) finish(tr, b.t, tr.stop, 'STOP')
      else if (hitTarget) finish(tr, b.t, tr.target, 'TARGET')
      else if (closeMin >= opts.flatMin) finish(tr, b.t, b.c, 'TIME')
      if (tr.status !== 'OPEN') open[side] = null
    }
    // a touch fills inside the candle, a close-entry at its close
    const entryMin = opts.entry === 'TOUCH' ? istMinute(b.t) : closeMin
    if (entryMin < opts.firstEntryMin || entryMin > opts.lastEntryMin) continue
    const buf = stopBuffer(b.c)
    const sbuf = buf + opts.extraStop
    const day = istDay(b.t)

    const prev = j > 0 ? bars[j - 1]!.c : b.o
    for (const side of ['LONG', 'SHORT'] as const) {
      if (open[side]) continue
      const long = side === 'LONG'
      const cands = [...usable, ...lineZones(lines, long ? 'support' : 'resistance', b.x, b.c)].filter(z => !used.has(`${side}${z.id}`))
      let z: TradeZone | undefined
      let entry = 0
      let kind: Trade['kind'] = 'BOUNCE'
      if (opts.entry === 'TOUCH') {
        // price arrives from the right side and trades into the zone: filled at the zone edge (or the open on a gap)
        z = cands.filter(z => (long ? prev > z.high && b.l <= z.high && b.o > z.low - buf : prev < z.low && b.h >= z.low && b.o < z.high + buf))
          .sort((p, q) => (long ? q.high - p.high : p.low - q.low))[0]
        if (z) entry = long ? Math.min(z.high, b.o) : Math.max(z.low, b.o)
      } else {
        z = cands.filter(z => (long ? b.l <= z.high && b.c > z.high && b.l > z.low - buf : b.h >= z.low && b.c < z.low && b.h < z.high + buf))
          .sort((p, q) => (long ? q.high - p.high : p.low - q.low))[0]
        if (z) { entry = b.c; kind = (long ? b.o > z.high : b.o < z.low) ? 'BOUNCE' : 'BREAKOUT' }
      }
      if (!z) continue
      used.add(`${side}${z.id}`)
      const stop = long ? z.low - sbuf : z.high + sbuf
      const risk = Math.abs(entry - stop)
      const block = usable.find(r => r.id !== z!.id && r.low < entry && r.high > entry)
      const tz = long ? usable.filter(r => r.low > entry).sort((p, q) => p.low - q.low)[0] : usable.filter(r => r.high < entry).sort((p, q) => q.high - p.high)[0]
      const target = tz ? (long ? tz.low : tz.high) : long ? entry + 2 * risk : entry - 2 * risk
      const tr = mkTrade(side, day, b, z, entry, stop, target, tz ? `next zone ${tz.label}` : `2R (no zone ${long ? 'above' : 'below'})`, kind)
      if (block) skip(tr, `entry sits inside another zone (${block.label})`)
      else if (tr.rr < opts.minRR) skip(tr, `only ${tr.rr.toFixed(1)}R of room to the next zone`)
      else {
        out.push(tr)
        // a touch fill can be stopped in the same candle; its target is only counted from the next candle on
        if (opts.entry === 'TOUCH' && (long ? b.l <= tr.stop : b.h >= tr.stop)) finish(tr, b.t, tr.stop, 'STOP')
        else open[side] = tr
        continue
      }
      out.push(tr)
    }
  }
  const last = bars.at(-1)
  if (sessionComplete && last) for (const tr of [open.LONG, open.SHORT]) if (tr) finish(tr, last.t, last.c, 'TIME')
  return out
}

function mkTrade(side: Side, day: string, b: Bar, z: TradeZone, entry: number, stop: number, target: number, targetBasis: string, kind: Trade['kind']): Trade {
  const risk = Math.abs(entry - stop)
  return {
    side, day, t: b.t, kind, basis: z.label, strength: z.strength, zoneLow: rnd(z.low), zoneHigh: rnd(z.high),
    entry: rnd(entry), stop: rnd(stop), target: rnd(target), targetBasis,
    risk: rnd(risk), rr: Math.round((Math.abs(target - entry) / risk) * 100) / 100,
    status: 'OPEN', note: null, exitT: null, exit: null, r: null, points: null,
  }
}
const skip = (tr: Trade, note: string) => { tr.status = 'SKIPPED'; tr.note = note }

/* ------------------------------------------------------------------ live: the next setup on each side */

export interface NextSetup {
  side: Side
  zone: { low: number; high: number; label: string; strength: number; line: boolean }
  /** Where the trigger candle has to close: above the zone for a long, below it for a short. */
  triggerAt: number
  stop: number
  target: number
  targetBasis: string
  risk: number
  rr: number
  ok: boolean
  status: 'WAITING' | 'IN_ZONE'
  /** Points price still has to travel to reach the zone (0 when inside). */
  distance: number
}

export type SetupZone = NextSetup['zone']

export function setupAt(side: Side, z: SetupZone, usable: Zone[], price: number, buf: number, opts: RuleOpts): NextSetup {
  if (side === 'LONG') {
    const stop = rnd(z.low - buf)
    const tz = usable.filter(r => r.low > z.high).sort((a, b) => a.low - b.low)[0]
    const risk = z.high - stop
    const target = tz ? tz.low : z.high + 2 * risk
    const rr = (target - z.high) / risk
    return { side, zone: z, triggerAt: z.high, stop, target: rnd(target), targetBasis: tz ? tz.label : '2R (no zone above)', risk: rnd(risk), rr: Math.round(rr * 100) / 100, ok: rr >= opts.minRR, status: price <= z.high ? 'IN_ZONE' : 'WAITING', distance: rnd(Math.max(0, price - z.high)) }
  }
  const stop = rnd(z.high + buf)
  const tz = usable.filter(r => r.high < z.low).sort((a, b) => b.high - a.high)[0]
  const risk = stop - z.low
  const target = tz ? tz.high : z.low - 2 * risk
  const rr = (z.low - target) / risk
  return { side, zone: z, triggerAt: z.low, stop, target: rnd(target), targetBasis: tz ? tz.label : '2R (no zone below)', risk: rnd(risk), rr: Math.round(rr * 100) / 100, ok: rr >= opts.minRR, status: price >= z.low ? 'IN_ZONE' : 'WAITING', distance: rnd(Math.max(0, z.low - price)) }
}

/** The first `n` setups on each side, nearest first: support zones below the price, resistance zones above. */
export function setupLadder(price: number, xNow: number, zones: Zone[], lines: Trendline[], opts: RuleOpts = DEFAULT_RULE, n = 6): { long: NextSetup[]; short: NextSetup[] } {
  const usable = zones.filter(z => z.score >= opts.minScore)
  const buf = stopBuffer(price) + opts.extraStop
  const asZone = (z: Zone): SetupZone => ({ low: z.low, high: z.high, label: z.label, strength: z.strength, line: false })
  const lz = (side: Trendline['side']): SetupZone[] => lines.filter(l => l.side === side).map((l) => {
    const v = lineAt(l, xNow)
    const h = price * 0.00025
    return { low: rnd(v - h), high: rnd(v + h), label: `${side === 'support' ? 'Rising' : 'Falling'} trendline (${l.touches} touches)`, strength: Math.min(5, l.touches + 1), line: true }
  })
  const supports = [...usable.map(asZone), ...lz('support')].filter(z => (z.low + z.high) / 2 <= price).sort((a, b) => b.high - a.high)
  const resists = [...usable.map(asZone), ...lz('resistance')].filter(z => (z.low + z.high) / 2 >= price).sort((a, b) => a.low - b.low)
  return {
    long: supports.slice(0, n).map(z => setupAt('LONG', z, usable, price, buf, opts)),
    short: resists.slice(0, n).map(z => setupAt('SHORT', z, usable, price, buf, opts)),
  }
}

export function nextSetups(price: number, xNow: number, zones: Zone[], lines: Trendline[], opts: RuleOpts = DEFAULT_RULE): { long: NextSetup | null; short: NextSetup | null } {
  const { long, short } = setupLadder(price, xNow, zones, lines, opts, 1)
  return { long: long[0] ?? null, short: short[0] ?? null }
}

/* ------------------------------------------------------------------ how the day opened */

export type OpenType = 'GAP_UP' | 'FLAT' | 'GAP_DOWN'
export const OPEN_LABEL: Record<OpenType, string> = { GAP_UP: 'Gap up', FLAT: 'Flat', GAP_DOWN: 'Gap down' }
/** A gap is an open at least this far from the previous close (0.3% ≈ 75 NIFTY points). */
export const GAP_PCT = 0.003

export const openTypeOf = (open: number, prevClose: number): OpenType =>
  open >= prevClose * (1 + GAP_PCT) ? 'GAP_UP' : open <= prevClose * (1 - GAP_PCT) ? 'GAP_DOWN' : 'FLAT'

export interface DayInfo {
  day: string
  openType: OpenType
  gapPct: number
  open: number
  /** Opened above the previous day's high / below its low. */
  outsideRange: boolean
  /** Gap days: price came back to the previous close that session (null on flat days). */
  gapFilled: boolean | null
  gapFilledBy11: boolean | null
  closedUp: boolean
}

export function dayInfo(bars: Bar[], lv: DailyLevels): DayInfo {
  const open = bars[0]!.o
  const type = openTypeOf(open, lv.pdc)
  let filledAt: number | null = null
  if (type !== 'FLAT') for (const b of bars) if (type === 'GAP_UP' ? b.l <= lv.pdc : b.h >= lv.pdc) { filledAt = istMinute(b.t); break }
  return {
    day: istDay(bars[0]!.t), openType: type, gapPct: Math.round(((open - lv.pdc) / lv.pdc) * 10_000) / 100, open,
    outsideRange: type === 'GAP_UP' ? open > lv.pdh : type === 'GAP_DOWN' ? open < lv.pdl : false,
    gapFilled: type === 'FLAT' ? null : filledAt !== null,
    gapFilledBy11: type === 'FLAT' ? null : filledAt !== null && filledAt < 11 * 60,
    closedUp: bars.at(-1)!.c > open,
  }
}

/* ------------------------------------------------------------------ backtest */

export interface PreparedDay { day: string; bars: XBar[]; zones: Zone[]; lines: Trendline[]; info: DayInfo | null }

/**
 * Each session in `bars5` (closed 5m bars, oldest first) after the first `warmup`, with the zones and trendlines
 * known at its open: daily levels before that day and 15m swings from the previous `lookback` sessions.
 */
export function prepareDays(bars5: Bar[], daily: Bar[], lookback = 10, warmup = 5): PreparedDay[] {
  const ss = sessions(bars5)
  const days = ss.map(s => s.day)
  const out: PreparedDay[] = []
  for (let d = warmup; d < ss.length; d++) {
    const today = ss[d]!
    const prior15 = withX(aggregate(ss.slice(Math.max(0, d - lookback), d).flatMap(s => s.bars), 15), days)
    const { zones, levels } = buildZones(daily, prior15, today.day, today.bars[0]!.o)
    out.push({ day: today.day, bars: withX(today.bars, days), zones, lines: trendlines(prior15.slice(-6 * 25)), info: levels ? dayInfo(today.bars, levels) : null })
  }
  return out
}

/** Replays the rule on prepared days. Trades are oldest first. */
export function runDays(days: PreparedDay[], opts: RuleOpts = DEFAULT_RULE): { trades: Trade[]; touches: Touch[] } {
  const trades: Trade[] = []
  const touches: Touch[] = []
  for (const d of days) {
    trades.push(...runSession(d.bars, d.zones, d.lines, opts, true))
    touches.push(...zoneTouches(d.bars, d.zones, opts))
  }
  return { trades, touches }
}

export function backtest(bars5: Bar[], daily: Bar[], opts: RuleOpts = DEFAULT_RULE, lookback = 10, warmup = 5): { trades: Trade[]; touches: Touch[]; days: string[] } {
  const prepared = prepareDays(bars5, daily, lookback, warmup)
  return { ...runDays(prepared, opts), days: prepared.map(d => d.day) }
}

export interface BacktestSummary {
  sessions: number
  signals: number
  taken: number
  skipped: number
  wins: number
  losses: number
  timeExits: number
  winRate: number | null
  avgR: number | null
  totalR: number
  totalPoints: number
  avgRiskPoints: number | null
  maxLosingStreak: number
  bySide: Record<Side, { taken: number; wins: number; totalR: number }>
}

export function summarize(trades: Trade[], sessionCount: number): BacktestSummary {
  const taken = trades.filter(t => t.status === 'TARGET' || t.status === 'STOP' || t.status === 'TIME')
  const wins = taken.filter(t => (t.r ?? 0) > 0)
  let streak = 0
  let maxStreak = 0
  for (const t of taken) { streak = (t.r ?? 0) <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak) }
  const side = (s: Side) => {
    const x = taken.filter(t => t.side === s)
    return { taken: x.length, wins: x.filter(t => (t.r ?? 0) > 0).length, totalR: rnd(x.reduce((a, t) => a + (t.r ?? 0), 0)) }
  }
  const totalR = taken.reduce((a, t) => a + (t.r ?? 0), 0)
  return {
    sessions: sessionCount,
    signals: trades.length,
    taken: taken.length,
    skipped: trades.filter(t => t.status === 'SKIPPED').length,
    wins: wins.length,
    losses: taken.filter(t => t.status === 'STOP').length,
    timeExits: taken.filter(t => t.status === 'TIME').length,
    winRate: taken.length ? wins.length / taken.length : null,
    avgR: taken.length ? rnd(totalR / taken.length) : null,
    totalR: rnd(totalR),
    totalPoints: rnd(taken.reduce((a, t) => a + (t.points ?? 0), 0)),
    avgRiskPoints: taken.length ? rnd(taken.reduce((a, t) => a + t.risk, 0) / taken.length) : null,
    maxLosingStreak: maxStreak,
    bySide: { LONG: side('LONG'), SHORT: side('SHORT') },
  }
}

/* ------------------------------------------------------------------ odds: how often zones held when touched */

export interface Touch { side: Side; day: string; t: number; strength: number; outcome: 'HELD' | 'BROKE' | 'NEITHER' }

/**
 * Every first touch of each zone in a session, coming from the right side (from above for support, from below for
 * resistance), between 09:20 and 15:00. HELD: price then moved 1.5× the zone-plus-buffer depth away from the zone
 * before any candle CLOSED beyond it. BROKE: a candle closed beyond the zone (past the stop buffer) first.
 */
export function zoneTouches(bars: XBar[], zones: Zone[], opts: RuleOpts = DEFAULT_RULE): Touch[] {
  const out: Touch[] = []
  for (const z of zones) {
    for (const side of ['LONG', 'SHORT'] as const) {
      for (let j = 1; j < bars.length; j++) {
        const b = bars[j]!
        const prev = bars[j - 1]!
        const m = istMinute(b.t)
        if (m < 9 * 60 + 20 || m + 5 > opts.lastEntryMin) continue
        const touched = side === 'LONG' ? prev.c > z.high && b.l <= z.high : prev.c < z.low && b.h >= z.low
        if (!touched) continue
        const buf = stopBuffer(b.c)
        const depth = z.high - z.low + buf
        let outcome: Touch['outcome'] = 'NEITHER'
        for (let k = j; k < bars.length; k++) {
          const c = bars[k]!
          if (side === 'LONG' ? c.c < z.low - buf : c.c > z.high + buf) { outcome = 'BROKE'; break }
          if (k > j && (side === 'LONG' ? c.h >= z.high + 1.5 * depth : c.l <= z.low - 1.5 * depth)) { outcome = 'HELD'; break }
        }
        out.push({ side, day: istDay(b.t), t: b.t, strength: z.strength, outcome })
        break
      }
    }
  }
  return out
}

/**
 * How price reacted at one zone in recent sessions (first touch per session, same HELD/BROKE test as the odds).
 * Biased upward for zones built from swings in those same sessions (a swing low is a hold), so show it as
 * context next to the point-in-time odds, never instead of them.
 */
export function zoneReactions(sessionBars: XBar[][], zone: Zone, side: Side, opts: RuleOpts = DEFAULT_RULE): { touches: number; held: number; broke: number } {
  let touches = 0
  let held = 0
  let broke = 0
  for (const bars of sessionBars) {
    const t = zoneTouches(bars, [zone], opts).find(x => x.side === side)
    if (!t) continue
    touches++
    if (t.outcome === 'HELD') held++
    if (t.outcome === 'BROKE') broke++
  }
  return { touches, held, broke }
}

export interface OddsRow { side: Side; strength: number; touches: number; held: number; broke: number; neither: number; heldPct: number | null }

export function oddsTable(touches: Touch[]): OddsRow[] {
  const rows: OddsRow[] = []
  for (const side of ['LONG', 'SHORT'] as const) {
    for (let s = 1; s <= 5; s++) {
      const x = touches.filter(t => t.side === side && t.strength === s)
      const held = x.filter(t => t.outcome === 'HELD').length
      const broke = x.filter(t => t.outcome === 'BROKE').length
      rows.push({ side, strength: s, touches: x.length, held, broke, neither: x.length - held - broke, heldPct: held + broke ? held / (held + broke) : null })
    }
  }
  return rows
}

/** Odds for one zone: its own strength bucket, widened to neighbours while the sample is under `minSample`. */
export function oddsFor(rows: OddsRow[], side: Side, strength: number, minSample = 12): { held: number; broke: number; heldPct: number | null; strengths: number[] } {
  let lo = strength
  let hi = strength
  const pick = () => rows.filter(r => r.side === side && r.strength >= lo && r.strength <= hi)
  let sel = pick()
  while (sel.reduce((a, r) => a + r.held + r.broke, 0) < minSample && (lo > 1 || hi < 5)) {
    lo = Math.max(1, lo - 1); hi = Math.min(5, hi + 1); sel = pick()
  }
  const held = sel.reduce((a, r) => a + r.held, 0)
  const broke = sel.reduce((a, r) => a + r.broke, 0)
  return { held, broke, heldPct: held + broke ? held / (held + broke) : null, strengths: lo === hi ? [lo] : [lo, hi] }
}

/* ------------------------------------------------------------------ the rule by open type */

export interface SideStat { taken: number; wins: number; winRate: number | null; avgR: number | null; totalR: number }
export interface OpenTypeRow {
  type: OpenType
  days: number
  avgGapPct: number | null
  outsideRangePct: number | null
  gapFilledPct: number | null
  gapFilledBy11Pct: number | null
  closedUpPct: number | null
  sides: Record<Side, SideStat>
  /** The rule with entries starting later, all sides together. */
  starts: { from: string; taken: number; avgR: number | null; totalR: number }[]
}

const sideStat = (ts: Trade[]): SideStat => {
  const taken = ts.filter(t => t.status === 'TARGET' || t.status === 'STOP' || t.status === 'TIME')
  const wins = taken.filter(t => (t.r ?? 0) > 0).length
  const totalR = taken.reduce((a, t) => a + (t.r ?? 0), 0)
  return { taken: taken.length, wins, winRate: taken.length ? wins / taken.length : null, avgR: taken.length ? rnd(totalR / taken.length) : null, totalR: rnd(totalR) }
}
const share = (xs: (boolean | null)[]) => {
  const v = xs.filter((x): x is boolean => x !== null)
  return v.length ? v.filter(Boolean).length / v.length : null
}

/** Splits the rule's record by how each day opened, and re-runs it with later first entries. */
/**
 * The side history favours on days that opened like this: at least 15 trades, ≥ +0.15R a trade, and clearly
 * (0.2R) better than the other side if that one also qualifies. Null when neither side stands out.
 */
export function favouredSide(row: Pick<OpenTypeRow, 'sides'>, minTrades = 15): Side | null {
  const ok = (x: SideStat) => x.taken >= minTrades && (x.avgR ?? 0) >= 0.15
  const ce = row.sides.LONG
  const pe = row.sides.SHORT
  if (ok(ce) && (!ok(pe) || (ce.avgR ?? 0) > (pe.avgR ?? 0) + 0.2)) return 'LONG'
  if (ok(pe) && (!ok(ce) || (pe.avgR ?? 0) > (ce.avgR ?? 0) + 0.2)) return 'SHORT'
  return null
}

export function byOpenType(days: PreparedDay[], opts: RuleOpts = DEFAULT_RULE, startTimes = [9 * 60 + 30, 9 * 60 + 45, 10 * 60 + 15]): OpenTypeRow[] {
  const runs = startTimes.map(m => ({ m, trades: runDays(days, { ...opts, firstEntryMin: m }).trades }))
  const typeOf = new Map(days.map(d => [d.day, d.info?.openType ?? null]))
  return (['GAP_UP', 'FLAT', 'GAP_DOWN'] as const).map((type) => {
    const infos = days.map(d => d.info).filter((i): i is DayInfo => i?.openType === type)
    const base = runs.find(r => r.m === opts.firstEntryMin) ?? runs[0]!
    const mine = base.trades.filter(t => typeOf.get(t.day) === type)
    return {
      type,
      days: infos.length,
      avgGapPct: infos.length ? rnd(infos.reduce((a, i) => a + i.gapPct, 0) / infos.length) : null,
      outsideRangePct: type === 'FLAT' ? null : share(infos.map(i => i.outsideRange)),
      gapFilledPct: share(infos.map(i => i.gapFilled)),
      gapFilledBy11Pct: share(infos.map(i => i.gapFilledBy11)),
      closedUpPct: share(infos.map(i => i.closedUp)),
      sides: { LONG: sideStat(mine.filter(t => t.side === 'LONG')), SHORT: sideStat(mine.filter(t => t.side === 'SHORT')) },
      starts: runs.map(({ m, trades }) => {
        const st = sideStat(trades.filter(t => typeOf.get(t.day) === type))
        return { from: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, taken: st.taken, avgR: st.avgR, totalR: st.totalR }
      }),
    }
  })
}
