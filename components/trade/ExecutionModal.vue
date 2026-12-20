<script setup lang="ts">
/** Add or edit one fill. execution.save returns the full TradeDetail with aggregates recalculated. */
import type { Execution, ExecutionInput, ExecutionSide, TradeDetail } from '~/types/domain'
import { replayFills, toNum, toScaled } from '~/utils/finance'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ trade: TradeDetail; execution?: Execution | null; side?: ExecutionSide }>()
const emit = defineEmits<{ (e: 'updated', t: TradeDetail): void }>()
const { call } = useApi()

const useLots = computed(() => toNum(props.trade.lotSize) > 0)
const f = reactive({ side: 'ENTRY' as ExecutionSide, at: '', price: '', lots: '', quantity: '', fees: '', note: '' })
const errors = ref<Record<string, string>>({})
const saving = ref(false)

watch(open, (o) => {
  if (!o) return
  const e = props.execution
  errors.value = {}
  f.side = e?.side ?? props.side ?? 'ENTRY'
  f.at = e ? utcToIstLocal(e.executedAt) : utcToIstLocal(new Date().toISOString())
  f.price = e?.price ?? (props.side === 'EXIT' && props.trade.currentMarketPrice ? props.trade.currentMarketPrice : '')
  f.lots = e?.lots ?? (props.side === 'EXIT' && useLots.value ? String(toNum(props.trade.openQty) / toNum(props.trade.lotSize)) : '1')
  f.quantity = e?.quantity ?? (props.side === 'EXIT' ? String(toNum(props.trade.openQty)) : '')
  f.fees = e?.fees && toNum(e.fees) ? e.fees : ''
  f.note = e?.note ?? ''
}, { immediate: true })

const quantity = computed(() => (useLots.value ? toNum(f.lots) * toNum(props.trade.lotSize) : toNum(f.quantity)))

/** Replay with this fill applied, to catch over-exits before the round trip. */
const projected = computed(() => {
  const others = props.trade.executions.filter(x => x.id !== props.execution?.id)
    .map(x => ({ at: x.executedAt, side: x.side, price: x.price, quantity: x.quantity }))
  const mine = f.at && toNum(f.price) > 0 && quantity.value > 0 ? [{ at: istLocalToUtc(f.at), side: f.side, price: f.price, quantity: String(quantity.value) }] : []
  const all = [...others, ...mine].sort((a, b) => a.at.localeCompare(b.at))
  return { state: replayFills(props.trade.direction, all), firstIsExit: all[0]?.side === 'EXIT' }
})

function validate() {
  const e: Record<string, string> = {}
  const pos = (v: string) => { const s = toScaled(v); return s !== null && s > 0n }
  if (!f.at) e.executedAt = 'Required'
  if (!pos(f.price)) e.price = 'Price must be > 0'
  if (useLots.value ? !pos(f.lots) : !pos(f.quantity)) e.quantity = useLots.value ? 'Lots must be > 0' : 'Quantity must be > 0'
  if (f.fees && (toScaled(f.fees) ?? -1n) < 0n) e.fees = 'Fees must be ≥ 0'
  if (!e.quantity && projected.value.state.overExit) e.quantity = 'Exits would exceed the open quantity at that time'
  if (projected.value.firstIsExit) e.executedAt = 'An exit cannot come before the first entry'
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate()) return
  saving.value = true
  const body: ExecutionInput = {
    ...(props.execution ? { id: props.execution.id } : {}),
    tradeId: props.trade.id, side: f.side, executedAt: istLocalToUtc(f.at),
    price: f.price.trim(), quantity: useLots.value ? String(quantity.value) : f.quantity.trim(),
    lots: useLots.value ? f.lots.trim() : null, fees: f.fees.trim() || '0', note: f.note.trim() || null,
  }
  try {
    const t = await call<TradeDetail>('execution.save', { body, save: true })
    emit('updated', t)
    open.value = false
  } catch (err: any) {
    const fields = (err?.data?.data ?? err?.data)?.error?.fields
    if (fields) errors.value = { ...errors.value, ...fields }
  } finally { saving.value = false }
}
</script>

