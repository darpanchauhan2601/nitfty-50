<script setup lang="ts">
import { GAP_PCT, OPEN_LABEL, type DayInfo, type OpenType, type OpenTypeRow, type SideStat } from '~/services/compute/levels'

const props = defineProps<{
  rows: OpenTypeRow[]
  open: DayInfo | null
  market: 'OPEN' | 'PRE_OPEN' | 'CLOSED'
  entry: 'TOUCH' | 'CLOSE'
  sessions: number
  /** Close the next session's gap is measured from. */
  refClose: number
}>()

const MIN = 15
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)
const r = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)
const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
const live = computed(() => (props.market === 'OPEN' && props.open ? props.open.openType : null))
const upAt = computed(() => props.refClose * (1 + GAP_PCT))
const downAt = computed(() => props.refClose * (1 - GAP_PCT))

const good = (s: SideStat) => s.taken >= MIN && (s.avgR ?? 0) >= 0.15
const bad = (s: SideStat) => s.taken >= MIN && (s.avgR ?? 0) < 0

function playbook(row: OpenTypeRow): { tone: 'good' | 'warn' | 'info'; text: string }[] {
  const out: { tone: 'good' | 'warn' | 'info'; text: string }[] = []
  const { LONG: ce, SHORT: pe } = row.sides
  for (const [name, s] of [['CE', ce], ['PE', pe]] as const) {
    if (good(s)) out.push({ tone: 'good', text: `${name} trades worked: ${r(s.avgR)} a trade, ${pct(s.winRate)} won (${s.taken} trades).` })
    else if (bad(s)) out.push({ tone: 'warn', text: `${name} trades lost: ${r(s.avgR)} a trade, ${pct(s.winRate)} won (${s.taken} trades). Skip or halve the size.` })
    else if (s.taken < MIN) out.push({ tone: 'info', text: `${name}: only ${s.taken} trades, too few to judge.` })
    else out.push({ tone: 'info', text: `${name}: about break-even (${r(s.avgR)}, ${s.taken} trades).` })
  }
  if (row.type !== 'FLAT' && row.gapFilledPct !== null) {
    const p = row.gapFilledPct
    out.push({ tone: 'info', text: `The gap came back to the previous close on ${pct(p)} of these days (${pct(row.gapFilledBy11Pct)} by 11:00). ${p < 0.5 ? 'Don’t count on a gap fill: use the next zone as the target.' : 'The previous close is a realistic target for the fade.'}` })
  }
  const base = row.starts[0]
  const best = row.starts.filter(s => s.taken >= MIN).sort((a, b) => (b.avgR ?? -9) - (a.avgR ?? -9))[0]
  if (base && best && best.from !== base.from && (best.avgR ?? 0) - (base.avgR ?? 0) >= 0.1) out.push({ tone: 'good', text: `Starting at ${best.from} instead of ${base.from} did better: ${r(best.avgR)} vs ${r(base.avgR)} a trade.` })
  else if (base) out.push({ tone: 'info', text: `Waiting past ${base.from} to start did not help.` })
  if (row.days < 20) out.push({ tone: 'warn', text: `Only ${row.days} such days in the sample: a rough guide.` })
  return out
}
const TONE = { good: 'text-gain', warn: 'text-warn', info: 'text-muted' } as const
const order: OpenType[] = ['GAP_UP', 'FLAT', 'GAP_DOWN']
const sorted = computed(() => order.map(t => props.rows.find(x => x.type === t)!).filter(Boolean))
</script>

<template>
  <div class="card p-4">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-base font-semibold">How the open changes the trade</h3>
      <span class="text-xs text-muted">last {{ sessions }} sessions · {{ entry === 'TOUCH' ? 'touch entry' : '5m close entry' }}</span>
    </div>

    <div class="mt-3 rounded-lg bg-raised px-3 py-2.5 text-[13px]">
      <template v-if="live && open">
        Today opened <span class="font-semibold" :class="open.openType === 'GAP_UP' ? 'text-gain' : open.openType === 'GAP_DOWN' ? 'text-loss' : ''">{{ OPEN_LABEL[open.openType] }}</span>
        <span class="num">{{ open.gapPct > 0 ? '+' : '' }}{{ open.gapPct.toFixed(2) }}%</span>
        <span v-if="open.outsideRange" class="text-muted"> ({{ open.openType === 'GAP_UP' ? 'above yesterday’s high' : 'below yesterday’s low' }})</span>.
        <span v-if="open.gapFilled !== null" class="text-muted"> Gap {{ open.gapFilled ? 'filled already' : 'not filled yet' }}.</span>
        Follow the highlighted row.
      </template>
      <template v-else>
        <template v-if="open">Last session opened {{ OPEN_LABEL[open.openType] }} ({{ open.gapPct > 0 ? '+' : '' }}{{ open.gapPct.toFixed(2) }}%). </template>
        <span>At 9:15 check the open against <span class="num">{{ fmt(refClose) }}</span>:
          at or above <span class="num text-gain">{{ fmt(upAt) }}</span> = gap up, at or below <span class="num text-loss">{{ fmt(downAt) }}</span> = gap down, in between = flat.
          Then follow that row.</span>
      </template>
    </div>

    <div class="mt-3 overflow-x-auto">
      <table class="w-full min-w-[620px] text-[13px]">
        <thead class="text-left text-xs text-muted">
          <tr><th class="py-1.5 font-medium">Open</th><th class="font-medium">Days</th><th class="font-medium">Avg gap</th><th class="font-medium">Gap filled</th><th class="font-medium">CE trades</th><th class="font-medium">PE trades</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in sorted" :key="row.type" class="border-t border-line" :class="live === row.type ? 'bg-brand/10' : ''">
            <td class="py-2 font-medium">{{ OPEN_LABEL[row.type] }}</td>
            <td class="num">{{ row.days }}</td>
            <td class="num">{{ row.avgGapPct === null ? '—' : `${row.avgGapPct > 0 ? '+' : ''}${row.avgGapPct.toFixed(2)}%` }}</td>
            <td class="num">{{ row.type === 'FLAT' ? '—' : `${pct(row.gapFilledPct)} (${pct(row.gapFilledBy11Pct)} by 11)` }}</td>
            <td v-for="s in [row.sides.LONG, row.sides.SHORT]" :key="s === row.sides.LONG ? 'ce' : 'pe'" class="num" :class="s.taken < MIN ? 'text-muted' : (s.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'">
              {{ r(s.avgR) }} <span class="text-muted">· {{ pct(s.winRate) }} won · {{ s.taken }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="mt-4 grid gap-3 md:grid-cols-3">
      <div v-for="row in sorted" :key="row.type" class="rounded-lg border p-3" :class="live === row.type ? 'border-brand/60 bg-brand/5' : 'border-line'">
        <div class="mb-1.5 text-[13px] font-semibold">If it opens {{ OPEN_LABEL[row.type].toLowerCase() }}</div>
        <ul class="space-y-1.5 text-xs">
          <li v-for="(p, i) in playbook(row)" :key="i" :class="TONE[p.tone]">{{ p.text }}</li>
        </ul>
      </div>
    </div>
    <p class="mt-3 text-[11px] text-muted">Gap = the 9:15 open at least {{ (GAP_PCT * 100).toFixed(1) }}% from the previous close. Results are the same rule and zones as above, split by how each day opened. History, not a forecast.</p>
  </div>
</template>
