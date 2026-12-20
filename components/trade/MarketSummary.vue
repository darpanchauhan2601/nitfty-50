<script setup lang="ts">
/** What the market looked like at a trade's entry: contract & premium, the zone, grade and what the scanner's rule did. */
import type { TradeAssist } from '~/server/utils/assist'
import { OPEN_LABEL } from '~/services/compute/levels'

const props = defineProps<{ assist: TradeAssist; grade?: string | null; fallbackName?: string }>()
const a = computed(() => props.assist)
const GRADE_TONE: Record<string, string> = { 'A+': 'bg-gain/15 text-gain', A: 'bg-gain/10 text-gain', B: 'bg-warn/10 text-warn', C: 'bg-loss/10 text-loss' }
</script>

<template>
  <div>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span class="num font-semibold">{{ a.contract?.symbol ?? fallbackName }}</span>
        <span v-if="a.option?.atEntry" class="num">entry ≈ ₹{{ a.option.atEntry.toFixed(2) }}</span>
        <span v-if="a.option?.atExit" class="num">exit ≈ ₹{{ a.option.atExit.toFixed(2) }}</span>
        <span class="num text-muted">NIFTY {{ a.spot.atEntry.toFixed(2) }}</span>
        <span v-if="a.ema200" class="num text-muted">{{ a.ema200.position === 'AT' ? 'at' : a.ema200.position.toLowerCase() }} 5m EMA 200 ({{ a.ema200.value.toFixed(0) }})</span>
        <span v-if="a.open" class="text-muted">{{ OPEN_LABEL[a.open.openType] }} open ({{ a.open.gapPct > 0 ? '+' : '' }}{{ a.open.gapPct.toFixed(2) }}%)</span>
        <span v-if="a.option?.delta" class="num text-muted">delta {{ a.option.delta }}{{ a.option.deltaMeasured ? ' (measured)' : ' (assumed)' }}</span>
      </div>
      <div class="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
        <div class="rounded-lg bg-raised px-3 py-2">
          <template v-if="a.level?.atLevel">
            <div><span class="font-semibold" :class="a.side === 'LONG' ? 'text-gain' : 'text-loss'">{{ a.side === 'LONG' ? 'At support' : 'At resistance' }}</span>{{ ' ' }}
              <span class="num"> {{ a.level.zone.low.toFixed(0) }}–{{ a.level.zone.high.toFixed(0) }}</span> <span class="text-muted">· {{ a.level.zone.label }} · strength {{ a.level.zone.strength }}/5<template v-if="a.odds?.heldPct != null"> · held {{ Math.round(a.odds.heldPct * 100) }}%</template></span></div>
            <div class="num text-xs text-muted">Spot stop {{ a.level.stop.toFixed(0) }} · target {{ a.level.target.toFixed(0) }} ({{ a.level.targetBasis }}) · {{ a.level.rr.toFixed(1) }}R room</div>
          </template>
          <div v-else class="text-warn">Not at a support/resistance zone or trendline{{ a.level ? ` (nearest ${a.level.zone.low.toFixed(0)}–${a.level.zone.high.toFixed(0)}, ${a.level.distance.toFixed(0)} pts away)` : '' }}.</div>
          <ul class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted"><li v-for="w in a.grade.why" :key="w">• {{ w }}</li></ul>
        </div>
        <div class="flex flex-col items-center justify-center rounded-lg px-4 py-2" :class="GRADE_TONE[grade ?? a.grade.grade]">
          <span class="text-[10px] uppercase">Grade</span><span class="text-2xl font-semibold">{{ grade ?? a.grade.grade }}</span>
        </div>
      </div>
      <p v-if="a.rule.match" class="mt-2 text-xs">
        <span class="font-medium">The scanner's rule took this too</span> ({{ a.rule.entry === 'TOUCH' ? 'touch' : '5m close' }}): {{ a.rule.match.side === 'LONG' ? 'CE' : 'PE' }} at {{ a.rule.match.entry.toFixed(0) }},
        <span :class="a.rule.match.status === 'TARGET' ? 'text-gain' : a.rule.match.status === 'STOP' ? 'text-loss' : 'text-muted'">{{ { TARGET: 'hit target', STOP: 'stopped out', TIME: 'closed 15:15', OPEN: 'still running', SKIPPED: 'skipped' }[a.rule.match.status] }}{{ a.rule.match.r !== null && a.rule.match.status !== 'OPEN' ? ` (${a.rule.match.r > 0 ? '+' : ''}${a.rule.match.r.toFixed(2)}R)` : '' }}</span>.
      </p>
      <p v-else class="mt-2 text-xs text-muted">The scanner's rule had no {{ a.side === 'LONG' ? 'CE' : 'PE' }} signal within 15 min of this entry.</p>
      <p v-if="a.optionNote" class="mt-1 text-xs text-warn">{{ a.optionNote }}</p>
  </div>
</template>
