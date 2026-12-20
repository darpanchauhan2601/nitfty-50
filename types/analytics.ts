/**
 * Result types for the analytics.*, risk.status and dailynote.* handlers (see docs/api/analytics.md).
 * Everything is computed in the browser (services/compute/analytics.ts) from the records stored through the single Setu API.
 * Money/price values are Decimal strings. Counts are numbers. Percentages are Decimal strings (0–100).
 */
import type { Decimal, ISODateTime } from './domain'
import type { RiskLimitStatus } from './planning'

export type StreakKind = 'WIN' | 'LOSS' | 'BREAKEVEN'

export interface DayRef { date: string; netPnl: Decimal } // date = YYYY-MM-DD (IST)

export interface CapitalSummary {
  openingBalance: Decimal
  deposits: Decimal
  withdrawals: Decimal
  adjustments: Decimal
  /** opening + deposits − withdrawals ± adjustments (all-time up to `to`) */
  netCapital: Decimal
  /** all-time realized net P&L up to `to` */
  realizedPnl: Decimal
  /** netCapital + realizedPnl */
  currentBalance: Decimal
  /** open trades at their LTP; null if no open trade has an LTP */
  unrealizedPnl: Decimal | null
  openTrades: number
}

export interface PeriodPnl { today: Decimal; week: Decimal; month: Decimal } // IST calendar periods, ignore from/to

export interface PerformanceStats {
  totalTrades: number // closed trades in range
  wins: number
  losses: number
  breakeven: number
  winRate: Decimal | null
  lossRate: Decimal | null
  grossProfit: Decimal
  grossLoss: Decimal // positive number
  charges: Decimal
  netPnl: Decimal
  avgWin: Decimal | null
  avgLoss: Decimal | null // positive number
  largestWin: Decimal | null
  largestLoss: Decimal | null // negative number
  profitFactor: Decimal | null // null = no losses
  expectancy: Decimal | null
  avgR: Decimal | null
  maxWinStreak: number
  maxLossStreak: number
  currentStreak: { kind: StreakKind | null; count: number }
  maxDrawdown: Decimal // positive ₹
  maxDrawdownPct: Decimal | null
  recoveryFactor: Decimal | null // netPnl ÷ maxDrawdown, null if no drawdown
  tradingDays: number
  dailyAvg: Decimal | null
  monthlyAvg: Decimal | null
  bestDay: DayRef | null
  worstDay: DayRef | null
}

export interface AnalyticsSummary {
  capital: CapitalSummary
  periods: PeriodPnl
  stats: PerformanceStats
}

export interface EquityPoint {
  date: string // IST
  netPnl: Decimal // that day's realized net
  /** trading-only equity: startEquity + cumulative net P&L (cash flows excluded) */
  equity: Decimal
  /** cumulative net P&L ÷ startEquity × 100 */
  cumReturnPct: Decimal | null
  drawdown: Decimal // peak − equity, ≥ 0
}
export interface CashFlowMarker { date: string; type: 'DEPOSIT' | 'WITHDRAWAL' | 'ADJUSTMENT'; amount: Decimal }
export interface EquitySeries { startEquity: Decimal; points: EquityPoint[]; flows: CashFlowMarker[] }

export interface DailyRow { date: string; netPnl: Decimal; trades: number; wins: number; losses: number }

export interface MonthlyRow {
  month: string // YYYY-MM (IST)
  netPnl: Decimal; grossProfit: Decimal; grossLoss: Decimal; charges: Decimal
  trades: number; wins: number; losses: number
  winRate: Decimal | null; profitFactor: Decimal | null; expectancy: Decimal | null
}

export type BreakdownDimension = 'exitType' | 'optionType' | 'direction' | 'position' | 'dte' | 'strategy' | 'setup' | 'hour' | 'weekday' | 'openType' | 'entryTrigger'
export interface BreakdownRow {
  key: string; label: string
  trades: number; wins: number; losses: number
  winRate: Decimal | null; netPnl: Decimal
  avgWin: Decimal | null; avgLoss: Decimal | null
  profitFactor: Decimal | null; expectancy: Decimal | null
}
export interface Breakdown { dimension: BreakdownDimension; rows: BreakdownRow[] }

export interface PsychologyRow {
  tag: string // e.g. FOMO, REVENGE, EARLY_EXIT
  label: string
  trades: number // closed trades carrying this tag
  losingTrades: number
  netPnl: Decimal // net of the tagged trades
  lossImpact: Decimal // sum of losses on tagged losing trades (positive)
  pctOfLosses: Decimal | null // lossImpact ÷ total gross loss × 100
  avgLoss: Decimal | null
  winRate: Decimal | null
}
export interface PsychologyAnalytics {
  totalGrossLoss: Decimal
  /** losses on trades with at least one tag, each trade counted once (rows overlap when a trade has several tags) */
  taggedLoss: Decimal
  rows: PsychologyRow[]
  /** closed trades with no mistake tags, for comparison */
  clean: { trades: number; netPnl: Decimal; winRate: Decimal | null }
}

export interface CalendarMonth {
  month: string // YYYY-MM
  days: DailyRow[] // only days that have trades
  totals: { netPnl: Decimal; trades: number; wins: number; losses: number; tradingDays: number }
}

export type RiskSeverity = 'warning' | 'breach'
export interface RiskAlert { rule: string; label: string; limit: Decimal; current: Decimal; severity: RiskSeverity; message: string }
/** One object for both consumers: `limits` (Risk page meters) and `alerts` (dashboard banner). */
export interface RiskStatus { ok: boolean; alerts: RiskAlert[]; limits: RiskLimitStatus[]; asOf: ISODateTime }

export interface DailyNote { date: string; content: string; updatedAt: ISODateTime | null }
