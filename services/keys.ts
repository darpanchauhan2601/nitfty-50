/**
 * Operation keys the pages call through useApi().call(key, ...).
 * These are NOT separate Setu APIs. Each one is a local handler in services/local/* that reads and writes records
 * through the single Setu API (shared/records.ts) and computes everything else in the browser.
 */
export const LOCAL_KEYS = [
  // trades.ts
  'trade.list', 'trade.get', 'trade.save', 'trade.delete', 'trade.ltp', 'trade.images', 'trade.images.save',
  'execution.save', 'execution.delete', 'journal.get', 'journal.save',
  'attachment.upload', 'attachment.list', 'attachment.delete',
  // analytics.ts
  'analytics.summary', 'analytics.equity', 'analytics.daily', 'analytics.monthly', 'analytics.breakdown',
  'analytics.psychology', 'analytics.insights', 'analytics.calendar', 'risk.status', 'report.get',
  // planning.ts
  'strategy.list', 'strategy.save', 'strategy.delete', 'setup.list', 'setup.save',
  'watchlist.list', 'watchlist.save', 'watchlist.item.list', 'watchlist.item.save', 'watchlist.item.delete', 'watchlist.item.convert',
  'journal.list', 'dailynote.get', 'dailynote.save', 'risk.get', 'risk.save',
  // data.ts
  'account.list', 'account.save', 'account.txn.list', 'account.txn.save', 'account.txn.delete',
  'settings.get', 'settings.save', 'import.preview', 'import.commit', 'import.list', 'import.get',
  // ai.ts (AI coach; the Claude call itself is POST /api/ai)
  'ai.coach.context', 'ai.trade.context', 'ai.next.context', 'ai.trade.get', 'ai.trade.save', 'ai.day.get', 'ai.day.save',
] as const
export type LocalKey = (typeof LOCAL_KEYS)[number]

export interface HandlerCtx { query: Record<string, any>; body: any }
export type Handler = (ctx: HandlerCtx) => Promise<unknown> | unknown
export type HandlerMap<K extends LocalKey> = Record<K, Handler>
