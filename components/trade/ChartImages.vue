<script setup lang="ts">
/** Trade detail: chart at entry / exit (start_trade_image / end_trade_image columns). Each change saves at once. */
import { TRADE_IMAGE_COLUMNS, TRADE_IMAGE_LABEL, type TradeImageColumn } from '~/shared/records'

const props = defineProps<{ tradeId: string }>()
const emit = defineEmits<{ (e: 'count', n: number): void }>()
const { call } = useApi()
const ui = useUiStore()
const images = reactive<Record<TradeImageColumn, string | null>>({ start_trade_image: null, end_trade_image: null })
const loading = ref(true)
const saving = ref<TradeImageColumn | null>(null)
const count = () => emit('count', TRADE_IMAGE_COLUMNS.filter(k => images[k]).length)

onMounted(async () => {
  const r = await call<Record<TradeImageColumn, string | null>>('trade.images', { query: { id: props.tradeId }, hideSnackbar: true }).catch(() => null)
  for (const k of TRADE_IMAGE_COLUMNS) images[k] = r?.[k] ?? null
  loading.value = false; count()
})
async function set(k: TradeImageColumn, v: string | null) {
  const before = images[k]
  images[k] = v; saving.value = k
  try {
    const r = await call<Record<string, string | null>>('trade.images.save', { body: { id: props.tradeId, [k]: v } })
    images[k] = r?.[k] ?? (v && !v.startsWith('data:') ? v : null) ?? v
    ui.toast(v ? `${TRADE_IMAGE_LABEL[k]} saved` : `${TRADE_IMAGE_LABEL[k]} removed`, 'success'); count()
  } catch { images[k] = before } finally { saving.value = null }
}
</script>

<template>
  <section class="card p-5" aria-labelledby="sec-charts">
    <h2 id="sec-charts" class="font-semibold">Chart at entry &amp; exit</h2>
    <p class="mb-4 mt-0.5 text-xs text-muted">The AI trade review reads these first.</p>
    <div class="grid gap-4 sm:grid-cols-2">
      <TradeChartImage
        v-for="k in TRADE_IMAGE_COLUMNS" :key="k" :label="TRADE_IMAGE_LABEL[k] + (saving === k ? ' · saving…' : '')"
        :model-value="images[k]" :loading="loading" @update:model-value="set(k, $event)"
      />
    </div>
  </section>
</template>
