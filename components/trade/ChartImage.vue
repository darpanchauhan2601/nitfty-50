<script setup lang="ts">
/**
 * One chart screenshot slot (start_trade_image / end_trade_image). Upload, drop, or paste while the slot has focus.
 * The image is shrunk in the browser (≤1600px; PNG stays PNG) and emitted as a data URL; null = removed.
 * A saved image comes back from Setu as an https (S3) link and is shown as-is.
 */
import { shrinkImage } from '~/utils/image'

const props = defineProps<{ modelValue: string | null; label: string; hint?: string; loading?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string | null): void }>()
const ui = useUiStore()
const input = ref<HTMLInputElement | null>(null)
const busy = ref(false)
const over = ref(false)

async function take(file: Blob | null | undefined) {
  if (!file || !file.type.startsWith('image/')) return
  busy.value = true
  try { const s = await shrinkImage(file); emit('update:modelValue', `data:${s.contentType};base64,${s.base64}`) }
  catch { ui.toast('Could not read that image', 'error') }
  finally { busy.value = false; if (input.value) input.value.value = '' }
}
function onPaste(e: ClipboardEvent) {
  const item = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))
  if (item) { e.preventDefault(); take(item.getAsFile()) }
}
function onDrop(e: DragEvent) { over.value = false; take(e.dataTransfer?.files?.[0]) }
const kb = computed(() => (props.modelValue?.startsWith('data:') ? Math.round((props.modelValue.length * 0.75) / 1024) : null))
</script>

<template>
  <div>
    <span class="label">{{ label }}</span>
    <div
      class="mt-1.5 rounded-lg border border-dashed outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand"
      :class="over ? 'border-brand bg-brand/5' : 'border-line'"
      tabindex="0" role="group" :aria-label="`${label}: click Add, drop an image, or focus and paste`"
      @paste="onPaste" @dragover.prevent="over = true" @dragleave="over = false" @drop.prevent="onDrop"
    >
      <div v-if="modelValue" class="relative">
        <a :href="modelValue" target="_blank" rel="noopener" :aria-label="`Open ${label} full size`">
          <img :src="modelValue" :alt="label" class="max-h-56 w-full rounded-lg object-contain">
        </a>
        <div class="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-muted">
          <span class="num">{{ kb !== null ? `${kb} KB · not saved yet` : 'Saved' }}</span>
          <span class="flex gap-2">
            <button type="button" class="btn-ghost px-2 py-1 text-xs" @click="input?.click()">Replace</button>
            <button type="button" class="btn-ghost px-2 py-1 text-xs text-loss" @click="emit('update:modelValue', null)">Remove</button>
          </span>
        </div>
      </div>
      <div v-else class="flex min-h-28 flex-col items-center justify-center gap-2 px-4 py-5 text-center">
        <p v-if="loading" class="text-xs text-muted">Loading…</p>
        <template v-else>
          <button type="button" class="btn-outline" :disabled="busy" @click="input?.click()"><UiIcon name="upload" :size="16" /> {{ busy ? 'Reading…' : 'Add image' }}</button>
          <p class="text-xs text-muted">{{ hint ?? 'Or drop it here, or click this box and paste (Ctrl+V).' }}</p>
        </template>
      </div>
    </div>
    <input ref="input" type="file" accept="image/*" class="hidden" :aria-label="label" @change="take(($event.target as HTMLInputElement).files?.[0])">
  </div>
</template>
