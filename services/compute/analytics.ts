/**
 * Pure analytics over derived trades + account records. No I/O: services/local/analytics.ts loads
 * records and calls these, and tests/analytics.test.ts checks them with hand-computed fixtures.
 *
 * Shared rules (see docs/api/analytics.md):
 * - Win/loss statistics use CLOSED trades only. A trade's day is tradeDay(): IST exit date for closed trades.
 * - Outcome: |net| ≤ ₹0.005 is breakeven (utils/finance `outcome`). Breakeven counts toward totals and breaks streaks.
 * - Deposits, withdrawals and adjustments change capital and balance, never P&L, return, or drawdown.
 * - Hour and weekday use the IST entry time (openedAt).
 */
import type { Trade } from '~/types/domain'
import type {
  AnalyticsSummary, Breakdown, BreakdownDimension, BreakdownRow, CalendarMonth, CashFlowMarker, DailyRow,
  EquitySeries, MonthlyRow, PsychologyAnalytics, PsychologyRow, RiskAlert, RiskStatus,
} from '~/types/analytics'
import type { RiskLimitKey, RiskLimitStatus, RiskSettings } from '~/types/planning'
import { MISTAKE_LABELS } from '~/types/planning'
import type { BreakdownRow as ReportBreakdownRow, MistakeRow, Report, ReportPeriod } from '~/types/reports'
import { currentStreak, maxDrawdown, outcome, summarize, toNum } from '~/utils/finance'
import { istDate, tradeDay } from '../derive'
import { dteBucket } from '~/utils/nifty'
import { EXIT_TYPES } from '~/types/domain'
import { ENTRY_TRIGGERS, MARKET_OPEN_TYPES } from '~/shared/records'

/* ───────────────────────── inputs ───────────────────────── */

/** A derived trade plus the psychology tags read from its journal. */
export type ATrade = Trade & { mistakes: string[] }

export interface AccountLite { id: string; openingBalance: string | number | null }
export interface TxnLite { accountId: string; type: 'DEPOSIT' | 'WITHDRAWAL' | 'ADJUSTMENT'; amount: string | number; occurredAt: string }
export interface Filter { from?: string | null; to?: string | null; accountId?: string | null }

/** Extra psychology tag for journals that say the plan wasn't followed. */
export const NO_PLAN = 'NO_PLAN'
export const PSYCH_LABELS: Record<string, string> = { ...MISTAKE_LABELS, [NO_PLAN]: "Didn't follow plan" }

/**
 * Psychology tags for one trade: journal.mistakes[] plus the yes/no journal questions
 * (fomo → FOMO, revenge → REVENGE, movedStopLoss → SL_VIOLATION, exitedEarly → EARLY_EXIT, followedPlan=false → NO_PLAN).
 */
export function mistakesOf(journal: Record<string, any> | null | undefined): string[] {
  if (!journal) return []
  const s = new Set<string>(Array.isArray(journal.mistakes) ? journal.mistakes.filter((m: unknown) => typeof m === 'string') : [])
  if (journal.fomo === true) s.add('FOMO')
  if (journal.revenge === true) s.add('REVENGE')
  if (journal.movedStopLoss === true) s.add('SL_VIOLATION')
  if (journal.exitedEarly === true) s.add('EARLY_EXIT')
  if (journal.followedPlan === false) s.add(NO_PLAN)
  return [...s]
}

/* ───────────────────────── small helpers ───────────────────────── */

/** 2-dp string, rounding halves away from zero (like PostgreSQL round(numeric, 2)). */
export const f2 = (n: number) => { const r = (Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-9)) / 100; return (Object.is(r, -0) ? 0 : r).toFixed(2) }
const n2 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? null : f2(n))
const net = (t: Trade) => toNum(t.netPnl)
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const IST_MS = 330 * 60_000
export const istHour = (iso: string) => new Date(new Date(iso).getTime() + IST_MS).getUTCHours()
/** 1 = Monday … 7 = Sunday (IST). */
export const istWeekday = (iso: string) => ((new Date(new Date(iso).getTime() + IST_MS).getUTCDay() + 6) % 7) + 1
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const shiftDay = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const mondayOf = (ymd: string) => shiftDay(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7))

