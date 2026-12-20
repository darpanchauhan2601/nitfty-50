import type { Decimal, ISODateTime, UUID, TxnType } from './domain'

export type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'custom'

export interface BreakdownRow {
  key: string            // strategy id / position ("BUY CE") / mistake code
  label: string
  trades: number
  wins: number
  losses: number
  winRate: Decimal | null
  netPnl: Decimal
  avgPnl: Decimal | null
  profitFactor: Decimal | null
}
export interface MistakeRow { code: string; label: string; count: number; netPnl: Decimal }

export interface Report {
  period: ReportPeriod
  from: string           // YYYY-MM-DD IST (inclusive)
  to: string
  accountId: UUID | null
  startingCapital: Decimal
  endingCapital: Decimal
  deposits: Decimal
  withdrawals: Decimal
  adjustments: Decimal
  grossProfit: Decimal
  grossLoss: Decimal     // negative or zero
  charges: Decimal
  netPnl: Decimal
  totalTrades: number
  winningTrades: number
  losingTrades: number
  breakevenTrades: number
  winRate: Decimal | null
  avgWin: Decimal | null
  avgLoss: Decimal | null  // negative
  profitFactor: Decimal | null
  maxDrawdown: Decimal
  maxDrawdownPct: Decimal | null
  returnPct: Decimal | null
  daily: { date: string; netPnl: Decimal; trades: number }[]
  strategies: BreakdownRow[]
  /** BUY CE / BUY PE / SELL CE / SELL PE */
  positions: BreakdownRow[]
  mistakes: MistakeRow[]
  observations: string[]
  generatedAt: ISODateTime
}

/* ---------- Import ---------- */
export type ImportField =
  | 'symbol' | 'expiry' | 'strike' | 'optionType' | 'direction'
  | 'entryAt' | 'exitAt' | 'entryPrice' | 'exitPrice'
  | 'quantity' | 'lots' | 'lotSize' | 'charges' | 'strategy' | 'notes'

export type ImportRowInput = Partial<Record<ImportField, string>> & { rowNumber: number }

export type ImportRowStatus = 'VALID' | 'INVALID' | 'DUPLICATE'
export interface ImportPreviewRow {
  rowNumber: number
  status: ImportRowStatus
  hash: string
  reasons: string[]
  data: ImportRowInput
  duplicateOfTradeId?: UUID | null
}
export interface ImportPreviewResponse {
  jobId: UUID
  fileName: string
  counts: { total: number; valid: number; invalid: number; duplicate: number }
  rows: ImportPreviewRow[]
}
export type ImportJobStatus = 'PREVIEWED' | 'COMMITTED' | 'FAILED'
export interface ImportJob {
  id: UUID
  fileName: string
  accountId: UUID
  status: ImportJobStatus
  totalRows: number
  validRows: number
  invalidRows: number
  duplicateRows: number
  importedRows: number
  createdAt: ISODateTime
  committedAt: ISODateTime | null
}
export interface ImportJobDetail extends ImportJob { rows: ImportPreviewRow[] }
export interface ImportCommitResponse { jobId: UUID; imported: number; skipped: number; tradeIds: UUID[] }

/* ---------- Settings ---------- */
export interface ChargeTemplateItem { kind: string; mode: 'FLAT' | 'PCT_TURNOVER'; value: Decimal }
export interface AppSettings {
  defaultAccountId: UUID | null
  defaultRiskPct: Decimal
  currency: 'INR'
  timezone: 'Asia/Kolkata'
  /** Theme id (utils/themes.ts). Older records may hold 'dark' / 'light'. */
  theme: string
  /** Chart style override (utils/chartStyles.ts); null/absent = follow the theme. */
  chartStyle?: string | null
  /** Font set override (utils/fonts.ts); null/absent = follow the theme. */
  font?: string | null
  chargeTemplate: ChargeTemplateItem[]
  /** Units per NIFTY lot. Prefills Add Trade; each trade stores its own lot size. Null until set. */
  niftyLotSize: string | null
  updatedAt?: ISODateTime
}
export interface AccountTxnSummary { deposits: Decimal; withdrawals: Decimal; adjustments: Decimal; net: Decimal; balance: Decimal }
export interface AccountTxnPage {
  items: { id: UUID; accountId: UUID; type: TxnType; amount: Decimal; occurredAt: ISODateTime; note: string | null }[]
  page: number; size: number; total: number
  summary: AccountTxnSummary
}
