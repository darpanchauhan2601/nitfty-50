/**
 * Stop placement from history (pure): how far price wicks through a support/resistance zone that still holds,
 * how often a stop just past the zone is taken out before the zone holds (a "stop hunt"), what a wider stop would
 * have done to the rule's record, and what happens when two zones sit close together (does price skip the first
 * and turn at the second?). Uses the same point-in-time zones and 5m candles as the backtest.
 */
import { DEFAULT_RULE, istMinute, runDays, stopBuffer, summarize, type PreparedDay, type RuleOpts, type Side, type XBar, type Zone } from './levels'

interface TouchPath { side: Side; zone: Zone; j: number; outcome: 'HELD' | 'BROKE' | 'NEITHER'; pierce: number; stopHit: boolean; recovered: boolean }

/** Follow one first touch of a zone through the session. */
function follow(bars: XBar[], z: Zone, side: Side, j: number, extraStop: number): TouchPath {
  const b = bars[j]!
  const buf = stopBuffer(b.c) + extraStop
  const depth = z.high - z.low + stopBuffer(b.c)
  const long = side === 'LONG'
  let outcome: TouchPath['outcome'] = 'NEITHER'
  let worst = long ? Infinity : -Infinity
  let stopHit = false
  let k = j
  for (; k < bars.length; k++) {
    const c = bars[k]!
    worst = long ? Math.min(worst, c.l) : Math.max(worst, c.h)
    if (long ? c.l <= z.low - buf : c.h >= z.high + buf) stopHit = true
    if (long ? c.c < z.low - buf : c.c > z.high + buf) { outcome = 'BROKE'; break }
    if (k > j && (long ? c.h >= z.high + 1.5 * depth : c.l <= z.low - 1.5 * depth)) { outcome = 'HELD'; break }
  }
  // after a break: did price come all the way back and do what the zone was supposed to do?
  let recovered = false
  if (outcome === 'BROKE') for (let m = k + 1; m < bars.length && !recovered; m++) recovered = long ? bars[m]!.h >= z.high + 1.5 * depth : bars[m]!.l <= z.low - 1.5 * depth
  const pierce = Math.max(0, long ? z.low - worst : worst - z.high)
  return { side, zone: z, j, outcome, pierce: Math.round(pierce * 100) / 100, stopHit, recovered }
}

/** First touch of each zone (strength ≥ 2) per session from the right side, 09:20–15:00, like the odds. */
function firstTouches(d: PreparedDay, opts: RuleOpts): TouchPath[] {
  const out: TouchPath[] = []
  for (const z of d.zones.filter(q => q.strength >= 2)) {
    for (const side of ['LONG', 'SHORT'] as const) {
      for (let j = 1; j < d.bars.length; j++) {
        const b = d.bars[j]!
        const prev = d.bars[j - 1]!
        const m = istMinute(b.t)
        if (m < 9 * 60 + 20 || m + 5 > opts.lastEntryMin) continue
        if (side === 'LONG' ? prev.c > z.high && b.l <= z.high : prev.c < z.low && b.h >= z.low) { out.push(follow(d.bars, z, side, j, opts.extraStop)); break }
      }
    }
  }
  return out
}

/**
 * "Fake break" entry: a zone breaks (a 5m candle closes past it), then within `withinBars` candles a candle closes
 * back on the right side. Enter at that close, stop past the lowest low (highest high) of the break plus the
 * buffer, target `rr` × risk, flat at 15:15. Tests whether trading the stop hunt beats buying the first touch.
 */
export function reclaimTrades(days: PreparedDay[], opts: RuleOpts = DEFAULT_RULE, rr = 2, withinBars = 6) {
  const out: { day: string; side: Side; r: number; status: 'TARGET' | 'STOP' | 'TIME' }[] = []
  for (const d of days) {
    const bars = d.bars
    for (const z of d.zones.filter(q => q.strength >= 2)) {
      for (const side of ['LONG', 'SHORT'] as const) {
        const long = side === 'LONG'
        let broke = -1
        for (let j = 1; j < bars.length && broke < 0; j++) {
          const b = bars[j]!
          const buf = stopBuffer(b.c)
          if (istMinute(b.t) < 9 * 60 + 20) continue
          // only a break of a zone that price came INTO from the right side
          if (long ? bars[j - 1]!.c >= z.low && b.c < z.low - buf : bars[j - 1]!.c <= z.high && b.c > z.high + buf) broke = j
        }
        if (broke < 0) continue
        for (let m = broke + 1; m <= Math.min(bars.length - 1, broke + withinBars); m++) {
          const b = bars[m]!
          if (istMinute(b.t) + 5 > opts.lastEntryMin) break
          if (!(long ? b.c > z.low : b.c < z.high)) continue
          const span = bars.slice(broke, m + 1)
          const buf = stopBuffer(b.c) + opts.extraStop
          const stop = long ? Math.min(...span.map(x => x.l)) - buf : Math.max(...span.map(x => x.h)) + buf
          const risk = Math.abs(b.c - stop)
          const target = long ? b.c + rr * risk : b.c - rr * risk
          let res: (typeof out)[number] | null = null
          for (let k = m + 1; k < bars.length && !res; k++) {
            const c = bars[k]!
            if (long ? c.l <= stop : c.h >= stop) res = { day: d.day, side, r: -1, status: 'STOP' }
            else if (long ? c.h >= target : c.l <= target) res = { day: d.day, side, r: rr, status: 'TARGET' }
            else if (istMinute(c.t) >= opts.flatMin) res = { day: d.day, side, r: Math.round(((long ? c.c - b.c : b.c - c.c) / risk) * 100) / 100, status: 'TIME' }
          }
          if (res) out.push(res)
          break
        }
      }
    }
  }
  const n = out.length
  const total = out.reduce((a, t) => a + t.r, 0)
  return { taken: n, winRate: n ? Math.round((out.filter(t => t.r > 0).length / n) * 1000) / 10 : null, avgR: n ? Math.round((total / n) * 100) / 100 : null, totalR: Math.round(total * 10) / 10 }
}

