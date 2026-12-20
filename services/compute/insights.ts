/**
 * "How I make & lose money": pure functions over derived trades (closed trades only, IST trade day).
 * Answers: where does profit come from, where do losses come from, and which habits cost money.
 */
import type { Trade } from '~/types/domain'
import type { BreakdownDimension, BreakdownRow } from '~/types/analytics'
import { summarize, toNum } from '~/utils/finance'
import { tradeDay } from '../derive'
import { breakdown, closedInRange, f2, PSYCH_LABELS, type ATrade, type Filter } from './analytics'

export interface InsightFinding { dimension: string; label: string; netPnl: string; trades: number; winRate: string | null }
export interface TradePoint { id: string; date: string; label: string; netPnl: string; direction: string; optionType: string | null }
export interface Insights {
  totals: {
    trades: number; wins: number; losses: number; breakeven: number
    netPnl: string; grossProfit: string; grossLoss: string; charges: string
    winRate: string | null; avgWin: string | null; avgLoss: string | null
    /** avg win ÷ avg loss */
    payoff: string | null
    /** Win rate needed to break even at this payoff: 1 / (1 + payoff) × 100 */
    breakevenWinRate: string | null
  }
  trades: TradePoint[]
  groups: Record<'position' | 'dte' | 'hour' | 'exitType' | 'weekday' | 'strategy', BreakdownRow[]>
  makers: InsightFinding[]
  leaks: InsightFinding[]
  hold: { winnersMin: number | null; losersMin: number | null }
  discipline: {
    beyondPlan: { count: number; extra: string }
    beforeTarget: { count: number; left: string }
    noStop: { count: number; netPnl: string }
  }
  mistakes: { tag: string; label: string; count: number; netPnl: string }[]
  sentences: string[]
}

const DIM_LABEL: Record<string, string> = { position: 'Position', dte: 'Days to expiry', hour: 'Entry time', exitType: 'Exit', weekday: 'Weekday', strategy: 'Strategy' }
const IGNORE = new Set(['Not recorded', 'Unassigned'])
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const n2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : f2(n))
/** "BUY CE trades", "entries at 09:00–10:00", "trades on Tuesday", "the ORB strategy" … */
export function phrase(f: InsightFinding): string {
  switch (f.dimension) {
    case 'Position': return `${f.label} trades`
    case 'Days to expiry': return `${f.label} trades`
    case 'Entry time': return `entries at ${f.label} IST`
    case 'Exit': return `trades that ended "${f.label}"`
    case 'Weekday': return `trades on ${f.label}`
    case 'Strategy': return `the "${f.label}" strategy`
    default: return f.label
  }
}
const inr = (n: number) => `₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`

