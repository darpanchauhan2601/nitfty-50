/** Shared readers used by several handler modules. */
import type { Trade } from '~/types/domain'
import { deriveDetail, deriveTrade, type Lookups, type TradeRecord } from '../derive'
import { useRepo } from '../repo'

export async function lookups(): Promise<Lookups> {
  const repo = useRepo()
  const [strategies, setups, accounts] = await Promise.all([repo.load('strategy'), repo.load('setup'), repo.load('account')])
  return {
    strategyName: id => (strategies.get(id)?.name as string | undefined) ?? null,
    setupName: id => (setups.get(id)?.name as string | undefined) ?? null,
    accountName: id => (accounts.get(id)?.name as string | undefined) ?? null,
  }
}

export async function tradeRecords(): Promise<TradeRecord[]> {
  return useRepo().all<TradeRecord>('trade')
}

/** All trades as derived views (aggregates computed), oldest first by openedAt. */
export async function derivedTrades(): Promise<(Trade & { accountName: string | null })[]> {
  const [recs, lk] = await Promise.all([tradeRecords(), lookups()])
  return recs.map(r => deriveTrade(r, lk)).sort((a, b) => a.openedAt.localeCompare(b.openedAt))
}

export async function tradeDetail(id: string) {
  const [rec, lk] = await Promise.all([useRepo().get<TradeRecord>('trade', id), lookups()])
  return rec ? deriveDetail(rec, lk) : null
}
