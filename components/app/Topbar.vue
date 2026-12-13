<script setup lang="ts">
import type { RangePreset } from '~/stores/filters'
import type { TradingAccount } from '~/types/domain'

const props = defineProps<{ title?: string; showFilters?: boolean }>()
const ui = useUiStore()
const filters = useFiltersStore()
const { call } = useApi()

const presets: { v: RangePreset; l: string }[] = [
  { v: 'today', l: 'Today' }, { v: 'week', l: 'Week' }, { v: 'month', l: 'Month' },
  { v: '30d', l: '30D' }, { v: '90d', l: '90D' }, { v: 'ytd', l: 'YTD' }, { v: 'all', l: 'All' },
]

// Accounts for the filter. Fetched lazily and only when filters are shown.
const { data: accounts } = await useAsyncData('accounts', () =>
  props.showFilters ? call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => []) : Promise.resolve([]),
{ default: () => [] as TradingAccount[] })

const customOpen = ref(false)
const cFrom = ref(filters.range.from ?? '')
const cTo = ref(filters.range.to ?? '')
function applyCustom() { filters.setCustom(cFrom.value || null, cTo.value || null); customOpen.value = false }

</script>

<template>
  <header class="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/80 px-4 backdrop-blur md:px-6">
    <button class="btn-ghost -ml-2 p-2 md:hidden" aria-label="Menu" @click="ui.toggleSidebar()"><UiIcon name="menu" /></button>
    <h1 class="truncate text-[15px] font-semibold tracking-tight">{{ title }}</h1>

    <div v-if="showFilters" class="ml-auto hidden items-center gap-2 lg:flex">
      <div class="flex rounded-lg border border-line bg-surface p-0.5">
        <button
          v-for="p in presets" :key="p.v"
          class="rounded-md px-2.5 py-1 text-xs font-medium transition"
          :class="filters.preset === p.v ? 'bg-raised text-ink shadow-sm' : 'text-muted hover:text-ink'"
          @click="filters.setPreset(p.v)"
        >{{ p.l }}</button>
        <div class="relative">
          <button
            class="rounded-md px-2.5 py-1 text-xs font-medium transition"
            :class="filters.preset === 'custom' ? 'bg-raised text-ink shadow-sm' : 'text-muted hover:text-ink'"
            @click="customOpen = !customOpen"
          >Custom</button>
          <div v-if="customOpen" class="card absolute right-0 top-9 z-40 w-64 space-y-3 p-3 shadow-xl">
            <label class="block"><span class="label">From</span><input v-model="cFrom" type="date" class="field mt-1"></label>
            <label class="block"><span class="label">To</span><input v-model="cTo" type="date" class="field mt-1"></label>
            <div class="flex justify-end gap-2">
              <button class="btn-ghost" @click="customOpen = false">Cancel</button>
              <button class="btn-primary" @click="applyCustom">Apply</button>
            </div>
          </div>
        </div>
      </div>
      <select v-model="filters.accountId" class="field w-44 py-1.5 text-xs">
        <option :value="null">All accounts</option>
        <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
      </select>
    </div>

    <div class="flex items-center gap-1" :class="showFilters ? '' : 'ml-auto'">
      <button class="btn-ghost p-2" :aria-label="ui.theme === 'dark' ? 'Light theme' : 'Dark theme'" @click="ui.setTheme(ui.theme === 'dark' ? 'light' : 'dark')">
        <UiIcon :name="ui.theme === 'dark' ? 'sun' : 'moon'" />
      </button>
    </div>
  </header>
</template>
