<script setup lang="ts">
import type { NextSetup, SideStat } from '~/services/compute/levels'

const props = defineProps<{
  side: 'LONG' | 'SHORT'
  plan: { setup: (NextSetup & { odds: { held: number; broke: number; heldPct: number | null } | null }) | null; skipped: { low: number; high: number; label: string; rr: number }[] }
  record: SideStat
  entry: 'TOUCH' | 'CLOSE'
  lotSize: number | null
  delta: number
  maxLoss: number
}>()

const long = computed(() => props.side === 'LONG')
const s = computed(() => props.plan.setup)
const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
const inr = (pts: number) => (props.lotSize ? Math.round(pts * props.delta * props.lotSize) : null)
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)
const recTone = computed(() => (props.record.taken < 15 ? 'text-muted' : (props.record.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'))
</script>

<template>
  <div class="rounded-lg bg-raised p-3">
    <div class="flex items-baseline justify-between">
      <span class="text-[13px] font-semibold" :class="long ? 'text-gain' : 'text-loss'">BUY {{ long ? 'CE' : 'PE' }}</span>
      <span class="num text-[11px]" :class="recTone" :title="'This side on days that opened like this'">
        {{ record.avgR === null ? 'no trades' : `${record.avgR > 0 ? '+' : ''}${record.avgR.toFixed(2)}R · ${pct(record.winRate)} won · ${record.taken}` }}
      </span>
    </div>

    <template v-if="s">
      <div class="mt-1.5 text-xs text-muted">
        {{ entry === 'TOUCH' ? 'When NIFTY touches' : `When a 5m candle closes ${long ? 'above' : 'below'}` }}
        <span class="num font-semibold text-ink">{{ fmt(s.triggerAt) }}</span>
        <span class="text-muted"> (zone {{ fmt(s.zone.low) }}–{{ fmt(s.zone.high) }}, {{ s.zone.label }})</span>
      </div>
      <div class="num mt-1.5 grid grid-cols-3 gap-2 text-[12px]">
        <div><div class="text-[10px] uppercase text-muted">Stop</div><span class="text-loss">{{ fmt(s.stop) }}</span> <span class="text-muted">{{ Math.round(s.risk) }}p</span></div>
        <div><div class="text-[10px] uppercase text-muted">Target</div><span class="text-gain">{{ fmt(s.target) }}</span> <span class="text-muted">{{ Math.round(s.rr * s.risk) }}p</span></div>
        <div><div class="text-[10px] uppercase text-muted">R:R</div><span class="font-semibold">{{ s.rr.toFixed(1) }}R</span></div>
      </div>
      <div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
        <span>{{ Math.round(s.distance) }} pts from the open</span>
        <span v-if="s.odds?.heldPct != null">holds <span class="font-semibold text-ink">{{ pct(s.odds.heldPct) }}</span> ({{ s.odds.held }}/{{ s.odds.held + s.odds.broke }})</span>
        <span v-if="inr(s.risk) !== null" :class="inr(s.risk)! > maxLoss ? 'text-warn' : ''">1 lot risks ≈ ₹{{ inr(s.risk)!.toLocaleString('en-IN') }}{{ inr(s.risk)! > maxLoss ? ` (over your ₹${maxLoss.toLocaleString('en-IN')})` : '' }}</span>
      </div>
    </template>
    <p v-else class="mt-1.5 text-xs text-muted">No {{ long ? 'support' : 'resistance' }} within reach has enough room to the next zone. No {{ long ? 'CE' : 'PE' }} trade planned.</p>

    <p v-if="plan.skipped.length" class="mt-1.5 text-[11px] text-warn">
      Skip {{ plan.skipped.slice(0, 4).map(z => `${fmt(z.low)}–${fmt(z.high)}`).join(', ') }}{{ plan.skipped.length > 4 ? ` +${plan.skipped.length - 4} more` : '' }}: too little room.
    </p>
  </div>
</template>
