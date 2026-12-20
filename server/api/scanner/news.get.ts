import { marketNews } from '../../utils/news'

/**
 * Market headlines (ET, Business Standard, Mint RSS + Yahoo), each with an impact label, likely direction, a rough
 * size from India VIX and NIFTY's measured reaction; plus India VIX. Refreshed about every minute.
 */
export default defineEventHandler(() => marketNews())
