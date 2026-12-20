<script setup lang="ts">
/**
 * "AI coach" on How I make & lose: Claude reads your exact stats + recent trades + written rules for the selected
 * period and says what to keep doing, what to stop, and which rules to add. Saved on today's daily note.
 */
import type { CoachResult, SavedAi } from '~/shared/ai'
import { istToday } from '~/utils/format'

const { call } = useApi()
const { status, ask } = useAi()
const filters = useFiltersStore()
const ui = useUiStore()

type Saved = SavedAi<CoachResult> & { date?: string; input?: { from: string | null; to: string | null; trades: number } }
const review = ref<Saved | null>(null)
const busy = ref(false)
const err = ref('')

onMounted(async () => {
  const d = await call<{ latestCoach: Saved | null }>('ai.day.get', { query: { date: istToday() }, hideSnackbar: true }).catch(() => null)
  review.value = d?.latestCoach ?? null
})

async function run() {
  busy.value = true; err.value = ''
  try {
    const q = filters.query as { from?: string; to?: string }
    const ctx = await call<{ context: string; closedTrades: number }>('ai.coach.context', { query: { from: q.from ?? '', to: q.to ?? '' }, hideSnackbar: true })
    if (ctx.closedTrades < 3) { err.value = 'Log at least 3 closed trades in this period first.'; return }
    const out = await ask<CoachResult>('coach', ctx.context)
    const saved: Saved = { ...out, input: { from: q.from ?? null, to: q.to ?? null, trades: ctx.closedTrades } }
    await call('ai.day.save', { body: { date: istToday(), field: 'aiCoach', saved }, hideSnackbar: true })
    review.value = { ...saved, date: istToday() }
    ui.toast('AI coach review ready', 'success')
  } catch (e) { err.value = apiErrorMessage(e) } finally { busy.value = false }
}
const r = computed(() => review.value?.result)
</script>

<template>
  <section class="card p-5" aria-labelledby="ai-coach-title">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="ai-coach-title" class="flex items-center gap-2 font-semibold"><UiIcon name="sparkles" :size="17" class="text-brand" /> AI coach</h2>
        <p class="text-xs text-muted">Claude reads your stats for this period, your recent trades and your strategy rules, then tells you what to keep and what to stop.</p>
      </div>
      <button class="btn-primary" :disabled="busy || status?.enabled === false" @click="run">
        <UiIcon name="sparkles" :size="16" /> {{ busy ? 'Reading your trades…' : review ? 'Review again' : 'Review my trading' }}
      </button>
    </div>
    <p v-if="status?.enabled === false" class="mt-3 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs text-warn">AI is off. {{ status.reason }}</p>
    <p v-if="err" class="mt-3 text-xs text-loss" role="alert">{{ err }}</p>
    <div v-if="busy" class="mt-4 h-40 animate-pulse rounded-lg bg-raised/50" />

    <div v-else-if="r" class="mt-4 space-y-4">
      <p class="text-[15px] font-medium leading-relaxed">{{ r.headline }}</p>
      <p v-if="r.dataWarning" class="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">{{ r.dataWarning }}</p>
      <div class="grid gap-4 lg:grid-cols-2">
        <div>
          <h3 class="flex items-center gap-1.5 text-[13px] font-semibold text-gain"><UiIcon name="trendUp" :size="15" /> Keep doing</h3>
          <ul class="mt-2 space-y-2">
            <li v-for="(k, i) in r.keepDoing" :key="i" class="rounded-lg border border-gain/20 bg-gain/5 px-3 py-2 text-[13px]"><span class="font-medium">{{ k.pattern }}</span><span class="mt-0.5 block text-xs text-muted">{{ k.evidence }}</span></li>
            <li v-if="!r.keepDoing.length" class="text-xs text-muted">Nothing clear yet.</li>
          </ul>
        </div>
        <div>
          <h3 class="flex items-center gap-1.5 text-[13px] font-semibold text-loss"><UiIcon name="trendDown" :size="15" /> Stop doing</h3>
          <ul class="mt-2 space-y-2">
            <li v-for="(k, i) in r.stopDoing" :key="i" class="rounded-lg border border-loss/20 bg-loss/5 px-3 py-2 text-[13px]"><span class="font-medium">{{ k.pattern }}</span><span class="mt-0.5 block text-xs text-muted">{{ k.evidence }}</span></li>
            <li v-if="!r.stopDoing.length" class="text-xs text-muted">Nothing clear yet.</li>
          </ul>
        </div>
      </div>
      <div v-if="r.patterns.length">
        <h3 class="text-[13px] font-semibold">Patterns in your behaviour</h3>
        <ul class="mt-1.5 list-disc space-y-1 pl-5 text-[13px]"><li v-for="(p, i) in r.patterns" :key="i">{{ p }}</li></ul>
      </div>
      <div v-if="r.rulesToAdd.length">
        <h3 class="text-[13px] font-semibold">Rules to add to your strategy</h3>
        <ul class="mt-1.5 space-y-1 text-[13px]"><li v-for="(p, i) in r.rulesToAdd" :key="i" class="flex gap-2"><UiIcon name="check" :size="15" class="mt-0.5 shrink-0 text-brand" />{{ p }}</li></ul>
      </div>
      <p class="rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-[13px]"><span class="font-semibold">Focus next week:</span> {{ r.nextFocus }}</p>
      <p class="num text-[11px] text-muted">
        {{ review!.date ? date(review!.date) : '' }} · {{ review!.input?.trades ?? '?' }} trades{{ review!.input?.from ? ` from ${date(review!.input.from)}` : '' }} · {{ review!.model }} · {{ aiCostLabel(review) }}
      </p>
    </div>
  </section>
</template>
