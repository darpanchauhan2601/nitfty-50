<script setup lang="ts">
/** Shown on routes whose module is scheduled for a later phase, so no screen looks finished when it isn't. */
defineProps<{ module: string; phase: string; endpoints?: string[] }>()
</script>

<template>
  <div class="card">
    <UiEmptyState icon="info" :title="`${module} is scheduled for ${phase}`" description="The layout, API proxy and Setu endpoint names are ready. The screen gets built once its phase starts.">
      <div v-if="endpoints?.length" class="flex flex-wrap justify-center gap-1.5">
        <code v-for="e in endpoints" :key="e" class="rounded bg-raised px-2 py-0.5 font-mono text-[11px] text-muted">{{ e }}</code>
      </div>
    </UiEmptyState>
  </div>
</template>
