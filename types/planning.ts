/** Types for Strategies, Risk, Watchlist and Journal (see docs/api/planning.md). Money values are NUMERIC strings. */
import type { Decimal, Direction, ISODateTime, OptionType, UUID } from './domain'

export interface StrategyStats {
  trades: number
  winRate: Decimal | null
  netPnl: Decimal
  avgWin: Decimal | null
  avgLoss: Decimal | null
  profitFactor: Decimal | null // null = no losses
  expectancy: Decimal | null
}
export interface Strategy {
  id: UUID
  name: string
  description: string | null
  entryRules: string | null
  exitRules: string | null
  stopLossRules: string | null
  targetRules: string | null
  marketConditions: string | null
  isActive: boolean
  stats: StrategyStats
  createdAt: ISODateTime
  updatedAt: ISODateTime
}
export type StrategyInput = Pick<Strategy, 'name' | 'description' | 'entryRules' | 'exitRules' | 'stopLossRules' | 'targetRules' | 'marketConditions' | 'isActive'> & { id?: UUID }

export interface Setup {
  id: UUID
  strategyId: UUID | null
  name: string
  description: string | null
  isActive: boolean
}
export type SetupInput = Pick<Setup, 'strategyId' | 'name' | 'description' | 'isActive'> & { id?: UUID }

export interface RiskSettings {
  riskPerTradePct: Decimal | null
  maxDailyLoss: Decimal | null
  maxWeeklyLoss: Decimal | null
  maxMonthlyLoss: Decimal | null
  maxTradesPerDay: number | null
  maxConsecutiveLosses: number | null
  minRiskReward: Decimal | null
  maxDrawdownPct: Decimal | null
  updatedAt?: ISODateTime
}
export type RiskLimitKey = 'riskPerTrade' | 'dailyLoss' | 'weeklyLoss' | 'monthlyLoss' | 'tradesPerDay' | 'consecutiveLosses' | 'drawdown'
export interface RiskLimitStatus {
  key: RiskLimitKey
  label: string
  unit: 'INR' | 'COUNT' | 'PCT'
  current: Decimal
  limit: Decimal | null // null = not configured
  pctUsed: Decimal | null
  breached: boolean
  warning: boolean // ≥ 80% used
}
export interface RiskStatus { asOf: ISODateTime; limits: RiskLimitStatus[] }

export type WatchStatus = 'WATCHING' | 'TRIGGERED' | 'EXPIRED' | 'CONVERTED'
export interface Watchlist { id: UUID; name: string; description: string | null; itemCount: number; createdAt: ISODateTime }
export interface WatchlistItem {
  id: UUID
  watchlistId: UUID
  /** NIFTY option contract. `symbol` is the display label ("NIFTY 16 Dec 24500 CE"), generated from the fields below. */
  symbol: string
  expiry: string | null      // YYYY-MM-DD
  strike: string | null
  optionType: OptionType
  direction: Direction
  /** Planned size in lots (optional). Premium prices below. */
  lots: string | null
  plannedEntry: Decimal | null
  plannedStopLoss: Decimal | null
  plannedTarget: Decimal | null
  strategyId: UUID | null
  strategyName: string | null
  setupId: UUID | null
  setupName: string | null
  notes: string | null
  status: WatchStatus
  tradeId: UUID | null
  createdAt: ISODateTime
  updatedAt: ISODateTime
}
export type WatchlistItemInput = Omit<WatchlistItem, 'id' | 'symbol' | 'strategyName' | 'setupName' | 'tradeId' | 'createdAt' | 'updatedAt'> & { id?: UUID }

export type MistakeTag = 'FOMO' | 'FEAR' | 'GREED' | 'REVENGE' | 'OVERTRADING' | 'EARLY_EXIT' | 'LATE_ENTRY' | 'SL_VIOLATION' | 'OVERCONFIDENCE'
export const MISTAKE_LABELS: Record<MistakeTag, string> = {
  FOMO: 'FOMO', FEAR: 'Fear', GREED: 'Greed', REVENGE: 'Revenge trading', OVERTRADING: 'Overtrading',
  EARLY_EXIT: 'Early exit', LATE_ENTRY: 'Late entry', SL_VIOLATION: 'SL violation', OVERCONFIDENCE: 'Overconfidence',
}

export interface JournalListItem {
  id: UUID
  tradeId: UUID
  symbol: string
  direction: Direction
  tradeStatus: 'OPEN' | 'CLOSED' | 'CANCELLED'
  strategyName: string | null
  openedAt: ISODateTime
  netPnl: Decimal
  entryReason: string | null
  exitReason: string | null
  lessons: string | null
  followedPlan: boolean | null
  emotionallyStable: boolean | null
  confidence: number | null // 1–10
  fearGreed: number | null // 1 (fear) – 10 (greed)
  mistakes: MistakeTag[]
  updatedAt: ISODateTime
}

export type Mood = 'GREAT' | 'GOOD' | 'NEUTRAL' | 'POOR' | 'BAD'
export interface DailyNote {
  date: string // YYYY-MM-DD IST
  preMarketPlan: string | null
  postMarketReview: string | null
  mood: Mood | null
  lessons: string | null
  /** Free-text note written from the calendar day drawer. */
  content?: string | null
  /** Structured pre-market battle plan (optional). */
  preMarket?: import('~/shared/records').PreMarketPlan | null
  updatedAt: ISODateTime | null
}
