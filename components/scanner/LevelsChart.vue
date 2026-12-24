<script setup lang="ts">
/** NIFTY candles with support/resistance zones, trendlines, PDH/PDL/PDC and today's signals. */
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { CandlestickChart, LineChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components'
import VChart from 'vue-echarts'
import { KIND_LABEL, TF_LABEL, lineAt, type DailyLevels, type LevelTf, type Trade, type Trendline, type XBar, type Zone } from '~/services/compute/levels'
import { levelsChartOption } from '~/utils/levelsChartOption'
import { fontStacks } from '~/utils/fonts'

use([CanvasRenderer, CandlestickChart, LineChart, GridComponent, TooltipComponent, DataZoomComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent])

/** a zone as the scanner sends it: with its hold-rate history and the timeframes it comes from */
export type ChartZone = Zone & {
  tfs?: LevelTf[]
  odds?: { held: number; broke: number; heldPct: number | null; strengths: number[] } | null
  recent?: { touches: number; held: number; broke: number }
}

const props = defineProps<{
  bars: (XBar & { e200?: number | null })[]
  zones: ChartZone[]
  lines: Trendline[]
  levels: DailyLevels | null
  trades: Trade[]
  price: number
  focus: { low: number; high: number }[]
  showPivots: boolean
  /** the last candle is still building (live session) */
  formingLast?: boolean
  /** candles to show when the chart first opens */
  window?: number
  height?: string
  /** after 15:30 the price is NSE's official close, not the last candle's close */
  officialClose?: boolean
  /** empty candle slots after the last candle */
  future?: number
  tfMin?: number
  /** draw the EMA 200 */
  ema?: boolean
  /** daily candles */
  daily?: boolean
  refLines?: { price: number; label: string; color: 'gain' | 'loss' | 'muted' | 'brand'; dashed?: boolean; width?: number }[]
  /** option OI by strike, shown when hovering a zone */
  oiRows?: { strike: number; ce: { oi: number } | null; pe: { oi: number } | null; ceChange: number | null; peChange: number | null }[]
}>()

const ui = useUiStore()

// Keep the user's zoom across auto-refreshes; follow new candles when the view is at the right edge.
const zoom = ref<{ start: number; end: number } | null>(null)
watch(() => props.window, () => { zoom.value = null })
function onZoom(e: any) {
  const z = e?.batch?.[0] ?? e
  if (typeof z?.start === 'number' && typeof z?.end === 'number') zoom.value = { start: z.start, end: z.end }
}

// Price scale stretch, as on Groww: wheel or drag up/down on the price axis, +/− buttons, double-click = auto.
const yScale = ref(1)
const box = ref<HTMLElement | null>(null)
const AXIS_W = 76
const clampScale = (v: number) => Math.min(6, Math.max(0.15, v))
const onAxis = (e: MouseEvent) => { const r = box.value!.getBoundingClientRect(); return e.clientX > r.right - AXIS_W && e.clientY < r.bottom - 40 }
function onWheel(e: WheelEvent) {
  if (!onAxis(e)) return
  e.preventDefault(); e.stopPropagation()
  yScale.value = clampScale(yScale.value * (e.deltaY > 0 ? 1.1 : 1 / 1.1))
}
let drag: { y: number; k: number } | null = null
function onDown(e: PointerEvent) {
  if (!onAxis(e)) return
  e.preventDefault(); e.stopPropagation()
  drag = { y: e.clientY, k: yScale.value }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp, { once: true })
}
function onMove(e: PointerEvent) { if (drag) yScale.value = clampScale(drag.k * Math.exp((e.clientY - drag.y) / 180)) }
function onUp() { drag = null; window.removeEventListener('pointermove', onMove) }
const hoverAxis = ref(false)
function onHover(e: MouseEvent) { hoverAxis.value = !!box.value && onAxis(e) }
function onDbl(e: MouseEvent) { if (onAxis(e)) yScale.value = 1 }
onBeforeUnmount(onUp)