const byAccount = <T extends { accountId: string }>(xs: T[], f: Filter) => (f.accountId ? xs.filter(x => x.accountId === f.accountId) : xs)
export const closedTrades = <T extends Trade>(ts: T[], f: Filter = {}) =>
  byAccount(ts, f).filter(t => t.status === 'CLOSED').sort((a, b) => (a.closedAt ?? '').localeCompare(b.closedAt ?? ''))
/** Closed trades whose IST trade day lies in [from, to] (inclusive), in close order. */
export function closedInRange<T extends Trade>(ts: T[], f: Filter): T[] {
  return closedTrades(ts, f).filter(t => { const d = tradeDay(t); return (!f.from || d >= f.from) && (!f.to || d <= f.to) })
}

/** Max winning/losing run in chronological order; breakeven resets both. */
export function maxStreaks(nets: number[]): { win: number; loss: number } {
  let w = 0, l = 0, cw = 0, cl = 0
  for (const x of nets) {
    const o = outcome(x)
    if (o === 'WIN') { cw++; cl = 0 } else if (o === 'LOSS') { cl++; cw = 0 } else { cw = 0; cl = 0 }
    w = Math.max(w, cw); l = Math.max(l, cl)
  }
  return { win: w, loss: l }
}

/** Per-IST-day totals for closed trades (already filtered), ascending by date. */
export function dailyRows(ts: Trade[]): DailyRow[] {
  const m = new Map<string, { net: number; trades: number; wins: number; losses: number }>()
  for (const t of ts) {
    const d = tradeDay(t)
    const r = m.get(d) ?? { net: 0, trades: 0, wins: 0, losses: 0 }
    const o = outcome(net(t))
    r.net += net(t); r.trades++; if (o === 'WIN') r.wins++; if (o === 'LOSS') r.losses++
    m.set(d, r)
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, r]) => ({ date, netPnl: f2(r.net), trades: r.trades, wins: r.wins, losses: r.losses }))
}

/* ───────────────────────── capital ───────────────────────── */

const signed = (t: TxnLite) => (t.type === 'WITHDRAWAL' ? -Math.abs(toNum(t.amount)) : t.type === 'DEPOSIT' ? Math.abs(toNum(t.amount)) : toNum(t.amount))
export const openingOf = (accounts: AccountLite[], f: Filter) => sum((f.accountId ? accounts.filter(a => a.id === f.accountId) : accounts).map(a => toNum(a.openingBalance ?? 0)))
/** Cash flows by IST date, optionally bounded. `before` is exclusive; `from`/`to` are inclusive. */
function flows(txns: TxnLite[], f: Filter, opts: { before?: string; from?: string | null; to?: string | null }) {
  return byAccount(txns, f).filter(t => {
    const d = istDate(t.occurredAt)
    return (!opts.before || d < opts.before) && (!opts.from || d >= opts.from) && (!opts.to || d <= opts.to)
  })
}
const flowTotals = (xs: TxnLite[]) => ({
  deposits: sum(xs.filter(x => x.type === 'DEPOSIT').map(x => Math.abs(toNum(x.amount)))),
  withdrawals: sum(xs.filter(x => x.type === 'WITHDRAWAL').map(x => Math.abs(toNum(x.amount)))),
  adjustments: sum(xs.filter(x => x.type === 'ADJUSTMENT').map(x => toNum(x.amount))),
})

/**
 * Capital available at the start of `from`: opening balances + every cash flow before `from` + realized P&L of trades
 * closed before `from`. This is the base of the trading-only equity curve, drawdown % and return %.
 */
