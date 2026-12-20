import { istDay } from '../../../services/compute/levels'
import { expiriesFrom, niftyContracts } from '../../utils/options'

/** Listed NIFTY expiries from today and the current lot size (Upstox instrument list = NSE's contract list). */
export default defineEventHandler(async () => {
  const today = istDay(Math.floor(Date.now() / 1000))
  const [all, expiries] = await Promise.all([niftyContracts(), expiriesFrom(today)])
  const near = all.find(c => c.expiry === expiries[0])
  return { expiries: expiries.slice(0, 6), lotSize: near?.lotSize ?? null }
})
