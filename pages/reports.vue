<script setup lang="ts">
import type { Paged, Trade, TradingAccount } from '~/types/domain'
import type { Report, ReportPeriod } from '~/types/reports'
import type { ExportColumn } from '~/composables/useExport'

definePageMeta({ title: 'Reports' })
useHead({ title: 'Reports · Ledger' })

type FixedPeriod = Exclude<ReportPeriod, 'custom'>

/* ---------- period math (IST calendar dates) ---------- */
function lastDay(y: number, m: number) { return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
function periodRange(p: FixedPeriod, anchor: string) {
  const y = Number(anchor.slice(0, 4)), m = Number(anchor.slice(5, 7))
  switch (p) {
    case 'daily': return { from: anchor, to: anchor }
    case 'weekly': { const from = istStartOf(anchor, 'week'); return { from, to: istShift(from, 6) } }
    case 'monthly': return { from: `${anchor.slice(0, 7)}-01`, to: lastDay(y, m) }
    case 'quarterly': { const qs = Math.floor((m - 1) / 3) * 3 + 1; return { from: `${y}-${String(qs).padStart(2, '0')}-01`, to: lastDay(y, qs + 2) } }
    case 'yearly': return { from: `${y}-01-01`, to: `${y}-12-31` }
  }
}
function periodLabel(p: ReportPeriod, from: string, to: string) {
  const d = (s: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...o }).format(new Date(`${s}T00:00:00Z`))
  if (p === 'daily') return d(from, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  if (p === 'monthly') return d(from, { month: 'long', year: 'numeric' })
  if (p === 'quarterly') return `Q${Math.floor((Number(from.slice(5, 7)) - 1) / 3) + 1} ${from.slice(0, 4)}`
  if (p === 'yearly') return from.slice(0, 4)
  return `${d(from, { day: '2-digit', month: 'short', year: 'numeric' })} – ${d(to, { day: '2-digit', month: 'short', year: 'numeric' })}`
}

/* ---------- state ---------- */
const route = useRoute()
const router = useRouter()
const filters = useFiltersStore()
const { call } = useApi()
const ui = useUiStore()
const { downloadCsv, downloadXlsx, downloadPdf } = useExport()

const periods: { v: ReportPeriod; l: string }[] = [
  { v: 'daily', l: 'Daily' }, { v: 'weekly', l: 'Weekly' }, { v: 'monthly', l: 'Monthly' },
  { v: 'quarterly', l: 'Quarterly' }, { v: 'yearly', l: 'Yearly' }, { v: 'custom', l: 'Custom' },
]
const period = ref<ReportPeriod>((periods.some(p => p.v === route.query.period) ? route.query.period : 'monthly') as ReportPeriod)
const anchor = ref(typeof route.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.date) ? route.query.date : istToday())
const customFrom = ref(istShift(istToday(), -29))
const customTo = ref(istToday())

const range = computed(() => period.value === 'custom'
  ? { from: customFrom.value, to: customTo.value }
  : periodRange(period.value as FixedPeriod, anchor.value))
const label = computed(() => periodLabel(period.value, range.value.from, range.value.to))
const customInvalid = computed(() => period.value === 'custom' && (!customFrom.value || !customTo.value || customFrom.value > customTo.value))
const isFuture = computed(() => period.value !== 'custom' && range.value.to >= istToday())

function step(dir: -1 | 1) {
  if (period.value === 'custom') return
  const r = periodRange(period.value as FixedPeriod, anchor.value)
  anchor.value = dir === 1 ? istShift(r.to, 1) : istShift(r.from, -1)
}
watch([period, anchor], () => router.replace({ query: { period: period.value, ...(period.value !== 'custom' ? { date: anchor.value } : {}) } }))

const { data: accounts } = await useAsyncData('report-accounts', () => call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => []), { default: () => [] as TradingAccount[] })
const accountName = computed(() => accounts.value.find(a => a.id === filters.accountId)?.name ?? 'All accounts')

const query = computed(() => ({ period: period.value, from: range.value.from, to: range.value.to, ...(filters.accountId ? { accountId: filters.accountId } : {}) }))
const { data: report, pending, error, refresh } = await useAsyncData('report',
  () => customInvalid.value ? Promise.resolve(null) : call<Report>('report.get', { query: query.value, hideSnackbar: true }),
  { watch: [query], server: false })

/* ---------- derived ---------- */
const r = computed(() => report.value)
const hasTrades = computed(() => (r.value?.totalTrades ?? 0) > 0)
const capitalChange = computed(() => (r.value ? toNum(r.value.endingCapital) - toNum(r.value.startingCapital) : 0))

