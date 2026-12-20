import { nextSessionPlan, ruleFrom } from '../../utils/scanner'

/** Next-session plan: a CE and a PE setup for each way the market can open, with chances from history. */
export default defineEventHandler(event => nextSessionPlan(ruleFrom(getQuery(event))))