export function startingCapital(trades: Trade[], accounts: AccountLite[], txns: TxnLite[], f: Filter): number {
  const opening = openingOf(accounts, f)
  if (!f.from) return opening
  const priorFlows = sum(flows(txns, f, { before: f.from }).map(signed))
  const priorPnl = sum(closedTrades(trades, f).filter(t => tradeDay(t) < f.from!).map(net))
  return opening + priorFlows + priorPnl
}

/* ───────────────────────── summary ───────────────────────── */

export function summary(trades: Trade[], accounts: AccountLite[], txns: TxnLite[], f: Filter, today: string): AnalyticsSummary {
  const list = closedInRange(trades, f)
  const nets = list.map(net)
  const s = summarize(nets)
  const streaks = maxStreaks(nets)
  const cur = currentStreak(nets)
  const start = startingCapital(trades, accounts, txns, f)
  const dd = maxDrawdown(start, nets)
  const days = dailyRows(list)
  const months = new Set(days.map(d => d.date.slice(0, 7)))
  const best = days.length ? days.reduce((a, b) => (toNum(b.netPnl) > toNum(a.netPnl) ? b : a)) : null
  const worst = days.length ? days.reduce((a, b) => (toNum(b.netPnl) < toNum(a.netPnl) ? b : a)) : null
  const rs = list.filter(t => t.rMultiple !== null).map(t => toNum(t.rMultiple))

  // Capital is all-time up to `to` (not limited by `from`).
  const upTo = flowTotals(flows(txns, f, { to: f.to ?? null }))
  const opening = openingOf(accounts, f)
  const netCapital = opening + upTo.deposits - upTo.withdrawals + upTo.adjustments
  const realized = sum(closedTrades(trades, f).filter(t => !f.to || tradeDay(t) <= f.to).map(net))
  const open = byAccount(trades, f).filter(t => t.status === 'OPEN')
  const withLtp = open.filter(t => t.unrealizedPnl !== null)

  const periodNet = (from: string, to: string) => sum(closedInRange(trades, { ...f, from, to }).map(net))
  return {
    capital: {
      openingBalance: f2(opening), deposits: f2(upTo.deposits), withdrawals: f2(upTo.withdrawals), adjustments: f2(upTo.adjustments),
      netCapital: f2(netCapital), realizedPnl: f2(realized), currentBalance: f2(netCapital + realized),
      unrealizedPnl: withLtp.length ? f2(sum(withLtp.map(t => toNum(t.unrealizedPnl)))) : null,
      openTrades: open.length,
    },
    periods: { today: f2(periodNet(today, today)), week: f2(periodNet(mondayOf(today), today)), month: f2(periodNet(`${today.slice(0, 7)}-01`, today)) },
    stats: {
      totalTrades: s.total, wins: s.wins, losses: s.losses, breakeven: s.breakeven,
      winRate: n2(s.winRate), lossRate: n2(s.lossRate),
      grossProfit: f2(s.grossProfit), grossLoss: f2(s.grossLoss), charges: f2(sum(list.map(t => toNum(t.charges)))), netPnl: f2(s.net),
      avgWin: n2(s.avgWin), avgLoss: n2(s.avgLoss), largestWin: n2(s.largestWin), largestLoss: n2(s.largestLoss),
      profitFactor: n2(s.profitFactor), expectancy: n2(s.expectancy),
      avgR: rs.length ? f2(sum(rs) / rs.length) : null,
      maxWinStreak: streaks.win, maxLossStreak: streaks.loss, currentStreak: cur,
      maxDrawdown: f2(dd.amount), maxDrawdownPct: n2(dd.pct),
      recoveryFactor: dd.amount > 0 ? f2(s.net / dd.amount) : null,
      tradingDays: days.length,
      dailyAvg: days.length ? f2(s.net / days.length) : null,
      monthlyAvg: months.size ? f2(s.net / months.size) : null,
      bestDay: best ? { date: best.date, netPnl: best.netPnl } : null,
      worstDay: worst ? { date: worst.date, netPnl: worst.netPnl } : null,
    },
  }
}

