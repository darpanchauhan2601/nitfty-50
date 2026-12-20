<script setup lang="ts">
import type { NextSetup } from '~/services/compute/levels'

const props = defineProps<{
  setup: (NextSetup & { odds: { held: number; broke: number; heldPct: number | null; strengths: number[] } | null }) | null
  side: 'LONG' | 'SHORT'
  entry: 'TOUCH' | 'CLOSE'
  price: number
  lotSize: number | null
  delta: number
  maxLoss: number
  sessions: number
  marketOpen: boolean
  /** What this side did on days that opened like today. */
  note?: { tone: 'good' | 'warn'; text: string } | null
}>()

const long = computed(() => props.side === 'LONG')
const pts = (v: number) => `${Math.round(v)} pts`
const inr = (p: number) => (props.lotSize ? `≈ ₹${Math.round(p * props.delta * props.lotSize).toLocaleString('en-IN')}/lot` : '')
const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const riskInr = computed(() => (props.setup && props.lotSize ? props.setup.risk * props.delta * props.lotSize : null))
const atm = computed(() => Math.round(props.price / 50) * 50)
const tradeLink = computed(() => ({ path: '/trades/new', query: { direction: 'BUY', optionType: long.value ? 'CE' : 'PE', strike: String(atm.value), lots: '1' } }))
const oddsLabel = computed(() => {
  const o = props.setup?.odds
  if (!o) return null
  const s = o.strengths.length === 1 ? `strength ${o.strengths[0]}` : `strength ${o.strengths[0]}–${o.strengths[1]}`
  return `${s} ${long.value ? 'supports' : 'resistances'}, last ${props.sessions} sessions`
})
</script>

<template>
  <div class="card flex flex-col p-4" :class="setup?.status === 'IN_ZONE' && setup.ok ? (long ? 'ring-1 ring-gain/60' : 'ring-1 ring-loss/60') : ''">
    <div class="flex items-start justify-between gap-2">
      <div>
        <div class="label">{{ long ? 'Support → long' : 'Resistance → short' }}</div>
        <div class="mt-0.5 text-lg font-semibold" :class="long ? 'text-gain' : 'text-loss'">BUY {{ long ? 'CE' : 'PE' }}</div>
      </div>
      <template v-if="setup">
        <span v-if="!setup.ok" class="rounded-full bg-warn/15 px-2.5 py-1 text-xs font-medium text-warn">Skip · {{ setup.rr.toFixed(1) }}R room</span>
        <span v-else-if="setup.status === 'IN_ZONE'" class="rounded-full px-2.5 py-1 text-xs font-medium" :class="long ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">In the zone now</span>
        <span v-else class="rounded-full bg-raised px-2.5 py-1 text-xs text-muted">{{ pts(setup.distance) }} away</span>
      </template>
    </div>

    <p v-if="note" class="mt-3 rounded-md px-2.5 py-1.5 text-xs" :class="note.tone === 'warn' ? 'bg-warn/10 text-warn' : 'bg-gain/10 text-gain'">{{ note.text }}</p>

    <p v-if="!setup" class="mt-4 text-[13px] text-muted">No {{ long ? 'support' : 'resistance' }} zone strong enough within 3% of the price.</p>

    <template v-else>
      <div class="mt-3 rounded-lg bg-raised px-3 py-2">
        <div class="flex items-center justify-between">
          <span class="num text-[15px] font-semibold">{{ fmt(setup.zone.low) }} – {{ fmt(setup.zone.high) }}</span>
          <span class="flex gap-0.5" :title="`Strength ${setup.zone.strength} of 5`">
            <span v-for="i in 5" :key="i" class="h-1.5 w-3 rounded-full" :class="i <= setup.zone.strength ? (long ? 'bg-gain' : 'bg-loss') : 'bg-line'" />
          </span>
        </div>
        <div class="mt-0.5 text-xs text-muted">{{ setup.zone.label }}</div>
      </div>

      <dl class="mt-3 space-y-1.5 text-[13px]">
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Entry</dt>
          <dd class="text-right">
            <template v-if="entry === 'TOUCH'">when NIFTY touches <span class="num font-semibold">{{ fmt(setup.triggerAt) }}</span></template>
            <template v-else>a 5m candle closes {{ long ? 'above' : 'below' }} <span class="num font-semibold">{{ fmt(setup.triggerAt) }}</span></template>
          </dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Stop (spot)</dt>
          <dd class="num text-right"><span class="text-loss">{{ fmt(setup.stop) }}</span> <span class="text-muted">· {{ pts(setup.risk) }} {{ inr(setup.risk) }}</span></dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Target (spot)</dt>
          <dd class="num text-right"><span class="text-gain">{{ fmt(setup.target) }}</span> <span class="text-muted">· {{ pts(setup.rr * setup.risk) }} {{ inr(setup.rr * setup.risk) }}</span></dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Target is</dt><dd class="text-right text-muted">{{ setup.targetBasis }}</dd>
        </div>
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Reward : risk</dt>
          <dd class="num font-semibold" :class="setup.ok ? '' : 'text-warn'">{{ setup.rr.toFixed(2) }}R</dd>
        </div>
      </dl>

      <p v-if="riskInr !== null && riskInr > maxLoss" class="mt-2 rounded-md bg-warn/10 px-2.5 py-1.5 text-xs text-warn">
        This stop needs about ₹{{ Math.round(riskInr).toLocaleString('en-IN') }}/lot, more than your ₹{{ maxLoss.toLocaleString('en-IN') }} limit.
      </p>

      <div class="mt-3 border-t border-line pt-3">
        <div class="label mb-1.5">Chances it holds (history)</div>
        <template v-if="setup.odds && setup.odds.heldPct !== null">
          <div class="flex items-baseline gap-2">
            <span class="num text-2xl font-semibold">{{ Math.round(setup.odds.heldPct * 100) }}%</span>
            <span class="text-xs text-muted">held {{ setup.odds.held }} of {{ setup.odds.held + setup.odds.broke }} touches</span>
          </div>
          <div class="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-loss/40">
            <div class="bg-gain" :style="{ width: `${setup.odds.heldPct * 100}%` }" />
          </div>
          <p class="mt-1.5 text-[11px] text-muted">{{ oddsLabel }}. Held = moved 1.5× the zone depth away before a 5m candle closed through it.</p>
          <p v-if="setup.odds.held + setup.odds.broke < 20" class="mt-1 text-[11px] text-warn">Small sample: treat this as a rough guide.</p>
        </template>
        <p v-else-if="setup.zone.line" class="text-xs text-muted">Trendline: no touch history. Use the rule's record below.</p>
        <p v-else class="text-xs text-muted">Not enough past touches to say.</p>
      </div>

      <NuxtLink :to="tradeLink" class="btn-outline mt-3 w-full text-[13px]">
        <UiIcon name="plus" :size="16" /> Log as {{ atm }} {{ long ? 'CE' : 'PE' }} in Add Trade
      </NuxtLink>
      <p v-if="!marketOpen" class="mt-2 text-center text-[11px] text-muted">Market closed: this is the plan for the next session. Re-check after 9:15.</p>
    </template>
  </div>
</template>
