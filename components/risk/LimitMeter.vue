<script setup lang="ts">
import type { RiskLimitStatus } from '~/types/planning'
import { toNum } from '~/utils/finance'

const props = defineProps<{ limit: RiskLimitStatus }>()

const used = computed(() => (props.limit.pctUsed === null ? 0 : Math.min(100, Math.max(0, toNum(props.limit.pctUsed)))))
const tone = computed(() => (props.limit.breached ? 'loss' : props.limit.warning ? 'warn' : 'gain'))
const fmt = (v: string | null) => {
  if (v === null) return '—'
  if (props.limit.unit === 'INR') return money(v)
  if (props.limit.unit === 'PCT') return pct(v, 2)
  return num(v, 0)
}
</script>

<template>
  <div class="rounded-lg border p-3.5 transition" :class="limit.breached ? 'border-loss/40 bg-loss/5' : limit.warning ? 'border-warn/40 bg-warn/5' : 'border-line bg-raised/30'">
    <div class="flex items-center justify-between gap-2">
      <span class="text-[13px] font-medium">{{ limit.label }}</span>
      <span v-if="limit.limit === null" class="text-[11px] text-muted">Not set</span>
      <span v-else-if="limit.breached" class="inline-flex items-center gap-1 rounded-full bg-loss/15 px-2 py-0.5 text-[11px] font-medium text-loss"><UiIcon name="alert" :size="12" /> Breached</span>
      <span v-else-if="limit.warning" class="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-medium text-warn"><UiIcon name="alert" :size="12" /> Near limit</span>
      <span v-else class="inline-flex items-center gap-1 rounded-full bg-gain/15 px-2 py-0.5 text-[11px] font-medium text-gain"><UiIcon name="check" :size="12" /> OK</span>
    </div>
    <div class="num mt-2 flex items-baseline justify-between text-xs">
      <span class="text-ink">{{ fmt(limit.current) }}</span>
      <span class="text-muted">of {{ fmt(limit.limit) }}</span>
    </div>
    <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
      <div class="h-full rounded-full transition-[width] duration-500" :class="{ 'bg-loss': tone === 'loss', 'bg-warn': tone === 'warn', 'bg-gain': tone === 'gain' }" :style="{ width: `${limit.limit === null ? 0 : used}%` }" />
    </div>
  </div>
</template>
