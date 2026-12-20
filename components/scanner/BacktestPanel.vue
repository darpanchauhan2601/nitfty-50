<script setup lang="ts">
import { istClock, type BacktestSummary, type OddsRow, type Trade } from '~/services/compute/levels'

const props = defineProps<{
  rule: { entry: 'TOUCH' | 'CLOSE'; minRR: number; extraStop: number }
  summary: BacktestSummary
  other: { entry: 'TOUCH' | 'CLOSE'; summary: BacktestSummary }
  from: string | null
  to: string | null
  source: string
  lotSize: number | null
  delta: number
}>()
const emit = defineEmits<{ switchEntry: [entry: 'TOUCH' | 'CLOSE'] }>()

const MODE = { TOUCH: 'Enter on touch', CLOSE: 'Wait for 5m close' } as const
const inr = (p: number) => (props.lotSize ? `₹${Math.round(p * props.delta * props.lotSize).toLocaleString('en-IN')}` : '—')
const pctTxt = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)
const rows = computed(() => [
  { entry: props.rule.entry, s: props.summary, mine: true },
  { entry: props.other.entry, s: props.other.summary, mine: false },
])
const better = computed(() => {
  const a = props.summary.avgR ?? -Infinity
  const b = props.other.summary.avgR ?? -Infinity
  return b > a && (props.other.summary.totalR > props.summary.totalR) ? props.other.entry : null
})

const detail = ref<{ trades: Trade[]; odds: OddsRow[] } | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const show = ref<'ALL' | 'TAKEN'>('TAKEN')
async function load() {
  loading.value = true; error.value = null
  try { detail.value = await $fetch('/api/scanner/backtest', { query: props.rule }) as any } catch (e: any) { error.value = e?.data?.statusMessage ?? e?.message ?? 'Could not load' } finally { loading.value = false }
}
watch(() => JSON.stringify(props.rule), () => { if (detail.value) load() })
const trades = computed(() => (detail.value?.trades ?? []).filter(t => show.value === 'ALL' || t.status !== 'SKIPPED'))
const STATUS: Record<Trade['status'], string> = { TARGET: 'Target', STOP: 'Stop', TIME: '15:15 exit', SKIPPED: 'Skipped', OPEN: 'Open' }
const dayFmt = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
</script>

