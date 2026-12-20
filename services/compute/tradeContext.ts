/**
 * What the market looked like when a NIFTY option trade was taken, worked out from candles (pure, no I/O).
 * Used to auto-fill Add Trade, to grade a trade before it is taken (Next trade check) and to review it later.
 *
 * - which support / resistance zone or trendline price was at (point-in-time levels, no look-ahead)
 * - the journal's confluence tags, entry trigger and an A+/A/B/C grade for that zone
 * - option premium at a minute, its high/low between entry and exit, and the option's delta measured from
 *   the 1-minute candles (premium change ÷ spot change), used to turn spot stops into premium stops
 */
import {
  DEFAULT_RULE, istDay, lineAt, setupAt, stopBuffer,
  type Bar, type LevelKind, type NextSetup, type OpenTypeRow, type RuleOpts, type Side, type SetupZone, type Trendline, type Zone,
} from './levels'

const rnd = (v: number) => Math.round(v * 100) / 100

/* ------------------------------------------------------------------ candles at a time */

/** The 1-minute candle that contains `t` (unix seconds), or the last one before it on the same day. */
export function candleAt(bars: Bar[], t: number): Bar | null {
  let hit: Bar | null = null
  for (const b of bars) {
    if (b.t > t) break
    if (istDay(b.t) === istDay(t)) hit = b
  }
  return hit
}

/** Best and worst premium between two times (inclusive of both minutes). For a SELL the roles swap. */
export function excursion(bars: Bar[], from: number, to: number, direction: 'BUY' | 'SELL'): { best: number; worst: number } | null {
  const fromMin = from - (from % 60)
  const span = bars.filter(b => b.t >= fromMin && b.t <= to)
  if (!span.length) return null
  const hi = Math.max(...span.map(b => b.h))
  const lo = Math.min(...span.map(b => b.l))
  return direction === 'BUY' ? { best: hi, worst: lo } : { best: lo, worst: hi }
}

/**
 * The option's delta from its own candles: least-squares slope of premium on spot over the `minutes` before `t`.
 * Absolute value (PE premiums fall as spot rises), clamped to 0.05–1. Null when there's too little data.
 */
export function measuredDelta(option: Bar[], spot: Bar[], t: number, minutes = 30): number | null {
  const s = new Map(spot.map(b => [b.t, b.c]))
  const pts = option.filter(b => b.t <= t && b.t > t - minutes * 60 && s.has(b.t)).map(b => [s.get(b.t)!, b.c] as const)
  if (pts.length < 8) return null
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length
  const my = pts.reduce((a, p) => a + p[1], 0) / pts.length
  let sxx = 0
  let sxy = 0
  for (const [x, y] of pts) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my) }
  if (sxx < 25) return null // spot barely moved: the slope would be noise
  return Math.round(Math.min(1, Math.max(0.05, Math.abs(sxy / sxx))) * 100) / 100
}

/* ------------------------------------------------------------------ the level at entry */

export type EntryTriggerGuess = 'LEVEL_TOUCH' | 'REJECTION_WICK' | null

export interface LevelAtEntry {
  side: Side
  zone: SetupZone
  kinds: LevelKind[]
  /** points between the zone and the nearest price reached in the last minutes (0 = inside) */
  distance: number
  /** price reached the zone just before / at the entry */
  atLevel: boolean
  setup: NextSetup
}

/**
 * The zone (or trendline) on the trade's side that price was at when the trade was taken. For a long that is
 * the support nearest the lowest price of the last `lookbackMin` minutes; for a short the resistance nearest the
 * highest. `reach` is how close counts as "at" it (default 0.04% ≈ 10 NIFTY points).
 */
export function levelAtEntry(input: {
  side: Side
  t: number
  spot: number
  x: number
  spot1m: Bar[]
  zones: Zone[]
  lines: Trendline[]
  opts?: RuleOpts
  lookbackMin?: number
}): LevelAtEntry | null {
  const { side, t, spot, x, zones, lines } = input
  const opts = input.opts ?? DEFAULT_RULE
  const recent = input.spot1m.filter(b => b.t <= t && b.t > t - (input.lookbackMin ?? 10) * 60)
  const probe = side === 'LONG' ? Math.min(spot, ...recent.map(b => b.l)) : Math.max(spot, ...recent.map(b => b.h))
  const reach = Math.max(8, spot * 0.0004)
  const usable = zones.filter(z => z.score >= opts.minScore)
  const cands: { zone: SetupZone; kinds: LevelKind[] }[] = [
    ...zones.filter(z => z.strength >= 2).map(z => ({ zone: { low: z.low, high: z.high, label: z.label, strength: z.strength, line: false }, kinds: z.kinds })),
    ...lines.filter(l => l.side === (side === 'LONG' ? 'support' : 'resistance')).map((l) => {
      const v = lineAt(l, x)
      const h = spot * 0.00025
      return { zone: { low: rnd(v - h), high: rnd(v + h), label: `${l.side === 'support' ? 'Rising' : 'Falling'} trendline (${l.touches} touches)`, strength: Math.min(5, l.touches + 1), line: true }, kinds: ['TRENDLINE'] as LevelKind[] }
    }),
  ]
  const dist = (z: SetupZone) => (probe < z.low ? z.low - probe : probe > z.high ? probe - z.high : 0)
  // the zone has to be on the right side of the current price (support at/below, resistance at/above)
  const sided = cands.filter(c => (side === 'LONG' ? c.zone.low <= spot + reach : c.zone.high >= spot - reach))
  const best = sided.sort((a, b) => dist(a.zone) - dist(b.zone) || b.zone.strength - a.zone.strength)[0]
  if (!best) return null
  const d = dist(best.zone)
  const setup = setupAt(side, best.zone, usable, spot, stopBuffer(spot) + opts.extraStop, opts)
  return { side, zone: best.zone, kinds: best.kinds, distance: rnd(d), atLevel: d <= reach, setup }
}

