<script setup lang="ts">
import type { Strategy, StrategyInput } from '~/types/planning'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ strategy: Strategy | null }>()
const emit = defineEmits<{ (e: 'saved', s: Strategy): void }>()
const { call } = useApi()

const empty = (): StrategyInput => ({ name: '', description: '', entryRules: '', exitRules: '', stopLossRules: '', targetRules: '', marketConditions: '', isActive: true })
const form = ref<StrategyInput>(empty())
const errors = ref<Record<string, string>>({})
const busy = ref(false)

watch(open, (o) => {
  if (!o) return
  errors.value = {}
  const s = props.strategy
  form.value = s
    ? { id: s.id, name: s.name, description: s.description ?? '', entryRules: s.entryRules ?? '', exitRules: s.exitRules ?? '', stopLossRules: s.stopLossRules ?? '', targetRules: s.targetRules ?? '', marketConditions: s.marketConditions ?? '', isActive: s.isActive }
    : empty()
}, { immediate: true })

const ruleFields = [
  { key: 'entryRules', label: 'Entry rules', ph: 'e.g. Price above 20 EMA, breakout candle closes above range high with volume > 1.5× avg' },
  { key: 'exitRules', label: 'Exit rules', ph: 'e.g. Trail below previous candle low once 1R is reached' },
  { key: 'stopLossRules', label: 'Stop-loss rules', ph: 'e.g. Below the breakout candle low, max 1% of capital' },
  { key: 'targetRules', label: 'Target rules', ph: 'e.g. 2R minimum, book 50% at 1.5R' },
  { key: 'marketConditions', label: 'Market conditions', ph: 'e.g. Trending days, VIX < 18, avoid event days' },
] as const

function validate() {
  const e: Record<string, string> = {}
  if (!form.value.name.trim()) e.name = 'Name is required'
  else if (form.value.name.trim().length > 80) e.name = 'Keep it under 80 characters'
  errors.value = e
  return !Object.keys(e).length
}

const nullify = (v: string | null) => (v && v.trim() ? v.trim() : null)

async function save() {
  if (!validate()) return
  busy.value = true
  try {
    const f = form.value
    const body: StrategyInput = {
      ...(f.id ? { id: f.id } : {}),
      name: f.name.trim(), description: nullify(f.description), entryRules: nullify(f.entryRules), exitRules: nullify(f.exitRules),
      stopLossRules: nullify(f.stopLossRules), targetRules: nullify(f.targetRules), marketConditions: nullify(f.marketConditions), isActive: f.isActive,
    }
    const saved = await call<Strategy>('strategy.save', { body, save: true })
    emit('saved', saved)
    open.value = false
  } catch (err: any) {
    const fields = (err?.data?.data ?? err?.data)?.error?.fields
    if (fields) errors.value = fields
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiModal v-model="open" :title="strategy ? 'Edit strategy' : 'New strategy'" width="max-w-2xl" drawer>
    <form class="space-y-4" @submit.prevent="save">
      <div class="grid gap-4 sm:grid-cols-[1fr_auto]">
        <label class="block">
          <span class="label">Name</span>
          <input v-model="form.name" class="field mt-1.5" :class="errors.name ? 'border-loss' : ''" placeholder="e.g. Opening Range Breakout" maxlength="80">
          <span v-if="errors.name" class="mt-1 block text-xs text-loss">{{ errors.name }}</span>
        </label>
        <label class="flex items-center gap-2 self-end pb-2">
          <input v-model="form.isActive" type="checkbox" class="h-4 w-4 accent-[rgb(var(--brand))]">
          <span class="text-[13px]">Active</span>
        </label>
      </div>
      <label class="block">
        <span class="label">Description</span>
        <textarea v-model="form.description" rows="2" class="field mt-1.5 resize-y" placeholder="What is this strategy and why does it work?" />
      </label>
      <label v-for="r in ruleFields" :key="r.key" class="block">
        <span class="label">{{ r.label }}</span>
        <textarea v-model="form[r.key]" rows="3" class="field mt-1.5 resize-y" :placeholder="r.ph" />
        <span v-if="errors[r.key]" class="mt-1 block text-xs text-loss">{{ errors[r.key] }}</span>
      </label>
      <button type="submit" class="hidden" />
    </form>
    <template #footer>
      <button class="btn-ghost" @click="open = false">Cancel</button>
      <button class="btn-primary" :disabled="busy" @click="save">{{ busy ? 'Saving…' : 'Save strategy' }}</button>
    </template>
  </UiModal>
</template>
