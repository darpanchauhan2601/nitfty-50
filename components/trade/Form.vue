<script setup lang="ts">
/**
 * Create/edit a NIFTY option trade.
 * - Create: contract + executions + charges are saved as ONE trade record (save-data {action:'save'}).
 * - Edit: same form, prefilled. Saving REPLACES the trade's executions and charges with what's on screen
 *   (existing rows keep their ids, removed rows are dropped, nothing is appended twice). Journal and screenshots are kept.
 * Charges are entered only once, at trade level (no per-fill fees), so net P&L can't double count.
 * The preview uses utils/finance.ts (weighted-average cost basis), the same code that derives saved trades.
 */
import type { ChargeKind, Direction, ExecutionSide, OptionType, Paged, SetupRef, StrategyRef, TradeDetail, TradeInput, TradingAccount } from '~/types/domain'
import { CHARGE_KINDS, EXIT_TYPES, type ExitType } from '~/types/domain'
import type { AppSettings } from '~/types/reports'
import type { TradeRecord } from '~/services/derive'
import { replayFills, riskReward, rMultiple, toNum, toScaled, type Fill } from '~/utils/finance'
import { contractLabel, EMA_ALIGNMENT_LABEL, emaAlignment, expiryLabel, monthEndExpiry, moneyness, spotPointsCaptured, strikeError, tradeBias, weeklyExpiry } from '~/utils/nifty'
import { CHART_TIMEFRAMES, CONFLUENCES, confluenceLabel, EMA_BIASES, ENTRY_TRIGGERS, MARKET_OPEN_TYPES, SETUP_GRADES, type ChartTimeframe, type EmaPosition, type EntryTrigger, type MarketOpenType, type PreMarketPlan, type SetupGrade } from '~/shared/records'
import type { DailyNote } from '~/types/planning'
import { useRepo } from '~/services/repo'
import { SCANNER_STRATEGY_NAME, TRADE_IMAGE_COLUMNS, TRADE_IMAGE_LABEL, type TradeImageColumn } from '~/shared/records'
import type { TradeAssist } from '~/server/utils/assist'
import { gradeFor } from '~/services/compute/tradeContext'
import { tradeSnapshotInput } from '~/utils/tradeSnapshotInput'
import { OPEN_LABEL } from '~/services/compute/levels'

export interface TradePrefill {
  expiry?: string; strike?: string; optionType?: OptionType; direction?: Direction
  entry?: string; stop?: string; target?: string; strategyId?: string; setupId?: string; watchlistItemId?: string; lotSize?: string; lots?: string
}

const props = defineProps<{ initial?: TradeDetail | null; prefill?: TradePrefill }>()
const emit = defineEmits<{ (e: 'saved', t: TradeDetail): void; (e: 'cancel'): void }>()

const { call } = useApi()
const ui = useUiStore()
const isEdit = computed(() => !!props.initial)

/* ---------- reference data ---------- */
const listOf = <T,>(r: Paged<T> | T[] | null | undefined): T[] => (Array.isArray(r) ? r : r?.items ?? [])
const [{ data: accounts }, { data: strategies }, { data: settings }] = await Promise.all([
  useAsyncData('tf-accounts', () => call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => []), { default: () => [] as TradingAccount[] }),
  useAsyncData('tf-strategies', () => call<Paged<StrategyRef> | StrategyRef[]>('strategy.list', { hideSnackbar: true }).then(listOf).catch(() => []), { default: () => [] as StrategyRef[] }),
  useAsyncData('tf-settings', () => call<AppSettings & { niftyLotSize?: string | null }>('settings.get', { hideSnackbar: true }).catch(() => null)),
])
const setups = ref<SetupRef[]>([])

/* ---------- form state ---------- */
const nowLocal = () => utcToIstLocal(new Date().toISOString())
let rowSeq = 0
interface ExecRow { key: number; id?: string; side: ExecutionSide; at: string; price: string; amount: string }
interface ChargeRow { key: number; id?: string; kind: ChargeKind; amount: string }

const init = props.initial
const pre = props.prefill ?? {}
const f = reactive({
  accountId: init?.accountId ?? '',
  direction: (init?.direction ?? pre.direction ?? 'BUY') as Direction,
  optionType: (init?.optionType ?? pre.optionType ?? 'CE') as OptionType,
  expiry: init?.expiry ?? pre.expiry ?? '',
  strike: init?.strike ?? pre.strike ?? '',
  lotSize: init?.lotSize ?? pre.lotSize ?? '',
  stopLoss: init?.stopLoss ?? pre.stop ?? '',
  target: init?.target ?? pre.target ?? '',
  // Advanced
  plannedRisk: '' as string,
  plannedReward: '' as string,
  currentMarketPrice: init?.currentMarketPrice ?? '',
  strategyId: init?.strategyId ?? pre.strategyId ?? '',
  setupId: init?.setupId ?? pre.setupId ?? '',
  cancelled: init?.status === 'CANCELLED',
  notes: init?.notes ?? '',
  tags: (init?.tags ?? []).join(', '),
  exitType: (init?.exitType ?? null) as ExitType | null,
  // Chart context & setup (all optional)
  spotAtEntry: init?.spotAtEntry ?? '', spotAtExit: init?.spotAtExit ?? '',
  ema200Position: (init?.ema200Position ?? null) as EmaPosition | null,
  chartTimeframe: (init?.chartTimeframe ?? null) as ChartTimeframe | null,
  confluences: [...(init?.confluences ?? [])] as string[],
  entryTrigger: (init?.entryTrigger ?? null) as EntryTrigger | null,
  marketOpenType: (init?.marketOpenType ?? null) as MarketOpenType | null,
  atPreMarkedLevel: (init?.atPreMarkedLevel ?? null) as boolean | null,
  setupGrade: (init?.setupGrade ?? null) as SetupGrade | null,
  mfePrice: init?.mfePrice ?? '', maePrice: init?.maePrice ?? '',
})
/** Quantity is entered in lots (× lot size) or raw units. */
const qtyMode = ref<'LOTS' | 'UNITS'>('LOTS')

// Stored overrides: only when the saved record had an explicit value (derived values aren't overrides).
onMounted(async () => {
  if (!init) return
  const rec = await useRepo().get<TradeRecord>('trade', init.id).catch(() => null)
  if (rec?.plannedRisk) f.plannedRisk = rec.plannedRisk
  if (rec?.plannedReward) f.plannedReward = rec.plannedReward
})

const execs = ref<ExecRow[]>(init
  ? [...init.executions].sort((a, b) => a.executedAt.localeCompare(b.executedAt)).map((e) => {
      const lot = toNum(init.lotSize)
      const lots = e.lots ?? (lot > 0 ? String(toNum(e.quantity) / lot) : '')
      return { key: ++rowSeq, id: e.id, side: e.side, at: utcToIstLocal(e.executedAt), price: e.price, amount: lots || e.quantity }
    })
  : [{ key: ++rowSeq, side: 'ENTRY', at: nowLocal(), price: pre.entry ?? '', amount: pre.lots && Number(pre.lots) > 0 ? String(Number(pre.lots)) : '1' }])
const charges = ref<ChargeRow[]>(
  init?.chargesBreakdown?.length
    ? init.chargesBreakdown.map(c => ({ key: ++rowSeq, id: c.id, kind: c.kind, amount: c.amount }))
    : [{ key: ++rowSeq, kind: 'BROKERAGE', amount: '' }],
)
// Existing trades whose lots don't divide evenly (e.g. imported as units) open in units mode.
if (init && init.executions.some(e => !e.lots)) {
  qtyMode.value = 'UNITS'
  execs.value.forEach((r, i) => { r.amount = [...init.executions].sort((a, b) => a.executedAt.localeCompare(b.executedAt))[i]!.quantity })
}