/**
 * How the entry was triggered, judged from candles: a touch of the zone within the last 3 minutes, or a 5m
 * candle that dipped into the zone and closed back out of it (the scanner's "5m close" entry).
 */
export function triggerOf(level: LevelAtEntry, spot1m: Bar[], closed5m: Bar[], t: number): EntryTriggerGuess {
  if (!level.atLevel) return null
  const { zone, side } = level
  const reach = Math.max(8, zone.high * 0.0004)
  const last5 = closed5m.filter(b => b.t + 300 <= t + 60).at(-1)
  if (last5 && t - (last5.t + 300) <= 6 * 60) {
    const dipped = side === 'LONG' ? last5.l <= zone.high + reach : last5.h >= zone.low - reach
    const closedOut = side === 'LONG' ? last5.c > zone.high : last5.c < zone.low
    const touchNow = spot1m.filter(b => b.t <= t && b.t > t - 3 * 60).some(b => (side === 'LONG' ? b.l <= zone.high + reach : b.h >= zone.low - reach))
    if (dipped && closedOut && !touchNow) return 'REJECTION_WICK'
  }
  return 'LEVEL_TOUCH'
}

/* ------------------------------------------------------------------ tags and grade */

/** The journal's confluence tags for the zone (see CONFLUENCES in shared/records.ts). */
export function confluencesOf(level: LevelAtEntry, opts: { gapDay: boolean; gapOpen: boolean; pdc: number | null }): string[] {
  if (!level.atLevel) return []
  const out = new Set<string>([level.side === 'LONG' ? 'SUPPORT' : 'RESISTANCE'])
  for (const k of level.kinds) {
    if (k === 'PDH' || k === 'PDL' || k === 'PDC') out.add(k)
    if (k === 'ROUND') out.add('ROUND_LEVEL')
    if (k === 'TRENDLINE') out.add('TRENDLINE_REJECTION')
  }
  if (opts.gapDay && opts.gapOpen && opts.pdc !== null && opts.pdc >= level.zone.low - 5 && opts.pdc <= level.zone.high + 5) out.add('GAP_FILL')
  return [...out]
}

/** Score → grade: 4+ A+, 3 A, 1–2 B, else C. */
export const gradeFor = (score: number): Grade['grade'] => (score >= 4 ? 'A+' : score >= 3 ? 'A' : score >= 1 ? 'B' : 'C')

export interface Grade { grade: 'A+' | 'A' | 'B' | 'C'; score: number; why: string[] }

/**
 * A+/A/B/C for the trade's zone: strength, room to the next zone, the zone's hold-rate and how this side did on
 * days that opened like this one. Not at a level is always C.
 */
export function gradeOf(input: {
  level: LevelAtEntry | null
  heldPct: number | null
  openRow: Pick<OpenTypeRow, 'sides' | 'type'> | null
  preMarked?: boolean | null
  minRR?: number
}): Grade {
  const { level, heldPct, openRow } = input
  const why: string[] = []
  if (!level || !level.atLevel) return { grade: 'C', score: 0, why: ['Not at a support/resistance zone or trendline'] }
  let score = 0
  const st = level.zone.strength
  if (st >= 4) { score += 2; why.push(`Strong zone (${st}/5)`) } else if (st === 3) { score += 1; why.push('Medium zone (3/5)') } else why.push(`Weak zone (${st}/5)`)
  const rr = level.setup.rr
  if (rr >= 2) { score += 1; why.push(`${rr.toFixed(1)}R room to the next zone`) } else if (rr < (input.minRR ?? DEFAULT_RULE.minRR)) { score -= 1; why.push(`Only ${rr.toFixed(1)}R room to the next zone`) }
  if (heldPct !== null) {
    if (heldPct >= 0.55) { score += 1; why.push(`Zones like this held ${Math.round(heldPct * 100)}% of the time`) } else if (heldPct < 0.42) { score -= 1; why.push(`Zones like this held only ${Math.round(heldPct * 100)}%`) }
  }
  const rec = openRow?.sides[level.side]
  if (rec && rec.taken >= 15 && rec.avgR !== null) {
    const name = level.side === 'LONG' ? 'CE' : 'PE'
    if (rec.avgR >= 0.15) { score += 1; why.push(`${name} trades did well on such days (+${rec.avgR.toFixed(2)}R)`) } else if (rec.avgR < 0) { score -= 1; why.push(`${name} trades lost on such days (${rec.avgR.toFixed(2)}R)`) }
  }
  if (input.preMarked) { score += 1; why.push('Level was in your pre-market plan') }
  return { grade: gradeFor(score), score, why }
}

/** Spot stop/target → premium, with the option's delta. BUY: the premium falls to the stop; SELL: it rises. */
export function premiumLevels(p: { premium: number; delta: number; spotEntry: number; spotStop: number; spotTarget: number; direction: 'BUY' | 'SELL' }) {
  const risk = Math.abs(p.spotEntry - p.spotStop) * p.delta
  const reward = Math.abs(p.spotTarget - p.spotEntry) * p.delta
  const tick = (v: number) => Math.max(0.05, Math.round(v * 20) / 20)
  return p.direction === 'BUY'
    ? { stop: tick(p.premium - risk), target: tick(p.premium + reward), riskPerUnit: rnd(risk) }
    : { stop: tick(p.premium + risk), target: tick(p.premium - reward), riskPerUnit: rnd(risk) }
}
