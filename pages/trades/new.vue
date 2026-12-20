<script setup lang="ts">
import type { Direction, OptionType, TradeDetail } from '~/types/domain'
import type { TradePrefill } from '~/components/trade/Form.vue'

definePageMeta({ title: 'Add Trade' })
useHead({ title: 'Add Trade · Ledger' })

const route = useRoute()
const q = (k: string) => (typeof route.query[k] === 'string' && route.query[k] ? (route.query[k] as string) : undefined)
// Pre-fill from a watchlist conversion or any deep link:
// /trades/new?expiry=&strike=&optionType=&direction=&lots=&entry=&stop=&target=&strategyId=&setupId=&watchlistItemId=
const prefill: TradePrefill = {
  expiry: q('expiry'), strike: q('strike'),
  optionType: q('optionType') === 'PE' ? 'PE' : q('optionType') === 'CE' ? 'CE' : undefined as OptionType | undefined,
  direction: q('direction') === 'SELL' ? 'SELL' : q('direction') === 'BUY' ? 'BUY' : undefined as Direction | undefined,
  entry: q('entry'), stop: q('stop'), target: q('target'),
  strategyId: q('strategyId'), setupId: q('setupId'), watchlistItemId: q('watchlistItemId'),
  lotSize: q('lotSize'), lots: q('lots'),
}
const fromWatchlist = !!prefill.watchlistItemId

function onSaved(t: TradeDetail) { navigateTo(`/trades/${t.id}`) }
function onCancel() { if (window.history.length > 1) useRouter().back(); else navigateTo('/trades') }
</script>

<template>
  <div>
    <div v-if="fromWatchlist" class="mb-4 flex items-center gap-2 rounded-lg border border-brand/30 bg-brand/10 px-4 py-2.5 text-[13px]">
      <UiIcon name="eye" :size="16" class="text-brand" /> Pre-filled from your watchlist plan. Saving links this trade to the watchlist item.
    </div>
    <TradeForm :prefill="prefill" @saved="onSaved" @cancel="onCancel" />
  </div>
</template>
