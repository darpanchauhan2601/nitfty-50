/**
 * Domain types shared by UI and the Nitro proxy.
 * Money/price/quantity fields are strings: PostgreSQL NUMERIC comes back from Setu as text
 * to avoid float drift. Convert with `toNum()` only for display and chart rendering.
 */
export type Decimal = string
export type ISODateTime = string // UTC ISO-8601
export type UUID = string

export interface Paged<T> { items: T[]; page: number; size: number; total: number }
export interface ApiError { error: { code: string; message: string; fields?: Record<string, string> } }

import type { Bias, EmaAlignment, Moneyness, OptionType } from '~/utils/nifty'
import type { ChartTimeframe, EmaPosition, EntryTrigger, MarketOpenType, SetupGrade } from '~/shared/records'
export type { OptionType }

/** Position: BUY (long the option) or SELL (short / written). */
export type Direction = 'BUY' | 'SELL'
export type TradeStatus = 'OPEN' | 'CLOSED' | 'CANCELLED'
export type ExecutionSide = 'ENTRY' | 'EXIT'
export type TxnType = 'DEPOSIT' | 'WITHDRAWAL' | 'ADJUSTMENT'

export interface TradingAccount {
  id: UUID; name: string; broker: string | null; currency: string
  openingBalance: Decimal; isDefault: boolean; createdAt: ISODateTime
}
export interface AccountTransaction {
  id: UUID; accountId: UUID; type: TxnType; amount: Decimal; occurredAt: ISODateTime; note: string | null
}

export interface Execution {
  id: UUID; tradeId: UUID; side: ExecutionSide
  executedAt: ISODateTime; price: Decimal; quantity: Decimal; lots: Decimal | null; fees: Decimal
  note: string | null
}

/** A NIFTY option trade (the only instrument this journal supports). */
export interface Trade {
  id: UUID; accountId: UUID
  underlying: 'NIFTY'
  expiry: string | null          // YYYY-MM-DD
  strike: Decimal | null
  optionType: OptionType | null  // CE | PE
  /** Display label, e.g. "NIFTY 16 Dec 24500 CE". */
  symbol: string
  /** Calendar days from entry (IST) to expiry; 0 = expiry day. */
  daysToExpiry: number | null
  direction: Direction; status: TradeStatus
  strategyId: UUID | null; strategyName: string | null; setupId: UUID | null; setupName: string | null
  lotSize: Decimal | null
  stopLoss: Decimal | null; target: Decimal | null
  /** Auto: |avg entry − SL| × entry qty (or the stored override). */
  plannedRisk: Decimal | null; plannedReward: Decimal | null
  currentMarketPrice: Decimal | null
  // Aggregates derived in the browser from executions (weighted-average cost basis)
  openedAt: ISODateTime; closedAt: ISODateTime | null
  avgEntryPrice: Decimal; avgExitPrice: Decimal | null
  totalEntryQty: Decimal; totalExitQty: Decimal; openQty: Decimal
  grossPnl: Decimal; charges: Decimal; netPnl: Decimal
  unrealizedPnl: Decimal | null; rMultiple: Decimal | null
  notes: string | null; tags: string[]
  exitType: ExitType | null
  // Price-action context (optional; old trades have none of these)
  spotAtEntry: Decimal | null; spotAtExit: Decimal | null
  ema200Position: EmaPosition | null; chartTimeframe: ChartTimeframe | null
  confluences: string[]; entryTrigger: EntryTrigger | null; marketOpenType: MarketOpenType | null
  atPreMarkedLevel: boolean | null; setupGrade: SetupGrade | null
  mfePrice: Decimal | null; maePrice: Decimal | null
  // Derived (never stored)
  bias: Bias | null
  moneyness: Moneyness | null; moneynessPoints: Decimal | null
  spotPoints: Decimal | null
  emaAlignment: EmaAlignment | null
  confluenceCount: number
  mfePoints: Decimal | null; maePoints: Decimal | null; mfePnl: Decimal | null; maePnl: Decimal | null
  /** % of the best available move (MFE) actually captured at exit. */
  captureEfficiency: Decimal | null
  createdAt: ISODateTime; updatedAt: ISODateTime
}
/** Trade with its fills and the charges breakdown. Total charges = Σ chargesBreakdown + Σ execution.fees. */
export interface TradeDetail extends Trade { executions: Execution[]; chargesBreakdown: TradeCharge[]; accountName?: string | null }
/** How the trade ended (optional, picked on the form). Used by "How I make & lose". */
export type ExitType = 'TARGET' | 'STOP_LOSS' | 'TRAILING_SL' | 'EARLY' | 'TIME'
export const EXIT_TYPES: { v: ExitType; l: string }[] = [
  { v: 'TARGET', l: 'Target hit' }, { v: 'STOP_LOSS', l: 'Stop loss hit' }, { v: 'TRAILING_SL', l: 'Trailing SL' },
  { v: 'EARLY', l: 'Exited early' }, { v: 'TIME', l: 'Time / expiry' },
]
export type ChargeKind = 'BROKERAGE' | 'STT' | 'EXCHANGE' | 'GST' | 'STAMP' | 'SEBI' | 'OTHER'
export interface TradeCharge { id: UUID; kind: ChargeKind; amount: Decimal }