/* ---- hover a zone or trendline: what it is and how often zones like it held ---- */
const chart = ref<InstanceType<typeof VChart> | null>(null)
type Tip = { x: number; y: number; zone?: ChartZone; line?: Trendline; value?: number; flip: boolean }
const tip = ref<Tip | null>(null)
function onZrMove(e: any) {
  const c = chart.value
  const x = e.offsetX
  const y = e.offsetY
  if (!c || !c.containPixel('grid', [x, y]) || drag) { tip.value = null; return }
  const at = c.convertFromPixel({ gridIndex: 0 }, [x, y]) as number[] | undefined
  const below = c.convertFromPixel({ gridIndex: 0 }, [x, y + 5]) as number[] | undefined
  if (!at || !below) { tip.value = null; return }
  const [idx, price] = at as [number, number]
  const tol = Math.abs(price - below[1]!) // 5 px in price
  const w = box.value?.clientWidth ?? 800
  const flip = x > w - 300
  // trendlines first (thin, so they win when the cursor is on one), then zones
  const n = props.bars.length
  const xv = idx < n ? props.bars[Math.max(0, Math.round(idx))]?.x : (props.bars.at(-1)?.x ?? 0) + (Math.round(idx) - n + 1) * (props.tfMin ?? 5)
  if (xv !== undefined) {
    const l = props.lines.find(l => xv >= l.x1 && Math.abs(lineAt(l, xv) - price) <= tol)
    if (l) { tip.value = { x, y, line: l, value: lineAt(l, xv), flip }; return }
  }
  const z = props.zones
    .filter(z => (z.strength >= 2 || z.kinds.includes('SWING_5')) && price >= z.low - tol && price <= z.high + tol)
    .sort((a, b) => b.strength - a.strength)[0]
  tip.value = z ? { x, y, zone: z, flip } : null
}
const isSup = (z: Zone) => z.mid <= props.price
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`)
const f0 = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
/** plain words for a hold-rate, with the sample size in mind */
function verdict(o: ChartZone['odds']) {
  if (!o || o.heldPct === null) return { text: 'No touch history for zones like this yet', tone: 'text-muted' }
  const n = o.held + o.broke
  if (n < 20) return { text: `Small sample (${n} touches): treat as a guess`, tone: 'text-muted' }
  if (o.heldPct >= 0.6) return { text: 'Usually holds', tone: 'text-gain' }
  if (o.heldPct >= 0.5) return { text: 'Slight edge to hold: about a coin flip', tone: 'text-ink' }
  if (o.heldPct >= 0.4) return { text: 'Coin flip, a bit more often breaks', tone: 'text-warn' }
  return { text: 'Breaks more often than it holds', tone: 'text-loss' }
}
/** OI of the option writers who defend this zone: PE writers under support, CE writers over resistance (strike within 30 pts) */
function oiNear(z: Zone) {
  const rows = props.oiRows
  if (!rows?.length) return null
  const sup = isSup(z)
  const r = rows.filter(x => x.strike >= z.low - 30 && x.strike <= z.high + 30).sort((a, b) => Math.abs(a.strike - z.mid) - Math.abs(b.strike - z.mid))[0]
  const leg = r ? (sup ? r.pe : r.ce) : null
  if (!r || !leg) return null
  const side = rows.filter(x => (sup ? x.strike <= props.price : x.strike >= props.price)).map(x => (sup ? x.pe?.oi : x.ce?.oi) ?? 0).sort((a, b) => b - a)
  const rank = side.indexOf(leg.oi) + 1
  return { strike: r.strike, oi: leg.oi, change: sup ? r.peChange : r.ceChange, rank, big: rank > 0 && rank <= 3 }
}
const lk = (v: number) => `${(v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: v >= 1e7 ? 0 : 1 })} L`
const kindsOf = (z: Zone) => z.kinds.filter(k => k !== 'TRENDLINE').map(k => KIND_LABEL[k]).join(' · ')

const option = computed(() => levelsChartOption({ ...props, zoom: zoom.value, yScale: yScale.value }, chartColors(ui.theme), fontStacks(ui.font).sans))
</script>

<template>
  <div ref="box" class="relative min-w-0" :class="hoverAxis ? 'cursor-ns-resize' : ''" :style="{ height: height ?? '460px' }"
    @wheel.capture="onWheel" @pointerdown.capture="onDown" @mousemove="onHover" @mouseleave="hoverAxis = false" @dblclick="onDbl">
    <ClientOnly>
      <VChart v-if="bars.length" ref="chart" :option="option" autoresize class="h-full w-full" @datazoom="onZoom" @zr:mousemove="onZrMove" @zr:globalout="tip = null" />
      <div v-if="tip" class="pointer-events-none absolute z-20 w-[280px] rounded-lg border border-line bg-surface/95 p-2.5 text-[12px] shadow-lg backdrop-blur"
        :style="{ left: `${tip.flip ? tip.x - 294 : tip.x + 14}px`, top: `${Math.max(4, tip.y - 20)}px` }">
        <template v-if="tip.zone">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold" :class="isSup(tip.zone) ? 'text-gain' : 'text-loss'">{{ isSup(tip.zone) ? 'Support' : 'Resistance' }} {{ f0(tip.zone.low) }}–{{ f0(tip.zone.high) }}</span>
            <span class="flex gap-0.5"><span v-for="k in 5" :key="k" class="h-1.5 w-2.5 rounded-full" :class="k <= tip.zone.strength ? (isSup(tip.zone) ? 'bg-gain' : 'bg-loss') : 'bg-line'" /></span>
          </div>
          <div class="mt-0.5 text-muted">{{ kindsOf(tip.zone) }}<template v-if="tip.zone.turns"> · {{ tip.zone.turns }} turn{{ tip.zone.turns > 1 ? 's' : '' }}</template></div>
          <div v-if="tip.zone.tfs?.length" class="mt-1 flex gap-1">
            <span v-for="t in tip.zone.tfs" :key="t" class="rounded bg-raised px-1.5 py-0.5 text-[10px]">{{ TF_LABEL[t] }}</span>
          </div>
          <template v-if="tip.zone.odds && tip.zone.odds.heldPct !== null">
            <div class="mt-2 flex items-baseline gap-2">
              <span class="num text-2xl font-semibold" :class="verdict(tip.zone.odds).tone">{{ pct(tip.zone.odds.heldPct) }}</span>
              <span class="text-muted">chance it {{ isSup(tip.zone) ? 'holds as support' : 'holds as resistance' }}</span>
            </div>
            <div class="num text-[11px] text-muted">held {{ tip.zone.odds.held }} of {{ tip.zone.odds.held + tip.zone.odds.broke }} touches of strength {{ tip.zone.odds.strengths.join('–') }} zones, ~6 months</div>
            <div class="mt-0.5 font-medium" :class="verdict(tip.zone.odds).tone">{{ verdict(tip.zone.odds).text }}</div>
          </template>
          <div v-else class="mt-2 text-muted">{{ tip.zone.strength < 2 ? '5m swing only: a minor level, no odds (the rule skips it)' : 'No touch history for zones like this yet' }}</div>
          <div v-if="tip.zone.recent?.touches" class="num mt-1 text-[11px] text-muted">
            Last 10 sessions here: touched {{ tip.zone.recent.touches }}×, held {{ tip.zone.recent.held }}, broke {{ tip.zone.recent.broke }}
          </div>
          <div class="num mt-0.5 text-[11px] text-muted">{{ Math.round(Math.abs(tip.zone.mid - price)) }} pts {{ isSup(tip.zone) ? 'below' : 'above' }} the price</div>
          <div v-if="oiNear(tip.zone)" class="num mt-1 rounded bg-raised px-1.5 py-1 text-[11px]">
            <template v-for="o in [oiNear(tip.zone)!]" :key="o.strike">
              {{ isSup(tip.zone) ? 'PE' : 'CE' }} OI at {{ f0(o.strike) }}: <b :class="isSup(tip.zone) ? 'text-gain' : 'text-loss'">{{ lk(o.oi) }}</b><template v-if="o.change !== null"> ({{ o.change >= 0 ? '+' : '−' }}{{ lk(Math.abs(o.change)) }} today)</template>
              <span class="text-muted"> · {{ o.rank === 1 ? 'the biggest wall on this side' : o.big ? 'a big wall' : 'small' }}</span>
            </template>
          </div>
        </template>
        <template v-else-if="tip.line">
          <div class="font-semibold" :class="tip.line.side === 'support' ? 'text-gain' : 'text-loss'">
            {{ TF_LABEL[tip.line.tf ?? '15m'] }} {{ tip.line.side === 'support' ? 'rising support' : 'falling resistance' }} trendline
          </div>
          <div class="num mt-0.5 text-muted">{{ tip.line.touches }} touches · here {{ f0(tip.value ?? 0) }}</div>
          <div class="mt-1 text-muted">{{ (tip.line.tf ?? '15m') === '15m' ? 'The scanner rule trades this line.' : 'Shown for context: the rule trades 15m lines only.' }} No hold-rate history for trendlines.</div>
        </template>
        <div class="mt-1.5 border-t border-line pt-1 text-[10px] text-muted">Hold = price bounced 1.5× the zone depth before a candle closed through it. History, not a guarantee.</div>
      </div>
      <div v-if="bars.length" class="absolute right-[84px] top-1 z-10 flex items-center gap-0.5 rounded-md border border-line bg-surface/90 p-0.5 text-[11px]" title="Price scale: drag or scroll on the price axis too">
        <button type="button" class="rounded px-1.5 py-0.5 text-muted hover:bg-raised hover:text-ink" aria-label="Stretch price scale" @click="yScale = clampScale(yScale / 1.25)">+</button>
        <button type="button" class="rounded px-1.5 py-0.5 text-muted hover:bg-raised hover:text-ink" aria-label="Squeeze price scale" @click="yScale = clampScale(yScale * 1.25)">−</button>
        <button type="button" class="rounded px-1.5 py-0.5 hover:bg-raised" :class="yScale === 1 ? 'text-muted' : 'text-brand'" aria-label="Auto-fit price scale" @click="yScale = 1">Auto</button>
      </div>
      <template #fallback><div class="h-full w-full animate-pulse rounded-lg bg-raised/60" /></template>
    </ClientOnly>
  </div>
</template>