<template>
  <UiModal v-model="open" :title="execution ? 'Edit execution' : f.side === 'EXIT' ? 'Add exit' : 'Add entry'" width="max-w-md">
    <form class="space-y-4" novalidate @submit.prevent="save">
      <div class="flex rounded-lg border border-line bg-raised p-0.5" role="radiogroup" aria-label="Fill side">
        <button v-for="s in (['ENTRY', 'EXIT'] as const)" :key="s" type="button" role="radio" :aria-checked="f.side === s" class="min-h-[36px] flex-1 rounded-md py-1.5 text-xs font-semibold transition"
                :class="f.side === s ? (s === 'ENTRY' ? 'bg-gain text-white' : 'bg-loss text-white') : 'text-muted hover:text-ink'" @click="f.side = s">
          {{ s === 'ENTRY' ? (trade.direction === 'BUY' ? 'Entry · Buy' : 'Entry · Sell') : (trade.direction === 'BUY' ? 'Exit · Sell' : 'Exit · Buy') }}
        </button>
      </div>
      <label class="block">
        <span class="label">Date & time (IST)</span>
        <input v-model="f.at" type="datetime-local" class="field num mt-1.5" :class="errors.executedAt ? 'border-loss' : ''">
        <span v-if="errors.executedAt" class="mt-1 block text-xs text-loss">{{ errors.executedAt }}</span>
      </label>
      <div class="grid grid-cols-2 gap-3">
        <label class="block">
          <span class="label">Price</span>
          <input v-model="f.price" inputmode="decimal" class="field num mt-1.5" :class="errors.price ? 'border-loss' : ''">
          <span v-if="errors.price" class="mt-1 block text-xs text-loss">{{ errors.price }}</span>
        </label>
        <label class="block">
          <span class="label">{{ useLots ? `Lots (× ${qty(trade.lotSize)})` : 'Quantity' }}</span>
          <input v-if="useLots" v-model="f.lots" inputmode="decimal" class="field num mt-1.5" :class="errors.quantity ? 'border-loss' : ''">
          <input v-else v-model="f.quantity" inputmode="decimal" class="field num mt-1.5" :class="errors.quantity ? 'border-loss' : ''">
          <span v-if="useLots" class="mt-1 block text-xs text-muted">= {{ qty(quantity) }} qty</span>
        </label>
      </div>
      <p v-if="errors.quantity" class="-mt-2 text-xs text-loss">{{ errors.quantity }}</p>
      <label class="block">
        <span class="label">Fees on this fill</span>
        <input v-model="f.fees" inputmode="decimal" placeholder="0.00" class="field num mt-1.5" :class="errors.fees ? 'border-loss' : ''">
        <span v-if="errors.fees" class="mt-1 block text-xs text-loss">{{ errors.fees }}</span>
        <span v-else class="mt-1 block text-xs text-muted">Leave empty if already counted in the trade's charges breakdown.</span>
      </label>
      <label class="block">
        <span class="label">Note</span>
        <input v-model="f.note" class="field mt-1.5" placeholder="Partial profit at first target, SL hit…">
      </label>
      <div class="num rounded-lg bg-raised/60 px-3 py-2.5 text-xs text-muted">
        After this fill: open qty <b class="text-ink">{{ qty(projected.state.openQty) }}</b> · avg entry
        <b class="text-ink">{{ projected.state.avgEntryPrice ? num(projected.state.avgEntryPrice, 4) : '—' }}</b> · realized
        <UiPnl :value="projected.state.realizedGross" />
      </div>
    </form>
    <template #footer>
      <button class="btn-ghost" @click="open = false">Cancel</button>
      <button class="btn-primary" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save' }}</button>
    </template>
  </UiModal>
</template>
