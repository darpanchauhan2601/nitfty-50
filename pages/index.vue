<script setup lang="ts">
import type { AnalyticsSummary, DailyRow, EquitySeries, MonthlyRow } from '~/types/analytics'

definePageMeta({ title: 'Dashboard', filters: true })
useHead({ title: 'Dashboard · Ledger' })

const { call } = useApi()
const filters = useFiltersStore()
const ui = useUiStore()
const q = computed(() => filters.query)
const opt = { hideSnackbar: true } as const

const summaryReq = await useAsyncData('dash-summary', () => call<AnalyticsSummary>('analytics.summary', { ...opt, query: q.value }), { watch: [q] })
const equityReq = await useAsyncData('dash-equity', () => call<EquitySeries>('analytics.equity', { ...opt, query: q.value }), { watch: [q] })
const dailyReq = await useAsyncData('dash-daily', () => call<DailyRow[]>('analytics.daily', { ...opt, query: q.value }), { watch: [q] })
const monthlyReq = await useAsyncData('dash-monthly', () => call<MonthlyRow[]>('analytics.monthly', { ...opt, query: q.value }), { watch: [q] })

const s = computed(() => summaryReq.data.value?.stats)
const cap = computed(() => summaryReq.data.value?.capital)
const per = computed(() => summaryReq.data.value?.periods)
const sLoading = computed(() => summaryReq.pending.value && !summaryReq.data.value)
const c = computed(() => chartColors(ui.theme))

const streakText = computed(() => {
  const st = s.value?.currentStreak
  if (!st?.kind || !st.count) return '—'
  return `${st.count} ${st.kind === 'WIN' ? (st.count > 1 ? 'wins' : 'win') : st.kind === 'LOSS' ? (st.count > 1 ? 'losses' : 'loss') : 'breakeven'}`
})
const streakTone = computed(() => (s.value?.currentStreak.kind === 'WIN' ? 'text-gain' : s.value?.currentStreak.kind === 'LOSS' ? 'text-loss' : 'text-muted'))

// ── Charts ──────────────────────────────────────────────────────────────
const shortDate = (d: string) => date(d).replace(/ \d{4}$/, '')
const moneyAxis = { axisLabel: { formatter: (v: number) => money(v, { compact: true }) } }
const signColor = (v: number) => (v >= 0 ? c.value.gain : c.value.loss)

