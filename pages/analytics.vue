<script setup lang="ts">
import type { AnalyticsSummary, MonthlyRow } from '~/types/analytics'

definePageMeta({ title: 'Analytics', filters: true })
useHead({ title: 'Analytics · Ledger' })

const { call } = useApi()
const filters = useFiltersStore()
const ui = useUiStore()
const q = computed(() => filters.query)

const summaryReq = await useAsyncData('an-summary', () => call<AnalyticsSummary>('analytics.summary', { query: q.value, hideSnackbar: true }), { watch: [q] })
const monthlyReq = await useAsyncData('an-monthly', () => call<MonthlyRow[]>('analytics.monthly', { query: q.value, hideSnackbar: true }), { watch: [q] })

const s = computed(() => summaryReq.data.value?.stats)
const loading = computed(() => summaryReq.pending.value && !summaryReq.data.value)
const r = (v: string | null | undefined) => (v === null || v === undefined ? '—' : `${toNum(v).toFixed(2)}R`)
const neg = (v: string | null | undefined) => (v ? `−${money(v)}` : '—')

interface Metric { l: string; v: string; c?: string; h?: string }
const groups = computed<{ title: string; items: Metric[] }[]>(() => {
  const x = s.value
  return [
    { title: 'Edge', items: [
      { l: 'Win rate', v: pct(x?.winRate) },
      { l: 'Loss rate', v: pct(x?.lossRate) },
      { l: 'Profit factor', v: x && x.profitFactor === null && !x.wins ? '—' : ratio(x?.profitFactor) },
      { l: 'Expectancy / trade', v: money(x?.expectancy, { sign: true }), c: pnlClass(x?.expectancy) },
      { l: 'Average R-multiple', v: r(x?.avgR), c: pnlClass(x?.avgR) },
    ] },
    { title: 'Trade size', items: [
      { l: 'Average winner', v: money(x?.avgWin), c: 'text-gain' },
      { l: 'Average loser', v: neg(x?.avgLoss), c: 'text-loss' },
      { l: 'Largest winner', v: money(x?.largestWin), c: 'text-gain' },
      { l: 'Largest loser', v: money(x?.largestLoss), c: 'text-loss' },
      { l: 'Win / loss ratio', v: x?.avgWin && x?.avgLoss ? (toNum(x.avgWin) / toNum(x.avgLoss)).toFixed(2) : '—' },
    ] },
    { title: 'Risk & consistency', items: [
      { l: 'Max drawdown', v: x ? `−${money(x.maxDrawdown)}` : '—', c: 'text-loss', h: pct(x?.maxDrawdownPct) },
      { l: 'Recovery factor', v: ratio(x?.recoveryFactor) === '∞' && !x?.totalTrades ? '—' : ratio(x?.recoveryFactor) },
      { l: 'Longest win streak', v: x ? `${x.maxWinStreak}` : '—' },
      { l: 'Longest loss streak', v: x ? `${x.maxLossStreak}` : '—' },
      { l: 'Charges paid', v: money(x?.charges) },
    ] },
    { title: 'Days', items: [
      { l: 'Daily avg P&L', v: money(x?.dailyAvg, { sign: true }), c: pnlClass(x?.dailyAvg), h: `${x?.tradingDays ?? 0} trading days` },
      { l: 'Monthly avg P&L', v: money(x?.monthlyAvg, { sign: true }), c: pnlClass(x?.monthlyAvg) },
      { l: 'Best day', v: money(x?.bestDay?.netPnl, { sign: true }), c: 'text-gain', h: x?.bestDay ? date(x.bestDay.date) : undefined },
      { l: 'Worst day', v: money(x?.worstDay?.netPnl, { sign: true }), c: 'text-loss', h: x?.worstDay ? date(x.worstDay.date) : undefined },
    ] },
  ]
})

