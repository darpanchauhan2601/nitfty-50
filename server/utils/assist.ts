import {
  OPEN_MIN, aggregate, buildZones, dayInfo, ema, emaPosition, istDay, istMinute, oddsFor, runSession, sessions, trendlines, withX,
  type Bar, type RuleOpts, type Side,
} from '../../services/compute/levels'
import { candleAt, confluencesOf, excursion, gradeOf, levelAtEntry, measuredDelta, premiumLevels, triggerOf } from '../../services/compute/tradeContext'
import { niftyDaily, niftyDay1m, niftyHistory5m, niftyToday1m } from './market'
import { expiriesFrom, findContract, optionDay1m, type OptionContract } from './options'
import { history } from './scanner'

export interface AssistQuery {
  at: number
  exitAt: number | null
  direction: 'BUY' | 'SELL'
  optionType: 'CE' | 'PE'
  strike: number | null
  expiry: string | null
  opts: RuleOpts
}

const CLOSE_MIN = 15 * 60 + 30
const bad = (statusMessage: string) => createError({ statusCode: 422, statusMessage })

/**
 * Everything the journal can know about a NIFTY option trade from its entry (and exit) time: spot, the option's
 * premium, the zone price was at (levels as they stood then), tags, grade, the option's measured delta, premium
 * stop/target from the zone, what the scanner's rule did around that time, and candles for chart snapshots.
 */
