<script setup lang="ts">
/** Setups belonging to one strategy: list, inline add/edit, activate/deactivate. */
import type { Setup, SetupInput } from '~/types/planning'

const props = defineProps<{ strategyId: string; setups: Setup[] }>()
const emit = defineEmits<{ (e: 'changed'): void }>()
const { call } = useApi()

const editing = ref<SetupInput | null>(null)
const nameErr = ref('')
const busy = ref(false)

function startNew() { nameErr.value = ''; editing.value = { strategyId: props.strategyId, name: '', description: '', isActive: true } }
function startEdit(s: Setup) { nameErr.value = ''; editing.value = { id: s.id, strategyId: s.strategyId, name: s.name, description: s.description ?? '', isActive: s.isActive } }

async function save(input: SetupInput) {
  if (!input.name.trim()) { nameErr.value = 'Name is required'; return }
  busy.value = true
  try {
    await call<Setup>('setup.save', { body: { ...input, name: input.name.trim(), description: input.description?.trim() || null }, save: true })
    editing.value = null
    emit('changed')
  } finally { busy.value = false }
}
async function toggle(s: Setup) {
  await call<Setup>('setup.save', { body: { id: s.id, strategyId: s.strategyId, name: s.name, description: s.description, isActive: !s.isActive }, message: s.isActive ? 'Setup deactivated' : 'Setup activated' })
  emit('changed')
}
</script>

<template>
  <div>
    <div class="flex items-center justify-between">
      <div class="label">Setups</div>
      <button v-if="!editing" class="btn-ghost px-2 py-1 text-xs" @click="startNew"><UiIcon name="plus" :size="14" /> Add setup</button>
    </div>
    <div class="mt-2 space-y-1.5">
      <div v-for="s in setups" :key="s.id" class="flex items-start gap-3 rounded-lg border border-line bg-raised/40 px-3 py-2">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="font-medium" :class="s.isActive ? '' : 'text-muted line-through'">{{ s.name }}</span>
            <span v-if="!s.isActive" class="rounded bg-raised px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">Inactive</span>
          </div>
          <p v-if="s.description" class="mt-0.5 text-xs text-muted">{{ s.description }}</p>
        </div>
        <button class="btn-ghost px-2 py-1 text-xs" @click="startEdit(s)">Edit</button>
        <button class="btn-ghost px-2 py-1 text-xs" @click="toggle(s)">{{ s.isActive ? 'Deactivate' : 'Activate' }}</button>
      </div>
      <p v-if="!setups.length && !editing" class="py-2 text-xs text-muted">No setups yet. Setups are the specific patterns you trade within this strategy (e.g. "Bull flag", "VWAP reclaim").</p>

      <form v-if="editing" class="space-y-2 rounded-lg border border-brand/40 bg-brand/5 p-3" @submit.prevent="save(editing)">
        <input v-model="editing.name" class="field" :class="nameErr ? 'border-loss' : ''" placeholder="Setup name" maxlength="80">
        <span v-if="nameErr" class="block text-xs text-loss">{{ nameErr }}</span>
        <input v-model="editing.description" class="field" placeholder="Short description (optional)">
        <div class="flex justify-end gap-2">
          <button type="button" class="btn-ghost px-2.5 py-1.5 text-xs" @click="editing = null">Cancel</button>
          <button type="submit" class="btn-primary px-2.5 py-1.5 text-xs" :disabled="busy">{{ editing.id ? 'Update' : 'Add' }}</button>
        </div>
      </form>
    </div>
  </div>
</template>