/* ───────────────────────── equity curve ───────────────────────── */

/** Daily trading-only equity: start = startingCapital(from); each day adds realized net P&L. Cash flows are markers, not steps. */
export function equity(trades: Trade[], accounts: AccountLite[], txns: TxnLite[], f: Filter): EquitySeries {
  const start = startingCapital(trades, accounts, txns, f)
  let eq = start, peak = start, cum = 0
  const points = dailyRows(closedInRange(trades, f)).map((d) => {
    const x = toNum(d.netPnl)
    eq += x; cum += x; if (eq > peak) peak = eq
    return { date: d.date, netPnl: d.netPnl, equity: f2(eq), cumReturnPct: start > 0 ? f2((cum / start) * 100) : null, drawdown: f2(peak - eq) }
  })
  const markers: CashFlowMarker[] = flows(txns, f, { from: f.from ?? null, to: f.to ?? null })
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
    .map(t => ({ date: istDate(t.occurredAt), type: t.type, amount: f2(Math.abs(toNum(t.amount))) }))
  return { startEquity: f2(start), points, flows: markers }
}

/* ───────────────────────── monthly / breakdown ───────────────────────── */

function groupStats(list: Trade[]) {
  const s = summarize(list.map(net))
  return { s, charges: sum(list.map(t => toNum(t.charges))) }
}

export function monthly(trades: Trade[], f: Filter): MonthlyRow[] {
  const m = new Map<string, Trade[]>()
  for (const t of closedInRange(trades, f)) { const k = tradeDay(t).slice(0, 7); m.set(k, [...(m.get(k) ?? []), t]) }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, l]) => {
    const { s, charges } = groupStats(l)
    return {
      month, netPnl: f2(s.net), grossProfit: f2(s.grossProfit), grossLoss: f2(s.grossLoss), charges: f2(charges),
      trades: s.total, wins: s.wins, losses: s.losses, winRate: n2(s.winRate), profitFactor: n2(s.profitFactor), expectancy: n2(s.expectancy),
    }
  })
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const KEY_OF: Record<BreakdownDimension, (t: Trade) => [string, string]> = {
  exitType: t => [t.exitType ?? 'none', EXIT_TYPES.find(e => e.v === t.exitType)?.l ?? 'Not recorded'],
  optionType: t => [t.optionType ?? '?', t.optionType ?? 'Unknown'],
  direction: t => [t.direction, t.direction],
  position: t => [`${t.direction} ${t.optionType ?? '?'}`, `${t.direction} ${t.optionType ?? '?'}`],
  dte: (t) => { const d = t.daysToExpiry; const k = d === null ? 9 : d <= 0 ? 0 : d === 1 ? 1 : d <= 3 ? 2 : 4; return [String(k), dteBucket(d)] },
  strategy: t => [t.strategyId ?? 'none', t.strategyName ?? 'Unassigned'],
  setup: t => [t.setupId ?? 'none', t.setupName ?? 'Unassigned'],
  hour: (t) => { const h = istHour(t.openedAt); return [pad2(h), `${pad2(h)}:00–${pad2((h + 1) % 24)}:00`] },
  weekday: (t) => { const d = istWeekday(t.openedAt); return [String(d), WEEKDAYS[d - 1]!] },
  openType: t => [t.marketOpenType ?? 'none', MARKET_OPEN_TYPES.find(o => o.v === t.marketOpenType)?.l ?? 'Not recorded'],
  entryTrigger: t => [t.entryTrigger ?? 'none', ENTRY_TRIGGERS.find(o => o.v === t.entryTrigger)?.l ?? 'Not recorded'],
}
export const isDimension = (d: unknown): d is BreakdownDimension => typeof d === 'string' && d in KEY_OF

function grouped(list: Trade[], keyOf: (t: Trade) => [string, string]) {
  const g = new Map<string, { label: string; list: Trade[] }>()
  for (const t of list) { const [k, l] = keyOf(t); const e = g.get(k) ?? { label: l, list: [] }; e.list.push(t); g.set(k, e) }
  return g
}

