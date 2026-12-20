<script setup lang="ts">
/**
 * Planned vs actual R:R for every closed trade in the range (no page cap: trades are already in the browser).
 * planned = plannedReward ÷ plannedRisk, actual = rMultiple (net ÷ planned risk, computed in services/derive.ts).
 * Trades without planned risk/reward are skipped.
 */
import { derivedTrades } from '~/services/local/lookups'
import { closedInRange } from '~/services/compute/analytics'

const filters = useFiltersStore()
const ui = useUiStore()
const q = computed(() => ({ ...filters.query }))
const { data, pending, error, refresh } = await useAsyncData('an-rr', async () => ({ items: closedInRange(await derivedTrades(), q.value) }), { watch: [q] })

const points = computed(() => (data.value?.items ?? [])
  .filter(t => toNum(t.plannedRisk) > 0 && t.plannedReward !== null && t.rMultiple !== null)
  .map(t => ({ id: t.id, symbol: t.symbol, planned: toNum(t.plannedReward) / toNum(t.plannedRisk), actual: toNum(t.rMultiple) })))

const avgPlanned = computed(() => (points.value.length ? points.value.reduce((a, p) => a + p.planned, 0) / points.value.length : null))
const avgActual = computed(() => (points.value.length ? points.value.reduce((a, p) => a + p.actual, 0) / points.value.length : null))
const reachedPlan = computed(() => (points.value.length ? (points.value.filter(p => p.actual >= p.planned).length / points.value.length) * 100 : null))

const option = computed(() => {
  const c = chartColors(ui.theme)
  const max = Math.max(3, ...points.value.map(p => Math.max(p.planned, Math.abs(p.actual))))
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => `${p.data.symbol}<br/>Planned ${p.data.value[0].toFixed(2)}R → actual <b>${p.data.value[1].toFixed(2)}R</b>` },
    grid: { left: 8, right: 16, top: 36, bottom: 24 },
    xAxis: { type: 'value', name: 'Planned R:R', nameLocation: 'middle', nameGap: 26, min: 0, max: Math.ceil(max), splitLine: { show: true, lineStyle: { color: c.line, type: 'dashed' } }, nameTextStyle: { color: c.muted, fontSize: 11 } },
    yAxis: { type: 'value', name: 'Actual R', nameTextStyle: { color: c.muted, fontSize: 11 } },
    series: [
      { type: 'scatter', symbolSize: 8, data: points.value.map(p => ({ value: [p.planned, p.actual], symbol: p.symbol, itemStyle: { color: p.actual >= p.planned ? c.gain : p.actual >= 0 ? c.warn : c.loss, opacity: 0.8 } })) },
      { type: 'line', silent: true, showSymbol: false, data: [[0, 0], [Math.ceil(max), Math.ceil(max)]], lineStyle: { color: c.muted, type: 'dashed', width: 1 }, tooltip: { show: false } },
    ],
  }
})
</script>

<template>
  <div class="card min-w-0 p-4">
    <div class="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-medium">Planned vs actual risk:reward</h3>
        <p class="mt-0.5 text-xs text-muted">Above the dashed line = you beat your plan</p>
      </div>
      <div class="num flex gap-4 text-xs">
        <div><div class="text-muted">Avg planned</div><div class="font-medium">{{ avgPlanned === null ? '—' : `${avgPlanned.toFixed(2)}R` }}</div></div>
        <div><div class="text-muted">Avg actual</div><div class="font-medium" :class="pnlClass(avgActual)">{{ avgActual === null ? '—' : `${avgActual.toFixed(2)}R` }}</div></div>
        <div><div class="text-muted">Hit plan</div><div class="font-medium">{{ pct(reachedPlan, 0) }}</div></div>
      </div>
    </div>
    <UiEmptyState v-if="error" tone="error" title="Couldn't load trades" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <UiChart v-else :option="option" height="280px" :loading="pending && !data" :empty="!points.length && !pending" empty-text="No closed trades with planned risk & reward" />
  </div>
</template>