// Defaults once reference data loads: account, and lot size (Settings → your most recent trade). Never hardcoded.
watchEffect(() => {
  if (!f.accountId && accounts.value.length) f.accountId = (accounts.value.find(a => a.isDefault) ?? accounts.value[0])!.id
})
onMounted(async () => {
  if (f.lotSize) return
  const fromSettings = settings.value?.niftyLotSize
  // a default, not your input: the listed contract's lot size (from market data) may replace it
  if (fromSettings && toNum(fromSettings) > 0) { if (!f.lotSize) { f.lotSize = String(fromSettings); autoVals.lotSize = f.lotSize } return }
  const recent = (await useRepo().all<TradeRecord>('trade').catch(() => [])).filter(t => t.lotSize).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0]
  if (recent?.lotSize && !f.lotSize) { f.lotSize = recent.lotSize; autoVals.lotSize = f.lotSize }
})
/** New trades start with the entry trigger of your most recent trade (most trades use the same one). Tap to change. */
const triggerFromLast = ref(false)
onMounted(async () => {
  if (init || f.entryTrigger) return
  const last = (await useRepo().all<TradeRecord>('trade').catch(() => [])).filter(t => t.entryTrigger && ENTRY_TRIGGERS.some(e => e.v === t.entryTrigger))
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0]
  if (last && !f.entryTrigger) { f.entryTrigger = last.entryTrigger as EntryTrigger; triggerFromLast.value = true }
})
watch(() => f.strategyId, async (sid, old) => {
  if (old !== undefined && sid !== old) f.setupId = ''
  if (!sid) { setups.value = []; return }
  try { setups.value = listOf(await call<Paged<SetupRef> | SetupRef[]>('setup.list', { query: { strategyId: sid }, hideSnackbar: true })) } catch { setups.value = [] }
}, { immediate: true })

/* ---------- rows ---------- */
const lot = computed(() => toNum(f.lotSize))
function rowQty(r: ExecRow): number { return qtyMode.value === 'LOTS' ? toNum(r.amount) * lot.value : toNum(r.amount) }
function setQtyMode(m: 'LOTS' | 'UNITS') {
  if (m === qtyMode.value) return
  // Convert what's typed so the quantity doesn't silently change.
  for (const r of execs.value) {
    if (!r.amount) continue
    r.amount = m === 'UNITS' ? String(toNum(r.amount) * lot.value) : lot.value > 0 ? String(toNum(r.amount) / lot.value) : r.amount
  }
  qtyMode.value = m
}
function addExec(side: ExecutionSide) {
  const last = execs.value[execs.value.length - 1]
  const open = preview.value.openQty
  const amount = side === 'EXIT' && open > 0 ? String(qtyMode.value === 'LOTS' && lot.value ? open / lot.value : open) : (last?.amount ?? '')
  execs.value.push({ key: ++rowSeq, side, at: last?.at ?? nowLocal(), price: '', amount })
}
const removeExec = (k: number) => { execs.value = execs.value.filter(r => r.key !== k) }
const addCharge = () => {
  const used = new Set(charges.value.map(c => c.kind))
  charges.value.push({ key: ++rowSeq, kind: CHARGE_KINDS.find(c => !used.has(c.v))?.v ?? 'OTHER', amount: '' })
}
const removeCharge = (k: number) => { charges.value = charges.value.filter(r => r.key !== k) }

/** Fill charges from the Settings template (flat ₹ or % of turnover). */
const template = computed(() => settings.value?.chargeTemplate ?? [])
function applyTemplate() {
  const turnover = sortedFills.value.reduce((s, x) => s + toNum(x.price) * toNum(x.quantity), 0)
  charges.value = template.value.map(t => ({
    key: ++rowSeq,
    kind: (CHARGE_KINDS.some(k => k.v === t.kind) ? t.kind : 'OTHER') as ChargeKind,
    amount: (t.mode === 'PCT_TURNOVER' ? (turnover * toNum(t.value)) / 100 : toNum(t.value)).toFixed(2),
  }))
  ui.toast('Charges filled from your template. Check them against the contract note.', 'info')
}

/* ---------- preview (weighted-average cost) ---------- */
const sortedFills = computed<Fill[]>(() => [...execs.value]
  .filter(r => r.at && toNum(r.price) > 0 && rowQty(r) > 0)
  .sort((a, b) => a.at.localeCompare(b.at))
  .map(r => ({ side: r.side, price: r.price, quantity: rowQty(r) })))
const chargesTotal = computed(() => charges.value.reduce((s, c) => s + toNum(c.amount), 0))
const preview = computed(() => {
  const s = replayFills(f.direction, sortedFills.value)
  const net = s.realizedGross - chargesTotal.value
  const entry = s.avgEntryPrice || toNum(pre.entry)
  const sl = toNum(f.stopLoss), tg = toNum(f.target)
  const autoRisk = sl && entry && s.totalEntryQty ? Math.abs(entry - sl) * s.totalEntryQty : null
  const autoReward = tg && entry && s.totalEntryQty ? Math.abs(tg - entry) * s.totalEntryQty : null
  const risk = toNum(f.plannedRisk) || autoRisk
  const reward = toNum(f.plannedReward) || autoReward
  const ltp = toNum(f.currentMarketPrice)
  const unrealized = s.openQty > 0 && ltp > 0 ? (f.direction === 'BUY' ? ltp - s.avgEntryPrice : s.avgEntryPrice - ltp) * s.openQty : null
  return {
    ...s, totalCharges: chargesTotal.value, net, risk, reward, unrealized,
    rr: sl && tg && entry ? riskReward(f.direction, entry, sl, tg) : null,
    r: s.openQty === 0 && s.totalExitQty > 0 ? rMultiple(net, risk) : null,
    status: f.cancelled ? 'CANCELLED' : s.totalEntryQty > 0 && s.openQty === 0 ? 'CLOSED' : 'OPEN',
  }
})
/* ---------- expiry: auto for intraday ---------- */
// New trades default to the nearest weekly expiry on/after the first entry's IST date, and follow the entry date
// until you pick an expiry yourself. Edits keep the saved expiry.
const expiryTouched = ref(!!init || !!pre.expiry)
const entryDay = computed(() => [...execs.value].map(r => r.at).filter(Boolean).sort()[0]?.slice(0, 10) || nowLocal().slice(0, 10))
watch(entryDay, (d) => { if (!expiryTouched.value) f.expiry = weeklyExpiry(d) ?? f.expiry }, { immediate: true })
const expiryChoices = computed(() => {
  const d = entryDay.value
  const out: { l: string; v: string }[] = []
  for (const [l, v] of [['This week', weeklyExpiry(d)], ['Next week', weeklyExpiry(d, 1)], ['Month end', monthEndExpiry(d)]] as const) {
    if (!v) continue
    const same = out.find(o => o.v === v)
    if (same) same.l += ' · monthly'; else out.push({ l, v })
  }
  return out
})
function pickExpiry(v: string) { f.expiry = v; expiryTouched.value = true }
const dte = computed(() => (f.expiry && /^\d{4}-\d{2}-\d{2}$/.test(f.expiry) ? Math.round((Date.parse(`${f.expiry}T00:00:00Z`) - Date.parse(`${entryDay.value}T00:00:00Z`)) / 86_400_000) : null))

const label = computed(() => contractLabel({ expiry: f.expiry || null, strike: f.strike || null, optionType: f.optionType }))

/* ---------- validation ---------- */
const errors = ref<Record<string, string>>({})
const warnings = computed(() => {
  const w: string[] = []
  const sl = toNum(f.stopLoss), avg = preview.value.avgEntryPrice
  if (sl && avg) {
    if (f.direction === 'BUY' && sl >= avg) w.push('Stop loss is at or above your average entry for a BUY position.')
    if (f.direction === 'SELL' && sl <= avg) w.push('Stop loss is at or below your average entry for a SELL position.')
  }
  if (!f.stopLoss && !f.cancelled) w.push('No stop loss: risk and R-multiple can’t be calculated.')
  const first = [...execs.value].sort((a, b) => a.at.localeCompare(b.at))[0]
  if (f.expiry && first?.at && first.at.slice(0, 10) > f.expiry) w.push('Entry is after the expiry date. Check the expiry.')
  return w
})
const isNum = (v: string, { allowZero = false } = {}) => { const s = toScaled(v); return s !== null && (allowZero ? s >= 0n : s > 0n) }

