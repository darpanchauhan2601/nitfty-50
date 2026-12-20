<script setup lang="ts">
import type { TradeDetail } from '~/types/domain'

definePageMeta({ title: 'Edit Trade' })
const route = useRoute()
const id = computed(() => String(route.params.id))
const { call } = useApi()

const { data: trade, error, refresh, status } = await useAsyncData(`trade-edit-${id.value}`, () =>
  call<TradeDetail>('trade.get', { query: { id: id.value }, hideSnackbar: true }))
useHead(() => ({ title: `Edit ${trade.value?.symbol ?? 'trade'} · Ledger` }))
</script>

<template>
  <div>
    <div v-if="status === 'pending'" class="card h-64 animate-pulse" />
    <div v-else-if="error || !trade" class="card">
      <UiEmptyState tone="error" title="Couldn't load this trade" :description="apiErrorMessage(error)">
        <div class="flex gap-2"><button class="btn-outline" @click="refresh()">Retry</button><NuxtLink to="/trades" class="btn-ghost">Back to trades</NuxtLink></div>
      </UiEmptyState>
    </div>
    <TradeForm v-else :key="trade.id + trade.updatedAt" :initial="trade" @saved="(t) => navigateTo(`/trades/${t.id}`)" @cancel="navigateTo(`/trades/${id}`)" />
  </div>
</template>
