/**
 * Strategies, setups, watchlists, journal list, daily notes and risk settings.
 * Every operation reads and writes records through the single Setu API (useRepo). Nothing else is called.
 * Stored record shapes are documented in docs/api/planning.md.
 */
import type { HandlerMap } from '../keys'
import { cleanPreMarket } from '../compute/preMarket'
import { useRepo, newId, nowIso } from '../repo'
import { bad, conflict, notFound, paginate, sortRows } from '../errors'
import { derivedTrades, lookups, tradeRecords } from './lookups'
import { deriveTrade, istDate, type TradeRecord } from '../derive'
import { summarize, toNum } from '~/utils/finance'
import { UNDERLYING, contractKey, contractLabel, strikeError } from '~/utils/nifty'
import type { JournalListItem, MistakeTag, RiskSettings, Setup, Strategy, StrategyStats, Watchlist, WatchlistItem, DailyNote } from '~/types/planning'

type Rec<T> = T & { id: string; createdAt?: string; updatedAt?: string; [k: string]: unknown }

const str = (v: unknown): string | null => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim())
const dec = (v: unknown, dp = 2): string | null => (v === undefined || v === null || v === '' ? null : Number(v).toFixed(dp))
const fmt = (n: number | null, dp = 2): string | null => (n === null || !Number.isFinite(n) ? null : n.toFixed(dp))

/* ---------------- strategies ---------------- */

type StrategyRecord = Rec<Omit<Strategy, 'stats'>>

async function strategyStats(): Promise<Map<string, StrategyStats>> {
  const closed = (await derivedTrades()).filter(t => t.status === 'CLOSED')
  const byId = new Map<string, number[]>()
  for (const t of closed) if (t.strategyId) {
    const a = byId.get(t.strategyId) ?? []
    a.push(toNum(t.netPnl))
    byId.set(t.strategyId, a)
  }
  const out = new Map<string, StrategyStats>()
  for (const [id, nets] of byId) {
    const s = summarize(nets)
    out.set(id, {
      trades: s.total, winRate: fmt(s.winRate), netPnl: fmt(s.net) ?? '0.00',
      avgWin: fmt(s.avgWin), avgLoss: fmt(s.avgLoss), profitFactor: fmt(s.profitFactor), expectancy: fmt(s.expectancy),
    })
  }
  return out
}
const EMPTY_STATS: StrategyStats = { trades: 0, winRate: null, netPnl: '0.00', avgWin: null, avgLoss: null, profitFactor: null, expectancy: null }

const STRATEGY_FIELDS = ['description', 'entryRules', 'exitRules', 'stopLossRules', 'targetRules', 'marketConditions'] as const

/* ---------------- watchlists ---------------- */

type WatchlistRecord = Rec<Omit<Watchlist, 'itemCount'>>
type WatchlistItemRecord = Rec<Omit<WatchlistItem, 'strategyName' | 'setupName'> & { quantity?: string | null; accountId?: string | null }>

async function withNames(i: WatchlistItemRecord): Promise<WatchlistItem> {
  const lk = await lookups()
  return { ...i, symbol: contractLabel({ expiry: i.expiry ?? null, strike: i.strike ?? null, optionType: i.optionType ?? null }), lots: i.lots ?? null, strategyName: i.strategyId ? lk.strategyName?.(i.strategyId) ?? null : null, setupName: i.setupId ? lk.setupName?.(i.setupId) ?? null : null } as WatchlistItem
}

/* ---------------- risk ---------------- */

const DEFAULT_RISK: RiskSettings = {
  riskPerTradePct: '1.00', maxDailyLoss: null, maxWeeklyLoss: null, maxMonthlyLoss: null,
  maxTradesPerDay: null, maxConsecutiveLosses: null, minRiskReward: null, maxDrawdownPct: null,
}
const RISK_DEC = ['riskPerTradePct', 'maxDailyLoss', 'maxWeeklyLoss', 'maxMonthlyLoss', 'minRiskReward', 'maxDrawdownPct'] as const
const RISK_INT = ['maxTradesPerDay', 'maxConsecutiveLosses'] as const

/* ---------------- journal ---------------- */

