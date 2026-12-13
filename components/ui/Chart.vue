<script setup lang="ts">
/**
 * ECharts wrapper, rendered client-side only. Pass a normal ECharts `option`; theme-aware axis/grid/tooltip
 * defaults are merged underneath it. Use `chartColors()` in parents for gain/loss/brand colors.
 */
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { LineChart, BarChart, PieChart, HeatmapChart, ScatterChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, MarkLineComponent, VisualMapComponent, CalendarComponent } from 'echarts/components'
import VChart from 'vue-echarts'

use([CanvasRenderer, LineChart, BarChart, PieChart, HeatmapChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, MarkLineComponent, VisualMapComponent, CalendarComponent])

const props = withDefaults(defineProps<{ option: Record<string, any>; height?: string; loading?: boolean; empty?: boolean; emptyText?: string }>(), { height: '280px', emptyText: 'No data for this period' })
const ui = useUiStore()

const base = computed(() => {
  const c = chartColors(ui.theme)
  return {
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'Inter, ui-sans-serif, system-ui', color: c.muted },
    grid: { left: 8, right: 12, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', backgroundColor: c.surface, borderColor: c.line, textStyle: { color: c.ink, fontSize: 12 }, extraCssText: 'box-shadow:0 8px 24px rgba(0,0,0,.25);border-radius:8px;' },
    xAxis: { axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false }, axisLabel: { color: c.muted, fontSize: 11 }, splitLine: { show: false } },
    yAxis: { axisLine: { show: false }, axisLabel: { color: c.muted, fontSize: 11 }, splitLine: { lineStyle: { color: c.line, type: 'dashed' } } },
  }
})

function mergeAxis(b: any, o: any) {
  if (o === undefined) return undefined
  return Array.isArray(o) ? o.map(x => ({ ...b, ...x })) : { ...b, ...o }
}
const merged = computed(() => {
  const o = props.option
  return {
    ...base.value,
    ...o,
    tooltip: o.tooltip === false ? undefined : { ...base.value.tooltip, ...(o.tooltip ?? {}) },
    grid: { ...base.value.grid, ...(o.grid ?? {}) },
    xAxis: mergeAxis(base.value.xAxis, o.xAxis),
    yAxis: mergeAxis(base.value.yAxis, o.yAxis),
  }
})
</script>

<template>
  <div class="relative" :style="{ height }">
    <ClientOnly>
      <VChart v-if="!empty" :option="merged" autoresize class="h-full w-full" />
      <template #fallback><div class="h-full w-full animate-pulse rounded-lg bg-raised/60" /></template>
    </ClientOnly>
    <div v-if="loading" class="absolute inset-0 animate-pulse rounded-lg bg-raised/60" />
    <div v-else-if="empty" class="absolute inset-0 grid place-items-center text-[13px] text-muted">{{ emptyText }}</div>
  </div>
</template>
