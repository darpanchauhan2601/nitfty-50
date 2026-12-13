/** Display helpers. All calendar logic is in Asia/Kolkata, whatever the browser's timezone. */
import { toNum } from './finance'

export const IST = 'Asia/Kolkata'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 2 })
const inrCompact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 2 })
const plain = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })

type N = string | number | null | undefined

export function money(v: N, opts: { sign?: boolean; compact?: boolean } = {}): string {
  if (v === null || v === undefined || v === '') return '—'
  const n = toNum(v)
  const s = (opts.compact ? inrCompact : inr).format(Math.abs(n))
  if (n < 0) return `−${s}`
  return opts.sign && n > 0 ? `+${s}` : s
}
export function num(v: N, digits = 2): string {
  if (v === null || v === undefined || v === '') return '—'
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits }).format(toNum(v))
}
export function pct(v: N, digits = 1): string {
  if (v === null || v === undefined || v === '') return '—'
  return `${toNum(v).toFixed(digits)}%`
}
export function ratio(v: N, digits = 2): string {
  if (v === null || v === undefined || v === '') return '∞'
  return toNum(v).toFixed(digits)
}
export function qty(v: N): string { return v === null || v === undefined || v === '' ? '—' : plain.format(toNum(v)) }

/** Tailwind text color class for a P&L value. */
export function pnlClass(v: N): string {
  const n = toNum(v)
  if (Math.abs(n) < 0.005) return 'text-muted'
  return n > 0 ? 'text-gain' : 'text-loss'
}

const dtFmt = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const dFmt = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric' })
export const dateTime = (iso: string | null | undefined) => (iso ? dtFmt.format(new Date(iso)) : '—')
export const date = (iso: string | null | undefined) => (iso ? dFmt.format(new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso)) : '—')

/** Today's date as YYYY-MM-DD in IST. */
export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
/** Shift a YYYY-MM-DD by n days (calendar arithmetic, no timezone involved). */
export function istShift(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
/** Start of the week (Monday), month or year for a YYYY-MM-DD. */
export function istStartOf(ymd: string, unit: 'week' | 'month' | 'year'): string {
  if (unit === 'year') return `${ymd.slice(0, 4)}-01-01`
  if (unit === 'month') return `${ymd.slice(0, 7)}-01`
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay() // 0 = Sun
  return istShift(ymd, -((dow + 6) % 7))
}
/** IST wall-clock "YYYY-MM-DDTHH:mm" (for datetime-local inputs) → UTC ISO string. */
export function istLocalToUtc(local: string): string {
  return new Date(`${local}:00+05:30`).toISOString()
}
/** UTC ISO → IST wall-clock "YYYY-MM-DDTHH:mm". */
export function utcToIstLocal(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`
}
