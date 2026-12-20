<script setup lang="ts">
/** Per-trade journal: the "why" behind the trade, plan adherence, and psychology flags. */
import type { PsychologyFlag, Scale, TradeDetail, TradeJournal } from '~/types/domain'
import { MARKET_CONDITIONS, PSYCHOLOGY_FLAGS } from '~/types/domain'

const props = defineProps<{ trade: TradeDetail }>()
const { call } = useApi()

const blank = (): TradeJournal => ({
  tradeId: props.trade.id, entryReason: null, marketCondition: null, strategyFollowed: props.trade.strategyName ?? null,
  entryConfirmation: null, exitReason: null, followedPlan: null, movedStopLoss: null, exitedEarly: null,
  fomo: null, revenge: null, emotionallyStable: null, confidence: null, fearGreed: null,
  mistakes: [], lessons: null, improvements: null, notesHtml: null,
})

const loading = ref(true)
const loadError = ref<string | null>(null)
const j = ref<TradeJournal>(blank())
const savedSnapshot = ref('')
const saving = ref(false)
const lastSaved = ref<string | null>(null)

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const res = await call<TradeJournal | null>('journal.get', { query: { tradeId: props.trade.id }, hideSnackbar: true })
    j.value = { ...blank(), ...(res ?? {}), mistakes: res?.mistakes ?? [] }
    lastSaved.value = res?.updatedAt ?? null
  } catch (e: any) {
    if ((e?.statusCode ?? e?.response?.status) === 404) j.value = blank()
    else loadError.value = apiErrorMessage(e)
  } finally {
    savedSnapshot.value = JSON.stringify(j.value)
    loading.value = false
  }
}
onMounted(load)

const dirty = computed(() => !loading.value && JSON.stringify(j.value) !== savedSnapshot.value)

// Yes/no questions also toggle the matching psychology flag, so analytics stay consistent.
const yesNo: { k: 'followedPlan' | 'movedStopLoss' | 'exitedEarly' | 'fomo' | 'revenge' | 'emotionallyStable'; q: string; bad: boolean; flag?: PsychologyFlag }[] = [
  { k: 'followedPlan', q: 'Did I follow my trading plan?', bad: false },
  { k: 'movedStopLoss', q: 'Did I move my stop loss?', bad: true, flag: 'SL_VIOLATION' },
  { k: 'exitedEarly', q: 'Did I exit early?', bad: true, flag: 'EARLY_EXIT' },
  { k: 'fomo', q: 'Did I take this trade because of FOMO?', bad: true, flag: 'FOMO' },
  { k: 'revenge', q: 'Was it revenge trading?', bad: true, flag: 'REVENGE' },
  { k: 'emotionallyStable', q: 'Was I emotionally stable?', bad: false },
]
function setYesNo(k: typeof yesNo[number]['k'], v: boolean) {
  const cur = j.value[k]
  j.value[k] = cur === v ? null : v
  const item = yesNo.find(x => x.k === k)!
  if (item.flag) toggleFlag(item.flag, j.value[k] === true)
}
function toggleFlag(flag: PsychologyFlag, on?: boolean) {
  const has = j.value.mistakes.includes(flag)
  const want = on ?? !has
  if (want && !has) j.value.mistakes = [...j.value.mistakes, flag]
  if (!want && has) j.value.mistakes = j.value.mistakes.filter(m => m !== flag)
}
const scaleLabel = (v: Scale | null, lo: string, hi: string) => (v === null ? 'Not rated' : v <= 3 ? lo : v >= 8 ? hi : 'Balanced')

async function save() {
  saving.value = true
  try {
    const res = await call<TradeJournal>('journal.save', { body: { ...j.value, tradeId: props.trade.id }, save: true })
    j.value = { ...blank(), ...res, mistakes: res.mistakes ?? [] }
    savedSnapshot.value = JSON.stringify(j.value)
    lastSaved.value = res.updatedAt ?? new Date().toISOString()
  } catch { /* toast shown by useApi */ } finally { saving.value = false }
}
onBeforeRouteLeave(async () => {
  if (dirty.value && !(await useUiStore().confirm({ title: 'Discard journal changes?', message: 'You have unsaved journal edits for this trade.', confirmText: 'Discard', danger: true }))) return false
})
</script>

