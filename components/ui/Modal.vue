<script setup lang="ts">
/** Dialog / right-side drawer. v-model controls visibility. */
const open = defineModel<boolean>({ required: true })
withDefaults(defineProps<{ title?: string; width?: string; drawer?: boolean }>(), { width: 'max-w-lg' })
onKeyStroke('Escape', () => { open.value = false })
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="open" class="fixed inset-0 z-[75] flex bg-black/60" :class="drawer ? 'justify-end' : 'items-center justify-center p-4'" @click.self="open = false">
        <div class="card flex max-h-full w-full flex-col shadow-2xl" :class="[width, drawer ? 'h-full rounded-none border-y-0 border-r-0' : 'max-h-[90vh]']" role="dialog" aria-modal="true">
          <div class="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h2 class="font-semibold">{{ title }}</h2>
            <button class="btn-ghost -mr-2 p-1.5" aria-label="Close" @click="open = false"><UiIcon name="x" :size="16" /></button>
          </div>
          <div class="flex-1 overflow-y-auto p-5"><slot /></div>
          <div v-if="$slots.footer" class="flex justify-end gap-2 border-t border-line px-5 py-3"><slot name="footer" /></div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
