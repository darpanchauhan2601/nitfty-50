/**
 * What Claude reads for the AI coach, the trade review and the next-trade check.
 * Pure functions over derived trades. Every number here is computed by the app (exact, from your records);
 * Claude only explains them and finds patterns, it never calculates stats itself.
 * Kept compact (grouped stats + short trade lines) so a request stays small and cheap.
 */
import { CONFLUENCES, ENTRY_TRIGGERS, MARKET_OPEN_TYPES, type PreMarketPlan } from '~/shared/records'
import { toNum } from '~/utils/finance'
import { EMA_ALIGNMENT_LABEL } from '~/utils/nifty'
import { tradeDay } from '../derive'
import { PSYCH_LABELS, type ATrade } from './analytics'

export interface GroupStat { key: string; trades: number; wins: number; losses: number; winRate: number | null; netPnl: number; avgPnl: number | null }
export interface HistoryStats {
  closedTrades: number; wins: number; losses: number; winRate: number | null; netPnl: number; avgWin: number | null; avgLoss: number | null
  from: string | null; to: string | null
  groups: Record<string, GroupStat[]>
}
export interface StrategyRules { name: string; entryRules?: string | null; exitRules?: string | null; stopLossRules?: string | null; targetRules?: string | null; marketConditions?: string | null; description?: string | null }
export interface RiskRules { maxTradesPerDay?: string | number | null; maxDailyLoss?: string | number | null; maxLossPerTrade?: string | number | null; riskPerTradePct?: string | number | null; [k: string]: unknown }

/** A trade you are thinking of taking (Next trade check). */
export interface Candidate {
  direction: 'BUY' | 'SELL'; optionType: 'CE' | 'PE'
  levelType: string | null       // SUPPORT | RESISTANCE | PDH | PDL | PDC | OTHER
  levelPrice: string | null
  ema200Position: 'ABOVE' | 'AT' | 'BELOW' | null
  entryTrigger: string | null
  confluences: string[]
  atPreMarkedLevel: boolean | null
  stopLoss?: string | null; target?: string | null; strike?: string | null
  note?: string | null
}

const closed = (ts: ATrade[]) => ts.filter(t => t.status === 'CLOSED')
const r0 = (n: number) => Math.round(n)
const r1 = (n: number) => Math.round(n * 10) / 10
const label = (list: readonly { v: string; l: string }[], v: string | null | undefined) => (v ? list.find(x => x.v === v)?.l ?? v : null)
export const triggerLabel = (v: string | null | undefined) => label(ENTRY_TRIGGERS, v)
export const confluenceName = (v: string) => label(CONFLUENCES, v) ?? v
export const istHour = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).getUTCHours() + new Date(new Date(iso).getTime() + 330 * 60_000).getUTCMinutes() / 60
export const timeBucket = (iso: string) => { const h = istHour(iso); return h < 10 ? '09:15–10:00' : h < 11.5 ? '10:00–11:30' : h < 13.5 ? '11:30–13:30' : '13:30–15:30' }
export const confluenceBucket = (n: number) => (n >= 3 ? '3+' : String(n))

/** 1 = first trade of that IST day. */
export function tradeNumbers(ts: ATrade[]): Map<string, number> {
  const byDay = new Map<string, ATrade[]>()
  for (const t of [...ts].sort((a, b) => a.openedAt.localeCompare(b.openedAt))) {
    const d = tradeDay(t); byDay.set(d, [...(byDay.get(d) ?? []), t])
  }
  const out = new Map<string, number>()
  for (const list of byDay.values()) list.forEach((t, i) => out.set(t.id, i + 1))
  return out
}

/** Net P&L of trades closed earlier on the same IST day (0 for the first trade). */
function lossesBefore(t: ATrade, all: ATrade[]): number {
  const d = tradeDay(t)
  return all.filter(x => x.status === 'CLOSED' && x.id !== t.id && tradeDay(x) === d && (x.closedAt ?? x.openedAt) <= t.openedAt && toNum(x.netPnl) < 0).length
}