<template>
  <div>
    <div v-if="loading" class="space-y-3 p-5"><div v-for="i in 4" :key="i" class="h-16 animate-pulse rounded-lg bg-raised" /></div>
    <UiEmptyState v-else-if="loadError" tone="error" title="Couldn't load the journal" :description="loadError">
      <button class="btn-outline" @click="load">Retry</button>
    </UiEmptyState>

    <form v-else class="divide-y divide-line" @submit.prevent="save">
      <!-- Before / during -->
      <section class="grid gap-4 p-5 lg:grid-cols-2">
        <label class="block lg:col-span-2">
          <span class="label">Why did I enter this trade?</span>
          <textarea v-model="j.entryReason" rows="2" class="field mt-1.5 resize-y" placeholder="The thesis in one or two lines" />
        </label>
        <label class="block">
          <span class="label">Market condition</span>
          <select v-model="j.marketCondition" class="field mt-1.5"><option :value="null">—</option><option v-for="m in MARKET_CONDITIONS" :key="m.v" :value="m.v">{{ m.l }}</option></select>
        </label>
        <label class="block">
          <span class="label">Strategy I followed</span>
          <input v-model="j.strategyFollowed" class="field mt-1.5" placeholder="e.g. ORB breakout">
        </label>
        <label class="block">
          <span class="label">Entry confirmation</span>
          <textarea v-model="j.entryConfirmation" rows="2" class="field mt-1.5 resize-y" placeholder="Volume spike, close above VWAP…" />
        </label>
        <label class="block">
          <span class="label">Why did I exit?</span>
          <textarea v-model="j.exitReason" rows="2" class="field mt-1.5 resize-y" placeholder="Target hit, SL hit, time stop…" />
        </label>
      </section>

      <!-- Discipline -->
      <section class="p-5">
        <h3 class="label mb-3">Discipline check</h3>
        <div class="grid gap-2 md:grid-cols-2">
          <div v-for="y in yesNo" :key="y.k" class="flex items-center justify-between gap-3 rounded-lg border border-line px-3.5 py-2.5">
            <span :id="`jq-${y.k}`" class="text-[13px]">{{ y.q }}</span>
            <div class="flex shrink-0 rounded-md border border-line bg-raised p-0.5" role="radiogroup" :aria-labelledby="`jq-${y.k}`">
              <button v-for="v in [true, false]" :key="String(v)" type="button" role="radio" :aria-checked="j[y.k] === v"
                      class="min-h-[28px] rounded px-2.5 py-0.5 text-xs font-medium transition"
                      :class="j[y.k] === v ? ((v === y.bad) ? 'bg-loss/20 text-loss' : 'bg-gain/20 text-gain') : 'text-muted hover:text-ink'"
                      @click="setYesNo(y.k, v)">{{ v ? 'Yes' : 'No' }}</button>
            </div>
          </div>
        </div>
      </section>

      <!-- Emotions -->
      <section class="grid gap-6 p-5 md:grid-cols-2">
        <div>
          <div class="flex items-baseline justify-between"><span id="jq-confidence" class="label">Confidence level</span><span class="num text-xs text-muted">{{ j.confidence ?? '–' }}/10 · {{ scaleLabel(j.confidence, 'Low', 'High') }}</span></div>
          <div class="mt-2 grid grid-cols-10 gap-1" role="radiogroup" aria-labelledby="jq-confidence">
            <button v-for="n in 10" :key="n" type="button" role="radio" :aria-checked="j.confidence === n" :aria-label="`Confidence ${n} of 10`" class="num h-8 rounded-md text-xs font-medium transition"
                    :class="j.confidence !== null && n <= j.confidence ? 'bg-brand text-white' : 'bg-raised text-muted hover:text-ink'"
                    @click="j.confidence = (j.confidence === n ? null : n) as Scale | null">{{ n }}</button>
          </div>
        </div>
        <div>
          <div class="flex items-baseline justify-between"><span id="jq-feargreed" class="label">Fear ← → Greed</span><span class="num text-xs text-muted">{{ j.fearGreed ?? '–' }}/10 · {{ scaleLabel(j.fearGreed, 'Fearful', 'Greedy') }}</span></div>
          <div class="mt-2 grid grid-cols-10 gap-1" role="radiogroup" aria-labelledby="jq-feargreed">
            <button v-for="n in 10" :key="n" type="button" role="radio" :aria-checked="j.fearGreed === n" :aria-label="`Fear–greed ${n} of 10 (1 = fearful, 10 = greedy)`" class="num h-8 rounded-md text-xs font-medium transition"
                    :class="j.fearGreed === n ? (n <= 3 ? 'bg-brand text-white' : n >= 8 ? 'bg-warn text-black' : 'bg-gain text-white') : 'bg-raised text-muted hover:text-ink'"
                    @click="j.fearGreed = (j.fearGreed === n ? null : n) as Scale | null">{{ n }}</button>
          </div>
        </div>
      </section>

      <!-- Mistakes -->
      <section class="p-5">
        <h3 class="label mb-1">Psychological mistakes</h3>
        <p class="mb-3 text-xs text-muted">Tag every mistake that applied. Analytics shows the ₹ impact and frequency of each.</p>
        <div class="flex flex-wrap gap-2">
          <button v-for="p in PSYCHOLOGY_FLAGS" :key="p.v" type="button" :title="p.hint" :aria-pressed="j.mistakes.includes(p.v)"
                  class="min-h-[30px] rounded-full border px-3 py-1 text-xs font-medium transition"
                  :class="j.mistakes.includes(p.v) ? 'border-loss/40 bg-loss/15 text-loss' : 'border-line text-muted hover:border-muted hover:text-ink'"
                  @click="toggleFlag(p.v)">{{ p.l }}</button>
        </div>
      </section>

      <!-- Review -->
      <section class="grid gap-4 p-5 lg:grid-cols-2">
        <label class="block">
          <span class="label">What did I learn?</span>
          <textarea v-model="j.lessons" rows="3" class="field mt-1.5 resize-y" />
        </label>
        <label class="block">
          <span class="label">What should I improve next time?</span>
          <textarea v-model="j.improvements" rows="3" class="field mt-1.5 resize-y" />
        </label>
        <div class="lg:col-span-2">
          <span class="label">Notes</span>
          <TradeRichText v-model="j.notesHtml" class="mt-1.5" placeholder="Trade notes" />
        </div>
      </section>

      <div class="sticky bottom-0 flex items-center justify-between gap-3 bg-surface/95 px-5 py-3 backdrop-blur">
        <span class="text-xs text-muted">
          <template v-if="dirty"><span class="text-warn">●</span> Unsaved changes</template>
          <template v-else-if="lastSaved">Saved {{ dateTime(lastSaved) }}</template>
          <template v-else>Not journaled yet</template>
        </span>
        <button type="submit" class="btn-primary" :disabled="saving || !dirty">{{ saving ? 'Saving…' : 'Save journal' }}</button>
      </div>
    </form>
  </div>
</template>