export function breakdown(trades: Trade[], f: Filter, dimension: BreakdownDimension): Breakdown {
  const rows: BreakdownRow[] = [...grouped(closedInRange(trades, f), KEY_OF[dimension]).entries()].map(([key, { label, list }]) => {
    const { s } = groupStats(list)
    return {
      key, label, trades: s.total, wins: s.wins, losses: s.losses, winRate: n2(s.winRate), netPnl: f2(s.net),
      avgWin: n2(s.avgWin), avgLoss: n2(s.avgLoss), profitFactor: n2(s.profitFactor), expectancy: n2(s.expectancy),
    }
  })
  // Time dimensions in natural order; others by net P&L, best first.
  rows.sort(dimension === 'hour' || dimension === 'weekday' ? (a, b) => a.key.localeCompare(b.key) : (a, b) => toNum(b.netPnl) - toNum(a.netPnl))
  return { dimension, rows }
}

/* ───────────────────────── psychology ───────────────────────── */

export function psychology(trades: ATrade[], f: Filter): PsychologyAnalytics {
  const list = closedInRange(trades, f)
  const totalLoss = Math.abs(sum(list.map(net).filter(x => outcome(x) === 'LOSS')))
  const tags = [...new Set(list.flatMap(t => t.mistakes))]
  const rows: PsychologyRow[] = tags.map((tag) => {
    const l = list.filter(t => t.mistakes.includes(tag))
    const s = summarize(l.map(net))
    return {
      tag, label: PSYCH_LABELS[tag] ?? tag, trades: s.total, losingTrades: s.losses, netPnl: f2(s.net),
      lossImpact: f2(s.grossLoss), pctOfLosses: totalLoss > 0 ? f2((s.grossLoss / totalLoss) * 100) : null,
      avgLoss: n2(s.avgLoss), winRate: n2(s.winRate),
    }
  }).sort((a, b) => toNum(b.lossImpact) - toNum(a.lossImpact) || b.trades - a.trades)
  const clean = summarize(list.filter(t => !t.mistakes.length).map(net))
  const taggedLoss = Math.abs(sum(list.filter(t => t.mistakes.length).map(net).filter(x => outcome(x) === 'LOSS')))
  return { totalGrossLoss: f2(totalLoss), taggedLoss: f2(taggedLoss), rows, clean: { trades: clean.total, netPnl: f2(clean.net), winRate: n2(clean.winRate) } }
}

/* ───────────────────────── calendar ───────────────────────── */

export function calendar(trades: Trade[], f: Filter, month: string): CalendarMonth {
  const days = dailyRows(closedTrades(trades, f).filter(t => tradeDay(t).startsWith(month)))
  return {
    month, days,
    totals: {
      netPnl: f2(sum(days.map(d => toNum(d.netPnl)))), trades: sum(days.map(d => d.trades)),
      wins: sum(days.map(d => d.wins)), losses: sum(days.map(d => d.losses)), tradingDays: days.length,
    },
  }
}

/* ───────────────────────── risk status ───────────────────────── */

const LIMIT_META: Record<RiskLimitKey, { label: string; unit: 'INR' | 'COUNT' | 'PCT'; atLimitIsBreach: boolean }> = {
  dailyLoss: { label: 'Daily loss', unit: 'INR', atLimitIsBreach: false },
  weeklyLoss: { label: 'Weekly loss', unit: 'INR', atLimitIsBreach: false },
  monthlyLoss: { label: 'Monthly loss', unit: 'INR', atLimitIsBreach: false },
  tradesPerDay: { label: 'Trades today', unit: 'COUNT', atLimitIsBreach: true },
  consecutiveLosses: { label: 'Consecutive losses', unit: 'COUNT', atLimitIsBreach: true },
  drawdown: { label: 'Drawdown', unit: 'PCT', atLimitIsBreach: false },
  riskPerTrade: { label: 'Largest open risk', unit: 'PCT', atLimitIsBreach: false },
}

