/**
 * Turns a stored trade record (inputs only) into the `Trade`/`TradeDetail` view the pages use.
 * All aggregates come from utils/finance.ts (weighted-average cost, scaled decimals), so they are never stored
 * and can never drift from the executions.
 */
import type { Trade, TradeDetail, TradeStatus } from '~/types/domain'
import { replayFills, toNum } from '~/utils/finance'
import { contractLabel, daysToExpiry, emaAlignment, excursion, moneyness, spotPointsCaptured, tradeBias, type OptionType } from '~/utils/nifty'
import { CHART_TIMEFRAMES, EMA_POSITIONS, ENTRY_TRIGGERS, MARKET_OPEN_TYPES, SETUP_GRADES } from '~/shared/records'

export interface ExecutionRecord {
  id: string; side: 'ENTRY' | 'EXIT'; executedAt: string; price: string; quantity: string
  lots?: string | null; fees?: string | null; note?: string | null
}
export interface ChargeRecord { id: string; kind: string; amount: string }

/** What is actually stored for type 'trade' (a NIFTY option trade). */
export interface TradeRecord {
  id: string; accountId: string
  underlying: 'NIFTY'
  expiry: string | null            // YYYY-MM-DD
  strike: string | null
  optionType: OptionType | null    // CE | PE
  /** Canonical contract key, e.g. "NIFTY 2026-12-16 24500 CE" (for searching/grouping). */
  symbol: string
  direction: 'BUY' | 'SELL'
  strategyId?: string | null; setupId?: string | null; lotSize?: string | null
  stopLoss?: string | null; target?: string | null
  /** Optional overrides (Advanced). When null, risk/reward are calculated from SL/target × entry quantity. */
  plannedRisk?: string | null; plannedReward?: string | null
  currentMarketPrice?: string | null; notes?: string | null; tags?: string[]
  /** TARGET | STOP_LOSS | TRAILING_SL | EARLY | TIME, optional. */
  exitType?: string | null
  /** Price-action context, all optional (see shared/records.ts). */
  spotAtEntry?: string | null; spotAtExit?: string | null
  ema200Position?: string | null; chartTimeframe?: string | null
  confluences?: string[]; entryTrigger?: string | null; marketOpenType?: string | null
  atPreMarkedLevel?: boolean | null; setupGrade?: string | null
  mfePrice?: string | null; maePrice?: string | null
  cancelled?: boolean
  executions: ExecutionRecord[]
  charges: ChargeRecord[]
  journal?: Record<string, any> | null
  attachments?: Record<string, any>[]
  /** Set by import for idempotency. */
  importHash?: string | null
  createdAt?: string; updatedAt?: string
  [k: string]: unknown
}

export interface Lookups { strategyName?: (id: string) => string | null; setupName?: (id: string) => string | null; accountName?: (id: string) => string | null }

const r2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2)
const r4 = (n: number) => (Math.round(n * 10000) / 10000).toFixed(4)

export function sortedExecutions(t: TradeRecord): ExecutionRecord[] {
  return [...(t.executions ?? [])].sort((a, b) => a.executedAt.localeCompare(b.executedAt))
}

/** True when some exit is larger than the quantity open at that moment. */
export function hasOverExit(t: Pick<TradeRecord, 'direction' | 'executions'>): boolean {
  return replayFills(t.direction, sortedExecutions(t as TradeRecord).map(e => ({ side: e.side, price: e.price, quantity: e.quantity, fees: e.fees ?? 0 }))).overExit
}