const equityOption = computed(() => {
  const e = equityReq.data.value
  const pts = e?.points ?? []
  const byDate = new Map(pts.map(p => [p.date, toNum(p.equity)]))
  const flows = (e?.flows ?? []).filter(f => byDate.has(f.date))
  return {
    tooltip: { valueFormatter: (v: number) => money(v) },
    xAxis: { type: 'category', data: pts.map(p => p.date), boundaryGap: false, axisLabel: { formatter: shortDate } },
    yAxis: { type: 'value', scale: true, ...moneyAxis },
    series: [
      {
        name: 'Equity', type: 'line', data: pts.map(p => toNum(p.equity)), showSymbol: false, smooth: 0.2,
        lineStyle: { width: 2, color: c.value.brand },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${c.value.brand}55` }, { offset: 1, color: `${c.value.brand}00` }] } },
        markLine: { silent: true, symbol: 'none', lineStyle: { color: c.value.muted, type: 'dashed' }, label: { show: false }, data: [{ yAxis: toNum(e?.startEquity) }] },
      },
      {
        name: 'Capital flow', type: 'scatter', symbol: 'triangle', symbolSize: 10,
        data: flows.map(f => ({ value: [f.date, byDate.get(f.date)], itemStyle: { color: f.type === 'WITHDRAWAL' ? c.value.warn : c.value.gain }, flow: f })),
        tooltip: { trigger: 'item', formatter: (p: any) => `${p.data.flow.type} ${money(p.data.flow.amount)}<br/><span style="opacity:.6">${date(p.data.flow.date)} · excluded from P&L</span>` },
      },
    ],
  }
})

const cumReturnOption = computed(() => {
  const pts = equityReq.data.value?.points ?? []
  return {
    tooltip: { valueFormatter: (v: number) => `${v.toFixed(2)}%` },
    xAxis: { type: 'category', data: pts.map(p => p.date), boundaryGap: false, axisLabel: { formatter: shortDate } },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => `${v}%` } },
    series: [{ name: 'Return', type: 'line', showSymbol: false, data: pts.map(p => toNum(p.cumReturnPct)), lineStyle: { width: 2, color: c.value.gain }, areaStyle: { color: `${c.value.gain}22` } }],
  }
})

const dailyOption = computed(() => {
  const rows = dailyReq.data.value ?? []
  return {
    tooltip: { formatter: (ps: any[]) => { const r = rows[ps[0].dataIndex]!; return `${date(r.date)}<br/><b>${money(r.netPnl, { sign: true })}</b><br/><span style="opacity:.6">${r.trades} trades · ${r.wins}W / ${r.losses}L</span>` } },
    xAxis: { type: 'category', data: rows.map(r => r.date), axisLabel: { formatter: shortDate } },
    yAxis: { type: 'value', ...moneyAxis },
    series: [{ type: 'bar', barMaxWidth: 14, data: rows.map(r => ({ value: toNum(r.netPnl), itemStyle: { color: signColor(toNum(r.netPnl)), borderRadius: 2 } })) }],
  }
})

const monthlyOption = computed(() => {
  const rows = monthlyReq.data.value ?? []
  const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  return {
    tooltip: { valueFormatter: (v: number) => money(v, { sign: true }) },
    xAxis: { type: 'category', data: rows.map(r => label(r.month)) },
    yAxis: { type: 'value', ...moneyAxis },
    series: [{ name: 'Net P&L', type: 'bar', barMaxWidth: 28, data: rows.map(r => ({ value: toNum(r.netPnl), itemStyle: { color: signColor(toNum(r.netPnl)), borderRadius: 3 } })) }],
  }
})

const profitLossOption = computed(() => {
  const st = s.value
  const items = [
    { name: 'Gross profit', v: toNum(st?.grossProfit), color: c.value.gain },
    { name: 'Gross loss', v: -toNum(st?.grossLoss), color: c.value.loss },
    { name: 'Charges', v: -toNum(st?.charges), color: c.value.warn },
    { name: 'Net P&L', v: toNum(st?.netPnl), color: c.value.brand },
  ]
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}: <b>${money(p.value, { sign: true })}</b>` },
    grid: { left: 8, right: 24 },
    xAxis: { type: 'value', splitNumber: 3, ...moneyAxis },
    yAxis: { type: 'category', inverse: true, data: items.map(i => i.name), splitLine: { show: false } },
    series: [{ type: 'bar', barMaxWidth: 18, data: items.map(i => ({ value: i.v, itemStyle: { color: i.color, borderRadius: 3 } })) }],
  }
})

const winLossOption = computed(() => {
  const st = s.value
  return {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, textStyle: { color: c.value.muted, fontSize: 11 } },
    series: [{
      type: 'pie', radius: ['58%', '80%'], center: ['50%', '44%'], avoidLabelOverlap: true, padAngle: 2, itemStyle: { borderRadius: 4 },
      label: { show: true, position: 'center', formatter: () => `${st?.winRate ? toNum(st.winRate).toFixed(1) : '—'}%\nwin rate`, color: c.value.ink, fontSize: 15, fontWeight: 600, lineHeight: 20 },
      data: [
        { name: 'Wins', value: st?.wins ?? 0, itemStyle: { color: c.value.gain } },
        { name: 'Losses', value: st?.losses ?? 0, itemStyle: { color: c.value.loss } },
        { name: 'Breakeven', value: st?.breakeven ?? 0, itemStyle: { color: c.value.muted } },
      ],
    }],
  }
})

