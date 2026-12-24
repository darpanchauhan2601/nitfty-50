<script setup lang="ts">
/**
 * Chart Scanner: NIFTY support/resistance zones and trendlines, the next CE and PE setup with historical odds,
 * today's signals, a ~6-month replay of the same rule split by how the day opened, and market news.
 * Data: Upstox public candles (NSE feed, same prints as Groww); Yahoo Finance only as a fallback.
 */
import type { AppSettings } from '~/types/reports'
import { OPEN_LABEL, TF_LABEL, emaPosition, istClock, lineAt, type LevelTf, type Side, type Trade } from '~/services/compute/levels'
import { toNum } from '~/utils/finance'
import type { FlowsResp } from '~/components/scanner/FlowsPanel.vue'

definePageMeta({ title: 'Chart Scanner' })
useHead({ title: 'Chart Scanner · Ledger' })

const { call } = useApi()
const entry = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const minRR = useLocalStorage('tj-scan-minrr', 1.5)
const extraStop = useLocalStorage('tj-scan-extrastop', 0)
const delta = useLocalStorage('tj-scan-delta', 0.5)
const maxLoss = useLocalStorage('tj-scan-maxloss', 1500)
type Tf = '1m' | '3m' | '5m' | '15m' | '1D'
const TFS: Tf[] = ['1m', '3m', '5m', '15m', '1D']
const TF_MIN: Record<Tf, number> = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '1D': 375 }
const TF_WINDOW: Record<Tf, number> = { '1m': 150, '3m': 100, '5m': 75, '15m': 50, '1D': 120 }
/** empty slots on the right, like Groww: about an hour ahead (15m: a session) */
const FUTURE: Record<Tf, number> = { '1m': 45, '3m': 25, '5m': 15, '15m': 12, '1D': 10 }
const tf = useLocalStorage<Tf>('tj-scan-tf', '5m')
const showPivots = ref(false)
const showEma = useLocalStorage('tj-scan-ema', true)
const showOi = useLocalStorage('tj-scan-oi', true)
const showVol = useLocalStorage('tj-scan-vol', false)
/** which timeframes' levels and trendlines to draw */
const LV_TFS: LevelTf[] = ['D', '15m', '5m']
const lvTf = useLocalStorage<LevelTf[]>('tj-scan-lvtf', ['D', '15m', '5m'])
const toggleLv = (t: LevelTf) => { lvTf.value = lvTf.value.includes(t) ? lvTf.value.filter(x => x !== t) : [...lvTf.value, t] }
const showRule = ref(false)

const rule = computed(() => ({ entry: entry.value, minRR: Number(minRR.value), extraStop: Number(extraStop.value) }))
const { data: settings } = await useAsyncData('scan-settings', () => call<AppSettings>('settings.get', { hideSnackbar: true }).catch(() => null))
const lotSize = computed(() => (settings.value?.niftyLotSize ? toNum(settings.value.niftyLotSize) : null))

const { data, pending, error, refresh } = useFetch('/api/scanner', { query: rule })
const visibility = useDocumentVisibility()
// 30s during the session (Upstox 1m candles refresh every ~15s on the server)
useIntervalFn(() => { if (data.value?.market === 'OPEN' && visibility.value === 'visible' && !pending.value) refresh() }, 30_000)

const d = computed(() => data.value ?? null)

