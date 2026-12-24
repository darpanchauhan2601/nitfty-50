import { futuresProfile, optionOi } from '../../utils/flows'
import { niftyDaily, niftyToday1m } from '../../utils/market'
import { istDay } from '../../../services/compute/levels'

/** Option OI by strike (nearest expiry) and the NIFTY futures volume profile: where sellers and buyers sit. */
export default defineEventHandler(async () => {
  const today = istDay(Math.floor(Date.now() / 1000))
  const live = await niftyToday1m().catch(() => [])
  const spot = live.at(-1)?.c ?? (await niftyDaily(today, 1)).at(-1)?.c
  if (!spot) throw createError({ statusCode: 502, statusMessage: 'No NIFTY price' })
  const [oi, vol] = await Promise.all([
    optionOi(spot).catch((e: any) => ({ error: String(e?.statusMessage ?? e?.message ?? e) })),
    futuresProfile(5).catch((e: any) => ({ error: String(e?.statusMessage ?? e?.message ?? e) })),
  ])
  return { spot, oi, volume: vol }
})