function limitStatus(key: RiskLimitKey, current: number, limit: number | null): RiskLimitStatus {
  const m = LIMIT_META[key]
  const lim = limit !== null && limit > 0 ? limit : null
  const pct = lim === null ? null : (current / lim) * 100
  const breached = lim !== null && (m.atLimitIsBreach ? current >= lim : current > lim)
  return {
    key, label: m.label, unit: m.unit,
    current: m.unit === 'COUNT' ? String(current) : f2(current),
    limit: lim === null ? null : m.unit === 'COUNT' ? String(lim) : f2(lim),
    pctUsed: pct === null ? null : f2(pct), breached, warning: pct !== null && pct >= 80,
  }
}

const fmtInr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
function alertFor(l: RiskLimitStatus): RiskAlert | null {
  if (!l.breached && !l.warning) return null
  const cur = toNum(l.current), lim = toNum(l.limit)
  const show = (n: number) => (l.unit === 'INR' ? fmtInr(n) : l.unit === 'PCT' ? `${n.toFixed(2)}%` : String(n))
  const msgs: Record<RiskLimitKey, [string, string]> = {
    dailyLoss: ['Daily loss limit hit. Stop trading for today.', 'You are close to your daily maximum loss.'],
    weeklyLoss: ['Weekly loss limit hit. Stop for the rest of the week.', 'You are close to your weekly maximum loss.'],
    monthlyLoss: ['Monthly loss limit hit. Pause and review before trading again.', 'You are close to your monthly maximum loss.'],
    tradesPerDay: ['Daily trade limit reached. No more trades today.', 'You are close to your daily trade limit.'],
    consecutiveLosses: ['Consecutive-loss limit reached. Take a break before the next trade.', 'One more loss hits your consecutive-loss limit.'],
    drawdown: ['Drawdown is beyond your limit. Cut size until you recover.', 'Drawdown is approaching your limit.'],
    riskPerTrade: ['An open trade risks more than your per-trade limit.', 'An open trade is close to your per-trade risk limit.'],
  }
  const [breach, warn] = msgs[l.key]
  return {
    rule: l.key, label: l.label, limit: l.limit ?? '0', current: l.current,
    severity: l.breached ? 'breach' : 'warning',
    message: `${l.breached ? breach : warn} (${show(cur)} of ${show(lim)})`,
  }
}

/**
 * Live usage against each risk limit (IST periods; week = Mon–Sun). One object serves both consumers:
 * `limits` (Risk page meters) and `alerts` (dashboard banner, only breached or ≥80% limits).
 */
