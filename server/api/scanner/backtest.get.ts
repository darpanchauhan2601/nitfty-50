import { history, ruleFrom } from '../../utils/scanner'

/** The scanner's rule replayed on the last 60 days of 5-minute NIFTY bars. */
export default defineEventHandler(event => history(ruleFrom(getQuery(event))))