export async function tradeAssist(q: AssistQuery) {
  const now = Math.floor(Date.now() / 1000)
  const today = istDay(now)
  const day = istDay(q.at)
  const m = istMinute(q.at)
  if (m < OPEN_MIN || m >= CLOSE_MIN) throw bad('Entry time is outside market hours (09:15–15:30 IST)')
  if (q.at > now + 60) throw bad('Entry time is in the future')
  if (q.exitAt !== null && (istDay(q.exitAt) !== day || q.exitAt < q.at)) throw bad('Exit must be later on the same day as the entry')

  const [daily, hist5, raw1m] = await Promise.all([niftyDaily(today, 2), niftyHistory5m(day, 1), day === today ? niftyToday1m() : niftyDay1m(day)])
  const spot1m = raw1m.filter(b => istDay(b.t) === day)
  const spotC = candleAt(spot1m, q.at)
  if (!spotC) throw bad(`No NIFTY candles for ${day} at that time (holiday, or older than Upstox keeps)`)
  const spot = spotC.c
  const before = sessions(hist5.filter(b => istDay(b.t) < day)).slice(-10)
  if (before.length < 3) throw bad('Not enough earlier sessions to build levels for that day')
  const days = [...before.map(s => s.day), day]
  const day5 = aggregate(spot1m, 5)

  // Levels as they stood at the entry: earlier sessions + today's 15m candles that had closed by then.
  const bucket15 = q.at - (q.at % 60) - ((m - OPEN_MIN) % 15) * 60
  const intra15 = withX([...aggregate(before.slice(-9).flatMap(s => s.bars), 15), ...aggregate(spot1m.filter(b => b.t < bucket15), 15)], days)
  const { zones, levels } = buildZones(daily, intra15, day, spot)
  const lines = trendlines(intra15.slice(-6 * 25))
  const x = withX([spotC], days)[0]!.x
  const side: Side = (q.direction === 'BUY') === (q.optionType === 'CE') ? 'LONG' : 'SHORT'

  const level = levelAtEntry({ side, t: q.at, spot, x, spot1m, zones, lines, opts: q.opts })
  const trigger = level ? triggerOf(level, spot1m, day5.filter(b => b.t + 300 <= q.at), q.at) : null
  const info = levels ? dayInfo(day5, levels) : null
  const soFar = levels ? dayInfo(day5.filter(b => b.t <= q.at), levels) : null

  // NIFTY 5m EMA 200 at the entry (earlier sessions warm it up; the entry's own 5m candle counts up to that minute)
  const ema5 = ema([...hist5.filter(b => istDay(b.t) < day), ...aggregate(spot1m.filter(b => b.t <= q.at), 5)].map(b => b.c), 200).at(-1) ?? null
  const ema200 = ema5 === null ? null : { value: ema5, position: emaPosition(spot, ema5) }

  const hist = await history(q.opts)
  const openRow = info ? hist.byOpen.find(r => r.type === info.openType) ?? null : null
  const odds = level && !level.zone.line ? oddsFor(hist.odds, side, level.zone.strength) : null
  const grade = gradeOf({ level, heldPct: odds?.heldPct ?? null, openRow, minRR: q.opts.minRR })
  const confluences = level && info && levels ? confluencesOf(level, { gapDay: info.openType !== 'FLAT', gapOpen: soFar?.gapFilled === false, pdc: levels.pdc }) : []
  // the zone sits on the 200 EMA (within 0.05% of either edge)
  if (level?.atLevel && ema5 !== null && ema5 >= level.zone.low - spot * 0.0005 && ema5 <= level.zone.high + spot * 0.0005) confluences.push('EMA_200')

  // The scanner's rule on that day (levels as at 09:15), and whether it took this same trade.
  const prior15 = withX(aggregate(before.flatMap(s => s.bars), 15), days)
  const openZones = buildZones(daily, prior15, day, day5[0]!.o).zones
  const done = day < today || istMinute(now) >= CLOSE_MIN
  const ruleTrades = runSession(withX(day5.filter(b => b.t + 300 <= now), days), openZones, trendlines(prior15.slice(-6 * 25)), q.opts, done)
  const ruleMatch = ruleTrades.find(t => t.side === side && t.status !== 'SKIPPED' && Math.abs(t.t + 150 - q.at) <= 15 * 60) ?? null

  // The option itself.
  let contract: OptionContract | null = null
  let expiries: string[] = []
  let option: null | {
    atEntry: number | null; atExit: number | null; best: number | null; worst: number | null; lastT: number | null
    delta: number | null; deltaMeasured: boolean; stop: number | null; target: number | null; riskPerUnit: number | null
  } = null
  let optionNote: string | null = null
  try {
    expiries = (await expiriesFrom(day)).slice(0, 4)
    const expiry = q.expiry ?? expiries[0] ?? null
    const strike = q.strike ?? Math.round(spot / 50) * 50
    contract = expiry ? await findContract(expiry, strike, q.optionType) : null
    if (!contract) optionNote = `NIFTY ${strike} ${q.optionType} ${expiry ?? ''} is not in the listed contracts (expired, or that strike isn't listed).`
    else {
      const o1 = (await optionDay1m(contract, day, today)).filter(b => istDay(b.t) === day)
      const ce = candleAt(o1, q.at)
      const xc = q.exitAt ? candleAt(o1, q.exitAt) : null
      const exc = excursion(o1, q.at, q.exitAt ?? Math.min(now, q.at + 86_400), q.direction)
      const measured = measuredDelta(o1, spot1m, q.at)
      const delta = measured ?? 0.5
      const pl = ce && level ? premiumLevels({ premium: ce.c, delta, spotEntry: spot, spotStop: level.setup.stop, spotTarget: level.setup.target, direction: q.direction }) : null
      option = {
        atEntry: ce?.c ?? null, atExit: xc?.c ?? null, best: exc?.best ?? null, worst: exc?.worst ?? null, lastT: o1.at(-1)?.t ?? null,
        delta, deltaMeasured: measured !== null, stop: pl?.stop ?? null, target: pl?.target ?? null, riskPerUnit: pl?.riskPerUnit ?? null,
      }
      if (!ce) optionNote = 'No option candles at that minute.'
    }
  } catch (e) {
    optionNote = `Option data unavailable: ${(e as any)?.statusMessage ?? (e as Error)?.message ?? 'error'}`
  }

  // Candles for the snapshots: the previous session plus this one up to the entry (forming candle included) and up to the exit.
  const prev = before.at(-1)!.bars
  const upTo = (t: number) => withX([...prev, ...aggregate(spot1m.filter(b => b.t <= t), 5)], days)
  const exitSpot = q.exitAt ? candleAt(spot1m, q.exitAt)?.c ?? null : null
  const near = (b: { low: number; high: number }) => b.high >= spot * 0.985 && b.low <= spot * 1.015

  return {
    day,
    side,
    spot: { atEntry: spot, atExit: exitSpot },
    open: info,
    levels,
    level: level && {
      zone: level.zone, kinds: level.kinds, distance: level.distance, atLevel: level.atLevel,
      stop: level.setup.stop, target: level.setup.target, targetBasis: level.setup.targetBasis, rr: level.setup.rr, ok: level.setup.ok,
    },
    trigger,
    confluences,
    ema200,
    grade,
    odds,
    openRecord: openRow ? { type: openRow.type, ...openRow.sides[side] } : null,
    rule: { entry: q.opts.entry, signals: ruleTrades.filter(t => t.status !== 'SKIPPED'), match: ruleMatch },
    contract,
    expiries,
    option,
    optionNote,
    chart: {
      entryBars: upTo(q.at),
      exitBars: q.exitAt ? upTo(q.exitAt) : null,
      zones: zones.filter(z => z.strength >= 2 && near(z)),
      lines,
      marks: { entry: { t: q.at, spot }, exit: q.exitAt && exitSpot !== null ? { t: q.exitAt, spot: exitSpot } : null },
    },
  }
}

export type TradeAssist = Awaited<ReturnType<typeof tradeAssist>>
export type { Bar }
