import { trendAt, trendRecord } from '../../../services/compute/trendNow'
import { aggregate, istDay, istMinute, sessions } from '../../../services/compute/levels'
import { cached, niftyDaily, niftyDay1m, niftyHistory5m, niftyToday1m } from '../../utils/market'

/**
 * Today's NIFTY trend so far (UP / DOWN / SIDEWAYS from closed 5m candles) with the record of the same call on
 * ~6 months of sessions. Before 9:20 (or on a holiday) it describes the last session.
 */
export default defineEventHandler(async () => {
  const now = Math.floor(Date.now() / 1000)
  const today = istDay(now)
  const [daily, live] = await Promise.all([niftyDaily(today, 1), niftyToday1m().catch(() => [])])
  // ~2 years of 5m sessions for the record (cached for the day)
  const record = await cached(`trendrec2:${today}`, 12 * 3600, async () => {
    const hist = sessions(await niftyHistory5m(today, 24)).filter(s => s.bars.length >= 60)
    return { ...trendRecord(hist), from: hist[14]?.day ?? null, to: hist.at(-1)?.day ?? null }
  })
  // today's (or the last session's) closed 5m candles
  let day = today
  let one = live.filter(b => istDay(b.t) === today)
  if (!one.length) { day = istDay(daily.filter(b => istDay(b.t) <= today).at(-1)!.t); one = await niftyDay1m(day) }
  const bars5 = aggregate(one, 5).filter(b => b.t + 300 <= now)
  const prior = daily.filter(b => istDay(b.t) < day)
  const prevClose = prior.at(-1)?.c ?? null
  const normal = prior.slice(-14).reduce((a, b) => a + (b.h - b.l), 0) / Math.max(1, Math.min(14, prior.length))
  const call = trendAt(bars5, prevClose, normal)
  const m = istMinute(now)
  // the record row for the latest checkpoint already passed (or the first one)
  const row = [...record.rows].reverse().find(r => day !== today || r.at <= m) ?? record.rows[0]!
  return { day, live: day === today && m < 15 * 60 + 30, asOf: bars5.at(-1) ? bars5.at(-1)!.t + 300 : null, candles: bars5.length, normalDay: Math.round(normal), call, record, row }
})
