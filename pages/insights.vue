<script setup lang="ts">
/** How I make & lose money: plain-language findings plus the charts behind them. Closed trades in the selected period. */
import type { BreakdownRow } from '~/types/analytics'
import type { Insights, InsightFinding } from '~/services/compute/insights'
import { phrase } from '~/services/compute/insights'

definePageMeta({ title: 'How I make & lose', filters: true })
useHead({ title: 'How I make & lose · Ledger' })

const { call } = useApi()
const filters = useFiltersStore()
const ui = useUiStore()
const q = computed(() => filters.query)
const { data, pending, error, refresh } = await useAsyncData('insights', () => call<Insights>('analytics.insights', { query: q.value, hideSnackbar: true }), { watch: [q] })

const t = computed(() => data.value?.totals)
const hasTrades = computed(() => (t.value?.trades ?? 0) > 0)
const mins = (m: number | null | undefined) => (m === null || m === undefined ? '—' : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`)

/* ---------- charts ---------- */
const c = computed(() => chartColors(ui.theme))
const fmtCompact = (v: number) => money(v, { compact: true })

/** Every closed trade in order, green above / red below zero. */
const tradesOption = computed(() => {
  const rows = data.value?.trades ?? []
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => { const r = rows[p.dataIndex]!; return `${date(r.date)} · ${r.direction} ${r.label}<br/><b>${money(r.netPnl, { sign: true })}</b>` } },
    grid: { bottom: 4 },
    xAxis: { type: 'category', data: rows.map((_, i) => i + 1), axisLabel: { show: rows.length <= 40, fontSize: 10 }, name: '' },
    yAxis: { type: 'value', axisLabel: { formatter: fmtCompact } },
    series: [{ type: 'bar', barMaxWidth: 18, barCategoryGap: '25%', data: rows.map(r => ({ value: toNum(r.netPnl), itemStyle: { color: toNum(r.netPnl) >= 0 ? c.value.gain : c.value.loss, borderRadius: toNum(r.netPnl) >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] } })) }],
  }
})

/** Net P&L per group, as bars (horizontal when labels are long). */
function groupOption(rows: BreakdownRow[], horizontal = false) {
  const tip = (i: number) => { const r = rows[i]!; return `${r.label}<br/><b>${money(r.netPnl, { sign: true })}</b><br/><span style="opacity:.65">${r.trades} trades · ${r.wins}W / ${r.losses}L · ${pct(r.winRate)} win</span>` }
  const bars = rows.map(r => ({ value: toNum(r.netPnl), itemStyle: { color: toNum(r.netPnl) >= 0 ? c.value.gain : c.value.loss, borderRadius: 3 } }))
  const cat = { type: 'category', data: rows.map(r => r.label), axisLabel: { interval: 0, fontSize: 11 } }
  const val = { type: 'value', axisLabel: { formatter: fmtCompact } }
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => tip(p.dataIndex) },
    ...(horizontal ? { xAxis: val, yAxis: { ...cat, inverse: true } } : { xAxis: cat, yAxis: val }),
    series: [{ type: 'bar', barMaxWidth: 28, data: bars, label: { show: rows.length <= 6, position: horizontal ? 'right' : 'top', color: c.value.muted, fontSize: 10, formatter: (p: any) => fmtCompact(p.value) } }],
  }
}
const g = computed(() => data.value?.groups)
const charts = computed(() => [
  { key: 'position', title: 'BUY / SELL × CE / PE', subtitle: 'Which kind of option trade makes you money', rows: g.value?.position ?? [], horizontal: true },
  { key: 'exitType', title: 'How trades ended', subtitle: 'Pick “How did it end?” on each trade to fill this in', rows: g.value?.exitType ?? [], horizontal: true },
  { key: 'hour', title: 'Entry time (IST)', subtitle: 'Hour you entered', rows: g.value?.hour ?? [], horizontal: false },
  { key: 'dte', title: 'Days to expiry', subtitle: 'At entry. 0 DTE = expiry day', rows: g.value?.dte ?? [], horizontal: false },
  { key: 'weekday', title: 'Weekday', subtitle: 'Day you entered', rows: g.value?.weekday ?? [], horizontal: false },
  { key: 'strategy', title: 'Strategy', subtitle: 'Set under Advanced details on a trade', rows: g.value?.strategy ?? [], horizontal: true },
])

/** Avg win vs avg loss, side by side (one axis, same units). */
const sizeOption = computed(() => {
  const w = toNum(t.value?.avgWin), l = toNum(t.value?.avgLoss)
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}<br/><b>${money(p.value)}</b>` },
    grid: { left: 8, right: 56, top: 4, bottom: 4 },
    xAxis: { type: 'value', show: false },
    yAxis: { type: 'category', data: ['Average win', 'Average loss'], inverse: true, axisLabel: { fontSize: 12 } },
    series: [{ type: 'bar', barWidth: 18, data: [{ value: w, itemStyle: { color: c.value.gain, borderRadius: 3 } }, { value: l, itemStyle: { color: c.value.loss, borderRadius: 3 } }], label: { show: true, position: 'right', color: c.value.ink, fontSize: 11, formatter: (p: any) => money(p.value, { compact: true }) } }],
  }
})
const findingText = (f: InsightFinding) => phrase(f).replace(/^./, s => s.toUpperCase())
</script>

