/**
 * Accounts, capital transactions, settings and import. These run in the browser over the single Setu API.
 * Stored record shapes are documented in docs/api/data.md.
 */
import type { HandlerMap } from '../keys'
import type { TradingAccount, TxnType } from '~/types/domain'
import type { AccountTxnPage, AppSettings, ImportCommitResponse, ImportJob, ImportJobDetail, ImportPreviewResponse, ImportPreviewRow, ImportRowInput } from '~/types/reports'
import type { BaseRecord } from '~/shared/records'
import { bad, conflict, notFound, paginate, sortRows } from '../errors'
import { newId, nowIso, useRepo } from '../repo'
import { derivedTrades, tradeRecords } from './lookups'
import type { TradeRecord } from '../derive'
import { toScaled } from '~/utils/finance'
import { UNDERLYING, contractKey, monthlyExpiryGuess, parseExpiryDate, parseNiftySymbol, strikeError } from '~/utils/nifty'
import { isThemeId, themeById } from '~/utils/themes'
import { isChartStyleId } from '~/utils/chartStyles'
import { isFontId } from '~/utils/fonts'

/* ---------------- record shapes (what is stored) ---------------- */
export interface AccountRecord extends BaseRecord {
  name: string; broker: string | null; currency: 'INR'; openingBalance: string; isDefault: boolean
}
export interface AccountTxnRecord extends BaseRecord {
  accountId: string; type: TxnType; amount: string; occurredAt: string; note: string | null
}
export interface SettingsRecord extends BaseRecord, Omit<AppSettings, 'updatedAt'> {}
export interface ImportJobRecord extends BaseRecord, Omit<ImportJob, 'createdAt'> { rows: ImportPreviewRow[]; warnings?: string[] }

