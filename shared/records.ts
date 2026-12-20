/**
 * Wire protocol for the app's Setu connector "blueyonder" (version 1), which has TWO services:
 *
 *   GET  {gatewayUrl}setu/blueyonder/v1/get-data?type=trade               → Record[]   (not soft-deleted)
 *   POST {gatewayUrl}setu/blueyonder/v1/save-data   with one of:
 *   { "action": "save",     "type": "trade", "data": {id,...} }   → Record      (upsert by type+id)
 *   { "action": "saveMany", "type": "trade", "data": [{...}] }    → Record[]    (bulk upsert, used by import)
 *   { "action": "delete",   "type": "trade", "id": "..." }        → { id, deleted: true }  (soft delete)
 *   { "action": "upload",   "type": "file",  "data": { fileName, contentType, base64 } } → { url, key }
 *
 * The UI generates ids (crypto.randomUUID) and timestamps. Setu just stores and returns the JSON.
 * Every number, chart, stat and report is computed in the browser from these records.
 * Both calls carry  Authorization: Bearer <NUXT_SETU_TOKEN>  (added by the Nuxt server only).
 */
export const RECORD_TYPES = [
  'trade',         // header + executions[] + charges[] + journal + attachments[] (references only)
  'file',          // one screenshot/PDF: { id, tradeId, fileName, contentType, sizeBytes, dataUrl }. Fetched by id.
  'strategy',
  'setup',
  'watchlist',
  'watchlistItem',
  'account',
  'accountTxn',    // DEPOSIT / WITHDRAWAL / ADJUSTMENT
  'dailyNote',     // id = YYYY-MM-DD (IST)
  'risk',          // singleton, id = 'risk'
  'settings',      // singleton, id = 'settings'
  'importJob',
] as const
export type RecordType = (typeof RECORD_TYPES)[number]

export const ACTIONS = ['list', 'save', 'saveMany', 'delete', 'upload'] as const
export type Action = (typeof ACTIONS)[number]

export interface BaseRecord { id: string; createdAt?: string; updatedAt?: string; [k: string]: unknown }

export type JournalRequest =
  /** `id` fetches a single record (used for files so the list never carries image data). */
  | { action: 'list'; type: RecordType; id?: string }
  | { action: 'save'; type: RecordType; data: BaseRecord }
  | { action: 'saveMany'; type: RecordType; data: BaseRecord[] }
  | { action: 'delete'; type: RecordType; id: string }
  | { action: 'upload'; type: 'file'; data: { fileName: string; contentType: string; base64: string } }

/** Setu service paths (connector "blueyonder", version 1). Change them here if the names in Setu differ. */
export const SETU_SERVICES = {
  /** Reads: GET ?type=<RecordType>  → array of records */
  get: { method: 'POST', path: 'setu/blueyonder/v1/get-data' },
  /** Writes: POST { action: save|saveMany|delete|upload, ... } */
  save: { method: 'POST', path: 'setu/blueyonder/v1/save-data' },
} as const

/**
 * Public Setu paths skip gateway auth: setu/public/<orgId>/<connector>/v1/<service>.
 * With an org id (server env NUXT_SETU_ORG_ID) the paths above are turned into their public form; without one they're used as-is.
 */