// Month-by-month improvement: net P&L bars, plus win rate and profit factor lines.
const trendOption = computed(() => {
  const c = chartColors(ui.theme)
  const rows = monthlyReq.data.value ?? []
  const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  return {
    legend: { top: 0, right: 0, icon: 'circle', itemWidth: 8, textStyle: { color: c.muted, fontSize: 11 } },
    grid: { top: 32 },
    tooltip: {
      formatter: (ps: any[]) => {
        const m = rows[ps[0].dataIndex]!
        return `${label(m.month)}<br/>Net <b>${money(m.netPnl, { sign: true })}</b><br/>Win rate ${pct(m.winRate)} · PF ${ratio(m.profitFactor)}<br/><span style="opacity:.6">${m.trades} trades · expectancy ${money(m.expectancy, { sign: true })}</span>`
      },
    },
    xAxis: { type: 'category', data: rows.map(m => label(m.month)) },
    yAxis: [
      { type: 'value', axisLabel: { formatter: (v: number) => money(v, { compact: true }) } },
      { type: 'value', min: 0, max: 100, axisLabel: { formatter: (v: number) => `${v}%` }, splitLine: { show: false } },
    ],
    series: [
      { name: 'Net P&L', type: 'bar', barMaxWidth: 26, data: rows.map(m => ({ value: toNum(m.netPnl), itemStyle: { color: toNum(m.netPnl) >= 0 ? c.gain : c.loss, borderRadius: 3, opacity: 0.85 } })) },
      { name: 'Win rate', type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 6, data: rows.map(m => (m.winRate === null ? null : toNum(m.winRate))), lineStyle: { color: c.brand, width: 2 }, itemStyle: { color: c.brand } },
    ],
  }
})
const monthlyRows = computed(() => monthlyReq.data.value ?? [])
const trendVerdict = computed(() => {
  const m = monthlyRows.value
  if (m.length < 2) return null
  const last = m[m.length - 1]!, prev = m[m.length - 2]!
  const d = toNum(last.netPnl) - toNum(prev.netPnl)
  return { better: d >= 0, d }
})
</script>

<template>
  <div class="space-y-5">
    <UiEmptyState v-if="summaryReq.error.value" class="card" tone="error" title="Couldn't load analytics" :description="apiErrorMessage(summaryReq.error.value)">
      <button class="btn-outline" @click="summaryReq.refresh()">Retry</button>
    </UiEmptyState>

    <section class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <UiStatTile label="Net P&L" :value="money(s?.netPnl, { sign: true })" :raw="s?.netPnl" tone="pnl" :loading="loading" :hint="`${money(s?.grossProfit)} won · −${money(s?.grossLoss)} lost`" />
      <UiStatTile label="Closed trades" :value="num(s?.totalTrades, 0)" :loading="loading" :hint="`${s?.wins ?? 0}W · ${s?.losses ?? 0}L · ${s?.breakeven ?? 0}BE`" />
      <UiStatTile label="Win rate" :value="pct(s?.winRate)" :loading="loading" :hint="`Profit factor ${ratio(s?.profitFactor)}`" />
      <UiStatTile label="Expectancy" :value="money(s?.expectancy, { sign: true })" :raw="s?.expectancy" tone="pnl" :loading="loading" :hint="`avg ${s?.avgR ? toNum(s.avgR).toFixed(2) : '—'}R per trade`" />
    </section>

    <section class="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <div v-for="g in groups" :key="g.title" class="card p-4">
        <div class="label mb-2">{{ g.title }}</div>
        <dl class="divide-y divide-line/60">
          <div v-for="i in g.items" :key="i.l" class="flex items-baseline justify-between gap-3 py-2">
            <dt class="text-[13px] text-muted">{{ i.l }}</dt>
            <dd class="text-right">
              <div v-if="loading" class="h-4 w-16 animate-pulse rounded bg-raised" />
              <template v-else>
                <div class="num font-medium" :class="i.c">{{ i.v }}</div>
                <div v-if="i.h" class="num text-[11px] text-muted">{{ i.h }}</div>
              </template>
            </dd>
          </div>
        </dl>
      </div>
    </section>

    <DashboardChartCard title="Month-by-month improvement" subtitle="Net P&L and win rate per IST month" :error="monthlyReq.error.value" @retry="monthlyReq.refresh()">
      <template #actions>
        <div v-if="trendVerdict" class="num rounded-md px-2 py-1 text-xs" :class="trendVerdict.better ? 'bg-gain/10 text-gain' : 'bg-loss/10 text-loss'">
          {{ trendVerdict.better ? '▲' : '▼' }} {{ money(Math.abs(trendVerdict.d)) }} vs previous month
        </div>
      </template>
      <UiChart :option="trendOption" height="280px" :loading="monthlyReq.pending.value && !monthlyReq.data.value" :empty="!monthlyRows.length && !monthlyReq.pending.value" />
    </DashboardChartCard>

    <AnalyticsBreakdownPanel />

    <section class="grid gap-3 xl:grid-cols-5">
      <AnalyticsPsychologyPanel class="xl:col-span-3" />
      <AnalyticsRrScatter class="xl:col-span-2" />
    </section>
  </div>
</template>