function group(ts: ATrade[], keyOf: (t: ATrade) => string | null): GroupStat[] {
  const m = new Map<string, ATrade[]>()
  for (const t of ts) { const k = keyOf(t); if (k) m.set(k, [...(m.get(k) ?? []), t]) }
  return [...m.entries()].map(([key, list]) => {
    const nets = list.map(x => toNum(x.netPnl))
    const wins = nets.filter(n => n > 0).length, losses = nets.filter(n => n < 0).length
    const net = nets.reduce((a, b) => a + b, 0)
    return { key, trades: list.length, wins, losses, winRate: list.length ? r1((wins / list.length) * 100) : null, netPnl: r0(net), avgPnl: list.length ? r0(net / list.length) : null }
  }).sort((a, b) => b.trades - a.trades || b.netPnl - a.netPnl)
}

/** Exact stats from closed trades, grouped by everything the journal records. */
export function historyStats(all: ATrade[]): HistoryStats {
  const ts = closed(all)
  const nums = tradeNumbers(all)
  const nets = ts.map(t => toNum(t.netPnl))
  const winsN = nets.filter(n => n > 0), lossN = nets.filter(n => n < 0)
  const days = ts.map(t => tradeDay(t)).sort()
  return {
    closedTrades: ts.length, wins: winsN.length, losses: lossN.length,
    winRate: ts.length ? r1((winsN.length / ts.length) * 100) : null,
    netPnl: r0(nets.reduce((a, b) => a + b, 0)),
    avgWin: winsN.length ? r0(winsN.reduce((a, b) => a + b, 0) / winsN.length) : null,
    avgLoss: lossN.length ? r0(lossN.reduce((a, b) => a + b, 0) / lossN.length) : null,
    from: days[0] ?? null, to: days[days.length - 1] ?? null,
    groups: {
      'position': group(ts, t => `${t.direction} ${t.optionType ?? ''}`.trim()),
      'entry trigger': group(ts, t => triggerLabel(t.entryTrigger)),
      'vs 200 EMA': group(ts, t => (t.emaAlignment ? EMA_ALIGNMENT_LABEL[t.emaAlignment] : null)),
      'confluence count': group(ts, t => (t.confluences?.length || t.entryTrigger || t.setupGrade ? confluenceBucket(t.confluences?.length ?? 0) : null)),
      'confluence': ts.some(t => t.confluences?.length) ? groupMulti(ts, t => (t.confluences ?? []).map(confluenceName)) : [],
      'waited at pre-marked level': group(ts, t => (t.atPreMarkedLevel === true ? 'Yes, waited' : t.atPreMarkedLevel === false ? 'No, chased' : null)),
      'setup grade': group(ts, t => t.setupGrade ?? null),
      'moneyness': group(ts, t => t.moneyness ?? null),
      'market open': group(ts, t => label(MARKET_OPEN_TYPES, t.marketOpenType)),
      'trade number of the day': group(ts, t => { const n = nums.get(t.id) ?? 1; return n >= 3 ? '3rd or later' : n === 2 ? '2nd' : '1st' }),
      'after losses earlier that day': group(ts, t => { const n = lossesBefore(t, all); return n >= 2 ? 'after 2+ losses' : n === 1 ? 'after 1 loss' : 'no loss yet' }),
      'entry time (IST)': group(ts, t => timeBucket(t.openedAt)),
      'exit': group(ts, t => t.exitType ?? null),
      'stop loss set': group(ts, t => (t.stopLoss ? 'with SL' : 'no SL')),
      'mistake tagged': groupMulti(ts, t => t.mistakes.map(m => PSYCH_LABELS[m] ?? m)),
      'strategy': group(ts, t => t.strategyName ?? null),
    },
  }
}
function groupMulti(ts: ATrade[], keysOf: (t: ATrade) => string[]): GroupStat[] {
  const expanded: ATrade[] = []
  const keys = new Map<ATrade, string>()
  for (const t of ts) for (const k of keysOf(t)) { const c = { ...t }; expanded.push(c); keys.set(c, k) }
  return group(expanded, t => keys.get(t) ?? null)
}

