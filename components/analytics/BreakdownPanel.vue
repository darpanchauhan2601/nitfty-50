<script setup lang="ts">
import type { Breakdown, BreakdownDimension, BreakdownRow } from '~/types/analytics'

const { call } = useApi()
const filters = useFiltersStore()
const ui = useUiStore()

const tabs: { v: BreakdownDimension; l: string; hint: string }[] = [
  { v: 'strategy', l: 'Strategy', hint: 'Which strategy makes you the most money?' },
  { v: 'position', l: 'BUY/SELL × CE/PE', hint: 'Bought calls, bought puts, sold calls or sold puts: which works for you?' },
  { v: 'optionType', l: 'CE vs PE', hint: 'Calls or puts?' },
  { v: 'direction', l: 'BUY vs SELL', hint: 'Are you better buying or selling options?' },
  { v: 'dte', l: 'Days to expiry', hint: 'Days from entry (IST) to expiry. 0 DTE = expiry day.' },
  { v: 'exitType', l: 'Exit', hint: 'How trades ended: target, stop loss, early exit…' },
  { v: 'setup', l: 'Setup', hint: 'Which setups actually work?' },
  { v: 'hour', l: 'Time of day', hint: 'Entry hour in IST' },
  { v: 'weekday', l: 'Weekday', hint: 'Entry weekday in IST' },
]
const dim = ref<BreakdownDimension>('strategy')
const q = computed(() => ({ ...filters.query, dimension: dim.value }))
const { data, pending, error, refresh } = await useAsyncData('an-breakdown', () => call<Breakdown>('analytics.breakdown', { query: q.value, hideSnackbar: true }), { watch: [q] })

// Time-based dimensions keep their natural order. Others sort by net P&L.
const natural = computed(() => dim.value === 'hour' || dim.value === 'weekday' || dim.value === 'dte')
const sort = ref<string>('netPnl')
const order = ref<'asc' | 'desc'>('desc')
watch(dim, () => { sort.value = natural.value ? 'key' : 'netPnl'; order.value = natural.value ? 'asc' : 'desc' })

const rows = computed<BreakdownRow[]>(() => {
  const r = [...(data.value?.rows ?? [])]
  const k = sort.value as keyof BreakdownRow
  const dir = order.value === 'asc' ? 1 : -1
  return r.sort((a, b) => {
    const av = a[k], bv = b[k]
    if (k === 'key' || k === 'label') return String(av).localeCompare(String(bv), 'en', { numeric: true }) * dir
    const an = av === null ? -Infinity : toNum(av as any), bn = bv === null ? -Infinity : toNum(bv as any)
    return (an - bn) * dir
  })
})

const best = computed(() => (rows.value.length ? rows.value.reduce((a, b) => (toNum(b.netPnl) > toNum(a.netPnl) ? b : a)) : null))
const worst = computed(() => (rows.value.length > 1 ? rows.value.reduce((a, b) => (toNum(b.netPnl) < toNum(a.netPnl) ? b : a)) : null))

const columns = [
  { key: 'label', label: tabs.find(t => t.v === dim.value)?.l ?? 'Group', sortable: true },
  { key: 'trades', label: 'Trades', sortable: true, align: 'right' as const },
  { key: 'winRate', label: 'Win %', sortable: true, align: 'right' as const },
  { key: 'netPnl', label: 'Net P&L', sortable: true, align: 'right' as const },
  { key: 'avgWin', label: 'Avg win', sortable: true, align: 'right' as const },
  { key: 'avgLoss', label: 'Avg loss', sortable: true, align: 'right' as const },
  { key: 'profitFactor', label: 'PF', sortable: true, align: 'right' as const },
  { key: 'expectancy', label: 'Expectancy', sortable: true, align: 'right' as const },
]
const cols = computed(() => columns.map(c => (c.key === 'label' ? { ...c, label: tabs.find(t => t.v === dim.value)?.l ?? 'Group' } : c)))