/* ---- option OI and futures volume (where sellers and buyers sit) ---- */
const flows = useFetch<FlowsResp>('/api/scanner/flows', { lazy: true, server: false })
useIntervalFn(() => { if (data.value?.market === 'OPEN' && visibility.value === 'visible' && !flows.pending.value) flows.refresh() }, 120_000)
const oiData = computed(() => (flows.data.value && !('error' in flows.data.value.oi) ? flows.data.value.oi : null))
const volData = computed(() => (flows.data.value && !('error' in flows.data.value.volume) ? flows.data.value.volume : null))
const lakh = (v: number) => `${(v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: v >= 1e7 ? 0 : 1 })} L`
const refLines = computed(() => {
  const out: { price: number; label: string; color: 'gain' | 'loss' | 'muted' | 'brand'; dashed?: boolean; width?: number }[] = []
  if (showOi.value && oiData.value) {
    oiData.value.walls.resistance.slice(0, 2).forEach((w, i) => out.push({ price: w.strike, label: `CE wall ${w.strike} · ${lakh(w.oi)}`, color: 'loss', dashed: i > 0, width: i ? 1 : 2 }))
    oiData.value.walls.support.slice(0, 2).forEach((w, i) => out.push({ price: w.strike, label: `PE wall ${w.strike} · ${lakh(w.oi)}`, color: 'gain', dashed: i > 0, width: i ? 1 : 2 }))
  }
  if (showVol.value && volData.value?.poc) {
    out.push({ price: volData.value.poc, label: `Volume POC ${Math.round(volData.value.poc)}`, color: 'muted', width: 2 })
    for (const n of volData.value.nodes.slice(0, 4)) if (Math.abs(n.price - volData.value.poc) > 10) out.push({ price: n.price, label: `High volume ${Math.round(n.price)}`, color: 'muted', dashed: true, width: 1 })
  }
  return out
})
const bars = computed(() => {
  const v = d.value
  if (!v) return []
  if (tf.value === '1m') return v.bars1.length ? v.bars1 : v.bars5
  if (tf.value === '3m') return v.bars3.length ? v.bars3 : v.bars5
  if (tf.value === '1D') return v.barsD
  return tf.value === '5m' ? v.bars5 : v.bars15
})
const formingLast = computed(() => {
  const last = bars.value.at(-1)
  return !!last && d.value?.market === 'OPEN' && last.t + TF_MIN[tf.value] * 60 > Date.now() / 1000
})

/* ---- full screen (F key toggles; Esc leaves) ---- */
const chartCard = ref<HTMLElement | null>(null)
const { isFullscreen, toggle: toggleFull } = useFullscreen(chartCard)
onKeyStroke(['f', 'F'], (e) => {
  const el = e.target as HTMLElement | null
  if (e.ctrlKey || e.metaKey || e.altKey || el?.closest('input, textarea, select, [contenteditable]')) return
  e.preventDefault()
  toggleFull()
})
const chartZones = computed(() => (d.value?.zones ?? []).filter(z => z.tfs.some(t => lvTf.value.includes(t))))
// on daily candles only daily trendlines make sense
const chartLines = computed(() => (d.value?.linesAll ?? []).filter(l => lvTf.value.includes(l.tf ?? '15m') && (tf.value !== '1D' || l.tf === 'D')))
const xNow = computed(() => d.value?.bars5.at(-1)?.x ?? 0)
/** EMA 200 on the chart's timeframe, now */
const emaNow = computed(() => { const e = bars.value.at(-1)?.e200; return typeof e === 'number' ? e : null })
const focus = computed(() => [d.value?.setups.long?.zone, d.value?.setups.short?.zone].filter(Boolean) as { low: number; high: number }[])
const fmt = (v: number | null | undefined, dp = 2) => (v === null || v === undefined ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }))
const asOf = computed(() => (d.value ? `${new Date(d.value.day + 'T00:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} ${istClock(d.value.asOf)}` : ''))
const MARKET = { OPEN: ['Market open', 'bg-gain/15 text-gain'], PRE_OPEN: ['Pre-open', 'bg-warn/15 text-warn'], CLOSED: ['Market closed', 'bg-raised text-muted'] } as const
const budgetPts = computed(() => (lotSize.value ? maxLoss.value / (delta.value * lotSize.value) : null))