const dailyOption = computed(() => {
  const c = chartColors(ui.theme)
  const days = r.value?.daily ?? []
  let cum = 0
  const cumulative = days.map(d => (cum += toNum(d.netPnl)))
  return {
    tooltip: { valueFormatter: (v: number) => money(v, { sign: true }) },
    xAxis: { type: 'category', data: days.map(d => date(d.date).replace(/ \d{4}$/, '')) },
    yAxis: [{ type: 'value', axisLabel: { formatter: (v: number) => money(v, { compact: true }) } }],
    series: [
      { name: 'Daily P&L', type: 'bar', barMaxWidth: 18, data: days.map(d => ({ value: toNum(d.netPnl), itemStyle: { color: toNum(d.netPnl) >= 0 ? c.gain : c.loss, borderRadius: 3 } })) },
      { name: 'Cumulative', type: 'line', smooth: true, symbol: 'none', lineStyle: { width: 2, color: c.brand }, data: cumulative },
    ],
  }
})

/* ---------- exports ---------- */
const exporting = ref<string | null>(null)
const fileBase = computed(() => `ledger-report-${range.value.from}_${range.value.to}`)

const breakdownCols: ExportColumn[] = [
  { key: 'label', label: 'Name' }, { key: 'trades', label: 'Trades', type: 'number' },
  { key: 'wins', label: 'Wins', type: 'number' }, { key: 'losses', label: 'Losses', type: 'number' },
  { key: 'winRate', label: 'Win rate %', type: 'number' }, { key: 'profitFactor', label: 'Profit factor', type: 'number' },
  { key: 'avgPnl', label: 'Avg P&L', type: 'number' }, { key: 'netPnl', label: 'Net P&L', type: 'number' },
]
const mistakeCols: ExportColumn[] = [{ key: 'label', label: 'Mistake' }, { key: 'count', label: 'Occurrences', type: 'number' }, { key: 'netPnl', label: 'Net P&L impact', type: 'number' }]
const dailyCols: ExportColumn[] = [{ key: 'date', label: 'Date (IST)' }, { key: 'trades', label: 'Trades', type: 'number' }, { key: 'netPnl', label: 'Net P&L', type: 'number' }]

function summaryPairs(x: Report): [string, string][] {
  return [
    ['Starting capital', money(x.startingCapital)], ['Ending capital', money(x.endingCapital)],
    ['Deposits', money(x.deposits)], ['Withdrawals', money(x.withdrawals)],
    ['Gross profit', money(x.grossProfit)], ['Gross loss', money(x.grossLoss)],
    ['Brokerage & charges', money(x.charges)], ['Net P&L', money(x.netPnl, { sign: true })],
    ['Total trades', String(x.totalTrades)], ['Win rate', pct(x.winRate)],
    ['Average win', money(x.avgWin)], ['Average loss', money(x.avgLoss)],
    ['Profit factor', ratio(x.profitFactor)], ['Max drawdown', `${money(x.maxDrawdown)}${x.maxDrawdownPct !== null ? ` (${pct(x.maxDrawdownPct)})` : ''}`],
  ].map(([a, b]) => [a!, b!.replace('₹', 'Rs ').replace('−', '-')]) as [string, string][]
}
const summaryRows = (x: Report) => summaryPairs(x).map(([k, v]) => ({ k, v }))

async function run(kind: string, fn: () => Promise<void>) {
  exporting.value = kind
  try { await fn() } catch (e) { ui.toast(`Export failed: ${apiErrorMessage(e)}`, 'error') } finally { exporting.value = null }
}

const exportPdf = () => run('pdf', async () => {
  const x = r.value!
  const pdfMoney = (v: string | null) => (v === null ? '-' : money(v, { sign: true }).replace('₹', 'Rs ').replace('−', '-'))
  const rowsFor = (rows: Report['strategies']) => rows.map(b => ({ ...b, winRate: pct(b.winRate), profitFactor: ratio(b.profitFactor), avgPnl: pdfMoney(b.avgPnl), netPnl: pdfMoney(b.netPnl) }))
  await downloadPdf({
    title: `Trading report · ${label.value}`,
    subtitle: `${range.value.from} to ${range.value.to} (IST) · ${accountName.value} · generated ${dateTime(x.generatedAt)}`,
    filename: fileBase.value,
    sections: [
      { title: 'Summary', kv: summaryPairs(x) },
      { title: 'Strategy breakdown', columns: breakdownCols, rows: rowsFor(x.strategies) },
      { title: 'Position breakdown (BUY/SELL × CE/PE)', columns: breakdownCols, rows: rowsFor(x.positions) },
      { title: 'Trading mistakes', columns: mistakeCols, rows: x.mistakes.map(m => ({ ...m, netPnl: pdfMoney(m.netPnl) })) },
      { title: 'Performance observations', lines: x.observations.length ? x.observations : ['No observations for this period.'] },
    ],
  })
})