const option = computed(() => {
  const c = chartColors(ui.theme)
  const r = rows.value
  return {
    tooltip: { formatter: (ps: any[]) => { const x = r[ps[0].dataIndex]!; return `${x.label}<br/><b>${money(x.netPnl, { sign: true })}</b><br/><span style="opacity:.6">${x.trades} trades · ${pct(x.winRate)} win</span>` } },
    xAxis: { type: 'category', data: r.map(x => x.label), axisLabel: { interval: 0, rotate: r.length > 8 ? 35 : 0, fontSize: 10 } },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => money(v, { compact: true }) } },
    series: [{ type: 'bar', barMaxWidth: 32, data: r.map(x => ({ value: toNum(x.netPnl), itemStyle: { color: toNum(x.netPnl) >= 0 ? c.gain : c.loss, borderRadius: 3 } })) }],
  }
})
</script>

<template>
  <div class="card min-w-0">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <h3 class="font-medium">Performance breakdown</h3>
        <p class="mt-0.5 text-xs text-muted">{{ tabs.find(t => t.v === dim)?.hint }}</p>
      </div>
      <div class="flex flex-wrap rounded-lg border border-line bg-raised/40 p-0.5">
        <button v-for="t in tabs" :key="t.v" class="rounded-md px-2.5 py-1 text-xs font-medium transition" :class="dim === t.v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'" @click="dim = t.v">{{ t.l }}</button>
      </div>
    </div>

    <UiEmptyState v-if="error" tone="error" title="Couldn't load breakdown" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <template v-else>
      <div v-if="best && rows.length > 1" class="grid gap-3 px-4 pt-4 sm:grid-cols-2">
        <div class="rounded-lg border border-gain/25 bg-gain/5 px-3 py-2">
          <div class="label">Most profitable</div>
          <div class="mt-0.5 flex items-baseline justify-between gap-2"><span class="truncate font-medium">{{ best.label }}</span><UiPnl :value="best.netPnl" /></div>
        </div>
        <div v-if="worst" class="rounded-lg border border-loss/25 bg-loss/5 px-3 py-2">
          <div class="label">Least profitable</div>
          <div class="mt-0.5 flex items-baseline justify-between gap-2"><span class="truncate font-medium">{{ worst.label }}</span><UiPnl :value="worst.netPnl" /></div>
        </div>
      </div>
      <div class="p-4">
        <UiChart :option="option" height="220px" :loading="pending && !data" :empty="!rows.length && !pending" />
      </div>
      <div class="px-4 pb-4">
        <UiDataTable
          :columns="cols" :rows="rows" :total="rows.length" :page="1" :size="Math.max(rows.length, 1)"
          :sort="sort" :order="order" :loading="pending" row-key="key" empty-title="No closed trades in this period"
          @sort="(k, o) => { sort = k; order = o }"
        >
          <template #cell-label="{ row }"><span class="font-medium">{{ row.label }}</span></template>
          <template #cell-trades="{ row }"><span class="num">{{ row.trades }}</span> <span class="num text-xs text-muted">{{ row.wins }}W/{{ row.losses }}L</span></template>
          <template #cell-winRate="{ row }"><span class="num">{{ pct(row.winRate) }}</span></template>
          <template #cell-netPnl="{ row }"><UiPnl :value="row.netPnl" /></template>
          <template #cell-avgWin="{ row }"><span class="num text-gain">{{ money(row.avgWin) }}</span></template>
          <template #cell-avgLoss="{ row }"><span class="num text-loss">{{ row.avgLoss ? `−${money(row.avgLoss)}` : '—' }}</span></template>
          <template #cell-profitFactor="{ row }"><span class="num">{{ row.wins || row.losses ? ratio(row.profitFactor) : '—' }}</span></template>
          <template #cell-expectancy="{ row }"><UiPnl :value="row.expectancy" /></template>
        </UiDataTable>
      </div>
    </template>
  </div>
</template>
