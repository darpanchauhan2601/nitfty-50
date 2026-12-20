<script setup lang="ts">
import type { Direction, OptionType } from '~/types/domain'
import { strikeError } from '~/utils/nifty'
import type { Setup, Strategy, WatchlistItem, WatchlistItemInput, WatchStatus } from '~/types/planning'
import { riskReward } from '~/utils/finance'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ item: WatchlistItem | null; watchlistId: string; strategies: Strategy[]; setups: Setup[] }>()
const emit = defineEmits<{ (e: 'saved', i: WatchlistItem): void }>()
const { call } = useApi()

type Form = { expiry: string; strike: string; optionType: OptionType; direction: Direction; lots: string; plannedEntry: string; plannedStopLoss: string; plannedTarget: string; strategyId: string | null; setupId: string | null; notes: string; status: WatchStatus }
const blank = (): Form => ({ expiry: '', strike: '', optionType: 'CE', direction: 'BUY', lots: '', plannedEntry: '', plannedStopLoss: '', plannedTarget: '', strategyId: null, setupId: null, notes: '', status: 'WATCHING' })
const form = ref<Form>(blank())
const errors = ref<Record<string, string>>({})
const busy = ref(false)

watch(open, (o) => {
  if (!o) return
  errors.value = {}
  const i = props.item
  form.value = i
    ? { expiry: i.expiry ?? '', strike: i.strike ?? '', optionType: i.optionType ?? 'CE', direction: i.direction, lots: i.lots ?? '', plannedEntry: i.plannedEntry ?? '', plannedStopLoss: i.plannedStopLoss ?? '', plannedTarget: i.plannedTarget ?? '', strategyId: i.strategyId, setupId: i.setupId, notes: i.notes ?? '', status: i.status }
    : blank()
}, { immediate: true })

const strategySetups = computed(() => props.setups.filter(s => s.isActive && (!form.value.strategyId || s.strategyId === form.value.strategyId)))
watch(() => form.value.strategyId, () => {
  if (form.value.setupId && !strategySetups.value.some(s => s.id === form.value.setupId)) form.value.setupId = null
})

const rr = computed(() => {
  const e = Number(form.value.plannedEntry), s = Number(form.value.plannedStopLoss), t = Number(form.value.plannedTarget)
  if (!form.value.plannedEntry || !form.value.plannedStopLoss || !form.value.plannedTarget) return undefined
  return riskReward(form.value.direction, e, s, t)
})

function validate() {
  const e: Record<string, string> = {}
  const f = form.value
  if (!f.expiry) e.expiry = 'Pick the expiry date'
  const se = strikeError(f.strike); if (se) e.strike = se
  if (f.lots !== '' && !(Number(f.lots) > 0)) e.lots = 'Lots must be above 0'
  for (const k of ['plannedEntry', 'plannedStopLoss', 'plannedTarget'] as const) {
    if (f[k] !== '' && !(Number(f[k]) > 0)) e[k] = 'Must be a positive premium'
  }
  if (!e.plannedEntry && !e.plannedStopLoss && f.plannedEntry && f.plannedStopLoss) {
    const en = Number(f.plannedEntry), sl = Number(f.plannedStopLoss)
    if (f.direction === 'BUY' && sl >= en) e.plannedStopLoss = 'For a BUY, the stop premium must be below entry'
    if (f.direction === 'SELL' && sl <= en) e.plannedStopLoss = 'For a SELL, the stop premium must be above entry'
  }
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate()) return
  busy.value = true
  const f = form.value
  const body: WatchlistItemInput = {
    ...(props.item ? { id: props.item.id } : {}),
    watchlistId: props.watchlistId,
    expiry: f.expiry, strike: String(f.strike).trim(), optionType: f.optionType, direction: f.direction, lots: String(f.lots).trim() || null,
    plannedEntry: f.plannedEntry === '' ? null : String(f.plannedEntry),
    plannedStopLoss: f.plannedStopLoss === '' ? null : String(f.plannedStopLoss),
    plannedTarget: f.plannedTarget === '' ? null : String(f.plannedTarget),
    strategyId: f.strategyId, setupId: f.setupId, notes: f.notes.trim() || null, status: f.status,
  }
  try {
    const saved = await call<WatchlistItem>('watchlist.item.save', { body, save: true })
    emit('saved', saved)
    open.value = false
  } catch (err: any) {
    const fe = (err?.data?.data ?? err?.data)?.error?.fields
    if (fe) errors.value = fe
  } finally { busy.value = false }
}
</script>

