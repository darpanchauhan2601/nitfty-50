<script setup lang="ts">
/** Journal sidebar: the latest sessions, how they opened, what the scanner rule did and how your trades lined up. */
import type { Paged, Trade } from '~/types/domain'
import type { MarketDay } from '~/components/market/DayReview.vue'
import { istShift, istToday } from '~/utils/format'

const { call } = useApi()
const filters = useFiltersStore()
const entry = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const range = computed(() => ({ from: istShift(istToday(), -45), to: istToday(), entry: entry.value }))
const { data, pending } = useFetch('/api/scanner/days', { query: range, lazy: true, server: false })
const days = computed(() => (data.value?.days ?? []) as MarketDay[])
const idx = ref<number | null>(null)
watch(days, (d) => { if (d.length && (idx.value === null || idx.value < 0 || idx.value >= d.length)) idx.value = d.length - 1 }, { immediate: true })
const cur = computed(() => (idx.value !== null ? days.value[idx.value] ?? null : null))

const trades = ref<Trade[]>([])
const tLoading = ref(false)
watch(() => cur.value?.day, async (d) => {
  if (!d) return
  tLoading.value = true
  const q: Record<string, unknown> = { from: d, to: d, page: 1, size: 100, sort: 'openedAt', order: 'asc' }
  if (filters.accountId) q.accountId = filters.accountId
  trades.value = await call<Paged<Trade>>('trade.list', { query: q, hideSnackbar: true }).then(r => r.items).catch(() => [])
  tLoading.value = false
}, { immediate: true })
</script>

<template>
  <section class="card p-5" aria-labelledby="dr-title">
    <div class="mb-3 flex items-center justify-between gap-2">
      <div>
        <h2 id="dr-title" class="font-semibold">Session review</h2>
        <p class="text-xs text-muted">{{ cur ? date(cur.day) : 'Market vs the scanner rule vs you' }}</p>
      </div>
      <div class="flex items-center gap-1">
        <button class="btn-ghost p-2" aria-label="Previous session" :disabled="!idx" @click="idx = Math.max(0, (idx ?? 0) - 1)"><UiIcon name="chevronLeft" :size="16" /></button>
        <button class="btn-ghost p-2" aria-label="Next session" :disabled="idx === null || idx >= days.length - 1" @click="idx = (idx ?? 0) + 1"><UiIcon name="chevronRight" :size="16" /></button>
      </div>
    </div>
    <MarketDayReview :market="cur" :trades="trades" :entry="entry" :loading="pending && !data || tLoading" />
  </section>
</template>
