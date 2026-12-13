<script setup lang="ts">
defineProps<{ title: string; description?: string; icon?: string; tone?: 'neutral' | 'error' }>()
</script>

<template>
  <div class="flex flex-col items-center justify-center px-6 py-14 text-center">
    <div class="grid h-11 w-11 place-items-center rounded-xl" :class="tone === 'error' ? 'bg-loss/10 text-loss' : 'bg-raised text-muted'">
      <UiIcon :name="icon ?? (tone === 'error' ? 'alert' : 'inbox')" :size="20" />
    </div>
    <h3 class="mt-3 font-medium">{{ title }}</h3>
    <p v-if="description" class="mt-1 max-w-sm text-[13px] text-muted">{{ description }}</p>
    <div v-if="$slots.default" class="mt-4"><slot /></div>
  </div>
</template>
