import type { Handler, LocalKey } from '../keys'
import trades from './trades'
import analytics from './analytics'
import planning from './planning'
import data from './data'
import ai from './ai'

/** Every LocalKey must be implemented exactly once; a missing key fails the typecheck. */
export const HANDLERS: Record<LocalKey, Handler> = { ...trades, ...analytics, ...planning, ...data, ...ai }
