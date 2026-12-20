/**
 * Trades module (NIFTY options only): local operations over the Setu get-data/save-data services.
 * A trade is ONE stored record (type 'trade'). Executions, charges, journal and attachments all live inside it;
 * aggregates (avg price, P&L, status, R) are derived on read by services/derive.ts. See docs/api/trades.md.
 */
import type { HandlerMap } from '../keys'
import { bad, conflict, notFound, paginate, sortRows } from '../errors'
import { deriveDetail, deriveTrade, hasOverExit, tradeDay, type ExecutionRecord, type TradeRecord } from '../derive'
import { newId, nowIso, useRepo } from '../repo'
import { lookups } from './lookups'
import { outcome, toNum } from '~/utils/finance'
import { contractKey, strikeError, UNDERLYING } from '~/utils/nifty'
import { CHART_TIMEFRAMES, EMA_POSITIONS, ENTRY_TRIGGERS, MARKET_OPEN_TYPES, SETUP_GRADES, TRADE_IMAGE_COLUMNS, isImageDataUrl, isStoredImage } from '~/shared/records'

const PRICE_RE = /^\d+(\.\d{1,2})?$/
/**
 * Price-action context from a trade.save body. Only keys present in the body are returned, so callers that
 * don't send them (older clients, imports) never wipe what's stored. Invalid values become field errors.
 */
function priceActionFields(b: Record<string, any>, f: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of ['spotAtEntry', 'spotAtExit', 'mfePrice', 'maePrice'] as const) {
    if (!(k in b)) continue
    const v = str(b[k])
    if (v !== null && (!PRICE_RE.test(v) || Number(v) <= 0)) f[k] = 'Use a positive number (max 2 decimals)'
    out[k] = v
  }
  const pick = (k: string, list: readonly string[]) => {
    if (!(k in b)) return
    const v = str(b[k])
    if (v !== null && !list.includes(v)) f[k] = 'Unknown value'
    out[k] = v
  }
  pick('ema200Position', EMA_POSITIONS); pick('chartTimeframe', CHART_TIMEFRAMES); pick('setupGrade', SETUP_GRADES)
  pick('entryTrigger', ENTRY_TRIGGERS.map(e => e.v)); pick('marketOpenType', MARKET_OPEN_TYPES.map(e => e.v))
  if ('confluences' in b) {
    const list = Array.isArray(b.confluences) ? b.confluences : []
    out.confluences = [...new Set(list.map((c: unknown) => String(c ?? '').trim().slice(0, 40)).filter(Boolean))].slice(0, 20)
  }
  if ('atPreMarkedLevel' in b) out.atPreMarkedLevel = typeof b.atPreMarkedLevel === 'boolean' ? b.atPreMarkedLevel : null
  return out
}

type Keys = 'trade.list' | 'trade.get' | 'trade.save' | 'trade.delete' | 'trade.ltp' | 'trade.images' | 'trade.images.save'
  | 'execution.save' | 'execution.delete' | 'journal.get' | 'journal.save'
  | 'attachment.upload' | 'attachment.list' | 'attachment.delete'

/** start_trade_image / end_trade_image from a trade.save body: only keys present are sent (absent = keep the stored image). */
function imageFields(b: Record<string, any>, f: Record<string, string>): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const k of TRADE_IMAGE_COLUMNS) {
    if (!(k in b)) continue
    const v = b[k] === null || b[k] === '' ? null : String(b[k])
    if (v !== null && !isStoredImage(v)) f[k] = 'Use a JPEG, PNG or WebP image'
    else if (isImageDataUrl(v) && v.length * 0.75 > 3 * 1024 * 1024) f[k] = 'Image is too large (max 3 MB)'
    out[k] = v
  }
  return out
}

/** Stored in PostgreSQL as base64, so keep files small (images are compressed in the browser first). */
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
/* ---------------- helpers ---------------- */

const str = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())
const isPos = (v: unknown) => toNum(v as string) > 0 && !Number.isNaN(Number(v))