export function setuPath(path: string, orgId?: string | null): string {
  return orgId ? path.replace(/^setu\//, `setu/public/${orgId}/`) : path
}

/* ───────────── Price-action context (all optional fields on `trade`; plan inside `dailyNote.preMarket`) ───────────── */
export const EMA_POSITIONS = ['ABOVE', 'AT', 'BELOW'] as const
export type EmaPosition = (typeof EMA_POSITIONS)[number]
export const CHART_TIMEFRAMES = ['1m', '3m', '5m', '15m', '1h', '1D'] as const
export type ChartTimeframe = (typeof CHART_TIMEFRAMES)[number]
export const CONFLUENCES = [
  { v: 'SUPPORT', l: 'Support' }, { v: 'RESISTANCE', l: 'Resistance' },
  { v: 'PDC', l: 'PDC' }, { v: 'PDH', l: 'PDH' }, { v: 'PDL', l: 'PDL' },
  { v: 'TRENDLINE_BREAKOUT', l: 'Trendline breakout' }, { v: 'TRENDLINE_BREAKDOWN', l: 'Trendline breakdown' }, { v: 'TRENDLINE_REJECTION', l: 'Trendline rejection' },
  { v: 'EMA_200', l: '200 EMA' }, { v: 'ROUND_LEVEL', l: 'Round level' }, { v: 'GAP_FILL', l: 'Gap fill' }, { v: 'VWAP', l: 'VWAP' },
] as const
export type ConfluenceTag = (typeof CONFLUENCES)[number]['v']
/** Label for a built-in tag; custom tags are shown as typed. */
export const confluenceLabel = (v: string) => CONFLUENCES.find(c => c.v === v)?.l ?? v
/** LEVEL_TOUCH = entered as price reached support/resistance, without waiting for a confirmation candle. */
export const ENTRY_TRIGGERS = [
  { v: 'LEVEL_TOUCH', l: 'Touch of S/R (no wait)' },
  { v: 'BREAKOUT_RETEST', l: 'Breakout retest' }, { v: 'DIRECT_BREAKOUT', l: 'Direct breakout' }, { v: 'REJECTION_WICK', l: 'Rejection wick' },
  { v: 'ENGULFING', l: 'Engulfing' }, { v: 'PULLBACK', l: 'Pullback' },
] as const
export type EntryTrigger = (typeof ENTRY_TRIGGERS)[number]['v']
export const MARKET_OPEN_TYPES = [{ v: 'GAP_UP', l: 'Gap up' }, { v: 'FLAT', l: 'Flat' }, { v: 'GAP_DOWN', l: 'Gap down' }] as const
export type MarketOpenType = (typeof MARKET_OPEN_TYPES)[number]['v']
export const SETUP_GRADES = ['A+', 'A', 'B', 'C'] as const
export type SetupGrade = (typeof SETUP_GRADES)[number]
export const EMA_BIASES = [{ v: 'BULLISH', l: 'Bullish' }, { v: 'SIDEWAYS', l: 'Sideways' }, { v: 'BEARISH', l: 'Bearish' }] as const
export type EmaBias = (typeof EMA_BIASES)[number]['v']

/** Stored inside dailyNote (id = IST date) as `preMarket`. Levels are NIFTY spot strings. */
export interface PreMarketPlan {
  pdc?: string | null; pdh?: string | null; pdl?: string | null
  supports?: string[]; resistances?: string[]
  ema200Bias?: EmaBias | null
  marketOpenType?: MarketOpenType | null
  indiaVix?: string | null
  noTradeZones?: string | null
  planNotes?: string | null
}

/**
 * Chart screenshots on a trade. The app sends a data URL ("data:image/png;base64,…"); your save-data uploads it to S3
 * and stores the https link, which get-data returns. The app sends a key only when that image changed (null = remove);
 * otherwise it re-sends the stored link unchanged.
 */
/** The Chart Scanner's rule as a strategy (Strategies → Add to my strategies); Add Trade tags zone trades with it. */
export const SCANNER_STRATEGY_NAME = 'NIFTY S/R + Trendlines (scanner)'

export const TRADE_IMAGE_COLUMNS = ['start_trade_image', 'end_trade_image'] as const
export type TradeImageColumn = (typeof TRADE_IMAGE_COLUMNS)[number]
/** A stored image is either a data URL (just picked, not yet uploaded) or the https link save-data returns (S3). */
export const isImageDataUrl = (v: unknown): v is string => typeof v === 'string' && /^data:image\/(?:jpeg|png|webp);base64,/.test(v)
export const isImageLink = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\/\S+$/.test(v)
export const isStoredImage = (v: unknown): v is string => isImageDataUrl(v) || isImageLink(v)
export const TRADE_IMAGE_LABEL: Record<TradeImageColumn, string> = { start_trade_image: 'Chart at entry', end_trade_image: 'Chart at exit' }