const exportXlsx = () => run('xlsx', async () => {
  const x = r.value!
  await downloadXlsx([
    { name: 'Summary', columns: [{ key: 'k', label: 'Metric' }, { key: 'v', label: 'Value' }], rows: [{ k: 'Period', v: `${label.value} (${range.value.from} to ${range.value.to})` }, { k: 'Account', v: accountName.value }, ...summaryRows(x)] },
    { name: 'Daily', columns: dailyCols, rows: x.daily },
    { name: 'Strategies', columns: breakdownCols, rows: x.strategies },
    { name: 'Positions', columns: breakdownCols, rows: x.positions },
    { name: 'Mistakes', columns: mistakeCols, rows: x.mistakes },
    { name: 'Observations', columns: [{ key: 'o', label: 'Observation' }], rows: x.observations.map(o => ({ o })) },
  ], fileBase.value)
})

const exportCsv = () => run('csv', async () => {
  const x = r.value!
  await downloadCsv([
    ...summaryRows(x).map(s => ({ section: 'Summary', name: s.k, value: s.v })),
    ...x.strategies.map(s => ({ section: 'Strategy', name: s.label, value: s.netPnl, trades: s.trades, winRate: s.winRate })),
    ...x.positions.map(s => ({ section: 'Position', name: s.label, value: s.netPnl, trades: s.trades, winRate: s.winRate })),
    ...x.mistakes.map(m => ({ section: 'Mistake', name: m.label, value: m.netPnl, trades: m.count })),
  ], [{ key: 'section', label: 'Section' }, { key: 'name', label: 'Name' }, { key: 'value', label: 'Value / Net P&L' }, { key: 'trades', label: 'Trades / Count' }, { key: 'winRate', label: 'Win rate %' }], fileBase.value)
})

const tradeCols: ExportColumn<Trade>[] = [
  { key: 'openedAt', label: 'Opened (IST)', get: t => dateTime(t.openedAt) }, { key: 'closedAt', label: 'Closed (IST)', get: t => dateTime(t.closedAt) },
  { key: 'expiry', label: 'Expiry' }, { key: 'strike', label: 'Strike', type: 'number' }, { key: 'optionType', label: 'CE/PE' },
  { key: 'direction', label: 'BUY/SELL' }, { key: 'lotSize', label: 'Lot size', type: 'number' }, { key: 'status', label: 'Status' }, { key: 'strategyName', label: 'Strategy' }, { key: 'setupName', label: 'Setup' },
  { key: 'totalEntryQty', label: 'Qty', type: 'number' }, { key: 'avgEntryPrice', label: 'Avg entry', type: 'number' }, { key: 'avgExitPrice', label: 'Avg exit', type: 'number' },
  { key: 'stopLoss', label: 'Stop loss', type: 'number' }, { key: 'target', label: 'Target', type: 'number' },
  { key: 'grossPnl', label: 'Gross P&L', type: 'number' }, { key: 'charges', label: 'Charges', type: 'number' }, { key: 'netPnl', label: 'Net P&L', type: 'number' },
  { key: 'rMultiple', label: 'R multiple', type: 'number' }, { key: 'notes', label: 'Notes' },
]
async function fetchAllTrades(): Promise<Trade[]> {
  const all: Trade[] = []
  for (let page = 1; page <= 200; page++) {
    const res = await call<Paged<Trade>>('trade.list', { query: { page, size: 100, sort: 'openedAt', order: 'asc', from: range.value.from, to: range.value.to, ...(filters.accountId ? { accountId: filters.accountId } : {}) }, hideSnackbar: true })
    all.push(...res.items)
    if (all.length >= res.total || !res.items.length) break
  }
  return all
}
const exportTrades = (fmt: 'csv' | 'xlsx') => run(`trades-${fmt}`, async () => {
  const trades = await fetchAllTrades()
  if (!trades.length) { ui.toast('No trades in this period', 'info'); return }
  const name = `ledger-trades-${range.value.from}_${range.value.to}`
  if (fmt === 'csv') await downloadCsv(trades, tradeCols, name)
  else await downloadXlsx([{ name: 'Trades', columns: tradeCols, rows: trades }], name)
  ui.toast(`Exported ${trades.length} trades`, 'success')
})
</script>