<template>
  <div class="card p-4">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-base font-semibold">Test the rule: last {{ summary.sessions }} sessions</h3>
      <span v-if="from && to" class="text-xs text-muted">{{ dayFmt(from) }} – {{ dayFmt(to) }} · min {{ rule.minRR }}R · stop +{{ rule.extraStop }} pts</span>
    </div>
    <p class="mt-1 text-[13px] text-muted">
      The same zones and rule replayed candle by candle on {{ source }}, with levels as they stood at each day's open.
      One trade per zone per side per day, flat by 15:15. A candle that hits both stop and target counts as the stop.
    </p>

    <div class="mt-3 overflow-x-auto">
      <table class="w-full min-w-[560px] text-[13px]">
        <thead class="text-left text-xs text-muted">
          <tr><th class="py-1.5 font-medium">Entry style</th><th class="font-medium">Trades</th><th class="font-medium">Win rate</th><th class="font-medium">Avg R</th><th class="font-medium">Total</th><th class="font-medium">≈ ₹ / lot</th><th class="font-medium">Worst streak</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.entry" class="border-t border-line" :class="r.mine ? '' : 'text-muted'">
            <td class="py-2">
              {{ MODE[r.entry] }} <span v-if="r.mine" class="ml-1 rounded bg-brand/15 px-1.5 py-0.5 text-[11px] text-brand">selected</span>
              <button v-else class="ml-1 text-[11px] text-brand hover:underline" @click="emit('switchEntry', r.entry)">use this</button>
            </td>
            <td class="num">{{ r.s.taken }}</td>
            <td class="num">{{ pctTxt(r.s.winRate) }}</td>
            <td class="num" :class="(r.s.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'">{{ r.s.avgR === null ? '—' : `${r.s.avgR > 0 ? '+' : ''}${r.s.avgR.toFixed(2)}R` }}</td>
            <td class="num" :class="r.s.totalPoints > 0 ? 'text-gain' : 'text-loss'">{{ r.s.totalPoints > 0 ? '+' : '' }}{{ Math.round(r.s.totalPoints) }} pts</td>
            <td class="num" :class="r.s.totalPoints > 0 ? 'text-gain' : 'text-loss'">{{ inr(r.s.totalPoints) }}</td>
            <td class="num">{{ r.s.maxLosingStreak }} losses</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="better" class="mt-2 rounded-md bg-warn/10 px-3 py-2 text-[13px] text-warn">
      On these sessions, “{{ MODE[better] }}” did better than “{{ MODE[rule.entry] }}” with the same zones. Price often pokes through a zone before turning,
      and a touch entry takes that poke as a loss.
    </p>
    <p class="mt-2 text-xs text-muted">
      Long {{ summary.bySide.LONG.taken }} trades ({{ summary.bySide.LONG.wins }} won, {{ summary.bySide.LONG.totalR > 0 ? '+' : '' }}{{ summary.bySide.LONG.totalR }}R) ·
      Short {{ summary.bySide.SHORT.taken }} ({{ summary.bySide.SHORT.wins }} won, {{ summary.bySide.SHORT.totalR > 0 ? '+' : '' }}{{ summary.bySide.SHORT.totalR }}R) ·
      {{ summary.skipped }} touches skipped for too little room · average stop {{ summary.avgRiskPoints ?? '—' }} pts.
      ₹ uses delta {{ delta }}{{ lotSize ? ` × lot ${lotSize}` : '' }} and ignores option decay, IV and charges.
    </p>

    <button v-if="!detail" class="btn-outline mt-3 text-[13px]" :disabled="loading" @click="load">
      {{ loading ? 'Replaying…' : 'Show every trade and the odds table' }}
    </button>
    <p v-if="error" class="mt-2 text-xs text-loss">{{ error }}</p>

    <template v-if="detail">
      <h4 class="label mt-5">How often zones held when touched</h4>
      <div class="mt-2 grid gap-3 sm:grid-cols-2">
        <div v-for="side in (['LONG', 'SHORT'] as const)" :key="side">
          <div class="mb-1 text-xs" :class="side === 'LONG' ? 'text-gain' : 'text-loss'">{{ side === 'LONG' ? 'Support (from above)' : 'Resistance (from below)' }}</div>
          <div v-for="r in detail.odds.filter(o => o.side === side)" :key="r.strength" class="flex items-center gap-2 py-0.5 text-xs">
            <span class="w-16 text-muted">Strength {{ r.strength }}</span>
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
              <div class="h-full" :class="side === 'LONG' ? 'bg-gain' : 'bg-loss'" :style="{ width: `${(r.heldPct ?? 0) * 100}%` }" />
            </div>
            <span class="num w-28 text-right">{{ pctTxt(r.heldPct) }} <span class="text-muted">({{ r.held }}/{{ r.held + r.broke }})</span></span>
          </div>
        </div>
      </div>

      <div class="mt-5 flex items-center justify-between">
        <h4 class="label">Trades</h4>
        <div class="flex gap-1">
          <button class="pill" :class="show === 'TAKEN' ? 'pill-on' : ''" @click="show = 'TAKEN'">Taken</button>
          <button class="pill" :class="show === 'ALL' ? 'pill-on' : ''" @click="show = 'ALL'">With skipped</button>
        </div>
      </div>
      <div class="mt-2 max-h-[420px] overflow-auto">
        <table class="w-full min-w-[640px] text-[12px]">
          <thead class="sticky top-0 bg-surface text-left text-muted">
            <tr><th class="py-1.5 font-medium">Day</th><th class="font-medium">Time</th><th class="font-medium">Trade</th><th class="font-medium">Zone</th><th class="font-medium">Entry</th><th class="font-medium">Stop</th><th class="font-medium">Target</th><th class="font-medium">Result</th></tr>
          </thead>
          <tbody>
            <tr v-for="t in trades" :key="`${t.day}${t.t}${t.side}`" class="border-t border-line" :class="t.status === 'SKIPPED' ? 'text-muted' : ''">
              <td class="py-1.5">{{ dayFmt(t.day) }}</td>
              <td class="num">{{ istClock(t.t) }}</td>
              <td :class="t.side === 'LONG' ? 'text-gain' : 'text-loss'">{{ t.side === 'LONG' ? 'CE' : 'PE' }}</td>
              <td class="max-w-[180px] truncate" :title="t.basis">{{ t.basis }}</td>
              <td class="num">{{ t.entry.toFixed(1) }}</td>
              <td class="num">{{ t.stop.toFixed(1) }}</td>
              <td class="num">{{ t.target.toFixed(1) }} <span class="text-muted">({{ t.rr.toFixed(1) }}R)</span></td>
              <td class="num" :class="t.r === null ? '' : t.r > 0 ? 'text-gain' : 'text-loss'">
                <template v-if="t.status === 'SKIPPED'"><span :title="t.note ?? ''">Skipped</span></template>
                <template v-else>{{ STATUS[t.status] }} {{ t.r! > 0 ? '+' : '' }}{{ t.r }}R</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>
