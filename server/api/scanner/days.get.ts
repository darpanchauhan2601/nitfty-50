import { marketDays, ruleFrom } from '../../utils/scanner'

/** How each session opened and what the scanner's rule did, for `from`..`to` (YYYY-MM-DD, at most ~3 months). */
export default defineEventHandler((event) => {
  const q = getQuery(event)
  const ok = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  if (!ok(q.from) || !ok(q.to) || String(q.from) > String(q.to)) throw createError({ statusCode: 400, statusMessage: 'Give `from` and `to` as YYYY-MM-DD' })
  if ((Date.parse(String(q.to)) - Date.parse(String(q.from))) / 86_400_000 > 95) throw createError({ statusCode: 400, statusMessage: 'At most about 3 months at a time' })
  return marketDays(ruleFrom(q), String(q.from), String(q.to))
})
