import { outlookNow } from '../../utils/nextDay'

/** Next-session outlook (gap, direction, size) with its 5-year walk-forward record. */
export default defineEventHandler(() => outlookNow())
