/**
 * NIFTY options helpers. The app journals only NIFTY index options (CE/PE, BUY/SELL).
 * Lot size is never hardcoded. It comes from Settings (`niftyLotSize`) or the trade itself.
 */
import { toScaled } from './finance'

export const UNDERLYING = 'NIFTY' as const
export type OptionType = 'CE' | 'PE'
export const OPTION_TYPES: { v: OptionType; l: string }[] = [{ v: 'CE', l: 'CE (Call)' }, { v: 'PE', l: 'PE (Put)' }]

export interface Contract { expiry: string | null; strike: string | number | null; optionType: OptionType | null }

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Canonical stored label, sortable and unique per contract: "NIFTY 2026-12-16 24500 CE". */
export function contractKey(c: Contract): string {
  return [UNDERLYING, c.expiry ?? '?', c.strike === null || c.strike === '' ? '?' : String(Number(c.strike)), c.optionType ?? '?'].join(' ')
}

/** Display label: "NIFTY 16 Dec 24500 CE" (the year is added when it isn't the current one). */
export function contractLabel(c: Contract, now = new Date()): string {
  return `${UNDERLYING} ${expiryLabel(c.expiry, now)} ${c.strike === null || c.strike === '' ? '—' : formatStrike(c.strike)} ${c.optionType ?? ''}`.trim()
}

export function expiryLabel(expiry: string | null, now = new Date()): string {
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return '—'
  const [y, m, d] = expiry.split('-').map(Number) as [number, number, number]
  const mon = MON[m - 1]!.charAt(0) + MON[m - 1]!.slice(1).toLowerCase()
  return y === now.getFullYear() ? `${d} ${mon}` : `${d} ${mon} ${String(y).slice(2)}`
}

export const formatStrike = (s: string | number) => (Number.isFinite(Number(s)) ? String(Number(s)) : String(s))

