<script setup lang="ts">
import type { PsychologyAnalytics } from '~/types/analytics'

const { call } = useApi()
const filters = useFiltersStore()
const ui = useUiStore()
const q = computed(() => filters.query)
const { data, pending, error, refresh } = await useAsyncData('an-psych', () => call<PsychologyAnalytics>('analytics.psychology', { query: q.value, hideSnackbar: true }), { watch: [q] })

// Ranked by ₹ loss impact, biggest first.
const rows = computed(() => [...(data.value?.rows ?? [])].sort((a, b) => toNum(b.lossImpact) - toNum(a.lossImpact)))
const top = computed(() => rows.value.find(r => toNum(r.lossImpact) > 0) ?? null)
// Each trade counted once, even when it carries several tags.
const taggedLoss = computed(() => toNum(data.value?.taggedLoss ?? 0))

const option = computed(() => {
  const c = chartColors(ui.theme)
  const r = [...rows.value].reverse() // horizontal bars: biggest on top
  return {
    tooltip: { formatter: (ps: any[]) => { const x = r[ps[0].dataIndex]!; return `${x.label}<br/>Loss impact <b>−${money(x.lossImpact)}</b><br/><span style="opacity:.6">${x.trades} trades · ${x.losingTrades} losers · ${pct(x.pctOfLosses)} of all losses</span>` } },
    grid: { left: 8, right: 56 },
    // Bars carry their own % labels; axis ticks would collide in this narrow column.
    xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: { type: 'category', data: r.map(x => x.label), splitLine: { show: false } },
    series: [{
      type: 'bar', barMaxWidth: 16,
      data: r.map(x => ({ value: toNum(x.lossImpact), itemStyle: { color: c.loss, opacity: 0.35 + 0.65 * (toNum(x.pctOfLosses) / 100 || 0), borderRadius: 3 } })),
      label: { show: true, position: 'right', color: c.muted, fontSize: 10, formatter: (p: any) => pct(r[p.dataIndex]!.pctOfLosses, 0) },
    }],
  }
})
</script>

<template>
  <div class="card min-w-0">
    <div class="border-b border-line px-4 py-3">
      <h3 class="font-medium">Why am I losing money?</h3>
      <p class="mt-0.5 text-xs text-muted">₹ impact of the psychological mistakes tagged in your journal</p>
    </div>
    <UiEmptyState v-if="error" tone="error" title="Couldn't load psychology analytics" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <UiEmptyState v-else-if="!pending && !rows.length" title="No mistakes tagged yet" description="Tag FOMO, revenge trades, early exits and so on in the trade journal to see their impact here." />
    <div v-else class="grid gap-4 p-4 lg:grid-cols-5">
      <div class="space-y-3 lg:col-span-2">
        <div v-if="top" class="rounded-lg border border-loss/30 bg-loss/5 p-3">
          <div class="label">Costliest mistake</div>
          <div class="mt-1 text-lg font-semibold">{{ top.label }}</div>
          <div class="num mt-0.5 text-[13px]"><span class="text-loss">−{{ money(top.lossImpact) }}</span> <span class="text-muted">across {{ top.losingTrades }} losing trades · {{ pct(top.pctOfLosses) }} of all losses</span></div>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="rounded-lg bg-raised/60 p-3">
            <div class="label">Loss from mistakes</div>
            <div class="num mt-1 font-semibold text-loss">−{{ money(taggedLoss) }}</div>
            <div class="num text-[11px] text-muted">of −{{ money(data?.totalGrossLoss) }} total loss</div>
          </div>
          <div class="rounded-lg bg-raised/60 p-3">
            <div class="label">Clean trades</div>
            <div class="num mt-1 font-semibold" :class="pnlClass(data?.clean.netPnl)">{{ money(data?.clean.netPnl, { sign: true }) }}</div>
            <div class="num text-[11px] text-muted">{{ data?.clean.trades ?? 0 }} trades · {{ pct(data?.clean.winRate) }} win</div>
          </div>
        </div>
        <table class="w-full text-[13px]">
          <thead><tr class="label"><th class="py-1.5 text-left font-medium">Mistake</th><th class="whitespace-nowrap pl-3 text-right font-medium">Freq</th><th class="whitespace-nowrap pl-3 text-right font-medium">Win %</th><th class="whitespace-nowrap pl-3 text-right font-medium">Avg loss</th></tr></thead>
          <tbody>
            <tr v-for="r in rows" :key="r.tag" class="border-t border-line/60">
              <td class="py-1.5">{{ r.label }}</td>
              <td class="num pl-3 text-right">{{ r.trades }}</td>
              <td class="num pl-3 text-right">{{ pct(r.winRate, 0) }}</td>
              <td class="num whitespace-nowrap pl-3 text-right text-loss">{{ r.avgLoss ? `−${money(r.avgLoss)}` : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="min-w-0 lg:col-span-3">
        <UiChart :option="option" :height="`${Math.max(220, rows.length * 34 + 30)}px`" :loading="pending && !data" />
      </div>
    </div>
  </div>
</template>