/** Mistake tags plus the matching yes/no journal answers, so both ways of recording a mistake are counted. */
function mistakesOf(j: Record<string, any>): MistakeTag[] {
  const s = new Set<MistakeTag>(Array.isArray(j.mistakes) ? j.mistakes : [])
  if (j.fomo) s.add('FOMO')
  if (j.revenge) s.add('REVENGE')
  if (j.movedStopLoss) s.add('SL_VIOLATION')
  if (j.exitedEarly) s.add('EARLY_EXIT')
  return [...s]
}

/* ---------------- daily notes ---------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
type DailyNoteRecord = Rec<DailyNote & { content?: string | null }>
const NOTE_FIELDS = ['preMarketPlan', 'postMarketReview', 'mood', 'lessons', 'content'] as const
const MOODS = ['GREAT', 'GOOD', 'NEUTRAL', 'POOR', 'BAD']

const handlers: HandlerMap<
  'strategy.list' | 'strategy.save' | 'strategy.delete' | 'setup.list' | 'setup.save'
  | 'watchlist.list' | 'watchlist.save' | 'watchlist.item.list' | 'watchlist.item.save' | 'watchlist.item.delete' | 'watchlist.item.convert'
  | 'journal.list' | 'dailynote.get' | 'dailynote.save' | 'risk.get' | 'risk.save'
> = {
  /* ---- STRATEGY ---- */
  async 'strategy.list'({ query }) {
    const [rows, stats] = await Promise.all([useRepo().all<StrategyRecord>('strategy'), strategyStats()])
    return rows
      .filter(s => query.includeInactive === 'true' || s.isActive !== false)
      .map(s => ({ ...s, isActive: s.isActive !== false, stats: stats.get(s.id) ?? { ...EMPTY_STATS } }))
      .sort((a, b) => a.name.localeCompare(b.name))
  },

  async 'strategy.save'({ body }) {
    const repo = useRepo()
    const name = str(body.name)
    if (!name) throw bad({ name: 'Name is required' }, 'Name is required')
    const all = await repo.all<StrategyRecord>('strategy')
    if (all.some(s => s.id !== body.id && s.name.toLowerCase() === name.toLowerCase())) throw conflict('DUPLICATE', 'A strategy with this name already exists', { name: 'Already exists' })
    if (body.id && !all.some(s => s.id === body.id)) throw notFound('Strategy')
    const rec: Record<string, unknown> = { ...(body.id ? { id: body.id } : {}), name, isActive: body.isActive !== false }
    for (const k of STRATEGY_FIELDS) rec[k] = str(body[k])
    const saved = await repo.save<StrategyRecord>('strategy', rec as StrategyRecord)
    return { ...saved, stats: (await strategyStats()).get(saved.id) ?? { ...EMPTY_STATS } }
  },

  async 'strategy.delete'({ body }) {
    const repo = useRepo()
    if (!(await repo.get('strategy', body.id))) throw notFound('Strategy')
    await repo.remove('strategy', body.id)
    return { id: body.id, deleted: true }
  },

  async 'setup.list'({ query }) {
    const repo = useRepo()
    const [setups, strategies] = await Promise.all([repo.all<Rec<Setup>>('setup'), repo.load('strategy')])
    return setups
      .filter(s => (!query.strategyId || s.strategyId === query.strategyId)
        && (query.includeInactive === 'true' || s.isActive !== false)
        && (!s.strategyId || strategies.has(s.strategyId)))
      .map(s => ({ id: s.id, strategyId: s.strategyId ?? null, name: s.name, description: s.description ?? null, isActive: s.isActive !== false }))
      .sort((a, b) => a.name.localeCompare(b.name))
  },

  async 'setup.save'({ body }) {
    const repo = useRepo()
    const name = str(body.name)
    if (!name) throw bad({ name: 'Name is required' }, 'Name is required')
    if (body.strategyId && !(await repo.get('strategy', body.strategyId))) throw bad({ strategyId: 'Unknown strategy' })
    if (body.id && !(await repo.get('setup', body.id))) throw notFound('Setup')
    const saved = await repo.save<Rec<Setup>>('setup', {
      ...(body.id ? { id: body.id } : {}), strategyId: body.strategyId ?? null, name, description: str(body.description), isActive: body.isActive !== false,
    } as Rec<Setup>)
    return { id: saved.id, strategyId: saved.strategyId, name: saved.name, description: saved.description, isActive: saved.isActive }
  },

  /* ---- WATCHLIST ---- */
  async 'watchlist.list'() {
    const repo = useRepo()
    const [lists, items] = await Promise.all([repo.all<WatchlistRecord>('watchlist'), repo.all<WatchlistItemRecord>('watchlistItem')])
    return lists
      .map(w => ({ id: w.id, name: w.name, description: w.description ?? null, createdAt: w.createdAt ?? '', itemCount: items.filter(i => i.watchlistId === w.id).length }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },

  async 'watchlist.save'({ body }) {
    const repo = useRepo()
    const name = str(body.name)
    if (!name) throw bad({ name: 'Name is required' }, 'Name is required')
    if (body.id && !(await repo.get('watchlist', body.id))) throw notFound('Watchlist')
    const w = await repo.save<WatchlistRecord>('watchlist', { ...(body.id ? { id: body.id } : {}), name, description: str(body.description) } as WatchlistRecord)
    const items = await repo.all<WatchlistItemRecord>('watchlistItem')
    return { id: w.id, name: w.name, description: w.description, createdAt: w.createdAt ?? '', itemCount: items.filter(i => i.watchlistId === w.id).length }
  },

  async 'watchlist.item.list'({ query }) {
    const repo = useRepo()
    if (!(await repo.get('watchlist', query.watchlistId))) throw notFound('Watchlist')
    let rows = (await repo.all<WatchlistItemRecord>('watchlistItem')).filter(i => i.watchlistId === query.watchlistId && (!query.status || i.status === query.status))
    const key = ['expiry', 'strike', 'symbol', 'status', 'createdAt'].includes(query.sort) ? query.sort : 'createdAt'
    rows = sortRows(rows, key, query.order === 'asc' ? 'asc' : 'desc')
    const page = paginate(rows, query)
    return { ...page, items: await Promise.all(page.items.map(withNames)) }
  },

  async 'watchlist.item.save'({ body }) {
    const repo = useRepo()
    const fields: Record<string, string> = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.expiry ?? ''))) fields.expiry = 'Pick the expiry date'
    const se = strikeError(body.strike); if (se) fields.strike = se
    if (!['CE', 'PE'].includes(body.optionType)) fields.optionType = 'CE or PE'
    if (str(body.lots) !== null && !(Number(body.lots) > 0)) fields.lots = 'Lots must be greater than 0'
    if (!['BUY', 'SELL'].includes(body.direction)) fields.direction = 'BUY or SELL'
    if (!body.watchlistId || !(await repo.get('watchlist', body.watchlistId))) fields.watchlistId = 'Unknown watchlist'
    for (const k of ['plannedEntry', 'plannedStopLoss', 'plannedTarget'] as const) {
      if (str(body[k]) !== null && !(Number(body[k]) > 0)) fields[k] = 'Must be greater than 0'
    }
    if (Object.keys(fields).length) throw bad(fields)
    const prev = body.id ? await repo.get<WatchlistItemRecord>('watchlistItem', body.id) : null
    if (body.id && !prev) throw notFound('Watchlist item')
    if (prev?.status === 'CONVERTED') throw conflict('CONVERTED', 'Converted items cannot be edited')
    const saved = await repo.save<WatchlistItemRecord>('watchlistItem', {
      ...(prev ?? {}),
      ...(body.id ? { id: body.id } : {}),
      watchlistId: body.watchlistId,
      underlying: UNDERLYING, expiry: body.expiry, strike: String(Number(body.strike)), optionType: body.optionType,
      symbol: contractKey({ expiry: body.expiry, strike: body.strike, optionType: body.optionType }),
      direction: body.direction, lots: str(body.lots),
      plannedEntry: str(body.plannedEntry), plannedStopLoss: str(body.plannedStopLoss), plannedTarget: str(body.plannedTarget),
      strategyId: body.strategyId ?? null, setupId: body.setupId ?? null, notes: str(body.notes),
      status: ['WATCHING', 'TRIGGERED', 'EXPIRED'].includes(body.status) ? body.status : 'WATCHING',
      tradeId: prev?.tradeId ?? null,
    } as WatchlistItemRecord)
    return withNames(saved)
  },

  async 'watchlist.item.delete'({ body }) {
    const repo = useRepo()
    if (!(await repo.get('watchlistItem', body.id))) throw notFound('Watchlist item')
    await repo.remove('watchlistItem', body.id)
    return { id: body.id, deleted: true }
  },

  /**
   * Creates a real OPEN trade record from the plan: one ENTRY at the planned entry price, with the quantity
   * and account the user picks in the convert dialog (default account when none is given).
   */
  /**
   * Creates a real OPEN NIFTY option trade from the plan: one ENTRY at the planned entry premium, with the lots
   * and account picked in the convert dialog. Lot size: body → Settings (niftyLotSize). Risk/reward are derived from SL/target.
   */
  async 'watchlist.item.convert'({ body }) {
    const repo = useRepo()
    const item = await repo.get<WatchlistItemRecord>('watchlistItem', body.id)
    if (!item) throw notFound('Watchlist item')
    if (item.status === 'CONVERTED') throw conflict('ALREADY_CONVERTED', 'This item was already converted')
    const fields: Record<string, string> = {}
    if (!(Number(item.plannedEntry) > 0)) fields.plannedEntry = 'Set a planned entry before converting'
    const lots = str(body.lots ?? item.lots)
    if (!(Number(lots) > 0)) fields.lots = 'Enter the lots you bought or sold'
    const settings = await repo.get<Rec<{ niftyLotSize?: string | null }>>('settings', 'settings')
    const lotSize = str(body.lotSize) ?? str(settings?.niftyLotSize)
    if (!(Number(lotSize) > 0)) fields.lotSize = 'Set the NIFTY lot size in Settings first'
    const accounts = await repo.all<Rec<{ name: string; isDefault?: boolean }>>('account')
    const accountId = str(body.accountId) ?? accounts.find(a => a.isDefault)?.id ?? accounts[0]?.id ?? null
    if (!accountId || !accounts.some(a => a.id === accountId)) fields.accountId = accounts.length ? 'Pick an account' : 'Create a trading account in Settings first'
    if (Object.keys(fields).length) throw bad(fields, Object.values(fields)[0])

    const executedAt = str(body.executedAt) ?? nowIso()
    const qty = String(Number(lots) * Number(lotSize))
    const trade: TradeRecord = {
      id: newId(), accountId: accountId!,
      underlying: UNDERLYING, expiry: item.expiry ?? null, strike: item.strike ?? null, optionType: item.optionType ?? null,
      symbol: contractKey({ expiry: item.expiry ?? null, strike: item.strike ?? null, optionType: item.optionType ?? null }),
      direction: item.direction,
      strategyId: item.strategyId ?? null, setupId: item.setupId ?? null, lotSize,
      stopLoss: item.plannedStopLoss ?? null, target: item.plannedTarget ?? null,
      plannedRisk: null, plannedReward: null,
      currentMarketPrice: null, notes: item.notes ?? null, tags: ['from-watchlist'], cancelled: false,
      executions: [{ id: newId(), side: 'ENTRY', executedAt, price: String(item.plannedEntry), quantity: qty, lots: String(lots), fees: '0', note: 'Converted from watchlist' }],
      charges: [], journal: null, attachments: [],
    }
    const saved = await repo.save<TradeRecord>('trade', trade)
    const updated = await repo.save<WatchlistItemRecord>('watchlistItem', { ...item, status: 'CONVERTED', tradeId: saved.id, lots: String(lots), accountId })
    return { tradeId: saved.id, item: await withNames(updated) }
  },

  /* ---- JOURNAL LIST (across all trades) ---- */
  async 'journal.list'({ query }) {
    const [recs, lk] = await Promise.all([tradeRecords(), lookups()])
    const q = String(query.q ?? '').trim().toLowerCase()
    let rows: JournalListItem[] = recs
      .filter((r): r is TradeRecord & { journal: Record<string, any> } => !!r.journal)
      .map((r) => {
        const t = deriveTrade(r, lk)
        const j = r.journal
        return {
          id: r.id, tradeId: r.id, symbol: t.symbol, direction: t.direction, tradeStatus: t.status,
          strategyName: t.strategyName, strategyId: t.strategyId,
          openedAt: t.openedAt, netPnl: t.netPnl,
          entryReason: j.entryReason ?? null, exitReason: j.exitReason ?? null, lessons: j.lessons ?? null,
          followedPlan: j.followedPlan ?? null, emotionallyStable: j.emotionallyStable ?? null,
          confidence: j.confidence ?? null, fearGreed: j.fearGreed ?? null,
          mistakes: mistakesOf(j), updatedAt: j.updatedAt ?? r.updatedAt ?? '',
        } as JournalListItem & { strategyId: string | null }
      })
      .filter((j: any) =>
        (!query.from || istDate(j.openedAt) >= query.from) && (!query.to || istDate(j.openedAt) <= query.to)
        && (!query.followedPlan || String(j.followedPlan) === query.followedPlan)
        && (!query.mistake || j.mistakes.includes(query.mistake))
        && (!query.strategyId || j.strategyId === query.strategyId)
        && (!q || [j.symbol, j.entryReason, j.exitReason, j.lessons].some((s: string | null) => (s ?? '').toLowerCase().includes(q))))
    rows = sortRows(rows as any[], 'openedAt', query.order === 'asc' ? 'asc' : 'desc')
    const page = paginate(rows, query)
    return { ...page, items: page.items.map(({ strategyId, ...r }: any) => r) }
  },

  /* ---- DAILY NOTES (id = IST date) ---- */
  async 'dailynote.get'({ query }) {
    if (!DATE_RE.test(String(query.date ?? ''))) throw bad({ date: 'Use YYYY-MM-DD' })
    const n = await useRepo().get<DailyNoteRecord>('dailyNote', query.date)
    return n ? { ...n, date: n.id } : null
  },

  /** Partial upsert: the calendar saves `content`, the journal page saves the structured fields; neither erases the other. */
  async 'dailynote.save'({ body }) {
    if (!DATE_RE.test(String(body.date ?? ''))) throw bad({ date: 'Use YYYY-MM-DD' })
    if (body.mood !== undefined && body.mood !== null && !MOODS.includes(body.mood)) throw bad({ mood: 'Unknown mood' })
    const repo = useRepo()
    const prev = await repo.get<DailyNoteRecord>('dailyNote', body.date)
    const rec: Record<string, unknown> = { ...(prev ?? {}), id: body.date, date: body.date }
    if ('preMarket' in body) {
      const [plan, errs] = cleanPreMarket(body.preMarket)
      if (Object.keys(errs).length) throw bad(Object.fromEntries(Object.entries(errs).map(([k, v]) => [`preMarket.${k}`, v])), Object.values(errs)[0])
      rec.preMarket = plan
    }
    for (const k of NOTE_FIELDS) if (k in body) rec[k] = k === 'mood' ? (body.mood ?? null) : str(body[k])
    const saved = await repo.save<DailyNoteRecord>('dailyNote', rec as unknown as DailyNoteRecord)
    return { ...saved, date: saved.id }
  },

  /* ---- RISK SETTINGS (singleton id 'risk') ---- */
  async 'risk.get'() {
    const r = await useRepo().get<Rec<RiskSettings>>('risk', 'risk')
    if (!r) return { ...DEFAULT_RISK }
    const { id, createdAt, ...rest } = r
    return { ...DEFAULT_RISK, ...rest }
  },

  async 'risk.save'({ body }) {
    const fields: Record<string, string> = {}
    for (const k of [...RISK_DEC, ...RISK_INT]) {
      const v = body[k]
      if (v === null || v === undefined || v === '') continue
      const n = Number(v)
      if (!Number.isFinite(n) || n <= 0) fields[k] = 'Must be greater than 0'
      else if ((RISK_INT as readonly string[]).includes(k) && !Number.isInteger(n)) fields[k] = 'Must be a whole number'
      else if ((k === 'riskPerTradePct' || k === 'maxDrawdownPct') && n > 100) fields[k] = 'Must be ≤ 100'
    }
    if (Object.keys(fields).length) throw bad(fields, 'Some values are invalid')
    const rec: Record<string, unknown> = { id: 'risk' }
    for (const k of RISK_DEC) rec[k] = dec(body[k])
    for (const k of RISK_INT) rec[k] = body[k] === null || body[k] === undefined || body[k] === '' ? null : Number(body[k])
    const { id, createdAt, ...saved } = await useRepo().save<Rec<RiskSettings>>('risk', rec as unknown as Rec<RiskSettings>)
    return saved
  },
}

export default handlers
