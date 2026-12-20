<script setup lang="ts">
/** KPI tile. `tone="pnl"` colors the value by sign; `hint` adds a muted second line. */
defineProps<{ label: string; value: string; hint?: string; tone?: 'pnl' | 'neutral'; raw?: string | number | null; loading?: boolean }>()
</script>

<template>
  <div class="card p-4">
    <div class="label">{{ label }}</div>
    <div v-if="loading" class="mt-2 h-7 w-28 animate-pulse rounded bg-raised" />
    <div v-else class="num mt-1.5 whitespace-nowrap text-[22px] font-semibold tracking-tight" :class="tone === 'pnl' ? pnlClass(raw) : ''">{{ value }}</div>
    <div v-if="hint && !loading" class="num mt-1 text-xs text-muted">{{ hint }}</div>
  </div>
</template>