function validate(): boolean {
  const e: Record<string, string> = {}
  if (!f.accountId && accounts.value.length) e.accountId = 'Choose an account'
  if (!f.expiry) e.expiry = 'Pick the expiry date'
  const se = strikeError(f.strike); if (se) e.strike = se
  if (!isNum(String(f.lotSize))) e.lotSize = 'Enter the lot size for this contract'
  for (const k of ['spotAtEntry', 'spotAtExit', 'mfePrice', 'maePrice'] as const) if (f[k] && !isNum(String(f[k]))) e[k] = 'Must be a positive number'
  for (const k of ['stopLoss', 'target', 'currentMarketPrice'] as const) if (f[k] && !isNum(String(f[k]))) e[k] = 'Must be a positive number'
  for (const k of ['plannedRisk', 'plannedReward'] as const) if (f[k] && !isNum(String(f[k]), { allowZero: true })) e[k] = 'Must be ≥ 0'
  if (!execs.value.some(r => r.side === 'ENTRY')) e.executions = 'Add at least one entry'
  for (const r of execs.value) {
    if (!r.at) e[`exec.${r.key}.at`] = 'Pick the date and time'
    if (!isNum(r.price)) e[`exec.${r.key}.price`] = 'Enter a price above 0'
    if (!isNum(r.amount)) e[`exec.${r.key}.qty`] = qtyMode.value === 'LOTS' ? 'Enter lots above 0' : 'Enter a quantity above 0'
    else if (qtyMode.value === 'UNITS' && lot.value > 0 && toNum(r.amount) % lot.value !== 0) e[`exec.${r.key}.qty`] = `Units must be a multiple of the lot size (${lot.value})`
  }
  const ordered = [...execs.value].sort((a, b) => a.at.localeCompare(b.at))
  if (ordered[0] && ordered[0].side !== 'ENTRY') e.executions = 'The first execution (by time) must be an entry'
  else if (replayFills(f.direction, sortedFills.value).overExit) e.executions = 'Exits are larger than the quantity open at that time'
  for (const c of charges.value) if (c.amount && !isNum(c.amount, { allowZero: true })) e[`charge.${c.key}`] = 'Charge can’t be negative'
  errors.value = e
  return Object.keys(e).length === 0
}
const attempted = ref(false)
watch([() => ({ ...f }), execs, charges, qtyMode], () => { if (attempted.value) validate() }, { deep: true })

/* ---------- chart screenshots (start_trade_image / end_trade_image columns) ---------- */
// Loaded once on edit; only slots you change are sent, so an untouched image is never re-uploaded or wiped.
const images = reactive<Record<TradeImageColumn, string | null>>({ start_trade_image: null, end_trade_image: null })
const imagesChanged = reactive<Record<TradeImageColumn, boolean>>({ start_trade_image: false, end_trade_image: false })
const imagesLoading = ref(isEdit.value)
if (isEdit.value) {
  call<Record<TradeImageColumn, string | null>>('trade.images', { query: { id: props.initial!.id }, hideSnackbar: true })
    .then((r) => { for (const k of TRADE_IMAGE_COLUMNS) if (!imagesChanged[k]) images[k] = r?.[k] ?? null })
    .catch(() => undefined).finally(() => { imagesLoading.value = false })
}
function setImage(k: TradeImageColumn, v: string | null) { images[k] = v; imagesChanged[k] = true }
const changedImages = () => Object.fromEntries(TRADE_IMAGE_COLUMNS.filter(k => imagesChanged[k]).map(k => [k, images[k]]))

/* ---------- save ---------- */
const saving = ref(false)
const dec = (v: unknown) => { const s = String(v ?? '').trim(); return s === '' ? null : s }

function payload(): TradeInput {
  return {
    ...(isEdit.value ? { id: props.initial!.id } : {}),
    accountId: f.accountId,
    expiry: f.expiry, strike: String(f.strike).trim(), optionType: f.optionType,
    direction: f.direction,
    lotSize: String(f.lotSize).trim(),
    stopLoss: dec(f.stopLoss), target: dec(f.target),
    plannedRisk: dec(f.plannedRisk), plannedReward: dec(f.plannedReward),
    currentMarketPrice: dec(f.currentMarketPrice),
    strategyId: f.strategyId || null, setupId: f.setupId || null,
    status: f.cancelled ? 'CANCELLED' : null,
    notes: dec(f.notes),
    tags: f.tags.split(',').map(t => t.trim()).filter(Boolean),
    exitType: execs.value.some(r => r.side === 'EXIT') ? f.exitType : null,
    spotAtEntry: dec(f.spotAtEntry), spotAtExit: dec(f.spotAtExit),
    ema200Position: f.ema200Position, chartTimeframe: f.chartTimeframe,
    confluences: f.confluences, entryTrigger: f.entryTrigger, marketOpenType: f.marketOpenType,
    atPreMarkedLevel: f.atPreMarkedLevel, setupGrade: f.setupGrade,
    mfePrice: dec(f.mfePrice), maePrice: dec(f.maePrice),
    charges: charges.value.filter(c => toNum(c.amount) > 0).map(c => ({ ...(c.id ? { id: c.id } : {}), kind: c.kind, amount: String(c.amount).trim() })),
    executions: execs.value.map(r => ({
      ...(r.id ? { id: r.id } : {}),
      side: r.side,
      executedAt: istLocalToUtc(r.at),
      price: r.price.trim(),
      quantity: String(rowQty(r)),
      lots: lot.value > 0 ? String(rowQty(r) / lot.value) : null,
      fees: '0',
    })),
    watchlistItemId: pre.watchlistItemId ?? null,
    ...changedImages(),
  }
}

async function submit() {
  attempted.value = true
  if (!validate()) { ui.toast('Fix the highlighted fields', 'warning'); return }
  saving.value = true
  try {
    // First trade ever and no account yet: create a default one instead of blocking the entry.
    if (!f.accountId && !accounts.value.length) {
      const acc = await call<TradingAccount>('account.save', { body: { name: 'Main', openingBalance: '0', isDefault: true } })
      accounts.value = [acc]; f.accountId = acc.id
    }
    const saved = await call<TradeDetail>('trade.save', { body: payload(), save: true })
    emit('saved', saved)
  } catch (err: any) {
    const fields = (err?.data?.data ?? err?.data)?.error?.fields
    if (fields && typeof fields === 'object') errors.value = { ...errors.value, ...fields }
  } finally {
    saving.value = false
  }
}
const err = (k: string) => errors.value[k]
const rowErrors = (key: number) => (['at', 'price', 'qty'] as const).map(k => err(`exec.${key}.${k}`)).filter((m): m is string => !!m)
/* ---------- chart context & setup ---------- */
const ctx = computed(() => {
  const bias = tradeBias(f.direction, f.optionType)
  const m = moneyness(f.optionType, String(f.strike || ''), String(f.spotAtEntry || ''))
  return {
    bias, moneyness: m,
    ema: emaAlignment(bias, f.ema200Position),
    spotPts: spotPointsCaptured(bias, String(f.spotAtEntry || ''), String(f.spotAtExit || '')),
  }
})
const toggleIn = (list: string[], v: string) => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); else list.push(v) }
const customTag = ref('')
function addCustomTag() {
  const t = customTag.value.trim().slice(0, 40)
  if (t && !f.confluences.includes(t)) f.confluences.push(t)
  customTag.value = ''
}
const customTags = computed(() => f.confluences.filter(c => !CONFLUENCES.some(x => x.v === c)))
const showExcursion = ref(!!(init?.mfePrice || init?.maePrice))

