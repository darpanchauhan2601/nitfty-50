<script setup lang="ts">
/**
 * One session: how NIFTY opened, the scanner rule's trades (levels as at 09:15) and how your own trades lined up
 * with them (same side within 15 minutes = the same trade).
 */
import type { Trade } from '~/types/domain'
import { OPEN_LABEL, istClock, type DayInfo } from '~/services/compute/levels'

export interface MarketDay {
  day: string
  open: DayInfo | null
  live: boolean
  rule: { taken: number; wins: number; totalR: number; signals: { t: number; side: 'LONG' | 'SHORT'; entry: number; stop: number; target: number; status: string; r: number | null; basis: string }[] }
}
const props = defineProps<{ market: MarketDay | null; trades: Trade[]; entry: 'TOUCH' | 'CLOSE'; loading?: boolean }>()

const STATUS: Record<string, [string, string]> = { TARGET: ['target', 'text-gain'], STOP: ['stopped', 'text-loss'], TIME: ['15:15 exit', 'text-muted'], OPEN: ['running', 'text-warn'] }
const sideOf = (t: Trade) => ((t.direction === 'BUY') === (t.optionType === 'CE') ? 'LONG' : 'SHORT')
const at = (t: Trade) => Math.floor(Date.parse(t.openedAt) / 1000)
const matchOf = (t: Trade) => props.market?.rule.signals.find(s => s.side === sideOf(t) && Math.abs(s.t + 150 - at(t)) <= 15 * 60) ?? null
const mine = computed(() => props.trades.filter(t => t.status !== 'CANCELLED').map(t => ({ t, match: matchOf(t) })))
const matched = computed(() => mine.value.filter(x => x.match).length)
const ruleMissed = computed(() => (props.market?.rule.signals ?? []).filter(s => !mine.value.some(x => x.match === s)))
</script>

<template>
  <div class="space-y-3 text-[13px]">
    <div v-if="loading" class="h-20 animate-pulse rounded-lg bg-raised/50" />
    <p v-else-if="!market" class="text-xs text-muted">No NIFTY session data for this day (weekend/holiday, or outside the ~6-month history).</p>
    <template v-else>
      <div v-if="market.open" class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="font-semibold" :class="market.open.openType === 'GAP_UP' ? 'text-gain' : market.open.openType === 'GAP_DOWN' ? 'text-loss' : ''">{{ OPEN_LABEL[market.open.openType] }} open</span>
        <span class="num text-muted">{{ market.open.gapPct > 0 ? '+' : '' }}{{ market.open.gapPct.toFixed(2) }}% at {{ market.open.open.toFixed(0) }}</span>
        <span v-if="market.open.openType !== 'FLAT'" class="text-xs text-muted">gap {{ market.open.gapFilled ? 'filled' : 'not filled' }}</span>
        <span v-if="!market.live" class="text-xs text-muted">closed {{ market.open.closedUp ? 'above' : 'below' }} the open</span>
      </div>

      <div class="rounded-lg bg-raised p-3">
        <div class="flex items-baseline justify-between">
          <span class="label">Scanner rule ({{ entry === 'TOUCH' ? 'touch' : '5m close' }})</span>
          <span class="num text-xs" :class="market.rule.totalR > 0 ? 'text-gain' : market.rule.totalR < 0 ? 'text-loss' : 'text-muted'">{{ market.rule.taken }} trades · {{ market.rule.totalR > 0 ? '+' : '' }}{{ market.rule.totalR.toFixed(2) }}R</span>
        </div>
        <p v-if="!market.rule.signals.length" class="mt-1 text-xs text-muted">No trade: price never reached a tradeable zone.</p>
        <div v-for="s in market.rule.signals" :key="s.t + s.side" class="num mt-1 flex items-center justify-between gap-2 text-[12px]">
          <span><span class="text-muted">{{ istClock(s.t) }}</span> <b :class="s.side === 'LONG' ? 'text-gain' : 'text-loss'">{{ s.side === 'LONG' ? 'CE' : 'PE' }}</b> @ {{ s.entry.toFixed(0) }} <span class="text-[11px] text-muted">{{ s.basis }}</span></span>
          <span :class="STATUS[s.status]?.[1]">{{ STATUS[s.status]?.[0] ?? s.status }}{{ s.r !== null && s.status !== 'OPEN' ? ` ${s.r > 0 ? '+' : ''}${s.r.toFixed(2)}R` : '' }}</span>
        </div>
      </div>

      <div v-if="mine.length" class="rounded-lg border border-line p-3">
        <div class="label">You vs the rule</div>
        <p class="mt-1 text-xs">
          {{ matched }} of your {{ mine.length }} trade{{ mine.length > 1 ? 's' : '' }} matched a rule trade<template v-if="ruleMissed.length">; you skipped {{ ruleMissed.length }} of the rule's</template>.
        </p>
        <div v-for="x in mine" :key="x.t.id" class="num mt-1 flex items-center justify-between gap-2 text-[12px]">
          <NuxtLink :to="`/trades/${x.t.id}`" class="hover:underline"><span class="text-muted">{{ istClock(at(x.t)) }}</span> {{ x.t.direction }} {{ x.t.strike }} {{ x.t.optionType }}</NuxtLink>
          <span class="flex items-center gap-2">
            <span class="text-[11px]" :class="x.match ? 'text-gain' : 'text-warn'">{{ x.match ? 'rule trade' : 'not a rule trade' }}</span>
            <UiPnl :value="x.t.netPnl" />
          </span>
        </div>
      </div>
    </template>
  </div>
</template>