/** One short line per trade, newest first. */
export function tradeLine(t: ATrade, n?: number): string {
  const bits = [
    `${tradeDay(t)} ${timeBucket(t.openedAt)}${n ? ` #${n} of day` : ''}`,
    `${t.direction} ${t.strike ?? ''} ${t.optionType ?? ''}`.replace(/\s+/g, ' ').trim(),
    t.status === 'CLOSED' ? `net ₹${r0(toNum(t.netPnl))}` : t.status,
    t.rMultiple ? `${toNum(t.rMultiple).toFixed(2)}R` : null,
    t.entryTrigger ? `trigger: ${triggerLabel(t.entryTrigger)}` : null,
    t.emaAlignment ? EMA_ALIGNMENT_LABEL[t.emaAlignment] : null,
    t.confluences?.length ? `confluences: ${t.confluences.map(confluenceName).join(', ')}` : null,
    t.atPreMarkedLevel === true ? 'waited at level' : t.atPreMarkedLevel === false ? 'chased' : null,
    t.setupGrade ? `grade ${t.setupGrade}` : null,
    t.moneyness ? t.moneyness : null,
    t.exitType ? `exit: ${t.exitType}` : null,
    t.stopLoss ? null : 'no SL',
    t.mistakes.length ? `mistakes: ${t.mistakes.map(m => PSYCH_LABELS[m] ?? m).join(', ')}` : null,
    t.notes ? `note: ${String(t.notes).slice(0, 120)}` : null,
  ]
  return bits.filter(Boolean).join(' | ')
}
export function recentLines(all: ATrade[], max = 30): string[] {
  const nums = tradeNumbers(all)
  return [...all].sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, max).map(t => tradeLine(t, nums.get(t.id)))
}

/**
 * Your past trades that look like this candidate, from the closest match to the loosest.
 * Exact numbers for the "Your history for this setup" panel (shown without AI) and for Claude.
 */
export function similarSetups(all: ATrade[], c: Candidate): { level: string; stat: GroupStat | null }[] {
  const ts = closed(all)
  const bias = (c.direction === 'BUY') === (c.optionType === 'CE') ? 'BULLISH' : 'BEARISH'
  const align = (pos: string | null) => (!pos ? null : pos === 'AT' ? 'AT_EMA' : (pos === 'ABOVE') === (bias === 'BULLISH') ? 'WITH_TREND' : 'COUNTER_TREND')
  const cAlign = align(c.ema200Position)
  const same = (t: ATrade) => t.direction === c.direction && t.optionType === c.optionType
  const tiers: [string, (t: ATrade) => boolean][] = [
    [`${c.direction} ${c.optionType}${c.entryTrigger ? `, ${triggerLabel(c.entryTrigger)}` : ''}${cAlign ? `, ${EMA_ALIGNMENT_LABEL[cAlign as keyof typeof EMA_ALIGNMENT_LABEL]}` : ''}${c.atPreMarkedLevel !== null ? (c.atPreMarkedLevel ? ', waited at level' : ', chased') : ''}`,
      t => same(t) && (!c.entryTrigger || t.entryTrigger === c.entryTrigger) && (!cAlign || t.emaAlignment === cAlign) && (c.atPreMarkedLevel === null || t.atPreMarkedLevel === c.atPreMarkedLevel)],
    [`${c.direction} ${c.optionType}${cAlign ? `, ${EMA_ALIGNMENT_LABEL[cAlign as keyof typeof EMA_ALIGNMENT_LABEL]}` : ''}`, t => same(t) && (!cAlign || t.emaAlignment === cAlign)],
    [`Any position${c.entryTrigger ? `, ${triggerLabel(c.entryTrigger)}` : ''}`, t => !c.entryTrigger || t.entryTrigger === c.entryTrigger],
    [`${c.confluences.length >= 3 ? '3+' : c.confluences.length} confluence${c.confluences.length === 1 ? '' : 's'}`, t => confluenceBucket(t.confluences?.length ?? 0) === confluenceBucket(c.confluences.length)],
    [`All ${c.direction} ${c.optionType} trades`, same],
  ]
  const seen = new Set<string>()
  return tiers.filter(([lvl]) => !seen.has(lvl) && seen.add(lvl)).map(([level, fn]) => ({ level, stat: group(ts.filter(fn), () => level)[0] ?? null }))
}

