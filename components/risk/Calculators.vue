<script setup lang="ts">
/**
 * NIFTY option pre-trade calculators. Pure client-side tools: nothing is stored.
 * Prices are option premiums; sizes are in lots (lot size from Settings, editable here, never hardcoded).
 * Formulas come from utils/finance (unit tested): positionSize, riskReward.
 */
import type { Direction } from '~/types/domain'
import { positionSize, riskReward } from '~/utils/finance'

const props = defineProps<{ defaultCapital: number | null; defaultRiskPct: number | null; lotSize?: number | null }>()

const tab = ref<'size' | 'rr'>('size')
const tabs = [{ v: 'size', l: 'Lots to trade' }, { v: 'rr', l: 'Risk : reward' }] as const

const n = (v: unknown) => { const x = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '')); return Number.isFinite(x) ? x : null }

const lot = ref<number | null>(props.lotSize ?? null)
watch(() => props.lotSize, (v) => { if (lot.value === null && v) lot.value = v })

// Position sizing (lots)
const ps = reactive({ capital: props.defaultCapital ?? null as number | null, riskPct: props.defaultRiskPct ?? 1 as number | null, entry: null as number | null, stop: null as number | null, direction: 'BUY' as Direction })
watch(() => props.defaultCapital, (v) => { if (ps.capital === null && v !== null) ps.capital = v })
watch(() => props.defaultRiskPct, (v) => { if (v !== null) ps.riskPct = v })
const psErr = computed(() => {
  const e = n(ps.entry), s = n(ps.stop)
  if (!(n(lot.value)! > 0)) return 'Set the lot size (Settings → NIFTY lot size).'
  if (e === null || s === null) return null
  if (e === s) return 'Stop must differ from entry.'
  if (ps.direction === 'BUY' && s > e) return 'For a BUY, the stop premium should be below entry.'
  if (ps.direction === 'SELL' && s < e) return 'For a SELL, the stop premium should be above entry.'
  return null
})
const psOut = computed(() => {
  const c = n(ps.capital), r = n(ps.riskPct), e = n(ps.entry), s = n(ps.stop), l = n(lot.value)
  if (c === null || r === null || e === null || s === null || !l || psErr.value) return null
  return positionSize({ capital: c, riskPct: r, entry: e, stop: s, lotSize: l })
})

// Risk:reward
const rr = reactive({ direction: 'BUY' as Direction, entry: null as number | null, stop: null as number | null, target: null as number | null, lots: null as number | null })
const rrOut = computed(() => {
  const e = n(rr.entry), s = n(rr.stop), t = n(rr.target)
  if (e === null || s === null || t === null) return null
  const ratio = riskReward(rr.direction, e, s, t)
  const q = n(rr.lots) && n(lot.value) ? n(rr.lots)! * n(lot.value)! : null
  const riskPU = rr.direction === 'BUY' ? e - s : s - e
  const rewardPU = rr.direction === 'BUY' ? t - e : e - t
  return { ratio, riskPU, rewardPU, risk: q ? riskPU * q : null, reward: q ? rewardPU * q : null, breakevenWinRate: ratio && ratio > 0 ? 100 / (1 + ratio) : null }
})
</script>

