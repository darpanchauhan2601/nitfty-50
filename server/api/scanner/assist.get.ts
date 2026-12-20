import { tradeAssist } from '../../utils/assist'
import { ruleFrom } from '../../utils/scanner'

/**
 * Trade assist: what the market looked like at a trade's entry (and exit). Query: `at` and optional `exitAt`
 * (ISO time or unix seconds), `direction` BUY|SELL, `optionType` CE|PE, optional `strike`, `expiry` (YYYY-MM-DD),
 * plus the scanner's rule params (`entry`, `minRR`, `extraStop`).
 */
const time = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  const t = Number.isFinite(n) ? n : Date.parse(String(v)) / 1000
  return Number.isFinite(t) && t > 1_500_000_000 ? Math.floor(t) : null
}

export default defineEventHandler((event) => {
  const q = getQuery(event)
  const at = time(q.at)
  if (at === null) throw createError({ statusCode: 400, statusMessage: 'Give the entry time as `at`' })
  const strike = Number(q.strike)
  const expiry = typeof q.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.expiry) ? q.expiry : null
  return tradeAssist({
    at,
    exitAt: time(q.exitAt),
    direction: q.direction === 'SELL' ? 'SELL' : 'BUY',
    optionType: q.optionType === 'PE' ? 'PE' : 'CE',
    strike: Number.isFinite(strike) && strike > 0 && strike % 50 === 0 ? strike : null,
    expiry,
    opts: ruleFrom(q),
  })
})
