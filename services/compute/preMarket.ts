/** Validation for dailyNote.preMarket (pure; tested in tests/preMarket.test.ts). */
import { EMA_BIASES, MARKET_OPEN_TYPES, type PreMarketPlan } from '~/shared/records'

const str = (v: unknown): string | null => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim())
const LEVEL_RE = /^\d+(\.\d{1,2})?$/
/** Validates dailyNote.preMarket (NIFTY spot levels as strings). Returns [plan, fieldErrors]. */
export function cleanPreMarket(p: any): [PreMarketPlan | null, Record<string, string>] {
  if (p === null || p === undefined) return [null, {}]
  const e: Record<string, string> = {}
  const lvl = (k: string, v: unknown) => { const s = str(v); if (s !== null && (!LEVEL_RE.test(s) || Number(s) <= 0)) e[k] = 'Use a positive level (max 2 decimals)'; return s }
  const list = (k: string, v: unknown) => (Array.isArray(v) ? v : []).map((x, i) => lvl(`${k}.${i}`, x)).filter((x): x is string => x !== null).slice(0, 6)
  const one = <T extends string>(k: string, v: unknown, ok: readonly T[]): T | null => { const s = str(v); if (s !== null && !ok.includes(s as T)) e[k] = 'Unknown value'; return (s as T) ?? null }
  const plan: PreMarketPlan = {
    pdc: lvl('pdc', p.pdc), pdh: lvl('pdh', p.pdh), pdl: lvl('pdl', p.pdl),
    supports: list('supports', p.supports), resistances: list('resistances', p.resistances),
    ema200Bias: one('ema200Bias', p.ema200Bias, EMA_BIASES.map(x => x.v)),
    marketOpenType: one('marketOpenType', p.marketOpenType, MARKET_OPEN_TYPES.map(x => x.v)),
    indiaVix: lvl('indiaVix', p.indiaVix),
    noTradeZones: str(p.noTradeZones)?.slice(0, 1000) ?? null, planNotes: str(p.planNotes)?.slice(0, 4000) ?? null,
  }
  if (plan.pdh && plan.pdl && Number(plan.pdh) < Number(plan.pdl)) e.pdh = 'PDH is below PDL'
  return [plan, e]
}