/* ---------- pre-market plan for the entry day ---------- */
const plan = ref<PreMarketPlan | null>(null)
const planOpen = ref(false)
const openTouched = ref(!!init?.marketOpenType)
watch(entryDay, async (d) => {
  try {
    const n = await call<DailyNote | null>('dailynote.get', { query: { date: d }, hideSnackbar: true })
    plan.value = n?.preMarket ?? null
  } catch { plan.value = null }
  // New trades: take Gap up / Gap down / Flat from that day's plan (editable).
  if (!isEdit.value && !openTouched.value) f.marketOpenType = plan.value?.marketOpenType ?? null
}, { immediate: true })
const planLevels = computed(() => {
  const p = plan.value
  if (!p) return []
  return [
    ['PDC', p.pdc], ['PDH', p.pdh], ['PDL', p.pdl],
    ...(p.supports ?? []).map((v, i) => [`S${i + 1}`, v]), ...(p.resistances ?? []).map((v, i) => [`R${i + 1}`, v]),
    ['VIX', p.indiaVix],
  ].filter((x): x is [string, string] => !!x[1])
})
const biasLabel = (b?: string | null) => EMA_BIASES.find(x => x.v === b)?.l ?? null

const showAdvanced = ref(!!(init && (init.currentMarketPrice || init.strategyId || init.status === 'CANCELLED')))

/* ---------- auto-fill from market data (Upstox NSE candles → /api/scanner/assist) ---------- */
// New trades fill themselves from the entry/exit times; an edit fills only on request. Only empty fields, or
// fields this filled before, are touched: anything you type stays.
const autoFill = useLocalStorage('tj-autofill', true)
const assist = shallowRef<TradeAssist | null>(null)
const assistErr = ref('')
const assistBusy = ref(false)
const autoVals = reactive<Record<string, unknown>>({})
const sameVal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)
const mayFill = (key: string, cur: unknown) => empty(cur) || (key in autoVals && sameVal(autoVals[key], cur))
const filledKeys = computed(() => Object.keys(autoVals).filter(k => autoVals[k] !== undefined))
function put<K extends keyof typeof f>(key: K, v: (typeof f)[K] | null | undefined) {
  if (v === null || v === undefined || v === '' || !mayFill(key, f[key])) return
  f[key] = v as (typeof f)[K]
  autoVals[key] = JSON.parse(JSON.stringify(v))
}
const byTime = computed(() => [...execs.value].filter(r => r.at).sort((a, b) => a.at.localeCompare(b.at)))
const firstEntry = computed(() => byTime.value.find(r => r.side === 'ENTRY') ?? null)
const lastExit = computed(() => byTime.value.filter(r => r.side === 'EXIT').at(-1) ?? null)
const assistQuery = computed(() => {
  if (!firstEntry.value?.at) return null
  return {
    at: istLocalToUtc(firstEntry.value.at),
    exitAt: lastExit.value?.at ? istLocalToUtc(lastExit.value.at) : undefined,
    direction: f.direction, optionType: f.optionType,
    strike: /^\d+$/.test(String(f.strike)) ? String(f.strike) : undefined,
    expiry: /^\d{4}-\d{2}-\d{2}$/.test(f.expiry) && expiryTouched.value ? f.expiry : undefined,
    entry: localStorage.getItem('tj-scan-entry') === 'CLOSE' ? 'CLOSE' : 'TOUCH',
    minRR: localStorage.getItem('tj-scan-minrr') ?? undefined,
  }
})
const snapshot = useTradeSnapshot()
/** Setup to pick once the scanner strategy's setups have loaded. */
const wantSetup = ref<{ side: 'LONG' | 'SHORT'; close: boolean } | null>(null)
watch([setups, wantSetup], ([list, want]) => {
  if (!want || !list.length || !mayFill('setupId', f.setupId)) return
  const hit = list.find(x => (want.side === 'LONG' ? /ce|support/i : /pe|resistance/i).test(x.name) && (want.close ? /close/i : /touch/i).test(x.name))
  if (hit) put('setupId', hit.id)
})
const TRIGGER_FROM: Record<string, EntryTrigger> = { LEVEL_TOUCH: 'LEVEL_TOUCH', REJECTION_WICK: 'REJECTION_WICK' }

async function runAssist(manual = false) {
  const q = assistQuery.value
  if (!q) return
  assistBusy.value = true; assistErr.value = ''
  try {
    const a = await $fetch<TradeAssist>('/api/scanner/assist', { query: q })
    assist.value = a
    applyAssist(a)
    if (manual) ui.toast(`Filled ${filledKeys.value.length} fields from market data`, 'success')
  } catch (e: any) {
    assist.value = null
    assistErr.value = e?.data?.statusMessage ?? e?.statusMessage ?? e?.message ?? 'Could not load market data'
  } finally { assistBusy.value = false }
}

function applyAssist(a: TradeAssist) {
  // contract
  if (a.contract) {
    put('strike', String(a.contract.strike))
    if (!expiryTouched.value) f.expiry = a.contract.expiry
    put('lotSize', String(a.contract.lotSize))
  } else if (!expiryTouched.value && a.expiries[0]) f.expiry = a.expiries[0]
  // premiums on the first entry and the last exit rows
  const o = a.option
  const rowFill = (row: ExecRow | null, key: string, v: number | null | undefined) => {
    if (!row || v === null || v === undefined || !mayFill(key, row.price)) return
    row.price = v.toFixed(2); autoVals[key] = row.price
  }
  rowFill(firstEntry.value, `exec.${firstEntry.value?.key}.price`, o?.atEntry)
  rowFill(lastExit.value, `exec.${lastExit.value?.key}.price`, o?.atExit)
  // spot and chart context
  put('spotAtEntry', a.spot.atEntry.toFixed(2))
  if (a.spot.atExit !== null) put('spotAtExit', a.spot.atExit.toFixed(2))
  if (a.open && !openTouched.value) { f.marketOpenType = a.open.openType; autoVals.marketOpenType = a.open.openType }
  if (a.confluences.length) put('confluences', [...a.confluences])
  if (a.trigger && (f.entryTrigger === null || triggerFromLast.value || mayFill('entryTrigger', f.entryTrigger))) {
    f.entryTrigger = TRIGGER_FROM[a.trigger]!; autoVals.entryTrigger = f.entryTrigger; triggerFromLast.value = false
  }
  const pre = preMarkedFor(a)
  if (pre !== null) put('atPreMarkedLevel', pre)
  put('setupGrade', gradeFor(a.grade.score + (pre ? 1 : 0)))
  put('chartTimeframe', '5m')
  if (a.ema200) put('ema200Position', a.ema200.position)
  if (o?.stop) put('stopLoss', o.stop.toFixed(2))
  if (o?.target) put('target', o.target.toFixed(2))
  if (lastExit.value && o?.best !== null && o?.best !== undefined) {
    put('mfePrice', o.best.toFixed(2)); put('maePrice', (o.worst ?? o.best).toFixed(2))
    if (autoVals.mfePrice) showExcursion.value = true
  }
  // trades at a scanner zone go under the scanner strategy (Strategies → Add to my strategies), setup by side + trigger
  if (a.level?.atLevel && mayFill('strategyId', f.strategyId)) {
    const s = strategies.value.find(x => x.name === SCANNER_STRATEGY_NAME) ?? strategies.value.find(x => /s\/r|scanner|trendline/i.test(x.name))
    if (s) { put('strategyId', s.id); wantSetup.value = { side: a.side, close: a.trigger === 'REJECTION_WICK' } }
  }
  // chart snapshots
  for (const k of TRADE_IMAGE_COLUMNS) {
    const exit = k === 'end_trade_image'
    if (exit && !a.chart.exitBars) continue
    if (images[k] && autoVals[k] !== images[k]) continue // yours, keep it
    const url = snapshot.render(snapInput(a, exit))
    if (url) { setImage(k, url); autoVals[k] = url }
  }
}