<template>
  <div class="card">
    <div class="flex flex-wrap items-center gap-1 border-b border-line p-2">
      <button v-for="t in tabs" :key="t.v" class="rounded-md px-3 py-1.5 text-xs font-medium transition" :class="tab === t.v ? 'bg-raised text-ink' : 'text-muted hover:text-ink'" @click="tab = t.v">{{ t.l }}</button>
      <label class="ml-auto flex items-center gap-2 text-xs text-muted">NIFTY lot size<input v-model.number="lot" type="number" min="1" step="1" class="field num w-20 py-1" aria-label="Lot size"></label>
    </div>

    <div v-if="tab === 'size'" class="grid gap-5 p-5 md:grid-cols-2">
      <div class="grid grid-cols-2 gap-3">
        <div class="col-span-2 flex rounded-lg border border-line p-0.5">
          <button v-for="d in (['BUY', 'SELL'] as const)" :key="d" class="flex-1 rounded-md py-1.5 text-xs font-semibold" :class="ps.direction === d ? (d === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss') : 'text-muted'" @click="ps.direction = d">{{ d }}</button>
        </div>
        <label><span class="label">Capital (₹)</span><input v-model.number="ps.capital" type="number" min="0" step="any" class="field num mt-1"></label>
        <label><span class="label">Risk per trade (%)</span><input v-model.number="ps.riskPct" type="number" min="0" max="100" step="0.1" class="field num mt-1"></label>
        <label><span class="label">Entry premium</span><input v-model.number="ps.entry" type="number" min="0" step="any" class="field num mt-1"></label>
        <label><span class="label">Stop-loss premium</span><input v-model.number="ps.stop" type="number" min="0" step="any" class="field num mt-1"></label>
        <p v-if="psErr" class="col-span-2 text-xs text-loss">{{ psErr }}</p>
      </div>
      <div class="rounded-xl border border-line bg-raised/40 p-4">
        <template v-if="psOut">
          <div class="label">Max lots</div>
          <div class="num mt-1 text-3xl font-semibold tracking-tight">{{ psOut.lots }}</div>
          <div class="num mt-0.5 text-xs text-muted">= {{ qty(psOut.quantity) }} qty ({{ lot }} per lot)</div>
          <dl class="num mt-4 space-y-2 text-[13px]">
            <div class="flex justify-between"><dt class="text-muted">Risk budget</dt><dd>{{ money(psOut.riskAmount) }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted">Risk per lot</dt><dd>{{ money(psOut.perUnitRisk * (lot ?? 0)) }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted">Actual risk</dt><dd class="text-loss">{{ money(psOut.actualRisk) }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted">{{ ps.direction === 'BUY' ? 'Premium paid' : 'Premium received' }}</dt><dd>{{ money(psOut.positionValue) }}</dd></div>
          </dl>
          <p v-if="psOut.lots === 0" class="mt-3 text-xs text-warn">The risk budget is smaller than one lot. Widen the budget or tighten the stop.</p>
          <p v-if="ps.direction === 'SELL'" class="mt-3 text-xs text-muted">Option selling also needs margin, which this doesn't calculate.</p>
        </template>
        <UiEmptyState v-else icon="shield" title="Enter entry and stop premium" description="Lots are sized so that hitting your stop loses at most your risk budget." />
      </div>
    </div>

    <div v-else class="grid gap-5 p-5 md:grid-cols-2">
      <div class="grid grid-cols-2 gap-3">
        <div class="col-span-2 flex rounded-lg border border-line p-0.5">
          <button v-for="d in (['BUY', 'SELL'] as const)" :key="d" class="flex-1 rounded-md py-1.5 text-xs font-semibold" :class="rr.direction === d ? (d === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss') : 'text-muted'" @click="rr.direction = d">{{ d }}</button>
        </div>
        <label><span class="label">Entry premium</span><input v-model.number="rr.entry" type="number" min="0" step="any" class="field num mt-1"></label>
        <label><span class="label">Lots (optional)</span><input v-model.number="rr.lots" type="number" min="0" step="1" class="field num mt-1"></label>
        <label><span class="label">Stop loss</span><input v-model.number="rr.stop" type="number" min="0" step="any" class="field num mt-1"></label>
        <label><span class="label">Target</span><input v-model.number="rr.target" type="number" min="0" step="any" class="field num mt-1"></label>
      </div>
      <div class="rounded-xl border border-line bg-raised/40 p-4">
        <template v-if="rrOut">
          <div class="label">Risk : reward</div>
          <div class="num mt-1 text-3xl font-semibold tracking-tight" :class="rrOut.ratio === null ? 'text-loss' : rrOut.ratio >= 2 ? 'text-gain' : rrOut.ratio >= 1 ? 'text-warn' : 'text-loss'">
            {{ rrOut.ratio === null ? 'Invalid' : `1 : ${rrOut.ratio.toFixed(2)}` }}
          </div>
          <p v-if="rrOut.ratio === null" class="mt-1 text-xs text-loss">The stop is on the wrong side of entry for a {{ rr.direction }}.</p>
          <dl v-else class="num mt-4 space-y-2 text-[13px]">
            <div class="flex justify-between"><dt class="text-muted">Risk / unit</dt><dd class="text-loss">{{ money(rrOut.riskPU) }}</dd></div>
            <div class="flex justify-between"><dt class="text-muted">Reward / unit</dt><dd :class="rrOut.rewardPU > 0 ? 'text-gain' : 'text-loss'">{{ money(rrOut.rewardPU) }}</dd></div>
            <div v-if="rrOut.risk !== null" class="flex justify-between"><dt class="text-muted">Total risk</dt><dd class="text-loss">{{ money(rrOut.risk) }}</dd></div>
            <div v-if="rrOut.reward !== null" class="flex justify-between"><dt class="text-muted">Total reward</dt><dd class="text-gain">{{ money(rrOut.reward) }}</dd></div>
            <div v-if="rrOut.breakevenWinRate !== null" class="flex justify-between"><dt class="text-muted">Breakeven win rate</dt><dd>{{ pct(rrOut.breakevenWinRate) }}</dd></div>
          </dl>
        </template>
        <UiEmptyState v-else icon="shield" title="Enter entry, stop and target" description="Also shows the win rate you need to break even at this ratio." />
      </div>
    </div>
  </div>
</template>