/* ---------------- decimal helpers (exact, via scaled bigint) ---------------- */
const SCALE = 100_000_000n
/** Canonical decimal string: no trailing zeros, no leading '+' ("1280.50" → "1280.5"). */
export function canonNum(v: string | number | null | undefined): string {
  const s = toScaled(v ?? null)
  if (s === null) return ''
  const neg = s < 0n, a = neg ? -s : s
  const int = a / SCALE, frac = (a % SCALE).toString().padStart(8, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${int}${frac ? `.${frac}` : ''}`
}
const sumScaled = (vals: (string | null | undefined)[]) => vals.reduce((acc, v) => acc + (toScaled(v ?? null) ?? 0n), 0n)
function money2(n: bigint): string {
  // round half away from zero to 2 dp
  const neg = n < 0n, a = neg ? -n : n
  const cents = (a + 500_000n) / 1_000_000n
  const s = `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
  return neg && cents !== 0n ? `-${s}` : s
}
const fmt2 = (v: string | number) => money2(toScaled(v) ?? 0n)
const MONEY_RE = /^-?\d+(\.\d{1,2})?$/

/* ---------------- accounts ---------------- */
export interface AccountView extends TradingAccount {
  deposits: string; withdrawals: string; adjustments: string; realizedPnl: string; balance: string; capital: string
}

async function txnSummaries(): Promise<Map<string, { deposits: bigint; withdrawals: bigint; adjustments: bigint }>> {
  const txns = await useRepo().all<AccountTxnRecord>('accountTxn')
  const m = new Map<string, { deposits: bigint; withdrawals: bigint; adjustments: bigint }>()
  for (const t of txns) {
    const e = m.get(t.accountId) ?? { deposits: 0n, withdrawals: 0n, adjustments: 0n }
    const a = toScaled(t.amount) ?? 0n
    if (t.type === 'DEPOSIT') e.deposits += a
    else if (t.type === 'WITHDRAWAL') e.withdrawals += a
    else e.adjustments += a
    m.set(t.accountId, e)
  }
  return m
}
/** Realized net P&L per account: OPEN (partial exits) + CLOSED trades; cancelled trades excluded. */
async function realizedByAccount(): Promise<Map<string, bigint>> {
  const m = new Map<string, bigint>()
  for (const t of await derivedTrades()) {
    if (t.status === 'CANCELLED') continue
    m.set(t.accountId, (m.get(t.accountId) ?? 0n) + (toScaled(t.netPnl) ?? 0n))
  }
  return m
}

async function accountViews(): Promise<AccountView[]> {
  const [accounts, sums, pnl] = await Promise.all([useRepo().all<AccountRecord>('account'), txnSummaries(), realizedByAccount()])
  return accounts
    .map((a) => {
      const s = sums.get(a.id) ?? { deposits: 0n, withdrawals: 0n, adjustments: 0n }
      const opening = toScaled(a.openingBalance) ?? 0n
      const capital = opening + s.deposits - s.withdrawals + s.adjustments
      const realized = pnl.get(a.id) ?? 0n
      return {
        id: a.id, name: a.name, broker: a.broker ?? null, currency: a.currency ?? 'INR',
        openingBalance: money2(opening), isDefault: !!a.isDefault, createdAt: a.createdAt ?? '',
        deposits: money2(s.deposits), withdrawals: money2(s.withdrawals), adjustments: money2(s.adjustments),
        realizedPnl: money2(realized), capital: money2(capital), balance: money2(capital + realized),
      }
    })
    .sort((x, y) => Number(y.isDefault) - Number(x.isDefault) || x.createdAt.localeCompare(y.createdAt))
}

/* ---------------- settings ---------------- */
const DEFAULT_SETTINGS: Omit<AppSettings, 'updatedAt'> = {
  defaultAccountId: null, defaultRiskPct: '1', currency: 'INR', timezone: 'Asia/Kolkata', theme: 'dark', chartStyle: null, font: null, chargeTemplate: [], niftyLotSize: null,
}

/* ---------------- import: hashing ---------------- */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])
/** Pure-JS SHA-256 fallback for non-secure contexts (plain-HTTP LAN), where crypto.subtle is unavailable. */
function sha256Js(bytes: Uint8Array): string {
  const l = bytes.length, bitLen = l * 8
  const n = (((l + 9 + 63) >> 6) << 6)
  const buf = new Uint8Array(n); buf.set(bytes); buf[l] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(n - 4, bitLen >>> 0); dv.setUint32(n - 8, Math.floor(bitLen / 2 ** 32))
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const rotr = (x: number, r: number) => (x >>> r) | (x << (32 - r))
  for (let off = 0; off < n; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!
      w[i] = (w[i - 16]! + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7]! + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[]
    for (let i = 0; i < 64; i++) {
      const t1 = (hh! + (rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)) + ((e! & f!) ^ (~e! & g!)) + K[i]! + w[i]!) >>> 0
      const t2 = ((rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)) + ((a! & b!) ^ (a! & c!) ^ (b! & c!))) >>> 0
      hh = g; g = f; f = e; e = (d! + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h[0] = (h[0]! + a!) >>> 0; h[1] = (h[1]! + b!) >>> 0; h[2] = (h[2]! + c!) >>> 0; h[3] = (h[3]! + d!) >>> 0
    h[4] = (h[4]! + e!) >>> 0; h[5] = (h[5]! + f!) >>> 0; h[6] = (h[6]! + g!) >>> 0; h[7] = (h[7]! + hh!) >>> 0
  }
  return [...h].map(x => x.toString(16).padStart(8, '0')).join('')
}
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    const d = new Uint8Array(await subtle.digest('SHA-256', bytes))
    return [...d].map(b => b.toString(16).padStart(2, '0')).join('')
  }
  return sha256Js(bytes)
}
const isoOrEmpty = (s?: string) => { if (!s) return ''; const d = new Date(s); return Number.isNaN(+d) ? s : d.toISOString() }
/**
 * Idempotency key of an imported row:
 * sha256(lower(contract key) | direction | entryAt ISO | entryPrice | quantity | exitAt ISO | exitPrice | accountId), numbers canonicalised.
 * The contract key is "nifty <expiry> <strike> <ce|pe>", so the same trade imported via a broker symbol or via
 * separate expiry/strike/type columns is recognised as one.
 */
export function importHashInput(r: ImportRowInput, accountId: string): string {
  return [
    contractKey({ expiry: r.expiry ?? null, strike: r.strike ?? null, optionType: (r.optionType as 'CE' | 'PE') ?? null }).toLowerCase(), String(r.direction ?? '').toUpperCase(), isoOrEmpty(r.entryAt),
    canonNum(r.entryPrice), canonNum(r.quantity), isoOrEmpty(r.exitAt), canonNum(r.exitPrice), accountId,
  ].join('|')
}

