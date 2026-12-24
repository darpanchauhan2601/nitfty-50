/**
 * Live P&L of your open NIFTY option trades, shared by every page: open trades are re-read every minute (and when
 * you change page), their premiums every 15 s while the market is open (Upstox public 1m candles, ~up to a minute
 * behind the broker). When a stop is hit (any 1m candle since entry traded through it) and auto-close is on, the
 * journal logs the exit at the stop (STOP_LOSS). This only updates the journal: the broker position is not touched.
 */
import type { Paged, Trade, TradeDetail, TradeInput } from '~/types/domain'
import { stopFill, toNum } from '~/utils/finance'

export interface LivePosition {
  trade: Trade
  ltp: number | null
  /** seconds since the price print */
  age: number | null
  /** ₹ on the open quantity at the live price (before charges) */
  open: number | null
  /** realized so far (partial exits, after charges) + open */
  total: number | null
  /** % move of the premium from the average entry, in the trade's favour */
  pct: number | null
  /** ₹ on the open quantity if the stop / target is hit */
  atStop: number | null
  atTarget: number | null
  /** 0 = at the stop, 1 = at the target */
  progress: number | null
  hit: 'STOP' | 'TARGET' | null
  /** when and where the stop was hit (unix s, premium), from 1m candles or the live price */
  stopAt: { t: number; price: number } | null
}

type Price = { ltp: number | null; t: number | null; m1?: [number, number, number, number][] }

/** The trade as `trade.save` input with one more EXIT fill for the whole open quantity. */
function withExit(d: TradeDetail, fill: { t: number; price: number }): TradeInput {
  const qty = toNum(d.openQty)
  const lot = toNum(d.lotSize)
  return {
    id: d.id, accountId: d.accountId,
    expiry: d.expiry!, strike: d.strike!, optionType: d.optionType!, direction: d.direction,
    strategyId: d.strategyId, setupId: d.setupId, lotSize: d.lotSize,
    stopLoss: d.stopLoss, target: d.target, plannedRisk: null, plannedReward: null,
    currentMarketPrice: d.currentMarketPrice, status: null, notes: d.notes, tags: d.tags,
    exitType: 'STOP_LOSS',
    spotAtEntry: d.spotAtEntry, spotAtExit: d.spotAtExit, ema200Position: d.ema200Position, chartTimeframe: d.chartTimeframe,
    confluences: d.confluences, entryTrigger: d.entryTrigger, marketOpenType: d.marketOpenType,
    atPreMarkedLevel: d.atPreMarkedLevel, setupGrade: d.setupGrade, mfePrice: d.mfePrice, maePrice: d.maePrice,
    charges: d.chargesBreakdown.map(c => ({ kind: c.kind, amount: c.amount })),
    executions: [
      ...d.executions.map(e => ({ id: e.id, side: e.side, executedAt: e.executedAt, price: e.price, quantity: e.quantity, lots: e.lots, fees: e.fees, note: e.note })),
      { side: 'EXIT' as const, executedAt: new Date(fill.t * 1000).toISOString(), price: String(Math.round(fill.price * 100) / 100), quantity: String(qty), lots: lot > 0 ? String(qty / lot) : null, fees: '0', note: 'Auto-closed: stop loss hit (Upstox 1m data). Check the real fill in Groww.' },
    ],
  }
}

const contractId = (t: Trade) => (t.expiry && t.strike && t.optionType ? `${t.expiry}:${Number(t.strike)}:${t.optionType}` : null)
const isMarketOpen = () => {
  const ist = new Date(Date.now() + 19_800_000)
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  return ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5 && m >= 9 * 60 + 15 && m < 15 * 60 + 30
}