/** What's already happened today (rules like "stop after 2 losses" depend on it). */
export function todayState(all: ATrade[], day: string) {
  const ts = all.filter(t => tradeDay(t) === day)
  const cl = ts.filter(t => t.status === 'CLOSED')
  const nets = cl.map(t => toNum(t.netPnl))
  let streak = 0
  for (const n of [...nets].reverse()) { if (n < 0) streak++; else break }
  return { tradesToday: ts.length, openNow: ts.filter(t => t.status === 'OPEN').length, netToday: r0(nets.reduce((a, b) => a + b, 0)), lossesToday: nets.filter(n => n < 0).length, lossStreakNow: streak }
}

export function planText(p: PreMarketPlan | null | undefined): string {
  if (!p) return 'No pre-market plan saved for this day.'
  return [
    p.pdc && `PDC ${p.pdc}`, p.pdh && `PDH ${p.pdh}`, p.pdl && `PDL ${p.pdl}`,
    p.supports?.length && `Supports ${p.supports.join(', ')}`, p.resistances?.length && `Resistances ${p.resistances.join(', ')}`,
    p.ema200Bias && `200 EMA bias ${p.ema200Bias}`, p.marketOpenType && `Open ${p.marketOpenType}`, p.indiaVix && `VIX ${p.indiaVix}`,
    p.noTradeZones && `No-trade zones: ${p.noTradeZones}`, p.planNotes && `Plan: ${p.planNotes}`,
  ].filter(Boolean).join('\n')
}

export function rulesText(strategies: StrategyRules[], risk: RiskRules | null): string {
  const s = strategies.map(x => [
    `Strategy "${x.name}"`, x.description && `  about: ${x.description}`, x.entryRules && `  entry: ${x.entryRules}`, x.exitRules && `  exit: ${x.exitRules}`,
    x.stopLossRules && `  stop loss: ${x.stopLossRules}`, x.targetRules && `  target: ${x.targetRules}`, x.marketConditions && `  market: ${x.marketConditions}`,
  ].filter(Boolean).join('\n'))
  const r = risk ? Object.entries(risk).filter(([k, v]) => v !== null && v !== '' && v !== undefined && !['id', 'createdAt', 'updatedAt', 'deletedAt'].includes(k) && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(', ') : ''
  return [s.join('\n') || 'No written strategy rules yet.', r ? `Risk settings: ${r}` : ''].filter(Boolean).join('\n')
}

/** Compact text block of the stats (only groups with data). */
export function statsText(h: HistoryStats): string {
  const head = `Closed trades: ${h.closedTrades} (${h.from ?? '—'} to ${h.to ?? '—'}), wins ${h.wins}, losses ${h.losses}, win rate ${h.winRate ?? '—'}%, net ₹${h.netPnl}, avg win ₹${h.avgWin ?? '—'}, avg loss ₹${h.avgLoss ?? '—'}`
  const body = Object.entries(h.groups).filter(([, rows]) => rows.length).map(([dim, rows]) =>
    `${dim}:\n${rows.map(r => `  ${r.key}: ${r.trades} trades, ${r.wins}W/${r.losses}L, win ${r.winRate ?? '—'}%, net ₹${r.netPnl}, avg ₹${r.avgPnl ?? '—'}`).join('\n')}`)
  return [head, ...body].join('\n')
}

export function candidateText(c: Candidate): string {
  return [
    `${c.direction} NIFTY ${c.strike ?? ''} ${c.optionType}`.replace(/\s+/g, ' '),
    c.levelType && `At level: ${c.levelType}${c.levelPrice ? ` ${c.levelPrice}` : ''}`,
    c.ema200Position && `NIFTY vs 200 EMA: ${c.ema200Position}`,
    c.entryTrigger && `Entry trigger: ${triggerLabel(c.entryTrigger)}`,
    c.confluences.length ? `Confluences: ${c.confluences.map(confluenceName).join(', ')}` : 'Confluences: none',
    c.atPreMarkedLevel !== null && `Level was pre-marked in the plan: ${c.atPreMarkedLevel ? 'yes' : 'no'}`,
    c.stopLoss && `Planned SL (premium): ${c.stopLoss}`, c.target && `Planned target (premium): ${c.target}`,
    c.note && `Note: ${c.note}`,
  ].filter(Boolean).join('\n')
}
