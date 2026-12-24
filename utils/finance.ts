/**
 * Client-side financial math: the single source of truth for every P&L figure in the app.
 * Setu only stores the raw inputs (executions, charges); nothing derived is stored.
 * Trade aggregates (services/derive.ts) and analytics (services/compute/analytics.ts) are built on these.
 *
 * Precision: values are scaled to integers (1e8) internally, so long chains of
 * sums don't accumulate float error. 8 decimal places covers prices and quantities.
 */
import type { Direction } from '~/types/domain'

const SCALE = 100_000_000n // 1e8

/** Parse a decimal string or number into a scaled bigint. Returns null for invalid input. */
export function toScaled(v: string | number | null | undefined): bigint | null {
  if (v === null || v === undefined || v === '') return null
  const s = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(8) : '') : String(v).trim()
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s)
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null
  const frac = ((m[3] ?? '') + '00000000').slice(0, 8)
  const n = BigInt(m[2] || '0') * SCALE + BigInt(frac)
  return m[1] ? -n : n
}
export function fromScaled(n: bigint): number { return Number(n) / 1e8 }
const mul = (a: bigint, b: bigint) => (a * b) / SCALE
const div = (a: bigint, b: bigint) => (a * SCALE) / b

export function toNum(v: string | number | null | undefined): number {
  const s = toScaled(v)
  return s === null ? 0 : fromScaled(s)
}

/** Total quantity: derivatives use lots × lot size, equity uses the quantity directly. */
export function totalQuantity(input: { lots?: string | number | null; lotSize?: string | number | null; quantity?: string | number | null }): number {
  const lots = toScaled(input.lots ?? null)
  const lotSize = toScaled(input.lotSize ?? null)
  if (lots !== null && lotSize !== null) return fromScaled(mul(lots, lotSize))
  return toNum(input.quantity ?? null)
}

/** Gross P&L for a quantity closed at exit: BUY (exit − entry) × qty, SELL (entry − exit) × qty. */
export function grossPnl(direction: Direction, entry: string | number, exit: string | number, qty: string | number): number {
  const e = toScaled(entry)!, x = toScaled(exit)!, q = toScaled(qty)!
  const diff = direction === 'BUY' ? x - e : e - x
  return fromScaled(mul(diff, q))
}

export interface Fill { side: 'ENTRY' | 'EXIT'; price: string | number; quantity: string | number; fees?: string | number }
export interface PositionState {
  openQty: number; avgEntryPrice: number; avgExitPrice: number | null
  totalEntryQty: number; totalExitQty: number
  realizedGross: number; fees: number; realizedNet: number
  /** Present when an exit exceeds the open quantity; the extra is ignored. */
  overExit: boolean
}

/**
 * Weighted-average cost basis.
 * - ENTRY: avg = (avg × openQty + price × qty) / (openQty + qty)
 * - EXIT:  realized += direction-adjusted (price − avg) × qty. The average is unchanged on exits.
 * - When openQty returns to 0 the cycle is complete. A later ENTRY starts a fresh average.
 * Fills must be in chronological order.
 */
export function replayFills(direction: Direction, fills: Fill[]): PositionState {
  let open = 0n, avg = 0n, entryQty = 0n, exitQty = 0n, exitNotional = 0n, realized = 0n, fees = 0n
  let overExit = false
  for (const f of fills) {
    const p = toScaled(f.price), q0 = toScaled(f.quantity)
    if (p === null || q0 === null || q0 <= 0n) continue
    fees += toScaled(f.fees ?? 0) ?? 0n
    if (f.side === 'ENTRY') {
      avg = open === 0n ? p : div(mul(avg, open) + mul(p, q0), open + q0)
      open += q0; entryQty += q0
    } else {
      let q = q0
      if (q > open) { overExit = true; q = open }
      if (q === 0n) continue
      const diff = direction === 'BUY' ? p - avg : avg - p
      realized += mul(diff, q)
      exitNotional += mul(p, q); exitQty += q; open -= q
      if (open === 0n) avg = 0n
    }
  }
  const lastAvg = open === 0n ? null : avg
  return {
    openQty: fromScaled(open),
    avgEntryPrice: lastAvg === null ? (entryQty === 0n ? 0 : fromScaled(weightedEntryAvg(fills))) : fromScaled(lastAvg),
    avgExitPrice: exitQty === 0n ? null : fromScaled(div(exitNotional, exitQty)),
    totalEntryQty: fromScaled(entryQty), totalExitQty: fromScaled(exitQty),
    realizedGross: fromScaled(realized), fees: fromScaled(fees), realizedNet: fromScaled(realized - fees),
    overExit,
  }
}
function weightedEntryAvg(fills: Fill[]): bigint {
  let n = 0n, q = 0n
  for (const f of fills) if (f.side === 'ENTRY') {
    const p = toScaled(f.price), qq = toScaled(f.quantity)
    if (p !== null && qq !== null && qq > 0n) { n += mul(p, qq); q += qq }
  }
  return q === 0n ? 0n : div(n, q)
}

/** Unrealized P&L on the open quantity at LTP. Returns null without an LTP. */
export function unrealizedPnl(direction: Direction, avgEntry: string | number, ltp: string | number | null, openQty: string | number): number | null {
  if (ltp === null || ltp === '' || toNum(openQty) === 0) return ltp === null || ltp === '' ? null : 0
  return grossPnl(direction, avgEntry, ltp, openQty)
}

/** R-multiple = net P&L ÷ planned risk (₹). Null when risk is missing or zero. */
export function rMultiple(netPnl: number, plannedRisk: number | null | undefined): number | null {
  if (!plannedRisk || plannedRisk <= 0) return null
  return netPnl / plannedRisk
}

