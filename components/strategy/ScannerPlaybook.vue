<script setup lang="ts">
/**
 * The Chart Scanner's rule as a strategy: its written rules, the ~6-month record for touch vs 5m-close entries and
 * CE vs PE by open type, your own trades in it, and one click to add it (with its four setups) to your strategies.
 */
import type { Strategy } from '~/types/planning'
import { OPEN_LABEL, favouredSide, type OpenType } from '~/services/compute/levels'
import { SCANNER_STRATEGY_NAME } from '~/shared/records'

const props = defineProps<{ strategies: Strategy[] }>()
const emit = defineEmits<{ (e: 'created'): void }>()
const { call } = useApi()

const SCANNER_STRATEGY = SCANNER_STRATEGY_NAME
const minRR = useLocalStorage('tj-scan-minrr', 1.5)
const q = (entry: 'TOUCH' | 'CLOSE') => computed(() => ({ entry, minRR: Number(minRR.value) }))
const touch = useFetch('/api/scanner/backtest', { query: q('TOUCH'), lazy: true, server: false })
const close = useFetch('/api/scanner/backtest', { query: q('CLOSE'), lazy: true, server: false })
const mine = computed(() => props.strategies.find(s => s.name === SCANNER_STRATEGY) ?? null)
const ORDER: OpenType[] = ['GAP_UP', 'FLAT', 'GAP_DOWN']
const rTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)
const tone = (v: number | null | undefined, n: number) => (v === null || v === undefined || n < 15 ? 'text-muted' : v > 0 ? 'text-gain' : 'text-loss')
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`)
const sets = computed(() => [{ e: 'TOUCH' as const, d: touch.data.value }, { e: 'CLOSE' as const, d: close.data.value }])

const RULES = {
  description: 'Buy CE at NIFTY support, PE at resistance. Zones come from daily swings, 15m swings, PDH/PDL/PDC, last week high/low, CPR pivots and round numbers; plus rising/falling trendlines. Chart Scanner finds and ranks them.',
  entryRules: 'Touch: enter when price reaches the zone. 5m close: enter when a 5m candle dips into the zone and closes back out of it. Only zones of strength ≥ 2, between 9:30 and 15:00.',
  stopLossRules: 'Spot stop just past the zone edge (0.03% buffer). Loss at the stop must fit the max loss per trade; if 1 lot does not fit, skip.',
  targetRules: 'Next zone in the trade direction. Skip if that is less than the minimum reward:risk (default 1.5R).',
  exitRules: 'Target or stop, whichever comes first. Flat by 15:15.',
  marketConditions: 'Check how the market opened (gap up / flat / gap down, ±0.3%): the scanner shows which side made money on such days. Avoid big news events.',
}
const SETUPS = [
  { name: 'Support touch → CE', description: 'BUY CE on the touch of a support zone or rising trendline' },
  { name: 'Resistance touch → PE', description: 'BUY PE on the touch of a resistance zone or falling trendline' },
  { name: 'Support 5m close → CE', description: 'BUY CE after a 5m candle closes back above a support zone' },
  { name: 'Resistance 5m close → PE', description: 'BUY PE after a 5m candle closes back below a resistance zone' },
]
const creating = ref(false)
async function create() {
  creating.value = true
  try {
    const s = await call<{ id: string }>('strategy.save', { body: { name: SCANNER_STRATEGY, isActive: true, ...RULES }, message: 'Scanner strategy added' })
    for (const x of SETUPS) await call('setup.save', { body: { strategyId: s.id, ...x }, hideSnackbar: true })
    emit('created')
  } catch { /* toast */ } finally { creating.value = false }
}
</script>

<template>
  <section class="card overflow-hidden" aria-labelledby="sp-title">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-gradient-to-r from-brand/10 to-transparent px-5 py-3">
      <div>
        <h2 id="sp-title" class="flex items-center gap-2 font-semibold"><UiIcon name="chart-line" :size="16" class="text-brand" /> {{ SCANNER_STRATEGY }}</h2>
        <p class="text-xs text-muted">Your style as a written rule, tested on ~6 months of NIFTY 5m candles with the levels known each morning.</p>
      </div>
      <div class="flex items-center gap-2">
        <NuxtLink to="/scanner" class="btn-ghost px-2.5 py-1.5 text-[13px]">Chart Scanner →</NuxtLink>
        <button v-if="!mine" class="btn-primary px-3 py-1.5 text-[13px]" :disabled="creating" @click="create"><UiIcon name="plus" :size="15" /> {{ creating ? 'Adding…' : 'Add to my strategies' }}</button>
        <span v-else class="rounded-full bg-gain/15 px-2.5 py-1 text-xs text-gain">In your strategies · new trades at a zone are tagged with it</span>
      </div>
    </div>

    <div class="grid gap-5 p-5 lg:grid-cols-[1fr_1.3fr]">
      <dl class="space-y-2 text-[13px]">
        <div v-for="(v, k) in { Entry: RULES.entryRules, Stop: RULES.stopLossRules, Target: RULES.targetRules, Exit: RULES.exitRules, 'Market open': RULES.marketConditions }" :key="k">
          <dt class="label">{{ k }}</dt><dd class="mt-0.5">{{ v }}</dd>
        </div>
      </dl>

      <div class="space-y-3">
        <div class="grid grid-cols-2 gap-2">
          <div v-for="x in sets" :key="x.e" class="rounded-lg bg-raised p-3">
            <div class="text-[11px] text-muted">{{ x.e === 'TOUCH' ? 'Touch entry' : '5m close entry' }}</div>
            <template v-if="x.d">
              <div class="num text-xl font-semibold" :class="tone(x.d.summary.avgR, x.d.summary.taken)">{{ rTxt(x.d.summary.avgR) }} <span class="text-xs font-normal text-muted">a trade</span></div>
              <div class="num text-[11px] text-muted">{{ x.d.summary.taken }} trades · {{ pct(x.d.summary.winRate) }} won · total {{ x.d.summary.totalR > 0 ? '+' : '' }}{{ x.d.summary.totalR.toFixed(1) }}R · worst run {{ x.d.summary.maxLosingStreak }} losses</div>
            </template>
            <div v-else class="mt-1 h-10 animate-pulse rounded bg-surface/60" />
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="num w-full text-[12px]">
            <thead>
              <tr class="text-left text-[10px] uppercase text-muted">
                <th class="py-1.5 pr-2 font-medium">Open</th>
                <th v-for="x in sets" :key="x.e" colspan="2" class="py-1.5 pr-2 font-medium">{{ x.e === 'TOUCH' ? 'Touch' : '5m close' }} · CE / PE</th>
                <th class="py-1.5 font-medium">Best</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in ORDER" :key="t" class="border-t border-line">
                <td class="py-1.5 pr-2 font-sans font-medium" :class="t === 'GAP_UP' ? 'text-gain' : t === 'GAP_DOWN' ? 'text-loss' : ''">{{ OPEN_LABEL[t] }}</td>
                <template v-for="x in sets" :key="x.e">
                  <template v-for="sd in (['LONG', 'SHORT'] as const)" :key="sd">
                    <td class="py-1.5 pr-2" :class="tone(x.d?.byOpen.find(r => r.type === t)?.sides[sd].avgR, x.d?.byOpen.find(r => r.type === t)?.sides[sd].taken ?? 0)">
                      {{ rTxt(x.d?.byOpen.find(r => r.type === t)?.sides[sd].avgR) }}<span class="text-[10px] text-muted"> {{ x.d?.byOpen.find(r => r.type === t)?.sides[sd].taken ?? '' }}</span>
                    </td>
                  </template>
                </template>
                <td class="py-1.5 font-sans text-[11px]">
                  <template v-for="x in sets" :key="x.e">
                    <span v-if="x.d && x.d.byOpen.find(r => r.type === t) && favouredSide(x.d.byOpen.find(r => r.type === t)!)" class="mr-1 rounded px-1.5 py-0.5" :class="favouredSide(x.d.byOpen.find(r => r.type === t)!) === 'LONG' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">
                      {{ favouredSide(x.d.byOpen.find(r => r.type === t)!) === 'LONG' ? 'CE' : 'PE' }} {{ x.e === 'TOUCH' ? 'touch' : 'close' }}
                    </span>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
          <p class="mt-1 text-[11px] text-muted">R a trade · trades. Grey = under 15 trades. History, not a forecast.</p>
        </div>

        <div v-if="mine" class="rounded-lg border border-line p-3 text-[12px]">
          <span class="label">Your trades in it</span>
          <div v-if="mine.stats.trades" class="num mt-1 flex flex-wrap gap-x-4">
            <span>{{ mine.stats.trades }} trades</span><span>win {{ mine.stats.winRate ?? '—' }}%</span>
            <span :class="pnlClass(mine.stats.netPnl)">{{ money(mine.stats.netPnl, { sign: true }) }}</span>
          </div>
          <p v-else class="mt-1 text-muted">None yet. Add Trade tags trades taken at a scanner zone with this strategy.</p>
        </div>
      </div>
    </div>
  </section>
</template>
