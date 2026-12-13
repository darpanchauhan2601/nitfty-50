/**
 * Setu endpoint map, shared by the Nitro proxy and the client composable.
 * Contains only paths and methods: no hosts, no secrets.
 */
/** Connector code and version of this app's Setu services. Change these to match what you create in Setu. */
const C = 'setu/trading-journal/v1'

/**
 * Endpoint map: key → [HTTP method, Setu path].
 * Only these keys can be reached through /api/setu/<key>, so the proxy can't call arbitrary URLs.
 */
export const ENDPOINTS = {
  // ACCOUNT
  'account.list': ['GET', `${C}/account-list`],
  'account.save': ['POST', `${C}/account-save`],
  'account.txn.list': ['GET', `${C}/account-txn-list`],
  'account.txn.save': ['POST', `${C}/account-txn-save`],
  'account.txn.delete': ['POST', `${C}/account-txn-delete`],
  // INSTRUMENT (symbol master for autocomplete)
  'instrument.list': ['GET', `${C}/instrument-list`],
  'instrument.save': ['POST', `${C}/instrument-save`],
  // TRADE + EXECUTION
  'trade.list': ['GET', `${C}/trade-list`],
  'trade.get': ['GET', `${C}/trade-get`],
  'trade.save': ['POST', `${C}/trade-save`],
  'trade.delete': ['POST', `${C}/trade-delete`],
  'trade.ltp': ['POST', `${C}/trade-update-ltp`],
  'execution.save': ['POST', `${C}/execution-save`],
  'execution.delete': ['POST', `${C}/execution-delete`],
  // JOURNAL
  'journal.get': ['GET', `${C}/journal-get`],
  'journal.save': ['POST', `${C}/journal-save`],
  'journal.list': ['GET', `${C}/journal-list`],
  'dailynote.get': ['GET', `${C}/daily-note-get`],
  'dailynote.save': ['POST', `${C}/daily-note-save`],
  // STRATEGY
  'strategy.list': ['GET', `${C}/strategy-list`],
  'strategy.save': ['POST', `${C}/strategy-save`],
  'strategy.delete': ['POST', `${C}/strategy-delete`],
  'setup.list': ['GET', `${C}/setup-list`],
  'setup.save': ['POST', `${C}/setup-save`],
  // WATCHLIST
  'watchlist.list': ['GET', `${C}/watchlist-list`],
  'watchlist.save': ['POST', `${C}/watchlist-save`],
  'watchlist.item.save': ['POST', `${C}/watchlist-item-save`],
  'watchlist.item.delete': ['POST', `${C}/watchlist-item-delete`],
  'watchlist.item.convert': ['POST', `${C}/watchlist-item-convert`],
  // ANALYTICS
  'analytics.summary': ['GET', `${C}/analytics-summary`],
  'analytics.equity': ['GET', `${C}/analytics-equity`],
  'analytics.daily': ['GET', `${C}/analytics-daily`],
  'analytics.monthly': ['GET', `${C}/analytics-monthly`],
  'analytics.breakdown': ['GET', `${C}/analytics-breakdown`],
  'analytics.psychology': ['GET', `${C}/analytics-psychology`],
  'analytics.calendar': ['GET', `${C}/analytics-calendar`],
  // RISK
  'risk.get': ['GET', `${C}/risk-get`],
  'risk.save': ['POST', `${C}/risk-save`],
  'risk.status': ['GET', `${C}/risk-status`],
  // REPORT
  'report.get': ['GET', `${C}/report-get`],
  // IMPORT
  'import.preview': ['POST', `${C}/import-preview`],
  'import.commit': ['POST', `${C}/import-commit`],
  'import.list': ['GET', `${C}/import-list`],
  'import.get': ['GET', `${C}/import-get`],
  // ATTACHMENT
  'attachment.presign': ['POST', `${C}/attachment-presign`],
  'attachment.save': ['POST', `${C}/attachment-save`],
  'attachment.list': ['GET', `${C}/attachment-list`],
  'attachment.delete': ['POST', `${C}/attachment-delete`],
  // SETTINGS
  'settings.get': ['GET', `${C}/settings-get`],
  'settings.save': ['POST', `${C}/settings-save`],
} as const satisfies Record<string, readonly ['GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', string]>

export type EndpointKey = keyof typeof ENDPOINTS