const nearZones = computed(() => {
  const p = d.value?.price
  if (!p) return []
  const zs = d.value!.zones.filter(z => z.strength >= 2)
  const above = zs.filter(z => z.mid >= p).sort((a, b) => a.mid - b.mid).slice(0, 6)
  const below = zs.filter(z => z.mid < p).sort((a, b) => b.mid - a.mid).slice(0, 6)
  return [...above.reverse(), ...below]
})
const STATUS: Record<Trade['status'], string> = { TARGET: 'Target hit', STOP: 'Stopped', TIME: 'Closed 15:15', SKIPPED: 'Skipped', OPEN: 'Running' }
function sideNote(side: Side) {
  const v = d.value
  if (!v || v.market !== 'OPEN' || !v.open) return null
  const s = v.history.byOpen.find(r => r.type === v.open!.openType)?.sides[side]
  if (!s || s.taken < 15 || s.avgR === null) return null
  const name = side === 'LONG' ? 'CE' : 'PE'
  const day = OPEN_LABEL[v.open.openType].toLowerCase()
  if (s.avgR < 0) return { tone: 'warn' as const, text: `On ${day} days ${name} trades lost ${s.avgR.toFixed(2)}R a trade (${s.taken} trades). Skip or halve the size.` }
  if (s.avgR >= 0.15) return { tone: 'good' as const, text: `On ${day} days ${name} trades made +${s.avgR.toFixed(2)}R a trade (${s.taken} trades).` }
  return null
}
const entryTime = (t: Trade) => istClock(entry.value === 'CLOSE' ? t.t + 300 : t.t)
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">Chart Scanner</h1>
        <p class="mt-1 text-[13px] text-muted">NIFTY support, resistance and trendlines, where to take CE and PE, and how often it worked before.</p>
      </div>
      <div class="flex items-center gap-2">
        <span v-if="d" class="rounded-full px-2.5 py-1 text-xs font-medium" :class="MARKET[d.market][1]">{{ MARKET[d.market][0] }}</span>
        <span v-if="d" class="text-xs text-muted">as of {{ asOf }} IST</span>
        <button class="btn-outline px-3 py-1.5 text-[13px]" :disabled="pending" @click="refresh()">
          <UiIcon name="refresh" :size="15" :class="pending ? 'animate-spin' : ''" /> Refresh
        </button>
      </div>
    </div>

    <div v-if="error && !d" class="card p-6 text-center">
      <p class="text-loss">{{ (error as any)?.data?.statusMessage ?? error.message }}</p>
      <button class="btn-primary mt-3" @click="refresh()">Try again</button>
    </div>
    <div v-else-if="!d" class="card h-[520px] animate-pulse bg-raised/40" />

    <template v-else>
      <ScannerTodayTrend :flows="flows.data.value ?? null" :market-open="d.market === 'OPEN'" />

      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div class="card p-4">
          <div class="label">NIFTY 50</div>
          <div class="num mt-1 text-2xl font-semibold">{{ fmt(d.price) }}</div>
          <div v-if="d.change !== null" class="num text-xs" :class="d.change >= 0 ? 'text-gain' : 'text-loss'">
            {{ d.change >= 0 ? '+' : '' }}{{ fmt(d.change) }} ({{ ((d.change / d.prevClose!) * 100).toFixed(2) }}%) vs prev close
          </div>
        </div>
        <div class="card p-4">
          <div class="label">Previous day</div>
          <div class="num mt-1 text-[13px]">H {{ fmt(d.levels?.pdh, 0) }} · L {{ fmt(d.levels?.pdl, 0) }} · C {{ fmt(d.levels?.pdc, 0) }}</div>
          <div class="num mt-1 text-xs text-muted">Pivot {{ fmt(d.levels?.pivot, 0) }} · R1 {{ fmt(d.levels?.r1, 0) }} · S1 {{ fmt(d.levels?.s1, 0) }}</div>
        </div>
        <div class="card p-4">
          <div class="label">Your stop budget</div>
          <div class="num mt-1 text-2xl font-semibold">{{ budgetPts ? `${Math.round(budgetPts)} pts` : '—' }}</div>
          <div class="text-xs text-muted">
            <template v-if="lotSize">₹{{ maxLoss.toLocaleString('en-IN') }}/lot at delta {{ delta }} × lot {{ lotSize }}</template>
            <NuxtLink v-else to="/settings" class="text-brand hover:underline">Set your NIFTY lot size in Settings</NuxtLink>
          </div>
        </div>
        <div class="card p-4">
          <div class="label">Rule record ({{ d.history.summary.sessions }} sessions)</div>
          <div class="num mt-1 text-2xl font-semibold" :class="(d.history.summary.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'">
            {{ d.history.summary.avgR === null ? '—' : `${d.history.summary.avgR > 0 ? '+' : ''}${d.history.summary.avgR.toFixed(2)}R` }}
            <span class="text-xs font-normal text-muted">avg / trade</span>
          </div>
          <div class="text-xs text-muted">{{ d.history.summary.taken }} trades · {{ d.history.summary.winRate === null ? '—' : Math.round(d.history.summary.winRate * 100) + '%' }} won · {{ entry === 'TOUCH' ? 'touch entry' : '5m close entry' }}</div>
        </div>
      </div>

      <div ref="chartCard" class="card p-4" :class="isFullscreen ? 'flex h-screen flex-col rounded-none border-0 bg-surface' : ''">
        <div v-if="isFullscreen" class="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line pb-2 text-[13px]">
          <span class="font-semibold">NIFTY 50</span>
          <span class="num text-lg font-semibold">{{ fmt(d.price) }}</span>
          <span v-if="d.change !== null" class="num" :class="d.change >= 0 ? 'text-gain' : 'text-loss'">{{ d.change >= 0 ? '+' : '' }}{{ fmt(d.change) }} ({{ ((d.change / d.prevClose!) * 100).toFixed(2) }}%)</span>
          <span class="rounded-full px-2 py-0.5 text-xs font-medium" :class="MARKET[d.market][1]">{{ MARKET[d.market][0] }}</span>
          <span v-if="d.setups.long?.ok" class="num text-gain">CE {{ entry === 'TOUCH' ? 'touch' : 'close >' }} {{ fmt(d.setups.long.triggerAt, 0) }} · SL {{ fmt(d.setups.long.stop, 0) }} · T {{ fmt(d.setups.long.target, 0) }}</span>
          <span v-if="d.setups.short?.ok" class="num text-loss">PE {{ entry === 'TOUCH' ? 'touch' : 'close <' }} {{ fmt(d.setups.short.triggerAt, 0) }} · SL {{ fmt(d.setups.short.stop, 0) }} · T {{ fmt(d.setups.short.target, 0) }}</span>
          <span class="ml-auto text-xs text-muted">as of {{ asOf }} IST · Esc to exit</span>
        </div>
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap gap-1">
            <button v-for="t in TFS" :key="t" class="pill" :class="tf === t ? 'pill-on' : ''" @click="tf = t">{{ t }}</button>
            <button class="pill" :class="showPivots ? 'pill-on' : ''" @click="showPivots = !showPivots">Pivots</button>
            <button class="pill" :class="showEma ? 'pill-on' : ''" title="200-period EMA on the chart's timeframe" @click="showEma = !showEma">EMA 200</button>
            <button class="pill" :class="showOi ? 'pill-on' : ''" title="Biggest option OI walls: CE writers above, PE writers below" @click="showOi = !showOi">OI walls</button>
            <button class="pill" :class="showVol ? 'pill-on' : ''" title="Futures volume profile: most traded prices" @click="showVol = !showVol">Volume</button>
            <span class="mx-1 self-center text-[11px] text-muted">Levels:</span>
            <button v-for="t in LV_TFS" :key="t" class="pill" :class="lvTf.includes(t) ? 'pill-on' : ''" :title="`Show ${TF_LABEL[t]} support/resistance and trendlines`" @click="toggleLv(t)">{{ t === 'D' ? 'Daily' : t }}</button>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-[11px] text-muted">
            <span class="flex items-center gap-1"><span class="h-2.5 w-4 rounded-sm bg-gain/40" /> Support zone</span>
            <span class="flex items-center gap-1"><span class="h-2.5 w-4 rounded-sm bg-loss/40" /> Resistance zone</span>
            <span class="flex items-center gap-1"><span class="h-0.5 w-4 bg-gain" />/<span class="h-0.5 w-4 bg-loss" /> Trendline: thick = daily, thin = 15m, dotted = 5m</span>
            <span v-if="showEma && emaNow !== null" class="num flex items-center gap-1"><span class="h-0.5 w-4" style="background:#a855f7" /> EMA 200 {{ fmt(emaNow, 0) }} · price {{ ({ ABOVE: 'above', AT: 'on it', BELOW: 'below' })[emaPosition(d.price, emaNow)] }}</span>
            <button class="btn-outline px-2.5 py-1 text-xs" :title="isFullscreen ? 'Exit full screen (Esc)' : 'Full screen (F)'" @click="toggleFull()">
              <UiIcon :name="isFullscreen ? 'minimize' : 'maximize'" :size="14" /> {{ isFullscreen ? 'Exit' : 'Full screen' }}
            </button>
          </div>
        </div>
        <ScannerLevelsChart :bars="bars" :zones="chartZones" :lines="chartLines" :ema="showEma" :daily="tf === '1D'" :ref-lines="refLines" :oi-rows="oiData?.rows" :levels="d.levels" :trades="[]" :price="d.price" :focus="focus" :show-pivots="showPivots"
          :forming-last="formingLast" :future="FUTURE[tf]" :tf-min="TF_MIN[tf]" :official-close="d.market !== 'OPEN' && d.source.startsWith('Upstox')" :window="TF_WINDOW[tf]" :height="isFullscreen ? 'calc(100vh - 120px)' : '480px'" :class="isFullscreen ? 'flex-1' : ''" />
        <p class="mt-1 text-[11px] text-muted">
          Candles: {{ d.source }}<template v-if="tf === '1m' || tf === '3m'"> · {{ tf }} shows the last 2 sessions</template><template v-else-if="tf === '1D'"> · 1D shows about a year of daily candles (today's builds live) with daily trendlines and EMA 200 (200 days)</template>.
          Dashed candle = still forming. After 3:30 the price line is NSE's official close (average of the last 30 min), which can differ from the last candle, as on Groww. Zones and signals use closed 5m/15m candles only.
          Darker zone = more confirmations. Hover a zone for the % of times zones like it held (and its timeframes), or a trendline for what it is. Levels: Daily / 15m / 5m toggle each timeframe's zones and trendlines; dotted thin lines are 5m swings away from bigger zones (the rule ignores them). Drag the chart (or Shift + mouse wheel) to scroll left/right, mouse wheel to zoom; drag or scroll on the price axis (or + / −) to stretch or squeeze the price scale, double-click it for Auto; the empty space on the right shows where trendlines are heading. 5m keeps 12 sessions, 15m 20. Press F for full screen.
        </p>
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <ScannerSetupCard :setup="d.setups.long" side="LONG" :entry="entry" :price="d.price" :lot-size="lotSize" :delta="delta" :max-loss="maxLoss" :sessions="d.history.summary.sessions" :market-open="d.market === 'OPEN'" :note="sideNote('LONG')" />
        <ScannerSetupCard :setup="d.setups.short" side="SHORT" :entry="entry" :price="d.price" :lot-size="lotSize" :delta="delta" :max-loss="maxLoss" :sessions="d.history.summary.sessions" :market-open="d.market === 'OPEN'" :note="sideNote('SHORT')" />

        <div class="card p-4">
          <button class="flex w-full items-center justify-between" :aria-expanded="showRule" @click="showRule = !showRule">
            <span class="text-base font-semibold">Rule settings</span>
            <UiIcon name="chevronDown" :class="showRule ? 'rotate-180' : ''" />
          </button>
          <div class="mt-3 space-y-3 text-[13px]">
            <div>
              <div class="label mb-1.5">Entry</div>
              <div class="flex gap-1">
                <button class="pill" :class="entry === 'TOUCH' ? 'pill-on' : ''" @click="entry = 'TOUCH'">On touch</button>
                <button class="pill" :class="entry === 'CLOSE' ? 'pill-on' : ''" @click="entry = 'CLOSE'">5m close back out</button>
              </div>
            </div>
            <template v-if="showRule">
              <label class="block"><span class="label">Minimum reward : risk</span>
                <select v-model.number="minRR" class="field mt-1"><option v-for="v in [1, 1.5, 1.7, 2, 2.5, 3]" :key="v" :value="v">{{ v }}R</option></select>
              </label>
              <label class="block"><span class="label">Extra stop room beyond the zone</span>
                <select v-model.number="extraStop" class="field mt-1"><option v-for="v in [0, 10, 20, 30, 40]" :key="v" :value="v">+{{ v }} pts</option></select>
              </label>
              <label class="block"><span class="label">Option delta (for ₹)</span>
                <select v-model.number="delta" class="field mt-1"><option v-for="v in [0.4, 0.5, 0.6, 0.7]" :key="v" :value="v">{{ v }} {{ v === 0.5 ? '(ATM)' : v < 0.5 ? '(OTM)' : '(ITM)' }}</option></select>
              </label>
              <label class="block"><span class="label">Max loss per lot (₹)</span>
                <input v-model.number="maxLoss" type="number" min="100" step="100" class="field num mt-1">
              </label>
            </template>
            <ul class="space-y-1 text-xs text-muted">
              <li>Stop beyond the zone{{ extraStop ? ` + ${extraStop} pts` : '' }}; target at the next zone; skipped below {{ minRR }}R.</li>
              <li>No new entries before 9:30 or after 15:00; flat by 15:15.</li>
              <li>Each change re-runs the {{ d.history.summary.sessions }}-session test below.</li>
            </ul>
          </div>
        </div>
      </div>

      <ScannerLevelMap />

      <div class="grid gap-4 lg:grid-cols-2">
        <ScannerFlowsPanel :data="flows.data.value ?? null" :pending="flows.pending.value" :error="flows.error.value ? ((flows.error.value as any)?.data?.statusMessage ?? flows.error.value.message) : null" :price="d.price" @refresh="flows.refresh()" />
        <ScannerStopsPanel :entry="entry" :min-r-r="Number(minRR)" :touch-avg-r="d.history.summary.avgR" />
      </div>

      <ScannerOpenTypePanel :rows="d.history.byOpen" :open="d.open" :market="d.market" :entry="entry" :sessions="d.history.summary.sessions" :ref-close="d.price" />

      <div class="grid gap-4 lg:grid-cols-3">
        <div class="space-y-4 lg:col-span-2">
          <div class="card p-4">
            <h3 class="text-base font-semibold">Today's signals <span class="text-xs font-normal text-muted">(levels as they stood at 9:15)</span></h3>
            <p v-if="!d.today.length" class="mt-2 text-[13px] text-muted">No zone has been {{ entry === 'TOUCH' ? 'touched' : 'tested and closed back out of' }} yet today.</p>
            <table v-else class="mt-2 w-full text-[13px]">
              <thead class="text-left text-xs text-muted"><tr><th class="py-1 font-medium">Time</th><th class="font-medium">Trade</th><th class="font-medium">Zone</th><th class="font-medium">Entry → stop / target</th><th class="font-medium">Now</th></tr></thead>
              <tbody>
                <tr v-for="t in d.today" :key="`${t.t}${t.side}`" class="border-t border-line" :class="t.status === 'SKIPPED' ? 'text-muted' : ''">
                  <td class="num py-1.5">{{ entryTime(t) }}</td>
                  <td :class="t.side === 'LONG' ? 'text-gain' : 'text-loss'">BUY {{ t.side === 'LONG' ? 'CE' : 'PE' }}</td>
                  <td class="max-w-[200px] truncate" :title="t.basis">{{ t.basis }}</td>
                  <td class="num">{{ fmt(t.entry, 1) }} → {{ fmt(t.stop, 1) }} / {{ fmt(t.target, 1) }}</td>
                  <td :class="t.r === null ? '' : t.r > 0 ? 'text-gain' : 'text-loss'">{{ STATUS[t.status] }}{{ t.r !== null ? ` ${t.r > 0 ? '+' : ''}${t.r}R` : '' }}<span v-if="t.note" class="block text-[11px] text-muted">{{ t.note }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card p-4">
            <h3 class="text-base font-semibold">Levels near the price</h3>
            <table class="mt-2 w-full text-[13px]">
              <thead class="text-left text-xs text-muted"><tr><th class="py-1 font-medium">Zone</th><th class="font-medium">Built from</th><th class="font-medium">Strength</th><th class="font-medium" title="How often zones of this strength held when touched (~6 months)">Holds</th><th class="text-right font-medium">Distance</th></tr></thead>
              <tbody>
                <template v-for="(z, i) in nearZones" :key="z.id">
                  <tr v-if="z.mid < d.price && (i === 0 || nearZones[i - 1]!.mid >= d.price)" class="border-t border-brand/40 bg-brand/5">
                    <td colspan="5" class="num py-1.5 text-brand">— price {{ fmt(d.price) }} —</td>
                  </tr>
                  <tr class="border-t border-line">
                    <td class="num py-1.5" :class="z.mid < d.price ? 'text-gain' : 'text-loss'">{{ fmt(z.low, 0) }} – {{ fmt(z.high, 0) }}</td>
                    <td class="text-muted">{{ z.label }}<span v-for="t in z.tfs" :key="t" class="ml-1 rounded bg-raised px-1 text-[10px]">{{ t === 'D' ? 'D' : t }}</span></td>
                    <td><span class="flex gap-0.5"><span v-for="k in 5" :key="k" class="h-1.5 w-2.5 rounded-full" :class="k <= z.strength ? (z.mid < d.price ? 'bg-gain' : 'bg-loss') : 'bg-line'" /></span></td>
                    <td class="num" :class="z.odds?.heldPct == null ? 'text-muted' : z.odds.heldPct >= 0.55 ? 'text-gain' : z.odds.heldPct < 0.42 ? 'text-loss' : ''" :title="z.odds ? `held ${z.odds.held} of ${z.odds.held + z.odds.broke} touches` : ''">{{ z.odds?.heldPct == null ? '—' : `${Math.round(z.odds.heldPct * 100)}%` }}</td>
                    <td class="num text-right">{{ z.mid < d.price ? '−' : '+' }}{{ Math.round(Math.abs(z.mid - d.price)) }} pts</td>
                  </tr>
                </template>
              </tbody>
            </table>
            <div v-if="d.linesAll.length" class="mt-3 border-t border-line pt-3">
              <div class="label mb-1">Trendlines (daily, 15m, 5m)</div>
              <div v-for="l in d.linesAll" :key="l.id" class="flex justify-between py-0.5 text-[13px]">
                <span :class="l.side === 'support' ? 'text-gain' : 'text-loss'"><span class="mr-1 rounded bg-raised px-1 text-[10px] text-muted">{{ l.tf === 'D' ? 'Daily' : l.tf }}</span>{{ l.side === 'support' ? 'Rising support' : 'Falling resistance' }} · {{ l.touches }} touches</span>
                <span class="num">now {{ fmt(lineAt(l, xNow), 0) }} <span class="text-muted">({{ lineAt(l, xNow) < d.price ? '−' : '+' }}{{ Math.round(Math.abs(lineAt(l, xNow) - d.price)) }} pts)</span></span>
              </div>
            </div>
          </div>

          <ScannerBacktestPanel :rule="rule" :summary="d.history.summary" :other="d.history.other" :from="d.history.from" :to="d.history.to" :source="d.history.source" :lot-size="lotSize" :delta="delta" @switch-entry="entry = $event" />
        </div>
        <ScannerNewsPanel />
      </div>

      <!-- Daily Explanation Module -->
      <ScannerDailyExplanation />

      <p class="text-[11px] text-muted">
        NIFTY spot from Yahoo Finance (free and unofficial, can lag a minute or more; check your broker before acting). Chances and the test are
        history ({{ d.history.source }}, {{ d.history.summary.sessions }} sessions), not a prediction. ₹ figures are estimates from spot points × delta × lot size; real option P&amp;L also moves with
        premium decay, IV and charges. Nothing here places an order.
      </p>
    </template>
  </div>
</template>
