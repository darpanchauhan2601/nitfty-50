/**
 * Errors thrown by local handlers. They're shaped like the HTTP errors the pages already handle
 * (err.statusCode, err.data.error.{code,message,fields}), so no page code had to change.
 */
export class LocalError extends Error {
  statusCode: number
  data: { error: { code: string; message: string; fields?: Record<string, string> } }
  constructor(statusCode: number, code: string, message: string, fields?: Record<string, string>) {
    super(message)
    this.statusCode = statusCode
    this.data = { error: { code, message, ...(fields ? { fields } : {}) } }
  }
}
export const bad = (fields: Record<string, string>, message = 'Please fix the highlighted fields') => new LocalError(400, 'VALIDATION', message, fields)
export const notFound = (what = 'Record') => new LocalError(404, 'NOT_FOUND', `${what} not found`)
export const conflict = (code: string, message: string, fields?: Record<string, string>) => new LocalError(409, code, message, fields)

/** Standard paging used by every list handler: page (1-based), size (≤ 100 unless allowAll). */
export function paginate<T>(rows: T[], q: Record<string, any>, maxSize = 100) {
  const page = Math.max(1, Number(q.page ?? 1) || 1)
  const size = Math.min(maxSize, Math.max(1, Number(q.size ?? 25) || 25))
  return { items: rows.slice((page - 1) * size, page * size), page, size, total: rows.length }
}

/** Sort rows by a key, numeric when the values parse as numbers, with nulls last. */
export function sortRows<T extends Record<string, any>>(rows: T[], key: string, order: 'asc' | 'desc' = 'desc'): T[] {
  const dir = order === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key]
    if (x === null || x === undefined || x === '') return 1
    if (y === null || y === undefined || y === '') return -1
    const nx = Number(x), ny = Number(y)
    const cmp = !Number.isNaN(nx) && !Number.isNaN(ny) && typeof x !== 'boolean' ? nx - ny : String(x).localeCompare(String(y))
    return cmp * dir
  })
}