export type Outcome = 'WIN' | 'LOSS' | 'BREAKEVEN'
/** Breakeven = |net| ≤ epsilon (default ₹0.005). Applied the same way everywhere. */
export function outcome(net: number, epsilon = 0.005): Outcome {
  if (Math.abs(net) <= epsilon) return 'BREAKEVEN'
  return net > 0 ? 'WIN' : 'LOSS'
}

export interface Summary {
  total: number; wins: number; losses: number; breakeven: number
  winRate: number | null; lossRate: number | null
  grossProfit: number; grossLoss: number; net: number
  avgWin: number | null; avgLoss: number | null
  /** null = no losing trades yet (displayed as ∞ if there are wins). */
  profitFactor: number | null
  expectancy: number | null
  largestWin: number | null; largestLoss: number | null
}

/**
 * Closed-trade statistics from net P&L values. Open/cancelled trades must be excluded by the caller.
 * Breakeven trades count toward the total (they dilute win rate) but not toward wins or losses.
 */
export function summarize(nets: number[]): Summary {
  const wins = nets.filter(n => outcome(n) === 'WIN')
  const losses = nets.filter(n => outcome(n) === 'LOSS')
  const total = nets.length
  const grossProfit = wins.reduce((a, b) => a + b, 0)
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0))
  const avgWin = wins.length ? grossProfit / wins.length : null
  const avgLoss = losses.length ? grossLoss / losses.length : null
  const pWin = total ? wins.length / total : 0
  const pLoss = total ? losses.length / total : 0
  return {
    total, wins: wins.length, losses: losses.length, breakeven: total - wins.length - losses.length,
    winRate: total ? pWin * 100 : null, lossRate: total ? pLoss * 100 : null,
    grossProfit, grossLoss, net: nets.reduce((a, b) => a + b, 0),
    avgWin, avgLoss,
    profitFactor: grossLoss === 0 ? null : grossProfit / grossLoss,
    expectancy: total ? pWin * (avgWin ?? 0) - pLoss * (avgLoss ?? 0) : null,
    largestWin: wins.length ? Math.max(...wins) : null,
    largestLoss: losses.length ? Math.min(...losses) : null,
  }
}

/** Max drawdown on a trading-only equity curve (deposits/withdrawals excluded by the caller). */
export function maxDrawdown(startEquity: number, pnls: number[]): { amount: number; pct: number | null } {
  let equity = startEquity, peak = startEquity, dd = 0, ddPct: number | null = null
  for (const p of pnls) {
    equity += p
    if (equity > peak) peak = equity
    const d = peak - equity
    if (d > dd) { dd = d; ddPct = peak > 0 ? (d / peak) * 100 : null }
  }
  return { amount: dd, pct: dd === 0 ? 0 : ddPct }
}

/** Current streak from chronologically ordered nets; breakeven trades break the streak. */
export function currentStreak(nets: number[]): { kind: Outcome | null; count: number } {
  if (!nets.length) return { kind: null, count: 0 }
  const kind = outcome(nets[nets.length - 1]!)
  let count = 0
  for (let i = nets.length - 1; i >= 0 && outcome(nets[i]!) === kind; i--) count++
  return { kind, count }
}

/**
 * Position sizing: quantity = floor(riskAmount ÷ |entry − stop|), rounded down to whole lots
 * when lotSize > 1. Returns zeros when the stop equals the entry.
 */
export function positionSize(input: { capital: number; riskPct: number; entry: number; stop: number; lotSize?: number }) {
  const riskAmount = (input.capital * input.riskPct) / 100
  const perUnit = Math.abs(input.entry - input.stop)
  const lotSize = input.lotSize && input.lotSize > 0 ? input.lotSize : 1
  if (perUnit === 0 || riskAmount <= 0) return { riskAmount, perUnitRisk: perUnit, quantity: 0, lots: 0, actualRisk: 0, positionValue: 0 }
  const rawQty = Math.floor(riskAmount / perUnit)
  const lots = Math.floor(rawQty / lotSize)
  const quantity = lotSize > 1 ? lots * lotSize : rawQty
  return { riskAmount, perUnitRisk: perUnit, quantity, lots: lotSize > 1 ? lots : quantity, actualRisk: quantity * perUnit, positionValue: quantity * input.entry }
}

/** Stop-loss price for a given ₹ risk and quantity. */
export function stopFromRisk(direction: Direction, entry: number, riskAmount: number, qty: number): number | null {
  if (qty <= 0) return null
  const d = riskAmount / qty
  return direction === 'BUY' ? entry - d : entry + d
}

export function riskReward(direction: Direction, entry: number, stop: number, target: number): number | null {
  const risk = direction === 'BUY' ? entry - stop : stop - entry
  const reward = direction === 'BUY' ? target - entry : entry - target
  if (risk <= 0) return null
  return reward / risk
}

/**
 * The first 1m candle after the entry minute that traded at or through the stop, and where a stop-market order fills:
 * the stop, or the candle's open when it opened past the stop (gap). Candles are [t, open, high, low], t in seconds.
 */
export function stopFill(direction: Direction, stop: number, entryAt: number, m1: [number, number, number, number][]): { t: number; price: number } | null {
  const from = Math.floor(entryAt / 60) * 60 + 60
  for (const [t, o, h, l] of m1) {
    if (t < from) continue
    if (direction === 'BUY' ? l <= stop : h >= stop) return { t, price: direction === 'BUY' ? Math.min(o, stop) : Math.max(o, stop) }
  }
  return null
}
