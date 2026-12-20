<script setup lang="ts">
/** Card frame used by every chart on the dashboard and analytics pages. */
defineProps<{ title: string; subtitle?: string; error?: unknown }>()
const emit = defineEmits<{ (e: 'retry'): void }>()
</script>

<template>
  <div class="card flex min-w-0 flex-col p-4">
    <div class="mb-3 flex items-start justify-between gap-3">
      <div>
        <h3 class="font-medium">{{ title }}</h3>
        <p v-if="subtitle" class="mt-0.5 text-xs text-muted">{{ subtitle }}</p>
      </div>
      <slot name="actions" />
    </div>
    <UiEmptyState v-if="error" tone="error" title="Couldn't load chart" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="emit('retry')">Retry</button>
    </UiEmptyState>
    <slot v-else />
  </div>
</template>
