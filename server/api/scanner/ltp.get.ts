import { istDay, istMinute } from '../../../services/compute/levels'
import { upstoxFlow, type FlowBar } from '../../utils/market'
import { findContract } from '../../utils/options'

/**
 * Live premium of NIFTY option contracts: `?c=2026-12-22:25700:CE,2026-12-22:25800:PE`. From Upstox's public 1m
 * candles (the latest, still-forming minute), so it trails the broker by up to a minute. After the close: the last
 * price of the day. Contracts no longer listed (expired) come back with `ltp: null`.
 */
export default defineEventHandler(async (event) => {
  const raw = String(getQuery(event).c ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 20)
  const today = istDay(Math.floor(Date.now() / 1000))
  /** `m1`: today's 1m candles as [t, open, high, low], so a stop touched between polls is still seen */
  const out: Record<string, { ltp: number | null; t: number | null; dayOpen: number | null; m1?: [number, number, number, number][]; note?: string }> = {}
  await Promise.all(raw.map(async (id) => {
    const [expiry, strike, type] = id.split(':')
    if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number(strike) || (type !== 'CE' && type !== 'PE')) { out[id] = { ltp: null, t: null, dayOpen: null, note: 'bad contract' }; return }
    const c = await findContract(expiry, Number(strike), type).catch(() => null)
    if (!c) { out[id] = { ltp: null, t: null, dayOpen: null, note: 'not listed (expired?)' }; return }
    const k = encodeURIComponent(c.key)
    let bars = await upstoxFlow(`intraday/${k}/minutes/1`, 10).catch(() => [] as FlowBar[])
    // 09:15–15:29 only: the prints after 15:30 are post-close, not tradable
    const m1 = bars.filter(b => istMinute(b.t) >= 9 * 60 + 15 && istMinute(b.t) < 15 * 60 + 30).map(b => [b.t, b.o, b.h, b.l] as [number, number, number, number])
    if (!bars.length) {
      // before the open / holiday: the last session's close
      const from = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10)
      bars = await upstoxFlow(`${k}/days/1/${today}/${from}`, 600).catch(() => [] as FlowBar[])
    }
    const last = bars.at(-1)
    out[id] = { ltp: last?.c ?? null, t: last ? last.t : null, dayOpen: bars[0]?.o ?? null, m1 }
  }))
  return { at: Math.floor(Date.now() / 1000), prices: out }
})