const noEquity = computed(() => !(equityReq.data.value?.points?.length))
const noDaily = computed(() => !(dailyReq.data.value?.length))
const noMonthly = computed(() => !(monthlyReq.data.value?.length))
const noTrades = computed(() => !s.value?.totalTrades)
</script>

<template>
  <div class="space-y-5">
    <DashboardRiskBanner />
    <DashboardStrategyPanel />
    <MarketNextDayOutlook compact />

    <UiEmptyState v-if="summaryReq.error.value" tone="error" title="Couldn't load your performance summary" :description="apiErrorMessage(summaryReq.error.value)" class="card">
      <button class="btn-outline" @click="summaryReq.refresh()">Retry</button>
    </UiEmptyState>

    <!-- Account & P&L headline -->
    <section class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div class="card relative overflow-hidden p-4 sm:col-span-2">
        <div class="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-brand/10 blur-2xl" />
        <div class="label">Current account balance</div>
        <div v-if="sLoading" class="mt-2 h-9 w-48 animate-pulse rounded bg-raised" />
        <div v-else class="num mt-1 text-[32px] font-semibold tracking-tight">{{ money(cap?.currentBalance) }}</div>
        <div class="mt-3 grid grid-cols-3 gap-3 text-xs">
          <div>
            <div class="text-muted">Trading capital</div>
            <div class="num mt-0.5 font-medium">{{ money(cap?.netCapital) }}</div>
          </div>
          <div>
            <div class="text-muted">Realized P&L</div>
            <div class="num mt-0.5 font-medium" :class="pnlClass(cap?.realizedPnl)">{{ money(cap?.realizedPnl, { sign: true }) }}</div>
          </div>
          <div>
            <div class="text-muted">Unrealized · {{ cap?.openTrades ?? 0 }} open</div>
            <div class="num mt-0.5 font-medium" :class="pnlClass(cap?.unrealizedPnl)">{{ money(cap?.unrealizedPnl, { sign: true }) }}</div>
          </div>
        </div>
        <div class="num mt-3 text-[11px] text-muted">
          Deposits {{ money(cap?.deposits) }} · Withdrawals {{ money(cap?.withdrawals) }}<template v-if="toNum(cap?.adjustments) !== 0"> · Adjustments {{ money(cap?.adjustments, { sign: true }) }}</template>
        </div>
      </div>
      <UiStatTile label="Net P&L (period)" :value="money(s?.netPnl, { sign: true })" :raw="s?.netPnl" tone="pnl" :loading="sLoading" :hint="`after ${money(s?.charges)} charges`" />
      <div class="card p-4">
        <div class="label">Today · Week · Month</div>
        <div v-if="sLoading" class="mt-2 h-7 w-28 animate-pulse rounded bg-raised" />
        <template v-else>
          <div class="num mt-1.5 text-[22px] font-semibold tracking-tight" :class="pnlClass(per?.today)">{{ money(per?.today, { sign: true }) }}</div>
          <div class="num mt-1 flex gap-3 text-xs">
            <span class="text-muted">W <span :class="pnlClass(per?.week)">{{ money(per?.week, { sign: true, compact: true }) }}</span></span>
            <span class="text-muted">M <span :class="pnlClass(per?.month)">{{ money(per?.month, { sign: true, compact: true }) }}</span></span>
          </div>
        </template>
      </div>
    </section>

    <!-- Performance KPIs -->
    <section class="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-8">
      <UiStatTile label="Total trades" :value="num(s?.totalTrades, 0)" :loading="sLoading" :hint="`${s?.breakeven ?? 0} breakeven`" />
      <UiStatTile label="Winning" :value="num(s?.wins, 0)" :loading="sLoading" :hint="pct(s?.winRate)" />
      <UiStatTile label="Losing" :value="num(s?.losses, 0)" :loading="sLoading" :hint="pct(s?.lossRate)" />
      <UiStatTile label="Win rate" :value="pct(s?.winRate)" :loading="sLoading" />
      <UiStatTile label="Profit factor" :value="ratio(s?.profitFactor)" :loading="sLoading" :hint="s && s.profitFactor === null && s.wins > 0 ? 'no losing trades' : undefined" />
      <UiStatTile label="Avg win" :value="money(s?.avgWin)" :loading="sLoading" />
      <UiStatTile label="Avg loss" :value="s?.avgLoss ? money(-toNum(s.avgLoss)) : '—'" :loading="sLoading" />
      <div class="card p-4">
        <div class="label">Current streak</div>
        <div v-if="sLoading" class="mt-2 h-7 w-20 animate-pulse rounded bg-raised" />
        <div v-else class="num mt-1.5 text-[22px] font-semibold tracking-tight" :class="streakTone">{{ streakText }}</div>
        <div class="num mt-1 text-xs text-muted">best {{ s?.maxWinStreak ?? 0 }}W · worst {{ s?.maxLossStreak ?? 0 }}L</div>
      </div>
    </section>

    <!-- Equity curve + drawdown -->
    <section class="grid gap-3 xl:grid-cols-3">
      <DashboardChartCard class="xl:col-span-2" title="Equity curve" subtitle="Trading P&L only · ▲ deposits / withdrawals are markers, not jumps" :error="equityReq.error.value" @retry="equityReq.refresh()">
        <template #actions>
          <div class="text-right">
            <div class="label">Max drawdown</div>
            <div class="num text-sm font-semibold text-loss">{{ s ? `−${money(s.maxDrawdown)}` : '—' }} <span class="text-xs font-normal text-muted">{{ pct(s?.maxDrawdownPct) }}</span></div>
          </div>
        </template>
        <UiChart :option="equityOption" height="300px" :loading="equityReq.pending.value && !equityReq.data.value" :empty="noEquity && !equityReq.pending.value" />
      </DashboardChartCard>
      <DashboardChartCard title="Wins vs losses" :subtitle="`${s?.totalTrades ?? 0} closed trades`" :error="summaryReq.error.value" @retry="summaryReq.refresh()">
        <UiChart :option="winLossOption" height="300px" :loading="sLoading" :empty="noTrades && !sLoading" />
      </DashboardChartCard>
    </section>

    <section class="grid gap-3 xl:grid-cols-2">
      <DashboardChartCard title="Daily P&L" subtitle="Net, by IST trading day" :error="dailyReq.error.value" @retry="dailyReq.refresh()">
        <UiChart :option="dailyOption" height="240px" :loading="dailyReq.pending.value && !dailyReq.data.value" :empty="noDaily && !dailyReq.pending.value" />
      </DashboardChartCard>
      <DashboardChartCard title="Monthly P&L" :error="monthlyReq.error.value" @retry="monthlyReq.refresh()">
        <UiChart :option="monthlyOption" height="240px" :loading="monthlyReq.pending.value && !monthlyReq.data.value" :empty="noMonthly && !monthlyReq.pending.value" />
      </DashboardChartCard>
    </section>

    <section class="grid gap-3 xl:grid-cols-3">
      <DashboardChartCard title="Profit vs loss" subtitle="Gross figures for the period" :error="summaryReq.error.value" @retry="summaryReq.refresh()">
        <UiChart :option="profitLossOption" height="260px" :loading="sLoading" :empty="noTrades && !sLoading" />
      </DashboardChartCard>
      <DashboardChartCard title="Cumulative return" subtitle="Net P&L ÷ starting equity" :error="equityReq.error.value" @retry="equityReq.refresh()">
        <UiChart :option="cumReturnOption" height="260px" :loading="equityReq.pending.value && !equityReq.data.value" :empty="noEquity && !equityReq.pending.value" />
      </DashboardChartCard>
      <DashboardRecentTrades />
    </section>
  </div>
</template>
