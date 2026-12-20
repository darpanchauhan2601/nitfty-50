<script setup lang="ts">
import type { Paged } from '~/types/domain'
import { MISTAKE_LABELS, type JournalListItem, type MistakeTag, type Strategy } from '~/types/planning'
import { istShift, istToday } from '~/utils/format'

definePageMeta({ title: 'Trading Journal' })
useHead({ title: 'Trading Journal · Ledger' })

const { call } = useApi()

const f = reactive({
  from: istShift(istToday(), -29) as string,
  to: istToday() as string,
  followedPlan: '' as '' | 'true' | 'false',
  mistake: '' as '' | MistakeTag,
  strategyId: '' as string,
  q: '' as string,
})
const page = ref(1)
const size = 20
const q = refDebounced(toRef(f, 'q'), 300)
watch(() => [f.from, f.to, f.followedPlan, f.mistake, f.strategyId, q.value], () => { page.value = 1 })

const { data: strategies } = await useAsyncData('journal-strategies', () =>
  call<Strategy[]>('strategy.list', { query: { includeInactive: 'true' }, hideSnackbar: true }).catch(() => [] as Strategy[]), { default: () => [] as Strategy[] })

const { data, pending, error, refresh } = await useAsyncData('journal-list', () => call<Paged<JournalListItem>>('journal.list', {
  query: {
    from: f.from || undefined, to: f.to || undefined,
    followedPlan: f.followedPlan || undefined, mistake: f.mistake || undefined,
    strategyId: f.strategyId || undefined, q: q.value.trim() || undefined,
    page: page.value, size, sort: 'openedAt', order: 'desc',
  },
  hideSnackbar: true,
}), { watch: [() => f.from, () => f.to, () => f.followedPlan, () => f.mistake, () => f.strategyId, q, page], default: () => ({ items: [], page: 1, size, total: 0 }) as Paged<JournalListItem> })

const pages = computed(() => Math.max(1, Math.ceil(data.value.total / size)))
const hasFilters = computed(() => !!(f.followedPlan || f.mistake || f.strategyId || f.q))
function clearFilters() { Object.assign(f, { followedPlan: '', mistake: '', strategyId: '', q: '' }) }

// Group the page's entries by IST trading day for the timeline.
const istDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
const groups = computed(() => {
  const m = new Map<string, JournalListItem[]>()
  for (const e of data.value.items) {
    const k = istDay(e.openedAt)
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(e)
  }
  return [...m.entries()].map(([day, items]) => ({ day, items, net: items.reduce((a, b) => a + Number(b.netPnl), 0) }))
})
const dayLabel = (ymd: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${ymd}T00:00:00+05:30`))
</script>

<template>
  <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
    <div class="min-w-0 space-y-4">
      <div class="card flex flex-wrap items-end gap-3 p-3">
        <label class="block"><span class="label block">From</span><input v-model="f.from" type="date" class="field mt-1 py-1.5 text-xs" :max="f.to || undefined"></label>
        <label class="block"><span class="label block">To</span><input v-model="f.to" type="date" class="field mt-1 py-1.5 text-xs" :min="f.from || undefined"></label>
        <label class="block">
          <span class="label block">Plan</span>
          <select v-model="f.followedPlan" class="field mt-1 w-36 py-1.5 text-xs">
            <option value="">Any</option><option value="true">Followed plan</option><option value="false">Broke plan</option>
          </select>
        </label>
        <label class="block">
          <span class="label block">Mistake</span>
          <select v-model="f.mistake" class="field mt-1 w-40 py-1.5 text-xs">
            <option value="">Any</option>
            <option v-for="(l, k) in MISTAKE_LABELS" :key="k" :value="k">{{ l }}</option>
          </select>
        </label>
        <label class="block">
          <span class="label block">Strategy</span>
          <select v-model="f.strategyId" class="field mt-1 w-44 py-1.5 text-xs">
            <option value="">Any</option>
            <option v-for="s in strategies" :key="s.id" :value="s.id">{{ s.name }}</option>
          </select>
        </label>
        <label class="block min-w-[160px] flex-1">
          <span class="label block">Search</span>
          <div class="relative mt-1">
            <UiIcon name="search" :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input v-model="f.q" class="field py-1.5 pl-8 text-xs" placeholder="Symbol or text in notes">
          </div>
        </label>
        <button v-if="hasFilters" class="btn-ghost px-2 py-1.5 text-xs" @click="clearFilters">Clear</button>
      </div>

      <div v-if="pending && !data.items.length" class="space-y-3">
        <div v-for="i in 3" :key="i" class="card h-40 animate-pulse" />
      </div>
      <div v-else-if="error" class="card">
        <UiEmptyState tone="error" title="Couldn't load journal" :description="apiErrorMessage(error)"><button class="btn-outline" @click="refresh()">Retry</button></UiEmptyState>
      </div>
      <div v-else-if="!data.items.length" class="card">
        <UiEmptyState icon="journal" :title="hasFilters ? 'No entries match these filters' : 'No journal entries in this period'" description="Journal entries are written on each trade's page: why you entered, how you felt, what you learned.">
          <NuxtLink to="/trades" class="btn-outline">Go to trades</NuxtLink>
        </UiEmptyState>
      </div>

      <div v-else class="space-y-6" :class="pending ? 'opacity-60' : ''">
        <section v-for="g in groups" :key="g.day">
          <div class="mb-2 flex items-center gap-3">
            <h3 class="text-[13px] font-semibold">{{ dayLabel(g.day) }}</h3>
            <span class="text-xs text-muted">{{ g.items.length }} trade{{ g.items.length === 1 ? '' : 's' }}</span>
            <div class="h-px flex-1 bg-line" />
            <UiPnl :value="g.net" class="text-xs" />
          </div>
          <div class="space-y-3">
            <JournalEntryCard v-for="e in g.items" :key="e.id" :entry="e" />
          </div>
        </section>

        <div v-if="pages > 1" class="flex items-center justify-center gap-2 text-xs text-muted">
          <button class="btn-ghost px-2 py-1" :disabled="page <= 1 || pending" @click="page--"><UiIcon name="chevronLeft" :size="14" /></button>
          <span class="num">Page {{ page }} of {{ pages }} · {{ data.total }} entries</span>
          <button class="btn-ghost px-2 py-1" :disabled="page >= pages || pending" @click="page++"><UiIcon name="chevronRight" :size="14" /></button>
        </div>
      </div>
    </div>

    <div class="space-y-5 xl:self-start">
      <JournalPreMarketPlan />
      <JournalDayReviewCard />
      <JournalDailyNote />
    </div>
  </div>
</template>