/** Was the trade's zone in that day's pre-market plan? null when there is no plan. */
function preMarkedFor(a: TradeAssist): boolean | null {
  const p = plan.value
  if (!p || !a.level) return null
  const nums = [p.pdh, p.pdl, p.pdc, ...(p.supports ?? []), ...(p.resistances ?? [])].map(v => toNum(v)).filter(v => v > 0)
  if (!nums.length) return null
  return nums.some(v => v >= a.level!.zone.low - 10 && v <= a.level!.zone.high + 10)
}

const snapInput = (a: TradeAssist, exit: boolean) => tradeSnapshotInput(a, exit, { direction: f.direction, name: a.contract?.symbol ?? `NIFTY ${f.strike} ${f.optionType}`, grade: f.setupGrade })

let assistTimer: ReturnType<typeof setTimeout> | undefined
watch(() => JSON.stringify(assistQuery.value), () => {
  if (isEdit.value || !autoFill.value || !assistQuery.value) return
  clearTimeout(assistTimer)
  assistTimer = setTimeout(() => runAssist(), 700)
}, { immediate: true })
</script>

<template>
  <form class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]" novalidate @submit.prevent="submit">
    <div class="min-w-0 space-y-5">
      <!-- Pre-market plan for the entry day -->
      <section v-if="plan" class="card overflow-hidden border-brand/30" aria-label="Pre-market plan for this day">
        <button type="button" class="flex w-full min-h-[44px] items-center justify-between gap-3 px-5 py-2.5 text-left" :aria-expanded="planOpen" @click="planOpen = !planOpen">
          <span class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <span class="font-semibold">Pre-market plan · {{ date(entryDay) }}</span>
            <span v-for="[k, v] in planLevels.slice(0, planOpen ? 99 : 5)" :key="k" class="num text-muted"><span class="text-xs">{{ k }}</span> <span class="text-ink">{{ v }}</span></span>
            <span v-if="biasLabel(plan.ema200Bias)" class="rounded-md bg-raised px-1.5 py-0.5 text-xs">200 EMA {{ biasLabel(plan.ema200Bias) }}</span>
          </span>
          <UiIcon name="chevronDown" :size="15" class="shrink-0 text-muted" :class="planOpen ? 'rotate-180' : ''" />
        </button>
        <div v-if="planOpen && (plan.noTradeZones || plan.planNotes)" class="space-y-1 border-t border-line px-5 py-3 text-[13px]">
          <p v-if="plan.noTradeZones"><span class="label mr-2">No-trade zones</span>{{ plan.noTradeZones }}</p>
          <p v-if="plan.planNotes" class="whitespace-pre-line text-muted">{{ plan.planNotes }}</p>
        </div>
      </section>

      <!-- Auto-fill from market data -->
      <section class="card overflow-hidden" aria-labelledby="sec-auto">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-gradient-to-r from-brand/10 to-transparent px-5 py-3">
          <div>
            <h2 id="sec-auto" class="flex items-center gap-2 font-semibold"><UiIcon name="sparkles" :size="16" class="text-brand" /> From the market</h2>
            <p class="text-xs text-muted">Set the entry time (and exit): premium, spot, level, tags, grade, SL/target and both chart images fill in from NSE candles. Your own entries are never overwritten.</p>
          </div>
          <div class="flex items-center gap-2">
            <label v-if="!isEdit" class="flex items-center gap-1.5 text-xs text-muted"><input v-model="autoFill" type="checkbox" class="h-4 w-4 accent-[rgb(var(--brand))]"> Auto</label>
            <button type="button" class="btn-outline px-3 py-1.5 text-[13px]" :disabled="assistBusy || !assistQuery" @click="runAssist(true)">
              <UiIcon name="refresh" :size="14" :class="assistBusy ? 'animate-spin' : ''" /> {{ isEdit ? 'Fill from market data' : 'Refill' }}
            </button>
          </div>
        </div>
        <div class="px-5 py-3 text-[13px]">
          <p v-if="assistErr" class="text-warn">{{ assistErr }}</p>
          <p v-else-if="!assist && assistBusy" class="text-muted">Reading NSE candles…</p>
          <p v-else-if="!assist" class="text-muted">{{ isEdit ? 'Click “Fill from market data” to fill empty fields and add missing chart images.' : 'Waiting for an entry time during market hours.' }}</p>
          <template v-else>
            <TradeMarketSummary :assist="assist" :grade="f.setupGrade" :fallback-name="`NIFTY ${f.strike} ${f.optionType}`" />
            <p v-if="filledKeys.length" class="mt-2 text-[11px] text-muted">Filled: {{ filledKeys.map(k => k.startsWith('exec.') ? 'price' : k.replace(/_trade_image$/, ' chart').replace(/([A-Z])/g, ' $1').toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(', ') }}. Premiums are the 1-minute close at that time: correct them to your actual fill from Groww's order history.</p>
          </template>
        </div>
      </section>

      <!-- Contract -->
      <section class="card p-5" aria-labelledby="sec-contract">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="sec-contract" class="font-semibold">NIFTY option</h2>
          <span class="num rounded-md bg-raised px-2.5 py-1 text-[13px]">{{ label }}</span>
        </div>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <span id="lbl-pos" class="label">Position</span>
            <div class="mt-1.5 grid grid-cols-2 rounded-lg border border-line bg-raised p-0.5" role="radiogroup" aria-labelledby="lbl-pos">
              <button v-for="d in (['BUY', 'SELL'] as const)" :key="d" type="button" role="radio" :aria-checked="f.direction === d"
                      class="rounded-md py-1.5 text-[13px] font-semibold transition" :class="f.direction === d ? (d === 'BUY' ? 'bg-gain text-slate-950' : 'bg-loss text-white') : 'text-muted hover:text-ink'"
                      @click="f.direction = d">{{ d }}</button>
            </div>
          </div>
          <div>
            <span id="lbl-opt" class="label">Option type</span>
            <div class="mt-1.5 grid grid-cols-2 rounded-lg border border-line bg-raised p-0.5" role="radiogroup" aria-labelledby="lbl-opt">
              <button v-for="o in (['CE', 'PE'] as const)" :key="o" type="button" role="radio" :aria-checked="f.optionType === o"
                      class="rounded-md py-1.5 text-[13px] font-semibold transition" :class="f.optionType === o ? 'bg-brand text-white dark:text-slate-950' : 'text-muted hover:text-ink'"
                      @click="f.optionType = o">{{ o }}</button>
            </div>
          </div>
          <label class="block">
            <span class="label">Strike *</span>
            <input v-model="f.strike" inputmode="numeric" step="50" placeholder="24500" class="field num mt-1.5" :class="err('strike') ? 'border-loss' : ''" :aria-invalid="!!err('strike')">
            <span v-if="err('strike')" class="mt-1 block text-xs text-loss">{{ err('strike') }}</span>
          </label>
          <label class="block">
            <span class="label">Lot size *</span>
            <input v-model="f.lotSize" inputmode="numeric" placeholder="units per lot" class="field num mt-1.5" :class="err('lotSize') ? 'border-loss' : ''" :aria-invalid="!!err('lotSize')">
            <span v-if="err('lotSize')" class="mt-1 block text-xs text-loss">{{ err('lotSize') }}</span>
            <span v-else class="mt-1 block text-xs text-muted">Default is set in Settings</span>
          </label>
          <div class="sm:col-span-2 lg:col-span-4">
            <span id="lbl-exp" class="label">Expiry</span>
            <div class="mt-1.5 flex flex-wrap items-center gap-2">
              <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="lbl-exp">
                <button v-for="c in expiryChoices" :key="c.v" type="button" role="radio" :aria-checked="f.expiry === c.v"
                        class="min-h-[36px] rounded-full border px-3 text-[13px] transition" :class="f.expiry === c.v ? 'border-brand bg-brand/15 text-ink' : 'border-line text-muted hover:text-ink'"
                        @click="pickExpiry(c.v)">{{ c.l }} <span class="num text-xs opacity-75">{{ expiryLabel(c.v) }}</span></button>
              </div>
              <label class="flex items-center gap-2">
                <span class="sr-only">Expiry *</span>
                <input v-model="f.expiry" type="date" class="field num w-auto py-1.5" :class="err('expiry') ? 'border-loss' : ''" :aria-invalid="!!err('expiry')" aria-label="Expiry *" @input="expiryTouched = true">
              </label>
              <span v-if="dte !== null && !err('expiry')" class="num text-xs" :class="dte === 0 ? 'text-warn' : 'text-muted'">{{ dte === 0 ? 'Expiry day (0 DTE)' : dte > 0 ? `${dte} days to expiry` : '' }}</span>
            </div>
            <span v-if="err('expiry')" class="mt-1 block text-xs text-loss">{{ err('expiry') }}</span>
            <span v-else-if="!isEdit && !expiryTouched" class="mt-1 block text-xs text-muted">Set automatically to the nearest weekly expiry for your entry date. If expiry moved for a holiday, pick the date.</span>
          </div>
          <label v-if="accounts.length > 1" class="block">
            <span class="label">Account *</span>
            <select v-model="f.accountId" class="field mt-1.5" :class="err('accountId') ? 'border-loss' : ''">
              <option value="" disabled>Choose…</option>
              <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
            <span v-if="err('accountId')" class="mt-1 block text-xs text-loss">{{ err('accountId') }}</span>
          </label>
        </div>
      </section>

      <!-- Executions -->
      <section class="card p-5" aria-labelledby="sec-exec">
        <div class="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="sec-exec" class="font-semibold">Entries &amp; exits</h2>
            <p class="text-xs text-muted">Add more entries to average, more exits for partial booking. Times are IST.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex rounded-lg border border-line bg-raised p-0.5 text-xs" role="radiogroup" aria-label="Quantity unit">
              <button v-for="m in (['LOTS', 'UNITS'] as const)" :key="m" type="button" role="radio" :aria-checked="qtyMode === m"
                      class="rounded-md px-2.5 py-1 font-medium" :class="qtyMode === m ? 'bg-surface text-ink shadow-sm' : 'text-muted'" @click="setQtyMode(m)">{{ m === 'LOTS' ? 'Lots' : 'Units' }}</button>
            </div>
            <button type="button" class="btn-outline py-1.5 text-xs" @click="addExec('ENTRY')"><UiIcon name="plus" :size="14" /> Entry</button>
            <button type="button" class="btn-outline py-1.5 text-xs" @click="addExec('EXIT')"><UiIcon name="plus" :size="14" /> Exit</button>
          </div>
        </div>
        <p v-if="isEdit" class="mb-3 rounded-lg border border-line bg-raised/50 px-4 py-2.5 text-xs text-muted">
          Saving replaces this trade’s entries and exits with the rows below. Remove a row to delete that fill.
        </p>

        <div class="space-y-2">
          <div v-for="(r, i) in execs" :key="r.key">
            <div class="grid grid-cols-[96px_minmax(0,1fr)] gap-2 sm:grid-cols-[96px_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_40px]">
              <select v-model="r.side" class="field py-1.5 font-semibold" :class="r.side === 'ENTRY' ? 'text-gain' : 'text-loss'" :aria-label="`Execution ${i + 1} side`">
                <option value="ENTRY">Entry</option><option value="EXIT">Exit</option>
              </select>
              <input v-model="r.at" type="datetime-local" class="field num py-1.5" :class="err(`exec.${r.key}.at`) ? 'border-loss' : ''" :aria-label="`Execution ${i + 1} date and time (IST)`" :aria-invalid="!!err(`exec.${r.key}.at`)">
              <div class="relative">
                <input v-model="r.price" inputmode="decimal" placeholder="Premium ₹" class="field num py-1.5 text-right" :class="err(`exec.${r.key}.price`) ? 'border-loss' : ''" :aria-label="`Execution ${i + 1} price`" :aria-invalid="!!err(`exec.${r.key}.price`)">
              </div>
              <div class="relative">
                <input v-model="r.amount" inputmode="numeric" :placeholder="qtyMode === 'LOTS' ? 'Lots' : 'Units'" class="field num py-1.5 pr-12 text-right" :class="err(`exec.${r.key}.qty`) ? 'border-loss' : ''" :aria-label="`Execution ${i + 1} ${qtyMode === 'LOTS' ? 'lots' : 'quantity'}`" :aria-invalid="!!err(`exec.${r.key}.qty`)">
                <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">{{ qtyMode === 'LOTS' ? 'lots' : 'qty' }}</span>
              </div>
              <button type="button" class="btn-ghost justify-self-end p-2 text-muted hover:text-loss" :disabled="execs.length === 1" :aria-label="`Remove execution ${i + 1}`" @click="removeExec(r.key)"><UiIcon name="trash" :size="15" /></button>
            </div>
            <p v-if="qtyMode === 'LOTS' && lot && toNum(r.amount) > 0" class="num mt-0.5 pl-[104px] text-xs text-muted">= {{ qty(rowQty(r)) }} qty</p>
            <p v-if="rowErrors(r.key).length" class="mt-1 text-xs text-loss" role="alert">{{ rowErrors(r.key).join(' · ') }}</p>
          </div>
        </div>
        <p v-if="err('executions')" class="mt-2 text-xs text-loss" role="alert">{{ err('executions') }}</p>
      </section>

      <!-- Plan -->
      <section class="card p-5" aria-labelledby="sec-plan">
        <h2 id="sec-plan" class="mb-4 font-semibold">Stop loss &amp; target</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label class="block">
            <span class="label">Stop loss (premium)</span>
            <input v-model="f.stopLoss" inputmode="decimal" class="field num mt-1.5" :class="err('stopLoss') ? 'border-loss' : ''">
            <span v-if="err('stopLoss')" class="mt-1 block text-xs text-loss">{{ err('stopLoss') }}</span>
          </label>
          <label class="block">
            <span class="label">Target (premium)</span>
            <input v-model="f.target" inputmode="decimal" class="field num mt-1.5" :class="err('target') ? 'border-loss' : ''">
            <span v-if="err('target')" class="mt-1 block text-xs text-loss">{{ err('target') }}</span>
          </label>
          <div><span class="label">Planned risk</span><div class="num mt-3 text-[15px]">{{ preview.risk !== null ? money(preview.risk) : '—' }}</div></div>
          <div><span class="label">Planned reward · R:R</span><div class="num mt-3 text-[15px]">{{ preview.reward !== null ? money(preview.reward) : '—' }} <span class="text-muted">· {{ preview.rr !== null ? `1 : ${preview.rr.toFixed(2)}` : '—' }}</span></div></div>
        </div>
        <ul v-if="warnings.length" class="mt-4 space-y-1">
          <li v-for="w in warnings" :key="w" class="flex items-start gap-2 text-xs text-warn"><UiIcon name="alert" :size="14" class="mt-px" /> {{ w }}</li>
        </ul>

        <div class="mt-4 border-t border-line pt-3">
          <button type="button" class="flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink" :aria-expanded="showAdvanced" aria-controls="adv" @click="showAdvanced = !showAdvanced">
            <UiIcon name="chevronDown" :size="15" :class="showAdvanced ? 'rotate-180' : ''" /> Advanced details
          </button>
          <div v-show="showAdvanced" id="adv" class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label class="block">
              <span class="label">Planned risk ₹ (override)</span>
              <input v-model="f.plannedRisk" inputmode="decimal" :placeholder="preview.risk !== null && !f.plannedRisk ? `auto ${preview.risk.toFixed(2)}` : 'auto'" class="field num mt-1.5" :class="err('plannedRisk') ? 'border-loss' : ''">
            </label>
            <label class="block">
              <span class="label">Planned reward ₹ (override)</span>
              <input v-model="f.plannedReward" inputmode="decimal" :placeholder="preview.reward !== null && !f.plannedReward ? `auto ${preview.reward.toFixed(2)}` : 'auto'" class="field num mt-1.5" :class="err('plannedReward') ? 'border-loss' : ''">
            </label>
            <label class="block">
              <span class="label">LTP (for open trades)</span>
              <input v-model="f.currentMarketPrice" inputmode="decimal" placeholder="Current premium" class="field num mt-1.5" :class="err('currentMarketPrice') ? 'border-loss' : ''">
            </label>
            <label class="block">
              <span class="label">Strategy</span>
              <select v-model="f.strategyId" class="field mt-1.5"><option value="">None</option><option v-for="s in strategies" :key="s.id" :value="s.id">{{ s.name }}</option></select>
            </label>
            <label v-if="f.strategyId" class="block">
              <span class="label">Setup</span>
              <select v-model="f.setupId" class="field mt-1.5" :disabled="!setups.length"><option value="">{{ setups.length ? 'None' : 'No setups' }}</option><option v-for="s in setups" :key="s.id" :value="s.id">{{ s.name }}</option></select>
            </label>
            <label class="flex items-center gap-2 self-end pb-2 text-[13px]">
              <input v-model="f.cancelled" type="checkbox" class="h-4 w-4 rounded border-line accent-[rgb(var(--warn))]">
              Cancelled (excluded from P&amp;L)
            </label>
          </div>
        </div>
      </section>

      <!-- Chart context & setup -->
      <section class="card p-5" aria-labelledby="sec-ctx">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="sec-ctx" class="font-semibold">Chart context &amp; setup</h2>
            <p class="text-xs text-muted">Optional. Tap what applied. Used by “How I make &amp; lose”.</p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <span v-if="ctx.moneyness" class="num rounded-md bg-raised px-2 py-1 text-xs">{{ ctx.moneyness.moneyness }} ({{ Number(ctx.moneyness.points) >= 0 ? '+' : '' }}{{ num(ctx.moneyness.points, 0) }} pts)</span>
            <span v-if="ctx.ema" class="rounded-md px-2 py-1 text-xs" :class="ctx.ema === 'WITH_TREND' ? 'bg-gain/10 text-gain' : ctx.ema === 'COUNTER_TREND' ? 'bg-loss/10 text-loss' : 'bg-raised'">{{ EMA_ALIGNMENT_LABEL[ctx.ema] }}</span>
            <span v-if="f.confluences.length" class="rounded-md bg-raised px-2 py-1 text-xs">{{ f.confluences.length }} confluence{{ f.confluences.length === 1 ? '' : 's' }}</span>
          </div>
        </div>

        <div class="space-y-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <span id="lbl-grade" class="label">Setup grade</span>
              <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="lbl-grade">
                <button v-for="g in SETUP_GRADES" :key="g" type="button" role="radio" :aria-checked="f.setupGrade === g" class="pill min-w-[48px]" :class="f.setupGrade === g ? 'pill-on' : ''" @click="f.setupGrade = f.setupGrade === g ? null : g">{{ g }}</button>
              </div>
            </div>
            <div>
              <span id="lbl-ema" class="label">NIFTY vs 200 EMA</span>
              <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="lbl-ema">
                <button v-for="p in ([['ABOVE', 'Above'], ['AT', 'At'], ['BELOW', 'Below']] as const)" :key="p[0]" type="button" role="radio" :aria-checked="f.ema200Position === p[0]" class="pill" :class="f.ema200Position === p[0] ? 'pill-on' : ''" @click="f.ema200Position = f.ema200Position === p[0] ? null : p[0]">{{ p[1] }}</button>
              </div>
            </div>
          </div>

          <div>
            <span id="lbl-conf" class="label">Confluences</span>
            <div class="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-labelledby="lbl-conf">
              <button v-for="c in CONFLUENCES" :key="c.v" type="button" :aria-pressed="f.confluences.includes(c.v)" class="pill" :class="f.confluences.includes(c.v) ? 'pill-on' : ''" @click="toggleIn(f.confluences, c.v)">{{ c.l }}</button>
              <button v-for="c in customTags" :key="c" type="button" aria-pressed="true" class="pill pill-on" :aria-label="`Remove ${c}`" @click="toggleIn(f.confluences, c)">{{ confluenceLabel(c) }} ×</button>
              <input v-model="customTag" class="field h-[36px] w-32 py-1 text-[13px]" placeholder="+ Custom" aria-label="Custom confluence" @keydown.enter.prevent="addCustomTag" @blur="addCustomTag">
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <span id="lbl-trig" class="label">Entry trigger</span>
              <div class="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="lbl-trig">
                <button v-for="t in ENTRY_TRIGGERS" :key="t.v" type="button" role="radio" :aria-checked="f.entryTrigger === t.v" class="pill" :class="f.entryTrigger === t.v ? 'pill-on' : ''" @click="f.entryTrigger = f.entryTrigger === t.v ? null : t.v; triggerFromLast = false">{{ t.l }}</button>
              </div>
              <span v-if="triggerFromLast" class="mt-1 block text-xs text-muted">Same as your last trade</span>
            </div>
            <div>
              <span id="lbl-level" class="label">Entry at a pre-marked level?</span>
              <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="lbl-level">
                <button type="button" role="radio" :aria-checked="f.atPreMarkedLevel === true" class="pill" :class="f.atPreMarkedLevel === true ? 'pill-on' : ''" @click="f.atPreMarkedLevel = f.atPreMarkedLevel === true ? null : true">Yes, waited for it</button>
                <button type="button" role="radio" :aria-checked="f.atPreMarkedLevel === false" class="pill" :class="f.atPreMarkedLevel === false ? 'pill-warn' : ''" @click="f.atPreMarkedLevel = f.atPreMarkedLevel === false ? null : false">No, chased</button>
              </div>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <span id="lbl-open" class="label">Market open</span>
              <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="lbl-open">
                <button v-for="o in MARKET_OPEN_TYPES" :key="o.v" type="button" role="radio" :aria-checked="f.marketOpenType === o.v" class="pill" :class="f.marketOpenType === o.v ? 'pill-on' : ''" @click="f.marketOpenType = f.marketOpenType === o.v ? null : o.v; openTouched = true">{{ o.l }}</button>
              </div>
              <span v-if="plan?.marketOpenType && !isEdit && !openTouched" class="mt-1 block text-xs text-muted">From your pre-market plan</span>
            </div>
            <div>
              <span id="lbl-tf" class="label">Chart timeframe</span>
              <div class="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="lbl-tf">
                <button v-for="t in CHART_TIMEFRAMES" :key="t" type="button" role="radio" :aria-checked="f.chartTimeframe === t" class="pill num min-w-[44px]" :class="f.chartTimeframe === t ? 'pill-on' : ''" @click="f.chartTimeframe = f.chartTimeframe === t ? null : t">{{ t }}</button>
              </div>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label class="block">
              <span class="label">NIFTY spot at entry</span>
              <input v-model="f.spotAtEntry" inputmode="decimal" placeholder="24520.50" class="field num mt-1.5" :class="err('spotAtEntry') ? 'border-loss' : ''">
              <span v-if="err('spotAtEntry')" class="mt-1 block text-xs text-loss">{{ err('spotAtEntry') }}</span>
            </label>
            <label class="block">
              <span class="label">NIFTY spot at exit</span>
              <input v-model="f.spotAtExit" inputmode="decimal" placeholder="24580.00" class="field num mt-1.5" :class="err('spotAtExit') ? 'border-loss' : ''">
              <span v-if="err('spotAtExit')" class="mt-1 block text-xs text-loss">{{ err('spotAtExit') }}</span>
            </label>
            <div class="sm:col-span-2 lg:col-span-2">
              <span class="label">Spot points captured</span>
              <div class="num mt-3 text-[15px]" :class="ctx.spotPts === null ? 'text-muted' : pnlClass(ctx.spotPts)">{{ ctx.spotPts === null ? '— (enter spot at entry and exit)' : `${Number(ctx.spotPts) >= 0 ? '+' : ''}${num(ctx.spotPts, 2)} pts in your favour` }}</div>
            </div>
          </div>

          <div class="border-t border-line pt-3">
            <button type="button" class="flex min-h-[36px] items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink" :aria-expanded="showExcursion" @click="showExcursion = !showExcursion">
              <UiIcon name="chevronDown" :size="15" :class="showExcursion ? 'rotate-180' : ''" /> Max favourable / adverse premium (MFE / MAE)
            </button>
            <div v-show="showExcursion" class="mt-3 grid gap-4 sm:grid-cols-2">
              <label class="block">
                <span class="label">Best premium while in the trade (MFE)</span>
                <input v-model="f.mfePrice" inputmode="decimal" class="field num mt-1.5" :class="err('mfePrice') ? 'border-loss' : ''">
              </label>
              <label class="block">
                <span class="label">Worst premium while in the trade (MAE)</span>
                <input v-model="f.maePrice" inputmode="decimal" class="field num mt-1.5" :class="err('maePrice') ? 'border-loss' : ''">
              </label>
            </div>
          </div>
        </div>
      </section>

      <!-- Chart screenshots -->
      <section class="card p-5" aria-labelledby="sec-images">
        <h2 id="sec-images" class="font-semibold">Chart screenshots</h2>
        <p class="mb-4 mt-0.5 text-xs text-muted">Optional. Show the price axis, your S/R lines and the 200 EMA. The AI trade review reads these.</p>
        <div class="grid gap-4 sm:grid-cols-2">
          <TradeChartImage
            v-for="k in TRADE_IMAGE_COLUMNS" :key="k" :label="TRADE_IMAGE_LABEL[k]" :model-value="images[k]" :loading="imagesLoading && !imagesChanged[k]"
            :hint="k === 'start_trade_image' ? 'The candle touching your level when you entered.' : 'Where you got out.'"
            @update:model-value="setImage(k, $event)"
          />
        </div>
      </section>

      <!-- Charges -->
      <section class="card p-5" aria-labelledby="sec-charges">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="sec-charges" class="font-semibold">Charges</h2>
            <p class="text-xs text-muted">Enter each charge once for the whole trade (from your contract note).</p>
          </div>
          <div class="flex gap-2">
            <button v-if="template.length" type="button" class="btn-ghost py-1.5 text-xs" @click="applyTemplate">Use my template</button>
            <button type="button" class="btn-outline py-1.5 text-xs" @click="addCharge"><UiIcon name="plus" :size="14" /> Charge</button>
          </div>
        </div>
        <div class="grid gap-2 sm:grid-cols-2">
          <div v-for="c in charges" :key="c.key">
            <div class="flex items-center gap-2">
              <select v-model="c.kind" class="field w-36 py-1.5" aria-label="Charge type"><option v-for="k in CHARGE_KINDS" :key="k.v" :value="k.v">{{ k.l }}</option></select>
              <input v-model="c.amount" inputmode="decimal" placeholder="₹ 0.00" class="field num min-w-0 flex-1 py-1.5 text-right" :class="err(`charge.${c.key}`) ? 'border-loss' : ''" :aria-label="`${CHARGE_KINDS.find(k => k.v === c.kind)?.l ?? 'Charge'} amount`" :aria-invalid="!!err(`charge.${c.key}`)">
              <button type="button" class="btn-ghost p-2 text-muted hover:text-loss" aria-label="Remove charge" @click="removeCharge(c.key)"><UiIcon name="trash" :size="15" /></button>
            </div>
            <p v-if="err(`charge.${c.key}`)" class="mt-1 text-xs text-loss">{{ err(`charge.${c.key}`) }}</p>
          </div>
        </div>
        <div class="num mt-3 flex justify-end gap-2 text-[13px]"><span class="text-muted">Total charges</span><span class="font-medium">{{ money(preview.totalCharges) }}</span></div>
      </section>

      <!-- Notes -->
      <section class="card p-5" aria-labelledby="sec-notes">
        <h2 id="sec-notes" class="mb-4 font-semibold">Outcome &amp; notes</h2>
        <div class="grid gap-4">
          <div v-if="execs.some(r => r.side === 'EXIT')">
            <span id="lbl-exit" class="label">How did it end? (optional)</span>
            <div class="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="lbl-exit">
              <button v-for="e in EXIT_TYPES" :key="e.v" type="button" role="radio" :aria-checked="f.exitType === e.v"
                      class="rounded-full border px-3 py-1 text-[13px] transition" :class="f.exitType === e.v ? 'border-brand bg-brand/15 text-ink' : 'border-line text-muted hover:text-ink'"
                      @click="f.exitType = f.exitType === e.v ? null : e.v">{{ e.l }}</button>
            </div>
            <p class="mt-1 text-xs text-muted">Used on “How I make &amp; lose” to show which exits make or cost you money.</p>
          </div>
          <label class="block">
            <span class="label">Trade notes</span>
            <textarea v-model="f.notes" rows="3" class="field mt-1.5" placeholder="Why this strike, what you saw. The full journal is on the trade page." />
          </label>
          <label class="block">
            <span class="label">Tags (optional)</span>
            <input v-model="f.tags" class="field mt-1.5" placeholder="expiry-day, gap-up, news (comma separated)">
          </label>
        </div>
      </section>
    </div>

    <!-- Preview -->
    <aside class="xl:sticky xl:top-20 xl:self-start">
      <div class="card overflow-hidden">
        <div class="flex items-center justify-between border-b border-line px-5 py-3">
          <span class="label">Live preview</span>
          <TradeStatusBadge :status="preview.status as any" />
        </div>
        <dl class="num divide-y divide-line/60 text-[13px]">
          <div class="flex justify-between gap-3 px-5 py-2.5"><dt class="text-muted">Contract</dt><dd class="text-right">{{ f.direction }} {{ label }}</dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Avg entry</dt><dd>{{ preview.avgEntryPrice ? num(preview.avgEntryPrice, 2) : '—' }}</dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Avg exit</dt><dd>{{ preview.avgExitPrice !== null ? num(preview.avgExitPrice, 2) : '—' }}</dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Qty in / out</dt><dd>{{ qty(preview.totalEntryQty) }} / {{ qty(preview.totalExitQty) }}</dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Open qty</dt><dd :class="preview.openQty ? 'text-brand' : ''">{{ qty(preview.openQty) }}<span v-if="preview.openQty && lot" class="text-muted"> ({{ num(preview.openQty / lot, 2) }} lots)</span></dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Realized gross</dt><dd><UiPnl :value="preview.realizedGross" /></dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">Charges</dt><dd class="text-muted">{{ money(-preview.totalCharges) }}</dd></div>
          <div class="flex items-baseline justify-between bg-raised/40 px-5 py-3"><dt class="font-medium">Net P&amp;L</dt><dd class="text-lg"><UiPnl :value="preview.net" /></dd></div>
          <div v-if="preview.unrealized !== null" class="flex justify-between px-5 py-2.5"><dt class="text-muted">Unrealized @ LTP</dt><dd><UiPnl :value="preview.unrealized" /></dd></div>
          <div class="flex justify-between px-5 py-2.5"><dt class="text-muted">R-multiple</dt><dd :class="preview.r !== null ? pnlClass(preview.r) : ''">{{ preview.r !== null ? `${preview.r.toFixed(2)}R` : '—' }}</dd></div>
        </dl>
        <p class="border-t border-line px-5 py-3 text-xs text-muted">Weighted-average cost. The same calculation is used for saved trades and analytics.</p>
      </div>
      <div class="mt-4 flex gap-2">
        <button type="button" class="btn-outline flex-1" @click="emit('cancel')">Cancel</button>
        <button type="submit" class="btn-primary flex-1" :disabled="saving">{{ saving ? 'Saving…' : isEdit ? 'Save changes' : 'Save trade' }}</button>
      </div>
      <ul v-if="attempted && Object.keys(errors).length" class="mt-3 space-y-1 rounded-lg border border-loss/30 bg-loss/5 px-4 py-3 text-xs text-loss" role="alert" aria-label="Form errors">
        <li v-for="(m, k) in errors" :key="k">{{ m }}</li>
      </ul>
    </aside>
  </form>
</template>