<template>
  <UiModal v-model="open" :title="item ? `Edit ${item.symbol}` : 'Add to watchlist'" width="max-w-xl">
    <form class="grid grid-cols-2 gap-4" @submit.prevent="save">
      <div class="flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Position">
        <button v-for="d in (['BUY', 'SELL'] as const)" :key="d" type="button" role="radio" :aria-checked="form.direction === d" class="flex-1 rounded-md py-1.5 text-xs font-semibold" :class="form.direction === d ? (d === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss') : 'text-muted'" @click="form.direction = d">{{ d }}</button>
      </div>
      <div class="flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Option type">
        <button v-for="o in (['CE', 'PE'] as const)" :key="o" type="button" role="radio" :aria-checked="form.optionType === o" class="flex-1 rounded-md py-1.5 text-xs font-semibold" :class="form.optionType === o ? 'bg-brand/15 text-brand' : 'text-muted'" @click="form.optionType = o">{{ o }}</button>
      </div>
      <div class="col-span-2 grid grid-cols-3 gap-3">
        <label class="block">
          <span class="label">Expiry</span>
          <input v-model="form.expiry" type="date" class="field num mt-1.5" :class="errors.expiry ? 'border-loss' : ''">
          <span v-if="errors.expiry" class="mt-1 block text-xs text-loss">{{ errors.expiry }}</span>
        </label>
        <label class="block">
          <span class="label">Strike</span>
          <input v-model="form.strike" inputmode="numeric" placeholder="24500" class="field num mt-1.5" :class="errors.strike ? 'border-loss' : ''">
          <span v-if="errors.strike" class="mt-1 block text-xs text-loss">{{ errors.strike }}</span>
        </label>
        <label class="block">
          <span class="label">Lots (optional)</span>
          <input v-model="form.lots" inputmode="numeric" class="field num mt-1.5" :class="errors.lots ? 'border-loss' : ''">
          <span v-if="errors.lots" class="mt-1 block text-xs text-loss">{{ errors.lots }}</span>
        </label>
      </div>
      <div class="col-span-2 grid grid-cols-3 gap-3">
        <label v-for="f in ([['plannedEntry', 'Entry premium'], ['plannedStopLoss', 'Stop loss'], ['plannedTarget', 'Target']] as const)" :key="f[0]" class="block">
          <span class="label">{{ f[1] }}</span>
          <input v-model="form[f[0]]" type="number" min="0" step="any" class="field num mt-1.5" :class="errors[f[0]] ? 'border-loss' : ''">
          <span v-if="errors[f[0]]" class="mt-1 block text-xs text-loss">{{ errors[f[0]] }}</span>
        </label>
      </div>
      <div v-if="rr !== undefined" class="col-span-2 -mt-1 text-xs">
        <span class="text-muted">Planned R:R </span>
        <span class="num font-medium" :class="rr === null ? 'text-loss' : rr >= 2 ? 'text-gain' : rr >= 1 ? 'text-warn' : 'text-loss'">{{ rr === null ? 'invalid' : `1 : ${rr.toFixed(2)}` }}</span>
      </div>
      <label class="block">
        <span class="label">Strategy</span>
        <select v-model="form.strategyId" class="field mt-1.5">
          <option :value="null">None</option>
          <option v-for="s in strategies.filter(x => x.isActive || x.id === form.strategyId)" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label">Setup</span>
        <select v-model="form.setupId" class="field mt-1.5" :disabled="!strategySetups.length">
          <option :value="null">None</option>
          <option v-for="s in strategySetups" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </label>
      <label v-if="item" class="col-span-2 block">
        <span class="label">Status</span>
        <select v-model="form.status" class="field mt-1.5" :disabled="item.status === 'CONVERTED'">
          <option v-for="s in (['WATCHING', 'TRIGGERED', 'EXPIRED', 'CONVERTED'] as const)" :key="s" :value="s" :disabled="s === 'CONVERTED' && item.status !== 'CONVERTED'">{{ s.charAt(0) + s.slice(1).toLowerCase() }}</option>
        </select>
      </label>
      <label class="col-span-2 block">
        <span class="label">Notes</span>
        <textarea v-model="form.notes" rows="3" class="field mt-1.5 resize-y" placeholder="What are you waiting for? Trigger, levels, invalidation…" />
      </label>
      <button type="submit" class="hidden" />
    </form>
    <template #footer>
      <button class="btn-ghost" @click="open = false">Cancel</button>
      <button class="btn-primary" :disabled="busy" @click="save">{{ busy ? 'Saving…' : item ? 'Update' : 'Add' }}</button>
    </template>
  </UiModal>
</template>