/* ---------------- import: validation ---------------- */
const MAX_ROWS = 5000
const STORED_ROW_CAP = 500 // rows kept on the job after commit, for the history drawer
const posNum = (v?: string) => { const s = toScaled(v ?? null); return s !== null && s > 0n }

/**
 * Fills expiry/strike/optionType from a broker symbol (NIFTY26D1624500CE, NIFTY26DEC24500CE, "NIFTY 16 DEC 2026 24500 CE")
 * when those columns aren't given, and quantity from lots × lot size. Returns a reason when the row isn't a NIFTY option.
 */
function normalizeRow(r: ImportRowInput, defaultLotSize: string | null, assumeMonthly = false): { data: ImportRowInput; reasons: string[]; warnings: string[] } {
  const d: ImportRowInput = { ...r }
  const reasons: string[] = []
  const warnings: string[] = []
  for (const k of ['symbol', 'expiry', 'strike', 'optionType', 'direction', 'lots', 'lotSize', 'quantity'] as const) if (typeof d[k] === 'string') d[k] = d[k]!.trim()
  if (d.optionType) d.optionType = d.optionType.toUpperCase().replace(/^CALL$/, 'CE').replace(/^PUT$/, 'PE')
  if (d.direction) d.direction = d.direction.toUpperCase().replace(/^B$/, 'BUY').replace(/^S$/, 'SELL')
  // Day-first Indian formats (16-12-2026, 16/12/26, 16-Dec-2026); unparseable values stay as-is and fail validation.
  if (d.expiry && !/^\d{4}-\d{2}-\d{2}$/.test(d.expiry)) d.expiry = parseExpiryDate(d.expiry) ?? d.expiry
  if (d.symbol) {
    d.symbol = d.symbol.toUpperCase()
    const p = parseNiftySymbol(d.symbol)
    if (!p) reasons.push(`"${d.symbol}" is not a NIFTY option. Only NIFTY CE/PE trades can be imported`)
    else {
      d.strike ||= p.strike
      d.optionType ||= p.optionType
      if (p.expiry) d.expiry ||= p.expiry
      else if (!d.expiry && assumeMonthly) {
        d.expiry = monthlyExpiryGuess(p.expiryMonth!) ?? undefined
        warnings.push(`Monthly symbol: expiry assumed ${d.expiry} (last expiry day of the month). Check it against your contract note; holidays can move it.`)
      } else if (!d.expiry) reasons.push(`"${d.symbol}" is a monthly symbol without the expiry day. Map an Expiry column, or turn on "Assume monthly expiry"`)
      else if (d.expiry.slice(0, 7) !== p.expiryMonth) reasons.push(`Expiry ${d.expiry} doesn't match the symbol's month ${p.expiryMonth}`)
    }
  }
  d.lotSize ||= defaultLotSize ?? undefined
  if (!d.quantity && d.lots && posNum(d.lots) && posNum(d.lotSize)) d.quantity = canonNum(String(Number(d.lots) * Number(d.lotSize)))
  return { data: d, reasons, warnings }
}

function validateRow(r: ImportRowInput): string[] {
  const e: string[] = []
  if (!r.expiry || !/^\d{4}-\d{2}-\d{2}$/.test(r.expiry)) e.push('Expiry is missing or invalid (use YYYY-MM-DD, or a symbol like NIFTY26D1624500CE)')
  const se = strikeError(r.strike); if (se) e.push(se)
  if (r.optionType !== 'CE' && r.optionType !== 'PE') e.push('Option type must be CE or PE')
  if (r.direction !== 'BUY' && r.direction !== 'SELL') e.push('Direction must be BUY or SELL')
  const entry = r.entryAt ? new Date(r.entryAt) : null
  if (!entry || Number.isNaN(+entry)) e.push('Entry date is missing or invalid')
  else if (+entry > Date.now() + 60_000) e.push('Entry date is in the future')
  if (!posNum(r.entryPrice)) e.push('Entry price must be a positive number')
  if (!posNum(r.quantity)) e.push('Quantity (units) or lots must be a positive number')
  if (!posNum(r.lotSize)) e.push('Lot size is missing. Add a lotSize column or set the NIFTY lot size in Settings')
  else if (posNum(r.quantity) && Number(r.quantity) % Number(r.lotSize) !== 0) e.push(`Quantity ${r.quantity} is not a multiple of the lot size ${r.lotSize}`)
  const hasExitAt = !!r.exitAt, hasExitPx = !!r.exitPrice
  if (hasExitAt !== hasExitPx) e.push('Exit date and exit price must both be given (or both left empty)')
  if (hasExitAt) {
    const exit = new Date(r.exitAt!)
    if (Number.isNaN(+exit)) e.push('Exit date is invalid')
    else if (entry && +exit < +entry) e.push('Exit is before entry')
    if (!posNum(r.exitPrice)) e.push('Exit price must be a positive number')
  }
  if (r.charges) { const c = toScaled(r.charges); if (c === null || c < 0n) e.push('Charges must be ≥ 0') }
  return e
}

