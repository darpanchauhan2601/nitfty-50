import { reclaimTrades, stopStudy } from '../../../services/compute/stopStudy'
import { DEFAULT_RULE } from '../../../services/compute/levels'
import { cached } from '../../utils/market'
import { preparedHistory } from '../../utils/scanner'

/** Stop placement study on ~6 months of sessions: wicks through held zones, stop hunts, wider stops, two close zones. */
export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const entry = q.entry === 'CLOSE' ? 'CLOSE' as const : 'TOUCH' as const
  const minRR = Math.min(5, Math.max(0.5, Number(q.minRR) || DEFAULT_RULE.minRR))
  const { days, source } = await preparedHistory(Math.floor(Date.now() / 1000))
  const last = days.at(-1)?.day ?? 'none'
  return cached(`stops2:${entry}:${minRR}:${last}`, 6 * 3600, async () => ({ source, from: days[0]?.day ?? null, to: last, ...stopStudy(days, { ...DEFAULT_RULE, entry, minRR }), reclaim: [1.5, 2, 3].map(rr => ({ rr, ...reclaimTrades(days, DEFAULT_RULE, rr) })) }))
})