const pctl = (v: number[], p: number) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]! }
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null)

export function stopStudy(days: PreparedDay[], opts: RuleOpts = DEFAULT_RULE, extras = [0, 5, 10, 15, 20, 30]) {
  const touches = days.flatMap(d => firstTouches(d, opts))
  const held = touches.filter(t => t.outcome === 'HELD')
  const decided = touches.filter(t => t.outcome !== 'NEITHER')
  const pierces = held.map(t => t.pierce)
  const hunted = held.filter(t => t.stopHit)
  const brokeBack = touches.filter(t => t.outcome === 'BROKE' && t.recovered)

  // the rule itself with the stop moved further out by each extra
  const wider = extras.map((x) => {
    const { trades } = runDays(days, { ...opts, extraStop: x })
    const s = summarize(trades, days.length)
    const taken = trades.filter(t => t.status !== 'SKIPPED' && t.r !== null)
    const risk = taken.length ? taken.reduce((a, t) => a + Math.abs(t.entry - t.stop), 0) / taken.length : null
    return { extra: x, taken: s.taken, winRate: s.winRate, avgR: s.avgR, totalR: s.totalR, avgRiskPts: risk === null ? null : Math.round(risk * 10) / 10 }
  })

  // two zones close together on the same side: does price skip the first and turn at the second?
  const pairs = { days: 0, firstHeld: 0, firstBrokeSecondHeld: 0, bothBroke: 0, secondStronger: { n: 0, firstHeld: 0, secondHeld: 0 }, firstStronger: { n: 0, firstHeld: 0, secondHeld: 0 } }
  for (const d of days) {
    const ts = firstTouches(d, opts)
    for (const a of ts) {
      if (a.outcome === 'NEITHER') continue
      const long = a.side === 'LONG'
      const ref = a.zone.mid
      const gap = ref * 0.0035
      const b = d.zones.filter(z => z.strength >= 2 && z !== a.zone && (long ? z.high < a.zone.low && a.zone.low - z.high <= gap : z.low > a.zone.high && z.low - a.zone.high <= gap))
        .sort((p, q) => (long ? q.high - p.high : p.low - q.low))[0]
      if (!b) continue
      pairs.days++
      let secondHeld = false
      if (a.outcome === 'HELD') pairs.firstHeld++
      else {
        const bt = ts.find(t => t.zone === b && t.side === a.side && t.j >= a.j)
        secondHeld = bt?.outcome === 'HELD'
        if (secondHeld) pairs.firstBrokeSecondHeld++
        else if (bt?.outcome === 'BROKE') pairs.bothBroke++
      }
      const grp = b.strength > a.zone.strength ? pairs.secondStronger : b.strength < a.zone.strength ? pairs.firstStronger : null
      if (grp) { grp.n++; if (a.outcome === 'HELD') grp.firstHeld++; if (secondHeld) grp.secondHeld++ }
    }
  }

  return {
    sessions: days.length,
    touches: touches.length,
    held: held.length,
    /** points price went past the zone edge on touches that still held */
    pierce: { p50: pctl(pierces, 0.5), p80: pctl(pierces, 0.8), p90: pctl(pierces, 0.9), noneShare: pct(pierces.filter(p => p === 0).length, pierces.length) },
    /** the rule's stop (edge + buffer) was touched, yet the zone held: stopped out for nothing */
    hunted: { n: hunted.length, ofHeld: pct(hunted.length, held.length), ofDecided: pct(hunted.length, decided.length) },
    /** a candle closed through the zone, then price came back and did the move anyway the same day */
    brokeThenRecovered: { n: brokeBack.length, ofBroke: pct(brokeBack.length, touches.filter(t => t.outcome === 'BROKE').length) },
    wider,
    pairs: {
      ...pairs,
      firstHeldPct: pct(pairs.firstHeld, pairs.days),
      skipToSecondPct: pct(pairs.firstBrokeSecondHeld, pairs.days),
      bothBrokePct: pct(pairs.bothBroke, pairs.days),
    },
  }
}
export type StopStudy = ReturnType<typeof stopStudy>