export function riskStatus(trades: Trade[], accounts: AccountLite[], txns: TxnLite[], settings: Partial<RiskSettings> | null, f: Filter, today: string, nowIso: string): RiskStatus & { limits: RiskLimitStatus[] } {
  const rs = settings ?? {}
  const lim = (v: unknown) => (v === null || v === undefined || v === '' ? null : toNum(v as string))
  const lossIn = (from: string) => Math.max(0, -sum(closedInRange(trades, { ...f, from, to: today }).map(net)))
  const closedAll = closedTrades(trades, f)
  const streak = currentStreak(closedAll.map(net))
  const opening = openingOf(accounts, f)
  const dd = (() => { // current drawdown % on the all-time trading-only curve
    let eq = opening, peak = opening
    for (const t of closedAll) { eq += net(t); if (eq > peak) peak = eq }
    return peak > 0 ? ((peak - eq) / peak) * 100 : 0
  })()
  const s = summary(trades, accounts, txns, { accountId: f.accountId ?? null }, today)
  const balance = toNum(s.capital.currentBalance)
  const open = byAccount(trades, f).filter(t => t.status === 'OPEN')
  const maxOpenRisk = Math.max(0, ...open.map(t => toNum(t.plannedRisk)))
  const tradesToday = byAccount(trades, f).filter(t => t.status !== 'CANCELLED' && istDate(t.openedAt) === today).length

  const limits = [
    limitStatus('dailyLoss', lossIn(today), lim(rs.maxDailyLoss)),
    limitStatus('weeklyLoss', lossIn(mondayOf(today)), lim(rs.maxWeeklyLoss)),
    limitStatus('monthlyLoss', lossIn(`${today.slice(0, 7)}-01`), lim(rs.maxMonthlyLoss)),
    limitStatus('tradesPerDay', tradesToday, lim(rs.maxTradesPerDay)),
    limitStatus('consecutiveLosses', streak.kind === 'LOSS' ? streak.count : 0, lim(rs.maxConsecutiveLosses)),
    limitStatus('drawdown', dd, lim(rs.maxDrawdownPct)),
    limitStatus('riskPerTrade', balance > 0 ? (maxOpenRisk / balance) * 100 : 0, lim(rs.riskPerTradePct)),
  ]
  const alerts = limits.map(alertFor).filter((a): a is RiskAlert => !!a)
  // Planned R:R below the minimum on open trades (banner only; it isn't a usage meter).
  const minRR = lim(rs.minRiskReward)
  if (minRR) {
    const low = open.filter(t => toNum(t.plannedRisk) > 0 && t.plannedReward !== null && toNum(t.plannedReward) / toNum(t.plannedRisk) < minRR)
    if (low.length) alerts.push({ rule: 'minRiskReward', label: 'Risk:reward', limit: f2(minRR), current: f2(Math.min(...low.map(t => toNum(t.plannedReward) / toNum(t.plannedRisk)))), severity: 'warning', message: `${low.length} open trade${low.length > 1 ? 's' : ''} below your minimum ${minRR.toFixed(2)}R risk:reward (${low.map(t => t.symbol).join(', ')}).` })
  }
  alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'breach' ? -1 : 1))
  return { ok: alerts.length === 0, alerts, limits, asOf: nowIso }
}

/* ───────────────────────── report ───────────────────────── */

function reportRows(list: Trade[], keyOf: (t: Trade) => [string, string]): ReportBreakdownRow[] {
  return [...grouped(list, keyOf).entries()].map(([key, { label, list: l }]) => {
    const s = summarize(l.map(net))
    return { key, label, trades: s.total, wins: s.wins, losses: s.losses, winRate: n2(s.winRate), netPnl: f2(s.net), avgPnl: s.total ? f2(s.net / s.total) : null, profitFactor: n2(s.profitFactor) }
  }).sort((a, b) => toNum(b.netPnl) - toNum(a.netPnl))
}

const inr = (n: number) => `${n < 0 ? '−' : ''}${fmtInr(Math.abs(n))}`