<template>
  <div class="space-y-4">
    <UiEmptyState v-if="error" tone="error" title="Couldn't load your trades" :description="apiErrorMessage(error)" class="card">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>

    <div v-else-if="!pending && !hasTrades" class="card">
      <UiEmptyState title="No closed trades in this period" description="Add your trades after the market closes (entry, exit, charges). This page then shows where your profit comes from and where you lose.">
        <NuxtLink to="/trades/new" class="btn-primary"><UiIcon name="plus" :size="16" /> Add trade</NuxtLink>
      </UiEmptyState>
    </div>

    <template v-else>
      <!-- Headline numbers -->
      <section class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <UiStatTile label="Net P&L" :value="money(t?.netPnl, { sign: true })" tone="pnl" :raw="t?.netPnl" :hint="`${t?.trades ?? 0} closed · ${t?.wins ?? 0}W / ${t?.losses ?? 0}L`" :loading="pending && !data" />
        <UiStatTile label="Total profit" :value="money(t?.grossProfit)" :hint="`from ${t?.wins ?? 0} winning trades`" tone="pnl" :raw="t?.grossProfit" :loading="pending && !data" />
        <UiStatTile label="Total loss" :value="t ? `−${money(t.grossLoss)}` : '—'" :hint="`from ${t?.losses ?? 0} losing trades · charges ${money(t?.charges)}`" tone="pnl" :raw="t ? -Number(t.grossLoss) : null" :loading="pending && !data" />
        <UiStatTile label="Win rate" :value="pct(t?.winRate)" :hint="t?.breakevenWinRate ? `break-even needs ${pct(t.breakevenWinRate, 0)}` : undefined" :loading="pending && !data" />
      </section>

      <AiCoachCard />

      <!-- Plain-language findings -->
      <section v-if="data?.sentences.length" class="card p-5">
        <h2 class="font-semibold">What your trades say</h2>
        <ul class="mt-3 space-y-2 text-[14px] leading-relaxed">
          <li v-for="(s, i) in data.sentences" :key="i" class="flex gap-2.5"><span class="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />{{ s }}</li>
        </ul>
      </section>

      <!-- Make vs lose -->
      <section class="grid gap-3 lg:grid-cols-2">
        <div class="card p-5">
          <h2 class="flex items-center gap-2 font-semibold"><UiIcon name="trendUp" :size="16" class="text-gain" /> How you make money</h2>
          <p class="mt-0.5 text-xs text-muted">Groups with at least {{ (t?.trades ?? 0) < 15 ? 2 : 3 }} trades, most profitable first</p>
          <ul v-if="data?.makers.length" class="mt-3 divide-y divide-line/60">
            <li v-for="f in data.makers" :key="f.dimension + f.label" class="flex items-center justify-between gap-3 py-2.5">
              <div class="min-w-0"><div class="truncate font-medium">{{ findingText(f) }}</div><div class="num text-xs text-muted">{{ f.trades }} trades · {{ pct(f.winRate) }} win</div></div>
              <UiPnl :value="f.netPnl" />
            </li>
          </ul>
          <p v-else class="mt-3 text-[13px] text-muted">No profitable pattern yet. Log a few more trades.</p>
        </div>
        <div class="card p-5">
          <h2 class="flex items-center gap-2 font-semibold"><UiIcon name="trendDown" :size="16" class="text-loss" /> How you lose money</h2>
          <p class="mt-0.5 text-xs text-muted">Groups that lose money overall, biggest loss first</p>
          <ul v-if="data?.leaks.length" class="mt-3 divide-y divide-line/60">
            <li v-for="f in data.leaks" :key="f.dimension + f.label" class="flex items-center justify-between gap-3 py-2.5">
              <div class="min-w-0"><div class="truncate font-medium">{{ findingText(f) }}</div><div class="num text-xs text-muted">{{ f.trades }} trades · {{ pct(f.winRate) }} win</div></div>
              <UiPnl :value="f.netPnl" />
            </li>
          </ul>
          <p v-else class="mt-3 text-[13px] text-muted">No losing pattern found in this period.</p>
        </div>
      </section>

      <!-- Every trade -->
      <DashboardChartCard title="Every closed trade" :subtitle="`${data?.trades.length ?? 0} trades in order · hover a bar for details`">
        <UiChart :option="tradesOption" height="240px" :loading="pending && !data" :empty="!data?.trades.length" />
      </DashboardChartCard>

      <!-- Habits -->
      <section class="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div class="card p-4">
          <div class="label">Average win vs loss</div>
          <UiChart :option="sizeOption" height="86px" :loading="pending && !data" />
          <div class="num text-xs text-muted">Payoff {{ t?.payoff ?? '—' }}×</div>
        </div>
        <div class="card p-4">
          <div class="label">Holding time</div>
          <div class="num mt-2 space-y-1 text-[13px]">
            <div class="flex justify-between"><span class="text-muted">Winners</span><span class="text-gain">{{ mins(data?.hold.winnersMin) }}</span></div>
            <div class="flex justify-between"><span class="text-muted">Losers</span><span class="text-loss">{{ mins(data?.hold.losersMin) }}</span></div>
          </div>
          <p class="mt-2 text-xs text-muted">Holding losers longer than winners usually means hoping instead of exiting.</p>
        </div>
        <div class="card p-4">
          <div class="label">Losses past your stop</div>
          <div class="num mt-1.5 text-[22px] font-semibold" :class="data?.discipline.beyondPlan.count ? 'text-loss' : ''">{{ data?.discipline.beyondPlan.count ?? 0 }}</div>
          <p class="num text-xs text-muted">{{ data?.discipline.beyondPlan.count ? `cost ${money(data.discipline.beyondPlan.extra)} more than planned` : 'Every loss stayed within planned risk' }}</p>
          <p v-if="data?.discipline.noStop.count" class="num mt-1 text-xs text-warn">{{ data.discipline.noStop.count }} trades had no stop loss ({{ money(data.discipline.noStop.netPnl, { sign: true }) }})</p>
        </div>
        <div class="card p-4">
          <div class="label">Winners closed before target</div>
          <div class="num mt-1.5 text-[22px] font-semibold">{{ data?.discipline.beforeTarget.count ?? 0 }}</div>
          <p class="num text-xs text-muted">{{ data?.discipline.beforeTarget.count ? `≈ ${money(data.discipline.beforeTarget.left)} left on the table` : 'No early exits on trades with a target' }}</p>
        </div>
      </section>

      <!-- Where it comes from -->
      <section class="grid gap-3 xl:grid-cols-2">
        <DashboardChartCard v-for="ch in charts" :key="ch.key" :title="ch.title" :subtitle="ch.subtitle">
          <UiChart :option="groupOption(ch.rows, ch.horizontal)" :height="ch.horizontal ? `${Math.max(140, ch.rows.length * 40 + 30)}px` : '220px'" :loading="pending && !data" :empty="!ch.rows.length" />
        </DashboardChartCard>
      </section>

      <!-- Mistakes -->
      <section v-if="data?.mistakes.length" class="card p-5">
        <h2 class="font-semibold">Mistakes from your journal</h2>
        <p class="mt-0.5 text-xs text-muted">Net P&amp;L of trades where you tagged each mistake</p>
        <ul class="mt-3 grid gap-x-6 sm:grid-cols-2">
          <li v-for="m in data.mistakes" :key="m.tag" class="flex items-center justify-between gap-3 border-b border-line/60 py-2">
            <span>{{ m.label }} <span class="num text-xs text-muted">× {{ m.count }}</span></span><UiPnl :value="m.netPnl" />
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
