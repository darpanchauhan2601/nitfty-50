import { liveScan, ruleFrom } from '../../utils/scanner'

/** NIFTY levels, trendlines, the next long/short setup with historical odds, and today's signals. */
export default defineEventHandler(event => liveScan(ruleFrom(getQuery(event))))
