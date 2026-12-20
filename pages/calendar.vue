<script setup lang="ts">
import type { CalendarMonth } from '~/types/analytics'

definePageMeta({ title: 'Calendar', filters: true })
useHead({ title: 'Calendar · Ledger' })

const { call } = useApi()
const filters = useFiltersStore()
const route = useRoute()
const router = useRouter()

// Month comes from ?month=YYYY-MM so it survives reloads. Defaults to the current IST month.
const month = ref(typeof route.query.month === 'string' && /^\d{4}-\d{2}$/.test(route.query.month) ? route.query.month : istToday().slice(0, 7))
watch(month, m => router.replace({ query: { ...route.query, month: m } }))

// The calendar is month-based: it uses the account filter but not the global date range.
const q = computed(() => ({ month: month.value, ...(filters.accountId ? { accountId: filters.accountId } : {}) }))
const { data, pending, error, refresh } = await useAsyncData('calendar', () => call<CalendarMonth>('analytics.calendar', { query: q.value, hideSnackbar: true }), { watch: [q] })

// How each session opened and what the scanner's rule did (▲ gap up / ▬ flat / ▼ gap down, rule R).
const scanEntry = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const monthRange = computed(() => {
  const [y, m] = month.value.split('-').map(Number) as [number, number]
  return { from: `${month.value}-01`, to: `${month.value}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`, entry: scanEntry.value }
})
const { data: mkt } = useFetch('/api/scanner/days', { query: monthRange, lazy: true, server: false })
const marketMarks = computed(() => Object.fromEntries((mkt.value?.days ?? []).map(d => [d.day, { openType: d.open?.openType ?? null, gapPct: d.open?.gapPct ?? null, taken: d.rule.taken, totalR: d.rule.totalR }])))
const marketDay = computed(() => (selected.value ? mkt.value?.days.find(d => d.day === selected.value) ?? null : null))

function shift(n: number) {
  const [y, m] = month.value.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  month.value = d.toISOString().slice(0, 7)
}
const isCurrent = computed(() => month.value === istToday().slice(0, 7))
const monthLabel = computed(() => new Date(`${month.value}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }))

const selected = ref<string | null>(null)
const drawer = ref(false)
const selectedSummary = computed(() => (selected.value ? data.value?.days.find(d => d.date === selected.value) ?? null : null))
function select(d: string) { selected.value = d; drawer.value = true }

const t = computed(() => data.value?.totals)
const winRate = computed(() => (t.value?.trades ? (t.value.wins / t.value.trades) * 100 : null))
const greenDays = computed(() => (data.value?.days ?? []).filter(d => toNum(d.netPnl) > 0.005).length)
const redDays = computed(() => (data.value?.days ?? []).filter(d => toNum(d.netPnl) < -0.005).length)
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <button class="btn-outline p-2" aria-label="Previous month" @click="shift(-1)"><UiIcon name="chevronLeft" :size="16" /></button>
        <h2 class="min-w-[160px] text-center text-lg font-semibold tracking-tight">{{ monthLabel }}</h2>
        <button class="btn-outline p-2" aria-label="Next month" @click="shift(1)"><UiIcon name="chevronRight" :size="16" /></button>
        <button v-if="!isCurrent" class="btn-ghost text-xs" @click="month = istToday().slice(0, 7)">Today</button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="card flex items-center gap-4 px-4 py-2 text-xs">
          <div><span class="text-muted">Month</span> <span class="num ml-1 whitespace-nowrap text-sm font-semibold" :class="pnlClass(t?.netPnl)">{{ t ? money(t.netPnl, { sign: true }) : '—' }}</span></div>
          <div class="h-4 w-px bg-line" />
          <div class="num"><span class="text-muted">Trades</span> {{ t?.trades ?? 0 }}</div>
          <div class="num"><span class="text-muted">Win</span> {{ pct(winRate, 0) }}</div>
          <div class="num"><span class="text-gain">{{ greenDays }} green</span> · <span class="text-loss">{{ redDays }} red</span> <span class="text-muted">/ {{ t?.tradingDays ?? 0 }} days</span></div>
        </div>
      </div>
    </div>

    <UiEmptyState v-if="error" class="card" tone="error" title="Couldn't load the calendar" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <CalendarMonthGrid v-else :month="month" :data="data ?? null" :loading="pending" :selected="drawer ? selected : null" :market="marketMarks" @select="select" />

    <p class="text-xs text-muted">Days are grouped by exit date in IST (Asia/Kolkata). Click a day to see its trades and add a note.</p>

    <CalendarDayDrawer v-model="drawer" :date="selected" :summary="selectedSummary" :market="marketDay" :entry="scanEntry" />
  </div>
</template>