export function deriveTrade(t: TradeRecord, lk: Lookups = {}): Trade & { accountName: string | null } {
  const ex = sortedExecutions(t)
  const s = replayFills(t.direction, ex.map(e => ({ side: e.side, price: e.price, quantity: e.quantity, fees: e.fees ?? 0 })))
  const chargeRows = (t.charges ?? []).reduce((a, c) => a + toNum(c.amount), 0)
  const charges = chargeRows + s.fees
  const net = s.realizedGross - charges
  const ltp = t.currentMarketPrice ? toNum(t.currentMarketPrice) : null
  const status: TradeStatus = t.cancelled ? 'CANCELLED' : s.totalEntryQty > 0 && s.openQty === 0 ? 'CLOSED' : 'OPEN'
  const unrealized = s.openQty > 0 && ltp ? (t.direction === 'BUY' ? ltp - s.avgEntryPrice : s.avgEntryPrice - ltp) * s.openQty : null
  // Planned risk/reward: explicit override, else |avg entry − SL| × entry qty and |target − avg entry| × entry qty.
  const avgIn = s.avgEntryPrice, qtyIn = s.totalEntryQty
  const autoRisk = t.stopLoss && qtyIn > 0 ? Math.abs(avgIn - toNum(t.stopLoss)) * qtyIn : null
  const autoReward = t.target && qtyIn > 0 ? Math.abs(toNum(t.target) - avgIn) * qtyIn : null
  const plannedRisk = t.plannedRisk ? toNum(t.plannedRisk) : autoRisk
  const plannedReward = t.plannedReward ? toNum(t.plannedReward) : autoReward
  const risk = plannedRisk ?? 0
  const openedAt = ex[0]?.executedAt ?? t.createdAt ?? ''
  // Price-action context: unknown/old values read as null so old records never break anything.
  const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null)
  const optionType = t.optionType ?? null
  const bias = tradeBias(t.direction, optionType)
  const ema200Position = oneOf(t.ema200Position, EMA_POSITIONS)
  const confluences = Array.isArray(t.confluences) ? t.confluences.filter((c): c is string => typeof c === 'string' && !!c.trim()) : []
  const mny = moneyness(optionType, t.strike ?? null, t.spotAtEntry ?? null)
  const exc = excursion({ direction: t.direction, avgEntry: s.totalEntryQty ? r4(s.avgEntryPrice) : null, avgExit: s.avgExitPrice === null ? null : r4(s.avgExitPrice), qty: s.totalEntryQty, mfe: t.mfePrice ?? null, mae: t.maePrice ?? null })
  return {
    id: t.id, accountId: t.accountId,
    underlying: 'NIFTY', expiry: t.expiry ?? null, strike: t.strike ?? null, optionType: t.optionType ?? null,
    symbol: contractLabel({ expiry: t.expiry ?? null, strike: t.strike ?? null, optionType: t.optionType ?? null }),
    daysToExpiry: daysToExpiry(openedAt, t.expiry),
    direction: t.direction, status,
    strategyId: t.strategyId ?? null, strategyName: t.strategyId ? lk.strategyName?.(t.strategyId) ?? null : null,
    setupId: t.setupId ?? null, setupName: t.setupId ? lk.setupName?.(t.setupId) ?? null : null,
    accountName: lk.accountName?.(t.accountId) ?? null,
    lotSize: t.lotSize ?? null, stopLoss: t.stopLoss ?? null, target: t.target ?? null,
    plannedRisk: plannedRisk === null ? null : r2(plannedRisk), plannedReward: plannedReward === null ? null : r2(plannedReward),
    currentMarketPrice: t.currentMarketPrice ?? null,
    openedAt,
    closedAt: status === 'CLOSED' ? ex[ex.length - 1]!.executedAt : null,
    avgEntryPrice: r4(s.avgEntryPrice), avgExitPrice: s.avgExitPrice === null ? null : r4(s.avgExitPrice),
    totalEntryQty: String(s.totalEntryQty), totalExitQty: String(s.totalExitQty), openQty: String(s.openQty),
    grossPnl: r2(s.realizedGross), charges: r2(charges), netPnl: r2(net),
    unrealizedPnl: unrealized === null ? null : r2(unrealized),
    rMultiple: status === 'CLOSED' && risk > 0 ? r2(net / risk) : null,
    notes: t.notes ?? null, tags: t.tags ?? [],
    spotAtEntry: t.spotAtEntry ?? null, spotAtExit: t.spotAtExit ?? null,
    ema200Position, chartTimeframe: oneOf(t.chartTimeframe, CHART_TIMEFRAMES),
    confluences, entryTrigger: oneOf(t.entryTrigger, ENTRY_TRIGGERS.map(e => e.v)), marketOpenType: oneOf(t.marketOpenType, MARKET_OPEN_TYPES.map(e => e.v)),
    atPreMarkedLevel: typeof t.atPreMarkedLevel === 'boolean' ? t.atPreMarkedLevel : null, setupGrade: oneOf(t.setupGrade, SETUP_GRADES),
    mfePrice: t.mfePrice ?? null, maePrice: t.maePrice ?? null,
    bias, moneyness: mny?.moneyness ?? null, moneynessPoints: mny?.points ?? null,
    spotPoints: spotPointsCaptured(bias, t.spotAtEntry ?? null, t.spotAtExit ?? null),
    emaAlignment: emaAlignment(bias, ema200Position), confluenceCount: confluences.length,
    ...exc,
    exitType: (['TARGET', 'STOP_LOSS', 'TRAILING_SL', 'EARLY', 'TIME'].includes(String(t.exitType)) ? t.exitType : null) as Trade['exitType'],
    createdAt: t.createdAt ?? '', updatedAt: t.updatedAt ?? '',
  }
}

export function deriveDetail(t: TradeRecord, lk: Lookups = {}): TradeDetail & { accountName: string | null } {
  return {
    ...deriveTrade(t, lk),
    executions: sortedExecutions(t).map(e => ({ id: e.id, tradeId: t.id, side: e.side, executedAt: e.executedAt, price: e.price, quantity: e.quantity, lots: e.lots ?? null, fees: e.fees ?? '0', note: e.note ?? null })),
    chargesBreakdown: (t.charges ?? []).map(c => ({ id: c.id, kind: c.kind, amount: c.amount })),
  } as TradeDetail & { accountName: string | null }
}

/** IST calendar date of an ISO instant. */
export const istDate = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10)
/** The day a trade "belongs" to: exit date for CLOSED trades, entry date otherwise (matches docs/api/trades.md). */
export const tradeDay = (t: Trade) => istDate(t.status === 'CLOSED' && t.closedAt ? t.closedAt : t.openedAt)
