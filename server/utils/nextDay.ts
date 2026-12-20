import { buildRows, nextDayOutlook, type NextDayOutlook } from '../../services/compute/nextDay'
import { istDay, istMinute } from '../../services/compute/levels'
import { chart, upstoxDailyYears } from './market'

const memo = new Map<string, NextDayOutlook & { computedAt: number }>()

/**
 * Next-session outlook with its 5-year walk-forward record. Inputs: NIFTY and India VIX daily (Upstox, 10 years:
 * 5 to learn from before the record starts) and the S&P 500 (Yahoo). Recomputed only when a new NIFTY close or a
 * new US close arrives, so it refreshes by itself every evening (after 3:30 pm) and again after the US close (~2:30 am IST).
 */
export async function outlookNow() {
  const now = Math.floor(Date.now() / 1000)
  const today = istDay(now)
  const [niftyAll, vix, us] = await Promise.all([
    upstoxDailyYears('NSE_INDEX|Nifty 50', today, 10),
    upstoxDailyYears('NSE_INDEX|India VIX', today, 10),
    chart('^GSPC', '1d', '10y', 1800).then(c => c.bars).catch(() => []),
  ])
  // today's candle is still building until 3:30 pm: the outlook is then for today's session (made before it opened)
  const live = istDay(niftyAll.at(-1)?.t ?? 0) === today && istMinute(now) < 15 * 60 + 30
  const nifty = live ? niftyAll.slice(0, -1) : niftyAll
  // a US session counts once it has closed (4 pm New York ≈ 21:00 UTC at the latest)
  const usDone = us.filter(b => now >= Date.parse(`${new Date((b.t - 5 * 3600) * 1000).toISOString().slice(0, 10)}T21:00:00Z`) / 1000)
  const usPartial = us.length > usDone.length ? us.at(-1)! : null
  const key = `${istDay(nifty.at(-1)!.t)}:${usDone.at(-1)?.t ?? 0}`
  let o = memo.get(key)
  if (!o) {
    const rows = buildRows(nifty, vix, usDone)
    const from = new Date(`${today}T00:00:00Z`)
    from.setUTCFullYear(from.getUTCFullYear() - 5)
    o = { ...nextDayOutlook(rows, { testFrom: from.toISOString().slice(0, 10) }), computedAt: now }
    memo.clear()
    memo.set(key, o)
  }
  const prevUs = usDone.at(-1)
  return {
    ...o,
    live,
    /** US still trading: its move so far (not used by the model until it closes) */
    usLive: usPartial && prevUs ? Math.round((usPartial.c / prevUs.c - 1) * 10000) / 100 : null,
    sources: { nifty: 'Upstox (NSE) daily', vix: 'Upstox India VIX daily', us: us.length ? 'Yahoo Finance S&P 500 daily' : 'unavailable' },
  }
}
