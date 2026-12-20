<script setup lang="ts">
/**
 * AI review of one trade: Claude compares it with that day's pre-market plan, your strategy rules, your history for
 * the same setup and the chart screenshots on the trade. Saved on the trade (trade.aiReview), so it is paid once.
 */
import type { AiImage, SavedAi, TradeReviewResult } from '~/shared/ai'

const props = defineProps<{ tradeId: string; screenshots: number }>()
const { call } = useApi()
const { status, ask } = useAi()
const ui = useUiStore()

const review = ref<SavedAi<TradeReviewResult> | null>(null)
const busy = ref(false)
const err = ref('')
onMounted(async () => { review.value = await call<SavedAi<TradeReviewResult> | null>('ai.trade.get', { query: { tradeId: props.tradeId }, hideSnackbar: true }).catch(() => null) })

async function run() {
  busy.value = true; err.value = ''
  try {
    const ctx = await call<{ context: string; images: AiImage[] }>('ai.trade.context', { body: { tradeId: props.tradeId }, hideSnackbar: true })
    const out = await ask<TradeReviewResult>('trade', ctx.context, ctx.images)
    review.value = await call<SavedAi<TradeReviewResult>>('ai.trade.save', { body: { tradeId: props.tradeId, saved: { ...out, input: { screenshots: ctx.images.length } } }, hideSnackbar: true })
    ui.toast('AI review saved on this trade', 'success')
  } catch (e) { err.value = apiErrorMessage(e) } finally { busy.value = false }
}
const r = computed(() => review.value?.result)
const VERDICT = { RIGHT: { l: 'Right trade', c: 'bg-gain/10 text-gain border-gain/30' }, MIXED: { l: 'Mixed', c: 'bg-warn/10 text-warn border-warn/30' }, WRONG: { l: 'Wrong trade', c: 'bg-loss/10 text-loss border-loss/30' } } as const
const CHECK = { PASS: { i: 'check', c: 'text-gain', l: 'Pass' }, FAIL: { i: 'x', c: 'text-loss', l: 'Fail' }, UNCLEAR: { i: 'info', c: 'text-muted', l: 'Unclear' } } as const
</script>

<template>
  <section class="card p-5" aria-labelledby="ai-trade-title">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="ai-trade-title" class="flex items-center gap-2 font-semibold"><UiIcon name="sparkles" :size="17" class="text-brand" /> AI review: right or wrong?</h2>
        <p class="text-xs text-muted">
          Checks this trade against that day's pre-market plan, your strategy rules and your history for this setup.
          {{ screenshots ? `Reads ${screenshots} chart screenshot${screenshots > 1 ? 's' : ''}.` : 'Add the chart at entry / exit above so it can read the chart too.' }}
        </p>
      </div>
      <button class="btn-primary" :disabled="busy || status?.enabled === false" @click="run">
        <UiIcon name="sparkles" :size="16" /> {{ busy ? 'Reviewing…' : review ? 'Review again' : 'Review this trade' }}
      </button>
    </div>
    <p v-if="status?.enabled === false" class="mt-3 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-xs text-warn">AI is off. {{ status.reason }}</p>
    <p v-if="err" class="mt-3 text-xs text-loss" role="alert">{{ err }}</p>
    <div v-if="busy" class="mt-4 h-32 animate-pulse rounded-lg bg-raised/50" />

    <div v-else-if="r" class="mt-4 space-y-4">
      <div class="flex flex-wrap items-center gap-3">
        <span class="rounded-full border px-3 py-1 text-[13px] font-semibold" :class="VERDICT[r.verdict].c">{{ VERDICT[r.verdict].l }}</span>
        <p class="min-w-0 flex-1 text-[14px] leading-relaxed">{{ r.summary }}</p>
      </div>
      <ul class="divide-y divide-line rounded-lg border border-line" aria-label="Rule checks">
        <li v-for="(c, i) in r.checks" :key="i" class="flex gap-3 px-3 py-2 text-[13px]">
          <UiIcon :name="CHECK[c.result].i" :size="16" class="mt-0.5 shrink-0" :class="CHECK[c.result].c" />
          <span class="sr-only">{{ CHECK[c.result].l }}:</span>
          <span><span class="font-medium">{{ c.rule }}</span><span class="block text-xs text-muted">{{ c.why }}</span></span>
        </li>
      </ul>
      <div class="grid gap-3 md:grid-cols-2">
        <div v-if="r.chartReading" class="rounded-lg bg-raised/50 px-3 py-2 text-[13px]"><span class="label block">What the chart shows</span>{{ r.chartReading }}</div>
        <div class="rounded-lg bg-raised/50 px-3 py-2 text-[13px]"><span class="label block">Your history for this setup</span>{{ r.historyNote }}</div>
        <div v-if="r.biggestMistake" class="rounded-lg border border-loss/20 bg-loss/5 px-3 py-2 text-[13px]"><span class="label block text-loss">Biggest mistake</span>{{ r.biggestMistake }}</div>
        <div class="rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-[13px]"><span class="label block">Lesson for next time</span>{{ r.lesson }}</div>
      </div>
      <p class="num text-[11px] text-muted">{{ dateTime(review!.at) }} · {{ review!.model }} · {{ aiCostLabel(review) }}</p>
    </div>
  </section>
</template>
