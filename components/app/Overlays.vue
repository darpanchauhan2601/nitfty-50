<script setup lang="ts">
/** Global toasts, confirm dialog and loader bar (the int-client-ui snackbar/loader/confirm equivalents). */
const ui = useUiStore()
const toneIcon = { success: 'check', error: 'alert', warning: 'alert', info: 'info' } as const
const toneClass = { success: 'text-gain', error: 'text-loss', warning: 'text-warn', info: 'text-brand' } as const
onKeyStroke('Escape', () => { if (ui.confirmReq) ui.answerConfirm(false) })
</script>

<template>
  <div>
    <div v-if="ui.loading" class="fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-brand/20">
      <div class="h-full w-1/3 animate-[loader_1s_ease-in-out_infinite] bg-brand" />
    </div>

    <div class="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-80 flex-col gap-2">
      <TransitionGroup name="toast">
        <div v-for="t in ui.toasts" :key="t.id" class="card pointer-events-auto flex items-start gap-3 p-3 shadow-xl" role="status">
          <UiIcon :name="toneIcon[t.kind]" :class="toneClass[t.kind]" class="mt-0.5" />
          <p class="flex-1 text-[13px] leading-snug">{{ t.message }}</p>
          <button class="text-muted hover:text-ink" aria-label="Dismiss" @click="ui.dismiss(t.id)"><UiIcon name="x" :size="14" /></button>
        </div>
      </TransitionGroup>
    </div>

    <Transition name="fade">
      <div v-if="ui.confirmReq" class="fixed inset-0 z-[80] grid place-items-center bg-black/60 p-4" @click.self="ui.answerConfirm(false)">
        <div class="card w-full max-w-sm p-5 shadow-2xl" role="alertdialog" aria-modal="true">
          <h2 class="text-base font-semibold">{{ ui.confirmReq.title }}</h2>
          <p class="mt-2 text-muted">{{ ui.confirmReq.message }}</p>
          <div class="mt-5 flex justify-end gap-2">
            <button class="btn-ghost" @click="ui.answerConfirm(false)">Cancel</button>
            <button :class="ui.confirmReq.danger ? 'btn-danger' : 'btn-primary'" @click="ui.answerConfirm(true)">{{ ui.confirmReq.confirmText ?? 'Confirm' }}</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style>
@keyframes loader { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }
.toast-enter-active, .toast-leave-active, .fade-enter-active, .fade-leave-active { transition: all .18s ease }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateY(8px) }
.fade-enter-from, .fade-leave-to { opacity: 0 }
</style>
