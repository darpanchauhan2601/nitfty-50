<script setup lang="ts">
/** Side drawer for one IST day: its trades (trade.list from=to=date) and the daily note (dailynote.get/save). */
import type { DailyNote, DailyRow } from '~/types/analytics'
import type { Paged, Trade } from '~/types/domain'
import type { MarketDay } from '~/components/market/DayReview.vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ date: string | null; summary: DailyRow | null; market?: MarketDay | null; entry?: 'TOUCH' | 'CLOSE' }>()

const { call } = useApi()
const filters = useFiltersStore()

const trades = ref<Trade[]>([])
const tradesLoading = ref(false)
const tradesError = ref<unknown>(null)
const note = ref('')
const savedNote = ref('')
const noteLoading = ref(false)
const saving = ref(false)

async function load(d: string) {
  tradesLoading.value = true; tradesError.value = null; noteLoading.value = true
  const q: Record<string, unknown> = { from: d, to: d, page: 1, size: 100, sort: 'openedAt', order: 'asc' }
  if (filters.accountId) q.accountId = filters.accountId
  const [t, n] = await Promise.allSettled([
    call<Paged<Trade>>('trade.list', { query: q, hideSnackbar: true }),
    call<DailyNote | null>('dailynote.get', { query: { date: d }, hideSnackbar: true }),
  ])
  if (props.date !== d) return // the user switched days while loading
  if (t.status === 'fulfilled') trades.value = t.value.items
  else { trades.value = []; tradesError.value = t.reason }
  note.value = savedNote.value = n.status === 'fulfilled' ? (n.value?.content ?? '') : ''
  tradesLoading.value = false; noteLoading.value = false
}
watch(() => [props.date, open.value] as const, ([d, o]) => { if (d && o) load(d) }, { immediate: true })

const dirty = computed(() => note.value !== savedNote.value)
async function saveNote() {
  if (!props.date || !dirty.value) return
  saving.value = true
  try {
    const r = await call<DailyNote>('dailynote.save', { body: { date: props.date, content: note.value }, save: true })
    savedNote.value = r?.content ?? note.value
  } catch { /* toast already shown */ } finally { saving.value = false }
}

const title = computed(() => (props.date ? new Date(`${props.date}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''))
</script>

<template>
  <UiModal v-model="open" :title="title" drawer width="max-w-md">
    <div class="space-y-5">
      <div class="grid grid-cols-3 gap-2">
        <div class="rounded-lg bg-raised/60 p-3">
          <div class="label">Net P&L</div>
          <div class="num mt-1 font-semibold" :class="pnlClass(summary?.netPnl)">{{ summary ? money(summary.netPnl, { sign: true }) : '—' }}</div>
        </div>
        <div class="rounded-lg bg-raised/60 p-3">
          <div class="label">Trades</div>
          <div class="num mt-1 font-semibold">{{ summary?.trades ?? 0 }}</div>
        </div>
        <div class="rounded-lg bg-raised/60 p-3">
          <div class="label">W / L</div>
          <div class="num mt-1 font-semibold"><span class="text-gain">{{ summary?.wins ?? 0 }}</span> / <span class="text-loss">{{ summary?.losses ?? 0 }}</span></div>
        </div>
      </div>

      <div>
        <div class="mb-2 flex items-center justify-between">
          <h3 class="label">Trades</h3>
          <NuxtLink v-if="date" to="/trades/new" class="text-xs text-brand hover:underline">+ Add trade</NuxtLink>
        </div>
        <div v-if="tradesLoading" class="space-y-2"><div v-for="i in 3" :key="i" class="h-12 animate-pulse rounded-lg bg-raised" /></div>
        <UiEmptyState v-else-if="tradesError" tone="error" title="Couldn't load trades" :description="apiErrorMessage(tradesError)">
          <button class="btn-outline" @click="date && load(date)">Retry</button>
        </UiEmptyState>
        <p v-else-if="!trades.length" class="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-muted">No trades on this day.</p>
        <ul v-else class="divide-y divide-line/60 rounded-lg border border-line">
          <li v-for="t in trades" :key="t.id">
            <NuxtLink :to="`/trades/${t.id}`" class="flex items-center gap-3 px-3 py-2.5 transition hover:bg-raised/60">
              <span class="w-11 rounded px-1 py-0.5 text-center text-[10px] font-semibold" :class="t.direction === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">{{ t.direction === 'BUY' ? 'LONG' : 'SHORT' }}</span>
              <div class="min-w-0 flex-1">
                <div class="truncate font-medium">{{ t.symbol }}</div>
                <div class="num truncate text-xs text-muted">{{ dateTime(t.openedAt).split(', ').pop() }}<template v-if="t.strategyName"> · {{ t.strategyName }}</template> · {{ t.status }}</div>
              </div>
              <UiPnl :value="t.status === 'OPEN' ? t.unrealizedPnl : t.netPnl" />
            </NuxtLink>
          </li>
        </ul>
      </div>

      <div>
        <h3 class="label mb-2">Market &amp; the scanner rule</h3>
        <MarketDayReview :market="market ?? null" :trades="trades" :entry="entry ?? 'TOUCH'" :loading="tradesLoading" />
      </div>

      <div>
        <h3 class="label mb-2">Daily note</h3>
        <div v-if="noteLoading" class="h-32 animate-pulse rounded-lg bg-raised" />
        <textarea v-else v-model="note" rows="6" class="field resize-y" placeholder="Market context, how you felt, what you'd do differently…" />
      </div>
    </div>
    <template #footer>
      <button class="btn-ghost" @click="open = false">Close</button>
      <button class="btn-primary" :disabled="!dirty || saving" @click="saveNote">{{ saving ? 'Saving…' : 'Save note' }}</button>
    </template>
  </UiModal>
</template>