async function getRecord(id: unknown): Promise<TradeRecord> {
  if (typeof id !== 'string' || !id) throw notFound('Trade')
  const rec = await useRepo().get<TradeRecord>('trade', id)
  if (!rec) throw notFound('Trade')
  return rec
}
async function detail(rec: TradeRecord) { return deriveDetail(rec, await lookups()) }
/** Deep copy so a rejected validation never mutates the cached record. */
const clone = (r: TradeRecord): TradeRecord => JSON.parse(JSON.stringify(r))
const save = (r: TradeRecord) => useRepo().save<TradeRecord>('trade', r)

function validateExecution(e: any, prefix = ''): Record<string, string> {
  const f: Record<string, string> = {}
  if (!['ENTRY', 'EXIT'].includes(e?.side)) f[`${prefix}side`] = 'ENTRY or EXIT'
  if (!isPos(e?.price)) f[`${prefix}price`] = 'Price must be greater than 0'
  if (!isPos(e?.quantity)) f[`${prefix}quantity`] = 'Quantity must be greater than 0'
  if (!e?.executedAt || Number.isNaN(Date.parse(e.executedAt))) f[`${prefix}executedAt`] = 'Valid date and time required'
  else if (Date.parse(e.executedAt) > Date.now() + 5 * 60_000) f[`${prefix}executedAt`] = 'Can’t be in the future'
  if (e?.fees !== undefined && e?.fees !== null && e?.fees !== '' && (Number.isNaN(Number(e.fees)) || Number(e.fees) < 0)) f[`${prefix}fees`] = 'Fees can’t be negative'
  return f
}
const toExecution = (e: any, id?: string): ExecutionRecord => ({
  id: id ?? newId(), side: e.side, executedAt: new Date(e.executedAt).toISOString(),
  price: String(e.price).trim(), quantity: String(e.quantity).trim(),
  lots: str(e.lots), fees: str(e.fees) ?? '0', note: str(e.note),
})
const overExitError = () => conflict('OVER_EXIT', 'Exits exceed the open quantity at that time', { executions: 'An exit is larger than the quantity open at that moment', quantity: 'Exceeds open quantity' })

/* ---------------- handlers ---------------- */