function jobSummary(j: ImportJobRecord): ImportJob {
  return {
    id: j.id, fileName: j.fileName, accountId: j.accountId, status: j.status,
    totalRows: j.totalRows, validRows: j.validRows, invalidRows: j.invalidRows, duplicateRows: j.duplicateRows,
    importedRows: j.importedRows, createdAt: j.createdAt ?? '', committedAt: j.committedAt ?? null,
  }
}

async function existingHashes(): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (const t of await tradeRecords()) if (t.importHash) m.set(t.importHash, t.id)
  return m
}

/* ---------------- handlers ---------------- */
const handlers: HandlerMap<
  'account.list' | 'account.save' | 'account.txn.list' | 'account.txn.save' | 'account.txn.delete'
  | 'settings.get' | 'settings.save' | 'import.preview' | 'import.commit' | 'import.list' | 'import.get'
> = {
  'account.list': () => accountViews(),

  'account.save': async ({ body: b }) => {
    const repo = useRepo()
    const accounts = await repo.all<AccountRecord>('account')
    const f: Record<string, string> = {}
    const name = String(b.name ?? '').trim()
    if (!name) f.name = 'Name is required'
    else if (name.length > 80) f.name = 'Keep it under 80 characters'
    else if (accounts.some(a => a.id !== b.id && a.name.trim().toLowerCase() === name.toLowerCase())) f.name = 'You already have an account with this name'
    const ob = String(b.openingBalance ?? '').trim()
    if (!MONEY_RE.test(ob) || ob.startsWith('-')) f.openingBalance = 'Enter a non-negative amount (max 2 decimals)'
    if (b.id && !accounts.some(a => a.id === b.id)) throw notFound('Account')
    if (Object.keys(f).length) throw bad(f)
    const isDefault = !!b.isDefault || accounts.length === 0 || (accounts.length === 1 && accounts[0]!.id === b.id)
    const prev = accounts.find(a => a.id === b.id)
    const saved = await repo.save<AccountRecord>('account', {
      ...(prev ?? {}), ...(b.id ? { id: b.id } : {}),
      name, broker: String(b.broker ?? '').trim() || null, currency: 'INR', openingBalance: fmt2(ob), isDefault,
    })
    // Only one default account: clear the flag on the others (each is its own save; the API has no transactions).
    if (isDefault) for (const a of accounts) if (a.id !== saved.id && a.isDefault) await repo.save<AccountRecord>('account', { ...a, isDefault: false })
    return (await accountViews()).find(a => a.id === saved.id)
  },

  'account.txn.list': async ({ query: q }) => {
    if (!q.accountId) throw bad({ accountId: 'Choose an account' })
    const views = await accountViews()
    const acc = views.find(a => a.id === q.accountId)
    if (!acc) throw notFound('Account')
    const all = (await useRepo().all<AccountTxnRecord>('accountTxn')).filter(t => t.accountId === q.accountId)
    let rows = all.filter(t => (!q.type || t.type === q.type) && (!q.from || t.occurredAt.slice(0, 10) >= q.from) && (!q.to || t.occurredAt.slice(0, 10) <= q.to))
    rows = sortRows(rows, 'occurredAt', q.order === 'asc' ? 'asc' : 'desc')
    const page = paginate(rows.map(t => ({ id: t.id, accountId: t.accountId, type: t.type, amount: t.amount, occurredAt: t.occurredAt, note: t.note ?? null })), q)
    const net = (toScaled(acc.deposits) ?? 0n) - (toScaled(acc.withdrawals) ?? 0n) + (toScaled(acc.adjustments) ?? 0n)
    const res: AccountTxnPage = { ...page, summary: { deposits: acc.deposits, withdrawals: acc.withdrawals, adjustments: acc.adjustments, net: money2(net), balance: acc.balance } }
    return res
  },

  'account.txn.save': async ({ body: b }) => {
    const repo = useRepo()
    const f: Record<string, string> = {}
    if (!['DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT'].includes(b.type)) f.type = 'Choose deposit, withdrawal or adjustment'
    const amt = String(b.amount ?? '').trim()
    if (!MONEY_RE.test(amt)) f.amount = 'Enter an amount with up to 2 decimals'
    else {
      const s = toScaled(amt)!
      if (s === 0n) f.amount = 'Amount can’t be zero'
      else if (b.type !== 'ADJUSTMENT' && s < 0n) f.amount = 'Must be greater than zero'
    }
    const at = b.occurredAt ? new Date(b.occurredAt) : null
    if (!at || Number.isNaN(+at)) f.occurredAt = 'Pick a date'
    else if (+at > Date.now() + 24 * 3600_000) f.occurredAt = 'Date can’t be in the future'
    const accounts = await repo.load('account')
    if (!b.accountId || !accounts.has(b.accountId)) f.accountId = 'Choose one of your accounts'
    if (b.id && !(await repo.get('accountTxn', b.id))) throw notFound('Transaction')
    if (Object.keys(f).length) throw bad(f)
    const saved = await repo.save<AccountTxnRecord>('accountTxn', {
      ...(b.id ? { id: b.id } : {}), accountId: b.accountId, type: b.type, amount: fmt2(amt), occurredAt: at!.toISOString(), note: String(b.note ?? '').trim() || null,
    })
    return { id: saved.id, accountId: saved.accountId, type: saved.type, amount: saved.amount, occurredAt: saved.occurredAt, note: saved.note }
  },

  'account.txn.delete': async ({ body }) => {
    const repo = useRepo()
    if (!body.id || !(await repo.get('accountTxn', body.id))) throw notFound('Transaction')
    await repo.remove('accountTxn', body.id)
    return { id: body.id, deleted: true }
  },

  'settings.get': async () => {
    const s = await useRepo().get<SettingsRecord>('settings', 'settings')
    const { id: _id, createdAt: _c, ...rest } = (s ?? {}) as SettingsRecord
    return { ...DEFAULT_SETTINGS, ...rest, currency: 'INR', timezone: 'Asia/Kolkata' } as AppSettings
  },

  'settings.save': async ({ body: b }) => {
    const repo = useRepo()
    const f: Record<string, string> = {}
    const risk = toScaled(b.defaultRiskPct)
    if (risk === null || risk <= 0n || risk > 100n * SCALE) f.defaultRiskPct = 'Must be more than 0 and at most 100'
    if (b.defaultAccountId && !(await repo.load('account')).has(b.defaultAccountId)) f.defaultAccountId = 'Choose one of your accounts'
    if (!isThemeId(b.theme)) f.theme = 'Choose one of the themes'
    if (b.chartStyle != null && b.chartStyle !== '' && !isChartStyleId(b.chartStyle)) f.chartStyle = 'Choose one of the chart styles'
    if (b.font != null && b.font !== '' && !isFontId(b.font)) f.font = 'Choose one of the fonts'
    const lot = b.niftyLotSize === null || b.niftyLotSize === undefined ? '' : String(b.niftyLotSize).trim()
    if (lot && !/^[1-9]\d*$/.test(lot)) f.niftyLotSize = 'Lot size must be a whole number above 0'
    const tpl = Array.isArray(b.chargeTemplate) ? b.chargeTemplate : []
    tpl.forEach((c: any, i: number) => {
      if (!String(c?.kind ?? '').trim()) f[`chargeTemplate.${i}.kind`] = 'Name is required'
      if (c?.mode !== 'FLAT' && c?.mode !== 'PCT_TURNOVER') f[`chargeTemplate.${i}.mode`] = 'Flat or % of turnover'
      const v = toScaled(c?.value)
      if (v === null || v < 0n) f[`chargeTemplate.${i}.value`] = 'Must be ≥ 0'
    })
    if (Object.keys(f).length) throw bad(f)
    const saved = await repo.save<SettingsRecord>('settings', {
      id: 'settings', defaultAccountId: b.defaultAccountId || null, defaultRiskPct: canonNum(b.defaultRiskPct),
      currency: 'INR', timezone: 'Asia/Kolkata', theme: themeById(b.theme).id, chartStyle: isChartStyleId(b.chartStyle) ? b.chartStyle : null, font: isFontId(b.font) ? b.font : null, niftyLotSize: lot || null,
      chargeTemplate: tpl.map((c: any) => ({ kind: String(c.kind).trim(), mode: c.mode, value: canonNum(c.value) })),
    })
    const { id: _id, createdAt: _c, ...rest } = saved
    return rest as AppSettings
  },

  'import.preview': async ({ body: b }) => {
    const repo = useRepo()
    if (!Array.isArray(b.rows)) throw bad({ rows: 'No rows to validate' })
    if (b.rows.length > MAX_ROWS) throw bad({ rows: `At most ${MAX_ROWS} rows per import` })
    if (!b.accountId || !(await repo.load('account')).has(b.accountId)) throw bad({ accountId: 'Choose one of your accounts' })
    const [existing, strategies, settings] = await Promise.all([existingHashes(), repo.all<BaseRecord & { name: string }>('strategy'), repo.get<SettingsRecord>('settings', 'settings')])
    const defaultLot = settings?.niftyLotSize ? String(settings.niftyLotSize) : null
    const strategyNames = new Set(strategies.map(s => String(s.name).trim().toLowerCase()))
    const seen = new Set<string>()
    const rows: ImportPreviewRow[] = []
    for (const r of b.rows as ImportRowInput[]) {
      const { data, reasons: notNifty, warnings } = normalizeRow(r, defaultLot, b.assumeMonthlyExpiry === true)
      const hash = await sha256Hex(importHashInput(data, b.accountId))
      const errors = notNifty.length ? notNifty : validateRow(data)
      let row: ImportPreviewRow
      if (errors.length) row = { rowNumber: r.rowNumber, status: 'INVALID', hash, reasons: errors, data }
      else if (existing.has(hash)) row = { rowNumber: r.rowNumber, status: 'DUPLICATE', hash, reasons: ['Already imported (same contract, position, times, prices and quantity)'], data, duplicateOfTradeId: existing.get(hash) ?? null }
      else if (seen.has(hash)) row = { rowNumber: r.rowNumber, status: 'DUPLICATE', hash, reasons: ['Repeated within this file'], data, duplicateOfTradeId: null }
      else {
        const notes = data.strategy && !strategyNames.has(data.strategy.trim().toLowerCase()) ? [`Strategy "${data.strategy}" not found. It will be imported without a strategy.`] : []
        row = { rowNumber: r.rowNumber, status: 'VALID', hash, reasons: [...warnings, ...notes], data }
      }
      seen.add(hash)
      rows.push(row)
    }
    const counts = {
      total: rows.length, valid: rows.filter(r => r.status === 'VALID').length,
      invalid: rows.filter(r => r.status === 'INVALID').length, duplicate: rows.filter(r => r.status === 'DUPLICATE').length,
    }
    const job = await repo.save<ImportJobRecord>('importJob', {
      fileName: String(b.fileName ?? 'import').slice(0, 200), accountId: b.accountId, status: 'PREVIEWED',
      totalRows: counts.total, validRows: counts.valid, invalidRows: counts.invalid, duplicateRows: counts.duplicate,
      importedRows: 0, committedAt: null, rows,
    })
    const res: ImportPreviewResponse = { jobId: job.id, fileName: job.fileName, counts, rows }
    return res
  },

  'import.commit': async ({ body }) => {
    const repo = useRepo()
    const job = await repo.get<ImportJobRecord>('importJob', body.jobId)
    if (!job) throw notFound('Import job')
    if (job.status === 'COMMITTED') throw conflict('ALREADY_COMMITTED', 'This import was already committed. Upload the file again to import new rows.')
    if (!(await repo.load('account')).has(job.accountId)) throw conflict('ACCOUNT_MISSING', 'The account for this import no longer exists')
    // Re-check duplicates against what exists *now*, so overlapping or repeated imports never create twins.
    const existing = await existingHashes()
    const strategies = await repo.all<BaseRecord & { name: string }>('strategy')
    const byName = new Map(strategies.map(s => [String(s.name).trim().toLowerCase(), s.id]))
    const warnings: string[] = []
    const missingStrategies = new Set<string>()
    const toCreate: Omit<TradeRecord, 'id'>[] = []
    const createdHashes = new Set<string>()
    let skipped = 0
    for (const r of job.rows) {
      if (r.status !== 'VALID' || existing.has(r.hash) || createdHashes.has(r.hash)) { skipped++; continue }
      const d = r.data
      const strategyId = d.strategy ? byName.get(d.strategy.trim().toLowerCase()) ?? null : null
      if (d.strategy && !strategyId) missingStrategies.add(d.strategy)
      const lots = canonNum(String(Number(d.quantity) / Number(d.lotSize)))
      const executions: TradeRecord['executions'] = [
        { id: newId(), side: 'ENTRY', executedAt: new Date(d.entryAt!).toISOString(), price: canonNum(d.entryPrice), quantity: canonNum(d.quantity), lots, fees: '0', note: null },
      ]
      if (d.exitAt && d.exitPrice) executions.push({ id: newId(), side: 'EXIT', executedAt: new Date(d.exitAt).toISOString(), price: canonNum(d.exitPrice), quantity: canonNum(d.quantity), lots, fees: '0', note: null })
      const charges = d.charges && (toScaled(d.charges) ?? 0n) > 0n ? [{ id: newId(), kind: 'OTHER', amount: fmt2(d.charges) }] : []
      toCreate.push({
        accountId: job.accountId, underlying: UNDERLYING,
        expiry: d.expiry!, strike: String(Number(d.strike)), optionType: d.optionType as 'CE' | 'PE',
        symbol: contractKey({ expiry: d.expiry!, strike: d.strike!, optionType: d.optionType as 'CE' | 'PE' }),
        direction: d.direction as 'BUY' | 'SELL',
        strategyId, setupId: null, lotSize: canonNum(d.lotSize),
        stopLoss: null, target: null, plannedRisk: null, plannedReward: null, currentMarketPrice: null,
        notes: d.notes ?? null, tags: ['imported'], cancelled: false,
        executions, charges, journal: null, attachments: [], importHash: r.hash, importJobId: job.id,
      })
      createdHashes.add(r.hash)
    }
    if (missingStrategies.size) warnings.push(`No matching strategy for: ${[...missingStrategies].join(', ')}. Those trades were imported without a strategy.`)
    const created = await repo.saveMany<TradeRecord>('trade', toCreate)
    // Keep the job small: drop row data for imported rows, keep problem rows for the history view.
    const keep = [...job.rows.filter(r => r.status !== 'VALID'), ...job.rows.filter(r => r.status === 'VALID')].slice(0, STORED_ROW_CAP)
    await repo.save<ImportJobRecord>('importJob', { ...job, status: 'COMMITTED', importedRows: created.length, committedAt: nowIso(), rows: keep.sort((a, b) => a.rowNumber - b.rowNumber), warnings })
    const res: ImportCommitResponse & { warnings: string[] } = { jobId: job.id, imported: created.length, skipped, tradeIds: created.map(t => t.id), warnings }
    return res
  },

  'import.list': async ({ query: q }) => {
    const jobs = (await useRepo().all<ImportJobRecord>('importJob')).map(jobSummary)
    return paginate(sortRows(jobs, 'createdAt', q.order === 'asc' ? 'asc' : 'desc'), q)
  },

  'import.get': async ({ query: q }) => {
    const j = await useRepo().get<ImportJobRecord>('importJob', q.id)
    if (!j) throw notFound('Import job')
    const res: ImportJobDetail & { warnings: string[] } = { ...jobSummary(j), rows: [...(j.rows ?? [])].sort((a, b) => a.rowNumber - b.rowNumber), warnings: j.warnings ?? [] }
    return res
  },
}

export default handlers
