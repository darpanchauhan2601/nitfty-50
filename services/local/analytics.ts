/**
 * Local handlers for analytics.*, risk.status and report.get. There are no analytics APIs: these read the records
 * stored through the single Setu API (trades, accounts, account transactions, risk settings) and compute
 * everything with services/compute/analytics.ts.
 */
import type { HandlerMap } from '../keys'
import type { ReportPeriod } from '~/types/reports'
import type { RiskSettings } from '~/types/planning'
import { istToday } from '~/utils/format'
import { bad } from '../errors'
import { useRepo } from '../repo'
import { derivedTrades, tradeRecords } from './lookups'
import {
  breakdown, calendar, closedInRange, dailyRows, equity, isDimension, mistakesOf, monthly, psychology, report, riskStatus, summary,
  type AccountLite, type ATrade, type Filter, type TxnLite,
} from '../compute/analytics'
import { insights } from '../compute/insights'

const YMD = /^\d{4}-\d{2}-\d{2}$/
const PERIODS: ReportPeriod[] = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'custom']

function filterOf(q: Record<string, any>): Filter {
  const f: Filter = { from: null, to: null, accountId: null }
  const errs: Record<string, string> = {}
  for (const k of ['from', 'to'] as const) {
    if (q[k] === undefined || q[k] === null || q[k] === '') continue
    if (!YMD.test(String(q[k]))) errs[k] = 'Use YYYY-MM-DD'
    else f[k] = String(q[k])
  }
  if (f.from && f.to && f.from > f.to) errs.from = 'From must be on or before To'
  if (Object.keys(errs).length) throw bad(errs)
  if (q.accountId) f.accountId = String(q.accountId)
  return f
}

/** Everything the computations need, loaded through the repo cache (one list call per type). */
export async function inputs() {
  const repo = useRepo()
  const [trades, recs, accounts, txns] = await Promise.all([derivedTrades(), tradeRecords(), repo.all('account'), repo.all('accountTxn')])
  const journals = new Map(recs.map(r => [r.id, r.journal ?? null]))
  const atrades: ATrade[] = trades.map(t => ({ ...t, mistakes: mistakesOf(journals.get(t.id)) }))
  return { trades: atrades, accounts: accounts as unknown as AccountLite[], txns: txns as unknown as TxnLite[] }
}

export default {
  'analytics.summary': async ({ query }) => { const f = filterOf(query); const d = await inputs(); return summary(d.trades, d.accounts, d.txns, f, istToday()) },
  'analytics.equity': async ({ query }) => { const f = filterOf(query); const d = await inputs(); return equity(d.trades, d.accounts, d.txns, f) },
  'analytics.daily': async ({ query }) => { const f = filterOf(query); return dailyRows(closedInRange((await inputs()).trades, f)) },
  'analytics.monthly': async ({ query }) => { const f = filterOf(query); return monthly((await inputs()).trades, f) },
  'analytics.breakdown': async ({ query }) => {
    const f = filterOf(query)
    const dim = query.dimension ?? 'strategy'
    if (!isDimension(dim)) throw bad({ dimension: 'Use optionType, direction, position, dte, strategy, setup, hour, weekday, openType or entryTrigger' })
    return breakdown((await inputs()).trades, f, dim)
  },
  'analytics.insights': async ({ query }) => insights((await inputs()).trades, filterOf(query)),
  'analytics.psychology': async ({ query }) => { const f = filterOf(query); return psychology((await inputs()).trades, f) },
  'analytics.calendar': async ({ query }) => {
    const month = String(query.month ?? istToday().slice(0, 7))
    if (!/^\d{4}-\d{2}$/.test(month)) throw bad({ month: 'Use YYYY-MM' })
    return calendar((await inputs()).trades, { accountId: query.accountId ? String(query.accountId) : null }, month)
  },
  'risk.status': async ({ query }) => {
    const d = await inputs()
    const settings = (await useRepo().get('risk', 'risk')) as Partial<RiskSettings> | null
    return riskStatus(d.trades, d.accounts, d.txns, settings, { accountId: query.accountId ? String(query.accountId) : null }, istToday(), new Date().toISOString())
  },
  'report.get': async ({ query }) => {
    const errs: Record<string, string> = {}
    if (!query.from) errs.from = 'Required'
    if (!query.to) errs.to = 'Required'
    if (Object.keys(errs).length) throw bad(errs)
    const f = filterOf(query)
    const period = (PERIODS as string[]).includes(query.period) ? (query.period as ReportPeriod) : 'custom'
    const d = await inputs()
    return report(d.trades, d.accounts, d.txns, { from: f.from!, to: f.to!, accountId: f.accountId }, period, new Date().toISOString())
  },
} satisfies HandlerMap<'analytics.insights' | 'analytics.summary' | 'analytics.equity' | 'analytics.daily' | 'analytics.monthly' | 'analytics.breakdown' | 'analytics.psychology' | 'analytics.calendar' | 'risk.status' | 'report.get'>
