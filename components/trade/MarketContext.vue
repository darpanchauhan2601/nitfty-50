<script setup lang="ts">
/**
 * Trade detail: the market at this trade's entry/exit (zone, grade, rule match) from NSE candles, and the two
 * chart images drawn automatically when they're missing.
 */
import type { TradeDetail } from '~/types/domain'
import type { TradeAssist } from '~/server/utils/assist'
import type { TradeImageColumn } from '~/shared/records'
import { tradeSnapshotInput } from '~/utils/tradeSnapshotInput'

const props = defineProps<{ trade: TradeDetail; imageCount: number }>()
const emit = defineEmits<{ (e: 'images'): void }>()
const { call } = useApi()
const ui = useUiStore()
const snapshot = useTradeSnapshot()

const execs = computed(() => [...props.trade.executions].sort((a, b) => a.executedAt.localeCompare(b.executedAt)))
const first = computed(() => execs.value.find(e => e.side === 'ENTRY') ?? null)
const lastExit = computed(() => execs.value.filter(e => e.side === 'EXIT').at(-1) ?? null)
const q = computed(() => (first.value && props.trade.optionType
  ? {
      at: first.value.executedAt, exitAt: lastExit.value?.executedAt, direction: props.trade.direction, optionType: props.trade.optionType,
      strike: props.trade.strike ?? undefined, expiry: props.trade.expiry ?? undefined,
      entry: localStorage.getItem('tj-scan-entry') === 'CLOSE' ? 'CLOSE' : 'TOUCH', minRR: localStorage.getItem('tj-scan-minrr') ?? undefined,
    }
  : null))
const a = shallowRef<TradeAssist | null>(null)
const err = ref('')
const busy = ref(false)
async function load() {
  if (!q.value) { err.value = 'Needs an entry and CE/PE to look up the market.'; return }
  busy.value = true; err.value = ''
  try { a.value = await $fetch<TradeAssist>('/api/scanner/assist', { query: q.value }) } catch (e: any) { err.value = e?.data?.statusMessage ?? e?.message ?? 'Could not load market data' } finally { busy.value = false }
}
onMounted(load)

const saving = ref(false)
async function addImages() {
  const x = a.value
  if (!x) return
  saving.value = true
  try {
    const have = await call<Record<TradeImageColumn, string | null>>('trade.images', { query: { id: props.trade.id }, hideSnackbar: true }).catch(() => null)
    const body: Record<string, string> = { id: props.trade.id }
    const meta = { direction: props.trade.direction, name: x.contract?.symbol ?? props.trade.symbol, grade: props.trade.setupGrade }
    if (!have?.start_trade_image) { const u = snapshot.render(tradeSnapshotInput(x, false, meta)); if (u) body.start_trade_image = u }
    if (!have?.end_trade_image && x.chart.exitBars) { const u = snapshot.render(tradeSnapshotInput(x, true, meta)); if (u) body.end_trade_image = u }
    if (Object.keys(body).length === 1) { ui.toast('Both chart images are already there', 'info'); return }
    await call('trade.images.save', { body, message: 'Chart images added' })
    emit('images')
  } catch { /* toast shown */ } finally { saving.value = false }
}
</script>

<template>
  <section class="card p-5" aria-labelledby="sec-mkt">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 id="sec-mkt" class="flex items-center gap-2 font-semibold"><UiIcon name="chart-line" :size="16" class="text-brand" /> Market at entry</h2>
        <p class="text-xs text-muted">From NSE candles at this trade's times, with the levels as they stood then.</p>
      </div>
      <div class="flex gap-2">
        <button v-if="a && imageCount < 2" type="button" class="btn-outline px-3 py-1.5 text-[13px]" :disabled="saving" @click="addImages"><UiIcon name="sparkles" :size="14" /> {{ saving ? 'Adding…' : 'Add chart images' }}</button>
        <button type="button" class="btn-ghost px-2 py-1.5 text-[13px]" :disabled="busy" @click="load"><UiIcon name="refresh" :size="14" :class="busy ? 'animate-spin' : ''" /></button>
      </div>
    </div>
    <p v-if="err" class="text-[13px] text-warn">{{ err }}</p>
    <div v-else-if="!a" class="h-24 animate-pulse rounded-lg bg-raised/50" />
    <TradeMarketSummary v-else class="text-[13px]" :assist="a" :grade="trade.setupGrade" :fallback-name="trade.symbol" />
  </section>
</template>
