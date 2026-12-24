<script setup lang="ts">
const ui = useUiStore()
const route = useRoute()
onMounted(() => ui.initClientPrefs())
const title = computed(() => (route.meta.title as string | undefined) ?? '')
const showFilters = computed(() => !!route.meta.filters)
</script>

<template>
  <div class="flex min-h-screen">
    <AppSidebar />
    <div class="flex min-w-0 flex-1 flex-col">
      <AppTopbar :title="title" :show-filters="showFilters" />
      <main class="mx-auto w-full max-w-[1440px] flex-1 p-4 md:p-6">
        <slot />
      </main>
    </div>
    <AppOverlays />
    <ClientOnly><AppNewsAlerts /><AppLivePositions /></ClientOnly>
  </div>
</template>