<template>
  <div class="space-y-5">
    <!-- Controls -->
    <div class="card flex flex-wrap items-center gap-3 p-3">
      <div class="flex max-w-full overflow-x-auto rounded-lg border border-line bg-raised p-0.5">
        <button v-for="p in periods" :key="p.v" class="shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition" :class="period === p.v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'" @click="period = p.v">{{ p.l }}</button>
      </div>

      <div v-if="period !== 'custom'" class="flex flex-wrap items-center gap-1">
        <button class="btn-ghost p-1.5" aria-label="Previous period" @click="step(-1)"><UiIcon name="chevronLeft" :size="16" /></button>
        <div class="min-w-[170px] text-center font-medium">{{ label }}</div>
        <button class="btn-ghost p-1.5" aria-label="Next period" :disabled="isFuture" @click="step(1)"><UiIcon name="chevronRight" :size="16" /></button>
        <input v-model="anchor" type="date" :max="istToday()" class="field ml-1 w-[150px] py-1.5 text-xs" aria-label="Jump to date">
      </div>
      <div v-else class="flex flex-wrap items-center gap-2">
        <input v-model="customFrom" type="date" :max="customTo || istToday()" class="field w-[150px] py-1.5 text-xs" aria-label="From">
        <span class="text-muted">→</span>
        <input v-model="customTo" type="date" :min="customFrom" :max="istToday()" class="field w-[150px] py-1.5 text-xs" aria-label="To">
        <span v-if="customInvalid" class="text-xs text-loss">Choose a valid range</span>
      </div>

      <select v-model="filters.accountId" class="field w-44 py-1.5 text-xs" aria-label="Account">
        <option :value="null">All accounts</option>
        <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
      </select>

      <div class="ml-auto flex flex-wrap items-center gap-2">
        <button class="btn-outline px-3 py-1.5 text-xs" :disabled="!r || !!exporting" @click="exportPdf">{{ exporting === 'pdf' ? 'Building…' : 'PDF' }}</button>
        <button class="btn-outline px-3 py-1.5 text-xs" :disabled="!r || !!exporting" @click="exportXlsx">{{ exporting === 'xlsx' ? 'Building…' : 'Excel' }}</button>
        <button class="btn-outline px-3 py-1.5 text-xs" :disabled="!r || !!exporting" @click="exportCsv">{{ exporting === 'csv' ? 'Building…' : 'CSV' }}</button>
        <div class="mx-1 h-5 w-px bg-line" />
        <button class="btn-ghost px-3 py-1.5 text-xs" :disabled="!!exporting || customInvalid" @click="exportTrades('csv')">{{ exporting === 'trades-csv' ? 'Exporting…' : 'Trades CSV' }}</button>
        <button class="btn-ghost px-3 py-1.5 text-xs" :disabled="!!exporting || customInvalid" @click="exportTrades('xlsx')">{{ exporting === 'trades-xlsx' ? 'Exporting…' : 'Trades Excel' }}</button>
      </div>
    </div>

    <div v-if="error" class="card">
      <UiEmptyState tone="error" title="Couldn't build the report" :description="apiErrorMessage(error)"><button class="btn-outline" @click="refresh()">Retry</button></UiEmptyState>
    </div>

    <template v-else>
      <!-- Headline -->
      <div class="card relative overflow-hidden p-5">
        <div class="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full opacity-20 blur-3xl" :class="r && toNum(r.netPnl) < 0 ? 'bg-loss' : 'bg-gain'" />
        <div class="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <div class="label">{{ periods.find(p => p.v === period)?.l }} report · {{ accountName }}</div>
            <div class="mt-1 text-lg font-semibold">{{ label }}</div>
            <div class="mt-3 label">Net P&L</div>
            <div v-if="pending" class="mt-1 h-9 w-48 animate-pulse rounded bg-raised" />
            <div v-else class="num mt-0.5 text-4xl font-semibold tracking-tight" :class="pnlClass(r?.netPnl)">{{ money(r?.netPnl ?? null, { sign: true }) }}</div>
            <div v-if="r && !pending" class="num mt-1 text-xs text-muted">
              {{ r.returnPct !== null ? `${toNum(r.returnPct) >= 0 ? '+' : ''}${pct(r.returnPct, 2)} return on capital · ` : '' }}{{ r.totalTrades }} trades · {{ money(r.charges) }} in charges
            </div>
          </div>
          <div class="grid grid-cols-2 gap-x-10 gap-y-3 text-[13px] sm:grid-cols-4">
            <div><div class="label">Starting capital</div><div class="num mt-1 font-medium">{{ money(r?.startingCapital ?? null) }}</div></div>
            <div><div class="label">Deposits</div><div class="num mt-1 font-medium" :class="r && toNum(r.deposits) ? 'text-gain' : ''">{{ r ? (toNum(r.deposits) ? `+${money(r.deposits)}` : money(r.deposits)) : '—' }}</div></div>
            <div><div class="label">Withdrawals</div><div class="num mt-1 font-medium" :class="r && toNum(r.withdrawals) ? 'text-loss' : ''">{{ r ? (toNum(r.withdrawals) ? `−${money(r.withdrawals)}` : money(r.withdrawals)) : '—' }}</div></div>
            <div>
              <div class="label">Ending capital</div>
              <div class="num mt-1 font-medium">{{ money(r?.endingCapital ?? null) }}</div>
              <div v-if="r" class="num text-[11px]" :class="pnlClass(capitalChange)">{{ money(capitalChange, { sign: true }) }}</div>
            </div>
          </div>
        </div>
      </div>

      <!-- KPIs -->
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <UiStatTile label="Gross profit" :value="money(r?.grossProfit ?? null)" tone="pnl" :raw="r?.grossProfit" :loading="pending" />
        <UiStatTile label="Gross loss" :value="money(r?.grossLoss ?? null)" tone="pnl" :raw="r?.grossLoss" :loading="pending" />
        <UiStatTile label="Win rate" :value="pct(r?.winRate ?? null)" :hint="r ? `${r.winningTrades}W · ${r.losingTrades}L · ${r.breakevenTrades}BE` : undefined" :loading="pending" />
        <UiStatTile label="Profit factor" :value="r ? (r.profitFactor === null ? (r.winningTrades ? '∞' : '—') : ratio(r.profitFactor)) : '—'" :loading="pending" />
        <UiStatTile label="Avg win / loss" :value="money(r?.avgWin ?? null)" :hint="r ? `loss ${money(r.avgLoss)}` : undefined" :loading="pending" />
        <UiStatTile label="Max drawdown" :value="money(r?.maxDrawdown ?? null)" :hint="r?.maxDrawdownPct != null ? pct(r.maxDrawdownPct) + ' from peak' : undefined" :loading="pending" />
      </div>

      <div v-if="!pending && r && !hasTrades" class="card">
        <UiEmptyState title="No closed trades in this period" description="Capital movements are shown above. Pick another period to see performance." />
      </div>

      <template v-else>
        <div class="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div class="card p-4">
            <div class="mb-3 flex items-center justify-between">
              <div class="font-semibold">Daily P&L</div>
              <div class="flex items-center gap-3 text-[11px] text-muted">
                <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-sm bg-gain" /> Profit</span>
                <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-sm bg-loss" /> Loss</span>
                <span class="flex items-center gap-1.5"><span class="h-0.5 w-3 bg-brand" /> Cumulative</span>
              </div>
            </div>
            <UiChart :option="dailyOption" height="260px" :loading="pending" :empty="!pending && !(r?.daily?.length)" />
          </div>

          <div class="card p-4">
            <div class="mb-3 font-semibold">Trading mistakes</div>
            <div v-if="pending" class="space-y-2"><div v-for="i in 4" :key="i" class="h-8 animate-pulse rounded bg-raised" /></div>
            <div v-else-if="!r?.mistakes.length" class="py-10 text-center text-[13px] text-muted">No mistakes tagged in this period.</div>
            <ul v-else class="space-y-2.5">
              <li v-for="m in r.mistakes" :key="m.code" class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="truncate text-[13px] font-medium">{{ m.label }}</div>
                  <div class="text-[11px] text-muted">{{ m.count }}× in {{ r.totalTrades }} trades</div>
                </div>
                <UiPnl :value="m.netPnl" />
              </li>
            </ul>
          </div>
        </div>

        <div class="grid gap-5 2xl:grid-cols-2">
          <ReportBreakdownTable title="Strategy breakdown" label-header="Strategy" :rows="r?.strategies ?? []" :loading="pending" />
          <ReportBreakdownTable title="Position breakdown" label-header="Position" :rows="r?.positions ?? []" :loading="pending" />
        </div>

        <div class="card p-4">
          <div class="mb-2 font-semibold">Performance observations</div>
          <div v-if="pending" class="space-y-2"><div v-for="i in 3" :key="i" class="h-4 w-3/4 animate-pulse rounded bg-raised" /></div>
          <p v-else-if="!r?.observations.length" class="text-[13px] text-muted">No observations generated for this period.</p>
          <ul v-else class="space-y-2">
            <li v-for="(o, i) in r.observations" :key="i" class="flex gap-2.5 text-[13px] leading-relaxed">
              <span class="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />{{ o }}
            </li>
          </ul>
        </div>
      </template>
    </template>
  </div>
</template>
