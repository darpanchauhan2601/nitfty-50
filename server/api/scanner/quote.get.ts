import { quote } from '../../utils/scanner'

/** Latest NIFTY price and how today opened. */
export default defineEventHandler(() => quote())
