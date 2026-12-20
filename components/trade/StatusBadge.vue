<script setup lang="ts">
import type { Direction, TradeStatus } from '~/types/domain'
const props = defineProps<{ status?: TradeStatus; direction?: Direction }>()
const cls = computed(() => {
  if (props.direction) return props.direction === 'BUY' ? 'bg-gain/10 text-gain ring-gain/25' : 'bg-loss/10 text-loss ring-loss/25'
  return { OPEN: 'bg-brand/10 text-brand ring-brand/25', CLOSED: 'bg-raised text-muted ring-line', CANCELLED: 'bg-warn/10 text-warn ring-warn/25' }[props.status ?? 'CLOSED']
})
const text = computed(() => props.direction ? props.direction : (props.status ?? ''))
</script>

<template>
  <span class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ring-1 ring-inset" :class="cls">{{ text }}</span>
</template>