const handlers: HandlerMap<Keys> = {
  async 'trade.list'({ query: q }) {
    const [recs, lk] = await Promise.all([useRepo().all<TradeRecord>('trade'), lookups()])
    let rows = recs.map(r => deriveTrade(r, lk))
    if (q.accountId) rows = rows.filter(t => t.accountId === q.accountId)
    if (q.status) rows = rows.filter(t => t.status === q.status)
    if (q.direction) rows = rows.filter(t => t.direction === q.direction)
    if (q.optionType) rows = rows.filter(t => t.optionType === q.optionType)
    if (q.expiry) rows = rows.filter(t => t.expiry === q.expiry)
    if (q.strike) rows = rows.filter(t => Number(t.strike) === Number(q.strike))
    if (q.strategyId) rows = rows.filter(t => t.strategyId === q.strategyId)
    if (q.setupId) rows = rows.filter(t => t.setupId === q.setupId)
    // IST date filter (inclusive): CLOSED trades by exit date, OPEN/CANCELLED by entry date.
    if (q.from) rows = rows.filter(t => tradeDay(t) >= q.from)
    if (q.to) rows = rows.filter(t => tradeDay(t) <= q.to)
    if (q.outcome) rows = rows.filter(t => t.status === 'CLOSED' && outcome(toNum(t.netPnl)) === q.outcome)
    // Price-action filters (trades without the context simply don't match)
    if (q.setupGrade) rows = rows.filter(t => t.setupGrade === q.setupGrade)
    if (q.marketOpenType) rows = rows.filter(t => t.marketOpenType === q.marketOpenType)
    if (q.entryTrigger) rows = rows.filter(t => t.entryTrigger === q.entryTrigger)
    if (q.confluence) rows = rows.filter(t => t.confluences.includes(q.confluence))
    if (q.emaAlignment) rows = rows.filter(t => t.emaAlignment === q.emaAlignment)
    if (q.moneyness) rows = rows.filter(t => t.moneyness === q.moneyness)
    const SORTABLE = ['openedAt', 'closedAt', 'expiry', 'strike', 'optionType', 'status', 'netPnl', 'grossPnl', 'rMultiple', 'direction']
    const key = SORTABLE.includes(q.sort) ? q.sort : 'openedAt'
    rows = sortRows(rows, key, q.order === 'asc' ? 'asc' : 'desc')
    return paginate(rows, q, q.all === 'true' ? 100_000 : 500)
  },

  async 'trade.get'({ query }) { return detail(await getRecord(query.id)) },

  async 'trade.save'({ body: b }) {
    const f: Record<string, string> = {}
    if (!str(b.accountId)) f.accountId = 'Account is required'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.expiry ?? '')) || Number.isNaN(Date.parse(String(b.expiry)))) f.expiry = 'Expiry date is required'
    const se = strikeError(b.strike); if (se) f.strike = se
    if (!['CE', 'PE'].includes(b.optionType)) f.optionType = 'Choose CE or PE'
    if (!['BUY', 'SELL'].includes(b.direction)) f.direction = 'Choose BUY or SELL'
    if (!(Number(b.lotSize) > 0)) f.lotSize = 'Lot size is required'
    for (const k of ['lotSize', 'stopLoss', 'target', 'plannedRisk', 'plannedReward', 'currentMarketPrice']) {
      if (str(b[k]) !== null && !(Number(b[k]) >= 0)) f[k] = 'Must be a positive number'
    }
    const charges = Array.isArray(b.charges) ? b.charges : []
    const pa = priceActionFields(b, f)
    const imgs = imageFields(b, f)
    charges.forEach((c: any, i: number) => { if (!(Number(c?.amount) >= 0)) f[`charges.${i}`] = 'Charge must be ≥ 0' })

    const existing = b.id ? await getRecord(b.id) : null
    // Executions: required on create. On edit, a provided list REPLACES the stored one (ids kept for rows that
    // still exist, removed rows dropped, so nothing is ever appended twice). Omit it to keep the stored fills.
    let executions: ExecutionRecord[] = existing ? existing.executions : []
    if (!existing || Array.isArray(b.executions)) {
      const ex = Array.isArray(b.executions) ? b.executions : []
      if (!ex.some((e: any) => e?.side === 'ENTRY')) f.executions = 'At least one entry is required'
      ex.forEach((e: any, i: number) => Object.assign(f, validateExecution(e, `executions.${i}.`)))
      const known = new Set((existing?.executions ?? []).map(e => e.id))
      if (!Object.keys(f).length) executions = ex.map((e: any) => toExecution(e, typeof e.id === 'string' && known.has(e.id) ? e.id : undefined))
    }
    if (Object.keys(f).length) throw bad(f)

    const rec: TradeRecord = {
      ...(existing ? clone(existing) : { id: newId(), journal: null, attachments: [] }),
      accountId: str(b.accountId)!,
      underlying: UNDERLYING, expiry: String(b.expiry), strike: String(Number(b.strike)), optionType: b.optionType,
      symbol: contractKey({ expiry: String(b.expiry), strike: b.strike, optionType: b.optionType }),
      direction: b.direction,
      strategyId: str(b.strategyId), setupId: str(b.setupId), lotSize: str(b.lotSize),
      stopLoss: str(b.stopLoss), target: str(b.target), plannedRisk: str(b.plannedRisk), plannedReward: str(b.plannedReward),
      currentMarketPrice: str(b.currentMarketPrice), notes: str(b.notes),
      tags: Array.isArray(b.tags) ? b.tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [],
      cancelled: b.status === 'CANCELLED',
      ...pa,
      exitType: ['TARGET', 'STOP_LOSS', 'TRAILING_SL', 'EARLY', 'TIME'].includes(b.exitType) ? b.exitType : null,
      charges: charges.map((c: any) => ({ id: c.id ?? newId(), kind: String(c.kind ?? 'OTHER'), amount: (Math.round(Number(c.amount) * 100) / 100).toFixed(2) })),
      executions,
    }
    if (hasOverExit(rec)) throw overExitError()
    // Changed images are sent as data URLs; save-data stores them (S3 link) and the cache keeps only the link.
    const saved = await save({ ...rec, ...imgs } as TradeRecord)

    // Created from a watchlist plan: mark that item converted (best effort; the trade is already saved).
    if (!existing && str(b.watchlistItemId)) {
      const repo = useRepo()
      const item = await repo.get('watchlistItem', String(b.watchlistItemId)).catch(() => null)
      if (item) await repo.save('watchlistItem', { ...item, status: 'CONVERTED', tradeId: saved.id }).catch(() => undefined)
    }
    return detail(saved)
  },

  /** The two chart screenshots (own columns, so they come from a single-record fetch). */
  async 'trade.images'({ query }) {
    const rec = await getRecord(query.id)
    const full = await useRepo().fetchOne<TradeRecord & Record<string, unknown>>('trade', rec.id).catch(() => null)
    const pick = (k: string) => { const v = full?.[k] ?? (rec as any)[k]; return isStoredImage(v) ? v : null }
    return { start_trade_image: pick('start_trade_image'), end_trade_image: pick('end_trade_image') }
  },

  /** Sets/clears only the image keys sent (the rest of the trade is untouched). */
  async 'trade.images.save'({ body: b }) {
    const rec = clone(await getRecord(b.id))
    const f: Record<string, string> = {}
    const imgs = imageFields(b ?? {}, f)
    if (Object.keys(f).length) throw bad(f)
    if (!Object.keys(imgs).length) throw bad({ image: 'Nothing to save' })
    const saved = await save({ ...rec, ...imgs } as TradeRecord) as TradeRecord & Record<string, unknown>
    // What save-data stored (the S3 link), so the page shows the saved image, not the upload.
    return Object.fromEntries(Object.keys(imgs).map(k => [k, isStoredImage(saved[k]) ? saved[k] : imgs[k] && !isImageDataUrl(imgs[k]) ? imgs[k] : null]))
  },

  async 'trade.delete'({ body }) {
    const rec = await getRecord(body.id)
    await useRepo().remove('trade', rec.id)
    return { id: rec.id, deleted: true }
  },

  async 'trade.ltp'({ body }) {
    const rec = clone(await getRecord(body.id))
    if (!isPos(body.currentMarketPrice)) throw bad({ currentMarketPrice: 'LTP must be greater than 0' })
    rec.currentMarketPrice = String(body.currentMarketPrice).trim()
    return deriveTrade(await save(rec), await lookups())
  },

  async 'execution.save'({ body: b }) {
    const rec = clone(await getRecord(b.tradeId))
    const f = validateExecution(b)
    if (Object.keys(f).length) throw bad(f)
    if (b.id) {
      const i = rec.executions.findIndex(e => e.id === b.id)
      if (i < 0) throw notFound('Execution')
      rec.executions[i] = toExecution(b, b.id)
    } else {
      rec.executions.push(toExecution(b))
    }
    if (hasOverExit(rec)) throw overExitError()
    return detail(await save(rec))
  },

  async 'execution.delete'({ body }) {
    const recs = await useRepo().all<TradeRecord>('trade')
    const owner = recs.find(t => t.executions?.some(e => e.id === body.id))
    if (!owner) throw notFound('Execution')
    if (owner.executions.length === 1) throw conflict('LAST_EXECUTION', 'A trade needs at least one execution. Delete the trade instead.')
    const rec = clone(owner)
    rec.executions = rec.executions.filter(e => e.id !== body.id)
    if (!rec.executions.some(e => e.side === 'ENTRY')) throw conflict('LAST_EXECUTION', 'A trade needs at least one entry. Delete the trade instead.')
    if (hasOverExit(rec)) throw conflict('OVER_EXIT', 'Removing this entry would leave exits larger than entries.')
    return detail(await save(rec))
  },

  async 'journal.get'({ query }) {
    const rec = await getRecord(query.tradeId)
    return rec.journal ? { ...rec.journal, id: rec.journal.id ?? rec.id, tradeId: rec.id } : null
  },

  async 'journal.save'({ body }) {
    const rec = clone(await getRecord(body.tradeId))
    const { tradeId: _t, ...j } = body ?? {}
    for (const k of ['confidence', 'fearGreed']) {
      if (j[k] !== null && j[k] !== undefined && !(Number.isInteger(Number(j[k])) && Number(j[k]) >= 1 && Number(j[k]) <= 10)) throw bad({ [k]: 'Pick a value from 1 to 10' })
    }
    rec.journal = { ...j, id: rec.journal?.id ?? newId(), mistakes: Array.isArray(j.mistakes) ? j.mistakes : [], updatedAt: nowIso() }
    const saved = await save(rec)
    return { ...saved.journal, tradeId: saved.id }
  },

  async 'attachment.upload'({ body: b }) {
    const rec = await getRecord(b.tradeId)
    const f: Record<string, string> = {}
    if (!str(b.fileName)) f.fileName = 'File name is required'
    if (!str(b.contentType)) f.contentType = 'File type is required'
    if (typeof b.base64 !== 'string' || !b.base64) f.base64 = 'File content is missing'
    if (Number(b.sizeBytes) > MAX_UPLOAD_BYTES || (typeof b.base64 === 'string' && b.base64.length * 0.75 > MAX_UPLOAD_BYTES)) f.sizeBytes = 'Max 5 MB'
    if (Object.keys(f).length) throw bad(f)
    // The file itself is its own record (type 'file'); the trade only keeps a reference, so trade lists stay small.
    const sizeBytes = Math.round(b.base64.length * 0.75)
    const dataUrl = `data:${b.contentType};base64,${b.base64}`
    const file = await useRepo().put('file', { id: newId(), tradeId: rec.id, fileName: b.fileName, contentType: b.contentType, sizeBytes, dataUrl })
    const att = {
      id: newId(), kind: b.kind ?? 'OTHER', fileName: b.fileName, contentType: b.contentType, sizeBytes,
      fileId: file.id, url: null as string | null, key: null as string | null, caption: str(b.caption), createdAt: nowIso(),
    }
    // Re-read in case the trade changed while the file was uploading.
    const fresh = clone(await getRecord(rec.id))
    fresh.attachments = [att, ...(fresh.attachments ?? [])]
    await save(fresh)
    return { ...att, tradeId: rec.id, storageKey: null, viewUrl: dataUrl }
  },

  async 'attachment.list'({ query }) {
    const rec = await getRecord(query.tradeId)
    const repo = useRepo()
    return Promise.all((rec.attachments ?? []).map(async (a) => {
      const file = a.fileId ? await repo.fetchOne<{ id: string; dataUrl?: string }>('file', String(a.fileId)).catch(() => null) : null
      return { ...a, tradeId: rec.id, storageKey: a.key ?? null, viewUrl: file?.dataUrl ?? a.url ?? null }
    }))
  },

  async 'attachment.delete'({ body }) {
    const recs = await useRepo().all<TradeRecord>('trade')
    const owner = recs.find(t => (t.attachments ?? []).some(a => a.id === body.id))
    if (!owner) throw notFound('Attachment')
    const rec = clone(owner)
    const gone = (rec.attachments ?? []).find(a => a.id === body.id)
    rec.attachments = (rec.attachments ?? []).filter(a => a.id !== body.id)
    await save(rec)
    if (gone?.fileId) await useRepo().removeOne('file', String(gone.fileId)).catch(() => undefined)
    return { id: body.id, deleted: true }
  },
}

export default handlers
