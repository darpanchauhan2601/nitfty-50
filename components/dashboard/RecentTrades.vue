<script setup lang="ts">
import type { Paged, Trade } from '~/types/domain'

const { call } = useApi()
const filters = useFiltersStore()
const q = computed(() => ({ ...filters.query, page: 1, size: 8, sort: 'openedAt', order: 'desc' }))
const { data, pending, error, refresh } = await useAsyncData('dash-recent', () => call<Paged<Trade>>('trade.list', { query: q.value, hideSnackbar: true }), { watch: [q] })
const rows = computed(() => data.value?.items ?? [])
const statusClass = (s: string) => (s === 'OPEN' ? 'bg-brand/15 text-brand' : s === 'CANCELLED' ? 'bg-raised text-muted' : 'bg-raised text-ink')
</script>

<template>
  <div class="card flex min-w-0 flex-col">
    <div class="flex items-center justify-between border-b border-line px-4 py-3">
      <h3 class="font-medium">Recent trades</h3>
      <NuxtLink to="/trades" class="text-xs text-muted hover:text-ink">View all →</NuxtLink>
    </div>
    <div v-if="pending && !rows.length" class="space-y-2 p-4">
      <div v-for="i in 5" :key="i" class="h-9 animate-pulse rounded bg-raised" />
    </div>
    <UiEmptyState v-else-if="error" tone="error" title="Couldn't load trades" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <UiEmptyState v-else-if="!rows.length" title="No trades in this period" description="Log a trade to start building your journal.">
      <NuxtLink to="/trades/new" class="btn-primary">Add trade</NuxtLink>
    </UiEmptyState>
    <ul v-else class="divide-y divide-line/60">
      <li v-for="t in rows" :key="t.id">
        <NuxtLink :to="`/trades/${t.id}`" class="flex items-center gap-3 px-4 py-2.5 transition hover:bg-raised/60">
          <span class="w-10 rounded px-1.5 py-0.5 text-center text-[10px] font-semibold" :class="t.direction === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">{{ t.direction === 'BUY' ? 'LONG' : 'SHORT' }}</span>
          <div class="min-w-0 flex-1">
            <div class="truncate font-medium">{{ t.symbol }}</div>
            <div class="truncate text-xs text-muted">{{ dateTime(t.openedAt) }}<template v-if="t.strategyName"> · {{ t.strategyName }}</template></div>
          </div>
          <span class="rounded px-1.5 py-0.5 text-[10px] font-medium" :class="statusClass(t.status)">{{ t.status }}</span>
          <div class="w-28 text-right">
            <UiPnl :value="t.status === 'OPEN' ? t.unrealizedPnl : t.netPnl" />
            <div v-if="t.status === 'OPEN'" class="text-[10px] text-muted">unrealized</div>
          </div>
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