/** Body of trade.save. Aggregates are never sent; they're derived from executions. */
export interface TradeInput {
  id?: UUID
  accountId: UUID
  expiry: string; strike: Decimal; optionType: OptionType
  direction: Direction
  strategyId: UUID | null; setupId: UUID | null
  lotSize: Decimal | null
  stopLoss: Decimal | null; target: Decimal | null
  /** Optional overrides (Advanced). Leave null to auto-calculate from SL/target. */
  plannedRisk: Decimal | null; plannedReward: Decimal | null
  currentMarketPrice: Decimal | null
  status?: 'CANCELLED' | null // only an explicit cancel; OPEN/CLOSED is derived
  notes: string | null; tags: string[]
  exitType?: ExitType | null
  spotAtEntry?: Decimal | null; spotAtExit?: Decimal | null
  ema200Position?: EmaPosition | null; chartTimeframe?: ChartTimeframe | null
  confluences?: string[]; entryTrigger?: EntryTrigger | null; marketOpenType?: MarketOpenType | null
  atPreMarkedLevel?: boolean | null; setupGrade?: SetupGrade | null
  mfePrice?: Decimal | null; maePrice?: Decimal | null
  /** Create: required. Edit: when sent, REPLACES the stored list (no duplicates). */
  executions?: ExecutionInput[]
  /** Full replacement of the charges breakdown. */
  charges: { kind: ChargeKind; amount: Decimal }[]
  watchlistItemId?: UUID | null
  /** Chart screenshots (data URLs) in their own columns. Send only to change: null removes, absent keeps. */
  start_trade_image?: string | null
  end_trade_image?: string | null
}
export interface ExecutionInput {
  id?: UUID; tradeId?: UUID; side: ExecutionSide
  executedAt: ISODateTime; price: Decimal; quantity: Decimal; lots: Decimal | null; fees: Decimal; note?: string | null
}

export interface StrategyRef { id: UUID; name: string }
export interface SetupRef { id: UUID; name: string; strategyId: UUID | null }

export type Scale = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
export type PsychologyFlag = 'FOMO' | 'FEAR' | 'GREED' | 'REVENGE' | 'OVERTRADING' | 'EARLY_EXIT' | 'LATE_ENTRY' | 'SL_VIOLATION' | 'OVERCONFIDENCE'
export interface TradeJournal {
  id?: UUID; tradeId: UUID
  entryReason: string | null
  marketCondition: string | null // TRENDING_UP | TRENDING_DOWN | RANGING | VOLATILE | NEWS | OTHER
  strategyFollowed: string | null
  entryConfirmation: string | null
  exitReason: string | null
  followedPlan: boolean | null
  movedStopLoss: boolean | null
  exitedEarly: boolean | null
  fomo: boolean | null
  revenge: boolean | null
  emotionallyStable: boolean | null
  confidence: Scale | null   // 1–10
  fearGreed: Scale | null    // 1 = extreme fear … 10 = extreme greed
  mistakes: PsychologyFlag[]
  lessons: string | null
  improvements: string | null
  notesHtml: string | null   // rich text (sanitised server-side)
  updatedAt?: ISODateTime
}

export type AttachmentKind = 'ENTRY_CHART' | 'EXIT_CHART' | 'BEFORE' | 'AFTER' | 'OTHER'
export interface Attachment {
  id: UUID; tradeId: UUID; kind: AttachmentKind
  fileName: string; contentType: string; sizeBytes: number
  /** Stored: `url` and `key` come from the single API's {action:'upload'}. */
  url?: string | null; key?: string | null
  storageKey: string | null; viewUrl: string | null; caption: string | null; createdAt: ISODateTime
}

export interface DateRange { from: string | null; to: string | null } // YYYY-MM-DD in IST

/* ---- UI option lists for the trade module (runtime constants) ---- */
export const CHARGE_KINDS: { v: ChargeKind; l: string }[] = [
  { v: 'BROKERAGE', l: 'Brokerage' }, { v: 'STT', l: 'STT' }, { v: 'EXCHANGE', l: 'Exchange txn' },
  { v: 'GST', l: 'GST' }, { v: 'STAMP', l: 'Stamp duty' }, { v: 'SEBI', l: 'SEBI fees' }, { v: 'OTHER', l: 'Other' },
]
export const MARKET_CONDITIONS = [
  { v: 'TRENDING_UP', l: 'Trending up' }, { v: 'TRENDING_DOWN', l: 'Trending down' }, { v: 'RANGING', l: 'Range-bound' },
  { v: 'VOLATILE', l: 'Volatile / choppy' }, { v: 'NEWS', l: 'News-driven' }, { v: 'OTHER', l: 'Other' },
] as const
export const PSYCHOLOGY_FLAGS: { v: PsychologyFlag; l: string; hint: string }[] = [
  { v: 'FOMO', l: 'FOMO', hint: 'Chased the move' },
  { v: 'FEAR', l: 'Fear', hint: 'Hesitated or cut too soon' },
  { v: 'GREED', l: 'Greed', hint: 'Held past the plan for more' },
  { v: 'REVENGE', l: 'Revenge', hint: 'Trying to win back a loss' },
  { v: 'OVERTRADING', l: 'Overtrading', hint: 'Trade outside the daily plan' },
  { v: 'EARLY_EXIT', l: 'Early exit', hint: 'Exited before target/stop' },
  { v: 'LATE_ENTRY', l: 'Late entry', hint: 'Entered after the setup' },
  { v: 'SL_VIOLATION', l: 'SL violation', hint: 'Ignored or widened the stop' },
  { v: 'OVERCONFIDENCE', l: 'Overconfidence', hint: 'Sized up after wins' },
]
export const ATTACHMENT_KINDS: { v: AttachmentKind; l: string }[] = [
  { v: 'BEFORE', l: 'Before trade' }, { v: 'ENTRY_CHART', l: 'Entry chart' }, { v: 'EXIT_CHART', l: 'Exit chart' },
  { v: 'AFTER', l: 'After trade' }, { v: 'OTHER', l: 'Other' },
]
