<script setup lang="ts">
const ui = useUiStore()
const route = useRoute()

const groups = [
  { label: 'Trading', items: [
    { to: '/trades/new', label: 'Add Trade', icon: 'plus' },
    { to: '/scanner', label: 'Chart Scanner', icon: 'chart-line' },
    { to: '/plan', label: 'Next session plan', icon: 'calendar' },
    { to: '/next-trade', label: 'Next trade check', icon: 'target' },
    { to: '/trades', label: 'Trades', icon: 'trades' },
    { to: '/journal', label: 'Trading Journal', icon: 'journal' },
    { to: '/watchlist', label: 'Watchlist', icon: 'eye' },
  ] },
  { label: 'Overview', items: [
    { to: '/', label: 'Dashboard', icon: 'dashboard' },
    { to: '/insights', label: 'How I make & lose', icon: 'insight' },
    { to: '/analytics', label: 'Analytics', icon: 'analytics' },
    { to: '/calendar', label: 'Calendar', icon: 'calendar' },
  ] },
  { label: 'Discipline', items: [
    { to: '/strategies', label: 'Strategies', icon: 'strategy' },
    { to: '/risk', label: 'Risk Management', icon: 'shield' },
  ] },
  { label: 'Data', items: [
    { to: '/reports', label: 'Reports', icon: 'report' },
    { to: '/import', label: 'Import Data', icon: 'upload' },
    { to: '/settings', label: 'Settings', icon: 'settings' },
  ] },
]

watch(() => route.fullPath, () => { ui.mobileNavOpen = false })
const collapsed = computed(() => ui.sidebarCollapsed && !ui.mobileNavOpen)

function isActive(to: string) {
  if (to === '/') return route.path === '/'
  if (to === '/trades') return route.path === '/trades' || (route.path.startsWith('/trades/') && route.path !== '/trades/new')
  return route.path === to || route.path.startsWith(`${to}/`)
}
</script>

<template>
  <div v-if="ui.mobileNavOpen" class="fixed inset-0 z-40 bg-black/60 md:hidden" @click="ui.mobileNavOpen = false" />
  <aside
    class="top-0 h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-200 md:sticky md:flex"
    :class="[collapsed ? 'w-[68px]' : 'w-60', ui.mobileNavOpen ? 'fixed left-0 z-50 flex' : 'hidden']"
  >
    <div class="flex h-14 items-center gap-2.5 border-b border-line px-4">
      <div class="grid h-8 w-8 place-items-center rounded-lg bg-brand/15 text-brand">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 18 9 12l4 3 7-9" /><path d="M15 6h5v5" /></svg>
      </div>
      <div v-if="!collapsed" class="leading-tight">
        <div class="font-semibold tracking-tight">Ledger</div>
        <div class="text-[11px] text-muted">Trading journal</div>
      </div>
    </div>

    <nav class="flex-1 overflow-y-auto px-2.5 py-3">
      <div v-for="g in groups" :key="g.label" class="mb-4">
        <div v-if="!collapsed" class="label px-2.5 pb-1.5">{{ g.label }}</div>
        <div v-else class="mx-auto mb-1.5 h-px w-6 bg-line" />
        <NuxtLink
          v-for="i in g.items" :key="i.to" :to="i.to" :title="collapsed ? i.label : undefined"
          class="group relative mb-0.5 flex items-center gap-3 rounded-lg px-2.5 py-2 text-[13px] transition"
          :class="isActive(i.to) ? 'bg-brand/10 text-ink' : 'text-muted hover:bg-raised hover:text-ink'"
        >
          <span v-if="isActive(i.to)" class="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-r bg-brand" />
          <UiIcon :name="i.icon" :class="isActive(i.to) ? 'text-brand' : ''" />
          <span v-if="!collapsed" class="truncate">{{ i.label }}</span>
        </NuxtLink>
      </div>
    </nav>

    <button class="hidden h-11 items-center gap-3 border-t border-line px-5 text-muted hover:text-ink md:flex" @click="ui.toggleSidebar()">
      <UiIcon :name="collapsed ? 'chevronRight' : 'chevronLeft'" />
      <span v-if="!collapsed" class="text-xs">Collapse</span>
    </button>
  </aside>
</template>