/** Plain-language observations (0–8) derived only from the numbers in the report. */
export function observations(r: Omit<Report, 'observations' | 'generatedAt'>): string[] {
  const out: string[] = []
  if (!r.totalTrades) return ['No closed trades in this period.']
  const np = toNum(r.netPnl)
  out.push(`You closed ${r.totalTrades} trade${r.totalTrades > 1 ? 's' : ''} for ${inr(np)} net${r.winRate !== null ? ` at a ${toNum(r.winRate).toFixed(1)}% win rate` : ''}.`)
  const best = r.strategies[0], worst = r.strategies[r.strategies.length - 1]
  if (best && toNum(best.netPnl) > 0) out.push(`${best.label} was your most profitable strategy (${best.trades} trade${best.trades > 1 ? 's' : ''}, ${inr(toNum(best.netPnl))} net).`)
  if (worst && worst !== best && toNum(worst.netPnl) < 0) out.push(`${worst.label} lost the most (${inr(toNum(worst.netPnl))} over ${worst.trades} trade${worst.trades > 1 ? 's' : ''}).`)
  const bp = r.positions[0]
  if (bp && toNum(bp.netPnl) > 0) out.push(`Best position type: ${bp.label} (${inr(toNum(bp.netPnl))}).`)
  const cm = r.mistakes[0]
  if (cm && toNum(cm.netPnl) < 0) out.push(`Costliest mistake: ${cm.label}, on ${cm.count} trade${cm.count > 1 ? 's' : ''} netting ${inr(toNum(cm.netPnl))}.`)
  const gp = toNum(r.grossProfit), ch = toNum(r.charges)
  if (gp > 0 && ch > 0) out.push(`Charges were ${inr(ch)}, ${((ch / gp) * 100).toFixed(1)}% of your winning trades' total.`)
  if (r.profitFactor !== null) out.push(`Profit factor ${toNum(r.profitFactor).toFixed(2)}: ${toNum(r.profitFactor) >= 1 ? 'winners outweighed losers' : 'losers outweighed winners'}.`)
  else if (r.winningTrades > 0) out.push('No losing trades in this period.')
  if (r.daily.length > 1) {
    const b = r.daily.reduce((a, d) => (toNum(d.netPnl) > toNum(a.netPnl) ? d : a)), w = r.daily.reduce((a, d) => (toNum(d.netPnl) < toNum(a.netPnl) ? d : a))
    out.push(`Best day ${b.date} (${inr(toNum(b.netPnl))}); worst day ${w.date} (${inr(toNum(w.netPnl))}).`)
  }
  return out.slice(0, 8)
}

export function report(trades: ATrade[], accounts: AccountLite[], txns: TxnLite[], f: { from: string; to: string; accountId?: string | null }, period: ReportPeriod, nowIso: string): Report {
  const list = closedInRange(trades, f)
  const nets = list.map(net)
  const s = summarize(nets)
  const start = startingCapital(trades, accounts, txns, f)
  const ft = flowTotals(flows(txns, f, { from: f.from, to: f.to }))
  const dd = maxDrawdown(start, nets)
  const base = start + ft.deposits - ft.withdrawals
  const mistakeMap = new Map<string, { count: number; net: number }>()
  for (const t of list) for (const m of t.mistakes) { const e = mistakeMap.get(m) ?? { count: 0, net: 0 }; e.count++; e.net += net(t); mistakeMap.set(m, e) }
  const mistakes: MistakeRow[] = [...mistakeMap.entries()].map(([code, e]) => ({ code, label: PSYCH_LABELS[code] ?? code, count: e.count, netPnl: f2(e.net) }))
    .sort((a, b) => toNum(a.netPnl) - toNum(b.netPnl))
  const body: Omit<Report, 'observations' | 'generatedAt'> = {
    period, from: f.from, to: f.to, accountId: f.accountId ?? null,
    startingCapital: f2(start), endingCapital: f2(start + ft.deposits - ft.withdrawals + ft.adjustments + s.net),
    deposits: f2(ft.deposits), withdrawals: f2(ft.withdrawals), adjustments: f2(ft.adjustments),
    grossProfit: f2(s.grossProfit), grossLoss: f2(-s.grossLoss), charges: f2(sum(list.map(t => toNum(t.charges)))), netPnl: f2(s.net),
    totalTrades: s.total, winningTrades: s.wins, losingTrades: s.losses, breakevenTrades: s.breakeven,
    winRate: n2(s.winRate), avgWin: n2(s.avgWin), avgLoss: s.avgLoss === null ? null : f2(-s.avgLoss), profitFactor: n2(s.profitFactor),
    maxDrawdown: f2(dd.amount), maxDrawdownPct: n2(dd.pct), returnPct: base > 0 ? f2((s.net / base) * 100) : null,
    daily: dailyRows(list).map(d => ({ date: d.date, netPnl: d.netPnl, trades: d.trades })),
    strategies: reportRows(list, KEY_OF.strategy), positions: reportRows(list, KEY_OF.position), mistakes,
  }
  return { ...body, observations: observations(body), generatedAt: nowIso }
}