export function insights(all: ATrade[], f: Filter): Insights {
  const list = closedInRange(all, f)
  const nets = list.map(t => toNum(t.netPnl))
  const s = summarize(nets)
  const charges = list.reduce((a, t) => a + toNum(t.charges), 0)
  const payoff = s.avgWin !== null && s.avgLoss ? s.avgWin / s.avgLoss : null

  const dims = ['position', 'dte', 'hour', 'exitType', 'weekday', 'strategy'] as const
  const groups = Object.fromEntries(dims.map(d => [d, breakdown(list, {}, d as BreakdownDimension).rows])) as Insights['groups']
  if (groups.dte) groups.dte.sort((a, b) => a.key.localeCompare(b.key))

  // Findings: groups with enough trades to mean something (≥3, or ≥2 while the journal is small).
  const minTrades = list.length < 15 ? 2 : 3
  const candidates: InsightFinding[] = dims.flatMap(d => (groups[d] as BreakdownRow[])
    // Target hit / stop loss hit are winners / losers by definition, so they aren't findings.
    .filter(r => r.trades >= minTrades && !IGNORE.has(r.label) && !(d === 'exitType' && (r.key === 'TARGET' || r.key === 'STOP_LOSS')))
    .map(r => ({ dimension: DIM_LABEL[d]!, label: r.label, netPnl: r.netPnl, trades: r.trades, winRate: r.winRate })))
  const makers = candidates.filter(c => toNum(c.netPnl) > 0).sort((a, b) => toNum(b.netPnl) - toNum(a.netPnl)).slice(0, 4)
  const leaks = candidates.filter(c => toNum(c.netPnl) < 0).sort((a, b) => toNum(a.netPnl) - toNum(b.netPnl)).slice(0, 4)

  const minutes = (t: Trade) => (t.closedAt ? (Date.parse(t.closedAt) - Date.parse(t.openedAt)) / 60_000 : null)
  const winners = list.filter(t => toNum(t.netPnl) > 0.005), losers = list.filter(t => toNum(t.netPnl) < -0.005)
  const hold = {
    winnersMin: avg(winners.map(minutes).filter((m): m is number => m !== null)),
    losersMin: avg(losers.map(minutes).filter((m): m is number => m !== null)),
  }

  // Discipline: losses bigger than planned risk; winners closed before target; trades without a stop.
  let beyondCount = 0, beyondExtra = 0
  for (const t of losers) {
    const risk = toNum(t.plannedRisk)
    const loss = Math.abs(toNum(t.netPnl))
    if (risk > 0 && loss > risk * 1.1) { beyondCount++; beyondExtra += loss - risk }
  }
  let btCount = 0, btLeft = 0
  for (const t of winners) {
    if (!t.target || t.avgExitPrice === null) continue
    const tg = toNum(t.target), ex = toNum(t.avgExitPrice)
    const short = t.direction === 'BUY' ? tg - ex : ex - tg
    if (short > 0) { btCount++; btLeft += short * toNum(t.totalExitQty) }
  }
  const noStop = list.filter(t => !t.stopLoss)
  const noStopNet = noStop.reduce((a, t) => a + toNum(t.netPnl), 0)

  const mm = new Map<string, { count: number; net: number }>()
  for (const t of list) for (const m of t.mistakes) { const e = mm.get(m) ?? { count: 0, net: 0 }; e.count++; e.net += toNum(t.netPnl); mm.set(m, e) }
  const mistakes = [...mm.entries()].map(([tag, e]) => ({ tag, label: PSYCH_LABELS[tag] ?? tag, count: e.count, netPnl: f2(e.net) }))
    .sort((a, b) => toNum(a.netPnl) - toNum(b.netPnl))

  // Plain-language summary.
  const out: string[] = []
  if (s.total) {
    if (s.winRate !== null && payoff !== null) {
      const need = 100 / (1 + payoff)
      out.push(`You win ${s.winRate.toFixed(0)}% of trades. An average win (${inr(s.avgWin!)}) is ${payoff.toFixed(2)}× an average loss (${inr(s.avgLoss!)}), so you need ${need.toFixed(0)}% wins to break even. You are ${s.winRate >= need ? 'above' : 'below'} that.`)
    }
    if (makers[0]) out.push(`Your best money comes from ${phrase(makers[0])}: +${inr(toNum(makers[0].netPnl))} over ${makers[0].trades} trades.`)
    if (leaks[0]) out.push(`You lose the most on ${phrase(leaks[0])}: −${inr(toNum(leaks[0].netPnl))} over ${leaks[0].trades} trades.`)
    if (hold.winnersMin && hold.losersMin && hold.losersMin > hold.winnersMin * 1.3) out.push(`You hold losing trades ${(hold.losersMin / hold.winnersMin).toFixed(1)}× longer than winning ones.`)
    if (beyondCount) out.push(`${beyondCount} loss${beyondCount === 1 ? '' : 'es'} went past your planned risk, costing ${inr(beyondExtra)} more than planned.`)
    if (btCount) out.push(`${btCount} winner${btCount === 1 ? ' was' : 's were'} closed before the target, leaving about ${inr(btLeft)} on the table.`)
    if (noStop.length) out.push(`${noStop.length} trade${noStop.length === 1 ? '' : 's'} had no stop loss (net ${noStopNet < 0 ? '−' : '+'}${inr(noStopNet)}).`)
    if (s.grossProfit > 0 && charges > 0) out.push(`Charges took ${inr(charges)}, ${((charges / s.grossProfit) * 100).toFixed(0)}% of your gross profit.`)
  }

  return {
    totals: {
      trades: s.total, wins: s.wins, losses: s.losses, breakeven: s.breakeven,
      netPnl: f2(s.net), grossProfit: f2(s.grossProfit), grossLoss: f2(s.grossLoss), charges: f2(charges),
      winRate: n2(s.winRate), avgWin: n2(s.avgWin), avgLoss: n2(s.avgLoss),
      payoff: n2(payoff), breakevenWinRate: payoff === null ? null : f2(100 / (1 + payoff)),
    },
    trades: list.map(t => ({ id: t.id, date: tradeDay(t), label: t.symbol, netPnl: t.netPnl, direction: t.direction, optionType: t.optionType })),
    groups, makers, leaks, hold,
    discipline: {
      beyondPlan: { count: beyondCount, extra: f2(beyondExtra) },
      beforeTarget: { count: btCount, left: f2(btLeft) },
      noStop: { count: noStop.length, netPnl: f2(noStopNet) },
    },
    mistakes, sentences: out,
  }
}
