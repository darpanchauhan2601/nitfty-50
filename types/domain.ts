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

export type Direction = 'BUY' | 'SELL'
export type TradeStatus = 'OPEN' | 'CLOSED' | 'CANCELLED'
export type ExecutionSide = 'ENTRY' | 'EXIT'
export type Segment = 'EQUITY' | 'FUTURES' | 'OPTIONS' | 'CURRENCY' | 'COMMODITY' | 'CRYPTO'
export type ProductType = 'INTRADAY' | 'DELIVERY' | 'MARGIN' | 'CNC' | 'MIS' | 'NRML'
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

export interface Trade {
  id: UUID; accountId: UUID
  symbol: string; instrument: string | null; exchange: string | null
  segment: Segment; assetType: string | null; productType: ProductType | null
  direction: Direction; status: TradeStatus
  strategyId: UUID | null; strategyName: string | null; setupId: UUID | null; setupName: string | null
  lotSize: Decimal | null
  stopLoss: Decimal | null; target: Decimal | null
  plannedRisk: Decimal | null; plannedReward: Decimal | null
  currentMarketPrice: Decimal | null
  // Aggregates maintained by the backend from executions (weighted-average cost basis)
  openedAt: ISODateTime; closedAt: ISODateTime | null
  avgEntryPrice: Decimal; avgExitPrice: Decimal | null
  totalEntryQty: Decimal; totalExitQty: Decimal; openQty: Decimal
  grossPnl: Decimal; charges: Decimal; netPnl: Decimal
  unrealizedPnl: Decimal | null; rMultiple: Decimal | null
  notes: string | null; tags: string[]
  createdAt: ISODateTime; updatedAt: ISODateTime
}
export interface TradeDetail extends Trade { executions: Execution[]; charges_breakdown: TradeCharge[] }
export interface TradeCharge { id: UUID; kind: string; amount: Decimal }

export interface DateRange { from: string | null; to: string | null } // YYYY-MM-DD in IST
