/**
 * GET /api/scanner/explanation?days=5 | ?day=YYYY-MM-DD
 * Why each recent NIFTY session moved the way it did, with the zones and trendlines as they stood at that day's open.
 * Includes today (closed 5m candles so far, or the full session after 15:30).
 */
import { niftyDaily, niftyHistory5m, niftyToday1m, news as fetchNews } from '../../utils/market'
import { aggregate, dailyLevels, istDay, prepareDays } from '../../../services/compute/levels'
import { explainDay, type DailyExplanation } from '../../../services/compute/dailyExplanation'

export default defineEventHandler(async (event): Promise<{ explanations: DailyExplanation[]; error?: string }> => {
  try {
    const query = getQuery(event)
    const daysCount = Math.min(20, Math.max(1, Number(query.days) || 5))
    const targetDay = String(query.day || '')
    const now = Math.floor(Date.now() / 1000)
    const today = istDay(now)

    const [hist, live1, dailyBars, newsItems] = await Promise.all([
      niftyHistory5m(today, 2),
      niftyToday1m().catch(() => []),
      niftyDaily(today, 2),
      fetchNews().catch(() => []),
    ])
    const todayBars = aggregate(live1.filter(b => istDay(b.t) === today), 5).filter(b => b.t + 300 <= now)
    const bars5m = [...hist.filter(b => istDay(b.t) < today), ...todayBars]

    const prepared = prepareDays(bars5m, dailyBars, 10, 5)
    const target = targetDay ? prepared.filter(p => p.day === targetDay) : prepared.slice(-daysCount)
    if (targetDay && !target.length) return { explanations: [], error: `No data found for ${targetDay}` }

    const explanations: DailyExplanation[] = []
    for (const p of target) {
      const levels = dailyLevels(dailyBars, p.day)
      if (!levels || !p.bars.length) continue
      const dayStart = p.bars[0]!.t
      const dayEnd = p.bars.at(-1)!.t
      const dayNews = newsItems.filter(n => n.time >= dayStart - 86400 && n.time <= dayEnd)
      explanations.push(explainDay(p.bars, levels.pdc, levels, dayNews, undefined, undefined, p.zones, p.lines))
    }
    return { explanations }
  } catch (error: any) {
    console.error('Error generating daily explanation:', error)
    return { explanations: [], error: error?.message || 'Failed to generate explanation' }
  }
})
