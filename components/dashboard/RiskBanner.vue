<script setup lang="ts">
import type { RiskStatus } from '~/types/analytics'

const { call } = useApi()
const filters = useFiltersStore()
const q = computed(() => (filters.accountId ? { accountId: filters.accountId } : {}))
const { data } = await useAsyncData('risk-status', () => call<RiskStatus>('risk.status', { query: q.value, hideSnackbar: true }).catch(() => null), { watch: [q] })
const alerts = computed(() => data.value?.alerts ?? [])
const breach = computed(() => alerts.value.some(a => a.severity === 'breach'))
</script>

<template>
  <div v-if="alerts.length" class="card overflow-hidden" :class="breach ? 'border-loss/40' : 'border-warn/40'">
    <div class="flex items-start gap-3 px-4 py-3" :class="breach ? 'bg-loss/10' : 'bg-warn/10'">
      <UiIcon name="alert" :class="breach ? 'text-loss' : 'text-warn'" class="mt-0.5" />
      <div class="min-w-0 flex-1">
        <div class="font-medium" :class="breach ? 'text-loss' : 'text-warn'">
          {{ breach ? 'Risk limit breached' : 'Approaching a risk limit' }}
        </div>
        <ul class="mt-1.5 space-y-1">
          <li v-for="a in alerts" :key="a.rule" class="flex flex-wrap items-center gap-x-2 text-[13px]">
            <span class="h-1.5 w-1.5 rounded-full" :class="a.severity === 'breach' ? 'bg-loss' : 'bg-warn'" />
            <span class="text-ink">{{ a.message }}</span>
          </li>
        </ul>
      </div>
      <NuxtLink to="/risk" class="btn-ghost shrink-0 px-2.5 py-1 text-xs">Risk settings</NuxtLink>
    </div>
  </div>
</template>