export const useLivePnl = createSharedComposable(() => {
  const { call } = useApi()
  const route = useRoute()
  const trades = ref<Trade[]>([])
  const prices = ref<Record<string, Price>>({})
  const autoClose = useLocalStorage('tj-live-autoclose', true)
  const closing = new Set<string>()
  const at = ref(0)
  const loading = ref(false)

  async function loadTrades() {
    try {
      const r = await call<Paged<Trade>>('trade.list', { query: { status: 'OPEN', size: 50 }, hideSnackbar: true })
      trades.value = r.items
    } catch { /* offline / not configured: keep the last list */ }
  }
  async function loadPrices() {
    const ids = [...new Set(trades.value.map(contractId).filter(Boolean))] as string[]
    if (!ids.length) return
    loading.value = true
    try {
      const r = await $fetch<{ at: number; prices: Record<string, Price> }>('/api/scanner/ltp', { query: { c: ids.join(',') } })
      prices.value = r.prices
      at.value = r.at
    } catch { /* keep the last prices */ } finally { loading.value = false }
  }
  async function refresh() { await loadTrades(); await loadPrices() }

  if (import.meta.client) {
    onMounted(refresh)
    watch(() => route.fullPath, () => loadTrades().then(loadPrices))
    useIntervalFn(loadTrades, 60_000)
    useIntervalFn(() => { if (isMarketOpen() || !at.value) loadPrices() }, 15_000)
  }

  const positions = computed<LivePosition[]>(() => trades.value.map((t) => {
    const id = contractId(t)
    const p = id ? prices.value[id] : undefined
    const ltp = p?.ltp ?? null
    const qty = toNum(t.openQty)
    const avg = toNum(t.avgEntryPrice)
    const sign = t.direction === 'BUY' ? 1 : -1
    const open = ltp !== null && qty > 0 ? (ltp - avg) * qty * sign : null
    const sl = t.stopLoss ? toNum(t.stopLoss) : null
    const tg = t.target ? toNum(t.target) : null
    const atStop = sl !== null && qty > 0 ? (sl - avg) * qty * sign : null
    const atTarget = tg !== null && qty > 0 ? (tg - avg) * qty * sign : null
    const progress = ltp !== null && sl !== null && tg !== null && tg !== sl ? Math.min(1, Math.max(0, (ltp - sl) / (tg - sl))) : null
    const stopAt = sl === null || qty <= 0 ? null
      // candles only after the last edit: an older candle may be past a stop that was trailed later
      : stopFill(t.direction, sl, Math.max(Date.parse(t.openedAt), Date.parse(t.updatedAt)) / 1000, p?.m1 ?? [])
        ?? (ltp !== null && (sign > 0 ? ltp <= sl : ltp >= sl) ? { t: p?.t ?? at.value, price: sl } : null)
    const hit = stopAt ? 'STOP' : ltp !== null && tg !== null && (sign > 0 ? ltp >= tg : ltp <= tg) ? 'TARGET' : null
    return {
      trade: t, ltp, age: p?.t ? Math.max(0, Math.round(at.value - p.t)) : null,
      open: open === null ? null : Math.round(open), total: open === null ? null : Math.round(open + toNum(t.netPnl)),
      pct: ltp !== null && avg ? Math.round(((ltp - avg) / avg) * sign * 1000) / 10 : null,
      atStop: atStop === null ? null : Math.round(atStop), atTarget: atTarget === null ? null : Math.round(atTarget), progress, hit, stopAt,
    }
  }))

  async function closeAtStop(p: LivePosition) {
    const id = p.trade.id
    closing.add(id)
    try {
      const d = await call<TradeDetail>('trade.get', { query: { id }, hideSnackbar: true })
      if (d.status !== 'OPEN' || toNum(d.openQty) <= 0) return
      await call<TradeDetail>('trade.save', { body: withExit(d, p.stopAt!), message: `${d.symbol}: stop loss hit, exit logged at ${Math.round(p.stopAt!.price * 100) / 100}. Make sure Groww closed it too.` })
      await loadTrades()
    } catch { /* error toast shown by call; not retried, so it can't loop */ }
  }
  if (import.meta.client) {
    watch(positions, (list) => {
      if (!autoClose.value) return
      for (const p of list) if (p.stopAt && p.trade.status === 'OPEN' && !closing.has(p.trade.id)) closeAtStop(p)
    })
  }
  const totalOpen = computed(() => positions.value.reduce((a, p) => a + (p.total ?? 0), 0))
  const byId = computed(() => new Map(positions.value.map(p => [p.trade.id, p])))
  return { positions, totalOpen, byId, loading, refresh, at, autoClose }
})