/** Calendar days from the trade's entry (IST date) to expiry. 0 = expiry day. Null if unknown. */
export function daysToExpiry(entryIso: string | null | undefined, expiry: string | null | undefined): number | null {
  if (!entryIso || !expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return null
  const entryIst = new Date(new Date(entryIso).getTime() + 330 * 60_000).toISOString().slice(0, 10)
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${entryIst}T00:00:00Z`)) / 86_400_000)
}

export function dteBucket(dte: number | null): string {
  if (dte === null) return 'Unknown'
  if (dte <= 0) return 'Expiry day (0 DTE)'
  if (dte === 1) return '1 DTE'
  if (dte <= 3) return '2–3 DTE'
  return '4+ DTE'
}

/**
 * Parses broker trading symbols for NIFTY options (e.g. Zerodha/Upstox tradebooks):
 *  - weekly:  NIFTY26D1624500CE → 2026-12-16, 24500, CE   (month code 1–9, O, N, D)
 *  - monthly: NIFTY26DEC24500CE → month only. The exact expiry day depends on the exchange calendar and holidays,
 *    so `expiry` is null and `expiryMonth` is "2026-12"; the import asks for the date.
 *  - spaced:  "NIFTY 16 DEC 2026 24500 CE" / "NIFTY 16DEC26 24500 PE"
 * Returns null for anything that isn't a NIFTY option (BANKNIFTY, FINNIFTY, NIFTYNXT50, futures, stocks…).
 */
export function parseNiftySymbol(raw: string): { expiry: string | null; expiryMonth: string | null; strike: string; optionType: OptionType } | null {
  const s = String(raw ?? '').toUpperCase().replace(/\s+/g, ' ').trim()
  const compact = s.replace(/[\s-]/g, '')
  let m = /^NIFTY(\d{2})([1-9OND])(\d{2})(\d{3,6}(?:\.\d+)?)(CE|PE)$/.exec(compact)
  if (m) {
    const month = '123456789OND'.indexOf(m[2]!) + 1
    return { expiry: `20${m[1]}-${String(month).padStart(2, '0')}-${m[3]}`, expiryMonth: null, strike: String(Number(m[4])), optionType: m[5] as OptionType }
  }
  m = /^NIFTY(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{3,6}(?:\.\d+)?)(CE|PE)$/.exec(compact)
  if (m) return { expiry: null, expiryMonth: `20${m[1]}-${String(MON.indexOf(m[2]!) + 1).padStart(2, '0')}`, strike: String(Number(m[3])), optionType: m[4] as OptionType }
  m = /^NIFTY (\d{1,2}) ?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) ?(\d{2}|\d{4}) (\d{3,6}(?:\.\d+)?) (CE|PE)$/.exec(s)
  if (m) {
    const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!
    return { expiry: `${y}-${String(MON.indexOf(m[2]!) + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`, expiryMonth: null, strike: String(Number(m[4])), optionType: m[5] as OptionType }
  }
  return null
}

/** Strike sanity check for NIFTY (index levels; strikes come in 50-point steps). */
export function strikeError(v: unknown): string | null {
  const n = Number(v)
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return 'Strike is required'
  if (n <= 0) return 'Strike must be greater than 0'
  if (n % 50 !== 0) return 'NIFTY strikes are in steps of 50'
  return null
}

/**
 * Expiry date from common Indian formats → YYYY-MM-DD, or null.
 * Accepts 2026-12-16, 16-12-2026, 16/12/2026, 16.12.26, 16-Dec-2026, 16 Dec 26, 16DEC2026.
 * Day-first only (never US month-first), so 05/12/2026 is 5 December.
 */
export function parseExpiryDate(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toUpperCase()
  if (!s) return null
  const valid = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d))
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
      ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
  }
  const yr = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s)
  if (m) return valid(yr(m[3]!), Number(m[2]), Number(m[1]))
  m = /^(\d{1,2})[-\s/]?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[-\s/,]?\s?(\d{2}|\d{4})$/.exec(s)
  if (m) return valid(yr(m[3]!), MON.indexOf(m[2]!) + 1, Number(m[1]))
  return null
}

/**
 * Best guess for a NIFTY monthly expiry when a broker symbol has only the month (NIFTY26DEC24500CE):
 * the last Tuesday of the month from Sep 2025 (NSE moved NIFTY expiries to Tuesday), the last Thursday before.
 * Exchange holidays can move the real date earlier, so callers must flag the result as assumed.
 */
export function monthlyExpiryGuess(yearMonth: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(yearMonth)
  if (!m) return null
  const y = Number(m[1]), mo = Number(m[2])
  const weekday = yearMonth >= '2025-09' ? 2 : 4 // Tue : Thu
  const last = new Date(Date.UTC(y, mo, 0)) // last day of the month
  const back = (last.getUTCDay() - weekday + 7) % 7
  return new Date(Date.UTC(y, mo - 1, last.getUTCDate() - back)).toISOString().slice(0, 10)
}

/** NIFTY's expiry weekday on a given date: Tuesday from 2025-09-01 (NSE change), Thursday before. 0 = Sun … 6 = Sat. */
export const expiryWeekday = (ymd: string) => (ymd >= '2025-09-01' ? 2 : 4)

/**
 * Weekly expiry on or after an IST date (YYYY-MM-DD). weeksAhead 0 = this week's (the same day if it is expiry day), 1 = next week's.
 * Exchange holidays can move the real expiry a day earlier, so the form always lets you change it.
 */
export function weeklyExpiry(fromYmd: string, weeksAhead = 0): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromYmd)) return null
  const d = new Date(`${fromYmd}T00:00:00Z`)
  if (Number.isNaN(+d)) return null
  const wd = expiryWeekday(fromYmd)
  d.setUTCDate(d.getUTCDate() + ((wd - d.getUTCDay() + 7) % 7) + 7 * weeksAhead)
  return d.toISOString().slice(0, 10)
}

/** The monthly expiry (last expiry weekday of the month) on or after an IST date. */
export function monthEndExpiry(fromYmd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromYmd)) return null
  const m = monthlyExpiryGuess(fromYmd.slice(0, 7))
  if (m && m >= fromYmd) return m
  const [y, mo] = fromYmd.split('-').map(Number) as [number, number]
  return monthlyExpiryGuess(mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`)
}

/* ───────────── Price-action derivations (exact decimals; never stored) ───────────── */

const S = 100_000_000n // finance.ts scale (1e8)
/** Scaled bigint → fixed decimal string, rounding half away from zero. */
export function scaledFixed(n: bigint, dp = 2): string {
  const q = 10n ** BigInt(8 - dp)
  const neg = n < 0n
  let a = neg ? -n : n
  a = (a + q / 2n) / q
  const p = 10n ** BigInt(dp)
  const s = `${a / p}${dp ? '.' + String(a % p).padStart(dp, '0') : ''}`
  return neg && a !== 0n ? `-${s}` : s
}

export type Bias = 'BULLISH' | 'BEARISH'
/** BUY CE / SELL PE profit when NIFTY rises; BUY PE / SELL CE when it falls. */
export const tradeBias = (direction: 'BUY' | 'SELL', optionType: OptionType | null): Bias | null =>
  !optionType ? null : (direction === 'BUY') === (optionType === 'CE') ? 'BULLISH' : 'BEARISH'

export type Moneyness = 'ITM' | 'ATM' | 'OTM'
/** CE: spot − strike, PE: strike − spot. |d| ≤ 50 → ATM, d > 50 → ITM, d < −50 → OTM. */
export function moneyness(optionType: OptionType | null, strike: string | null | undefined, spot: string | null | undefined): { moneyness: Moneyness; points: string } | null {
  const k = toScaled(strike ?? null), sp = toScaled(spot ?? null)
  if (!optionType || k === null || sp === null || k <= 0n || sp <= 0n) return null
  const d = optionType === 'CE' ? sp - k : k - sp
  const band = 50n * S
  return { moneyness: d > band ? 'ITM' : d < -band ? 'OTM' : 'ATM', points: scaledFixed(d) }
}

/** NIFTY points moved in the trade's favour between spot at entry and exit (negative = against you). */
export function spotPointsCaptured(bias: Bias | null, spotIn: string | null | undefined, spotOut: string | null | undefined): string | null {
  const a = toScaled(spotIn ?? null), b = toScaled(spotOut ?? null)
  if (!bias || a === null || b === null || a <= 0n || b <= 0n) return null
  return scaledFixed(bias === 'BULLISH' ? b - a : a - b)
}

export type EmaAlignment = 'WITH_TREND' | 'COUNTER_TREND' | 'AT_EMA'
/** Bullish trade above the 200 EMA (or bearish below) = with trend. */
export function emaAlignment(bias: Bias | null, pos: string | null | undefined): EmaAlignment | null {
  if (!bias || !pos) return null
  if (pos === 'AT') return 'AT_EMA'
  if (pos !== 'ABOVE' && pos !== 'BELOW') return null
  return (pos === 'ABOVE') === (bias === 'BULLISH') ? 'WITH_TREND' : 'COUNTER_TREND'
}
export const EMA_ALIGNMENT_LABEL: Record<EmaAlignment, string> = { WITH_TREND: 'With 200 EMA', COUNTER_TREND: 'Counter 200 EMA', AT_EMA: 'At 200 EMA' }

/**
 * Max favourable / adverse excursion of the option premium.
 * BUY: favourable = higher premium, adverse = lower. SELL: reversed. Points are ≥ 0 when the excursion is on the expected side.
 * Rupees use the entry quantity; captureEfficiency = (actual exit move) ÷ MFE move (null when MFE ≤ 0).
 */
export function excursion(i: { direction: 'BUY' | 'SELL'; avgEntry: string | null; avgExit: string | null; qty: string | number | null; mfe?: string | null; mae?: string | null }) {
  const e = toScaled(i.avgEntry), x = toScaled(i.avgExit), q = toScaled(i.qty === null ? null : String(i.qty))
  const mfe = toScaled(i.mfe ?? null), mae = toScaled(i.mae ?? null)
  const sign = i.direction === 'BUY' ? 1n : -1n
  const out = { mfePoints: null as string | null, maePoints: null as string | null, mfePnl: null as string | null, maePnl: null as string | null, captureEfficiency: null as string | null }
  if (e === null || e <= 0n) return out
  if (mfe !== null && mfe > 0n) {
    const p = (mfe - e) * sign
    out.mfePoints = scaledFixed(p)
    if (q !== null) out.mfePnl = scaledFixed((p * q) / S)
    if (x !== null && p > 0n) out.captureEfficiency = scaledFixed((((x - e) * sign) * S) / p * 100n, 1) // percent
  }
  if (mae !== null && mae > 0n) {
    const p = (e - mae) * sign // heat taken, ≥ 0 when price went against you
    out.maePoints = scaledFixed(p)
    if (q !== null) out.maePnl = scaledFixed((-p * q) / S)
  }
  return out
}
