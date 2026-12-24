<script setup lang="ts">
/**
 * "Today's market" on the Chart Scanner: the trend so far from NIFTY's closed 5m candles (UP / DOWN / SIDEWAYS, how
 * strong, why), what else says the same or the opposite (news, option writers, India VIX, the pre-open outlook)
 * and the 2-year record of the same call. The trend describes the day so far; the record shows how little it says
 * about the rest of the day, so it is shown, not hidden.
 */
import type { TrendCall, TrendRecord } from '~/services/compute/trendNow'
import type { MarketNewsItem } from '~/server/utils/news'
import type { FlowsResp } from '~/components/scanner/FlowsPanel.vue'

interface TrendResp { day: string; live: boolean; asOf: number | null; candles: number; normalDay: number; call: TrendCall | null; record: TrendRecord & { from: string | null; to: string | null }; row: TrendRecord['rows'][number] }
const props = defineProps<{ flows: FlowsResp | null; marketOpen: boolean }>()

const trend = useFetch<TrendResp>('/api/scanner/trend', { lazy: true, server: false })
const news = useFetch<{ items: MarketNewsItem[]; vix: { value: number; prev: number | null } | null }>('/api/scanner/news', { lazy: true, server: false })
const outlook = useFetch<{ asOf: string; live: boolean; outlook: { pUp: number; lean: 'UP' | 'DOWN' | 'NONE' } }>('/api/scanner/outlook', { lazy: true, server: false })
useIntervalFn(() => { if (props.marketOpen) { trend.refresh(); news.refresh() } }, 60_000)

const t = computed(() => trend.data.value ?? null)
const c = computed(() => t.value?.call ?? null)
type Dir = 'UP' | 'DOWN' | 'MIXED' | null

/** headlines since the last close with a clear direction: HIGH counts 2, MEDIUM 1 */
const newsTilt = computed(() => {
  const items = (news.data.value?.items ?? []).filter(n => !n.noise && n.impact !== 'LOW' && n.direction && n.time >= Date.now() / 1000 - 18 * 3600)
  const w = (n: MarketNewsItem) => (n.impact === 'HIGH' ? 2 : 1)
  const up = items.filter(n => n.direction === 'UP').reduce((a, n) => a + w(n), 0)
  const dn = items.filter(n => n.direction === 'DOWN').reduce((a, n) => a + w(n), 0)
  const dir: Dir = !items.length ? null : up >= dn * 1.5 && up >= 2 ? 'UP' : dn >= up * 1.5 && dn >= 2 ? 'DOWN' : 'MIXED'
  return { dir, up: items.filter(n => n.direction === 'UP').length, down: items.filter(n => n.direction === 'DOWN').length, top: items.sort((a, b) => w(b) - w(a) || b.time - a.time).slice(0, 2) }
})
const oiTilt = computed(() => {
  const o = props.flows && !('error' in props.flows.oi) ? props.flows.oi : null
  if (!o) return null
  const { ceChange, peChange } = o.totals
  const dir: Dir = peChange > 0 && ceChange < 0 ? 'UP' : ceChange > 0 && peChange < 0 ? 'DOWN' : peChange > ceChange * 1.3 ? 'UP' : ceChange > peChange * 1.3 ? 'DOWN' : 'MIXED'
  return { dir, ceChange, peChange, pcr: o.pcr }
})
const vixTilt = computed(() => {
  const v = news.data.value?.vix
  if (!v?.prev) return null
  const chg = ((v.value - v.prev) / v.prev) * 100
  return { dir: (chg >= 3 ? 'DOWN' : chg <= -3 ? 'UP' : 'MIXED') as Dir, chg: Math.round(chg * 10) / 10, value: v.value }
})
const preTilt = computed(() => {
  const o = outlook.data.value
  if (!o) return null
  return { dir: (o.outlook.lean === 'NONE' ? 'MIXED' : o.outlook.lean) as Dir, pUp: o.outlook.pUp }
})

const lakh = (v: number) => `${v >= 0 ? '+' : '−'}${(Math.abs(v) / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 0 })} L`
const signals = computed(() => [
  { key: 'news', label: 'News since the last close', dir: newsTilt.value.dir, text: newsTilt.value.dir === null ? 'No clear market-moving headline' : `${newsTilt.value.up} bullish · ${newsTilt.value.down} bearish headlines` },
  { key: 'oi', label: 'Option writers today', dir: oiTilt.value?.dir ?? null, text: oiTilt.value ? `PE ${lakh(oiTilt.value.peChange)} · CE ${lakh(oiTilt.value.ceChange)}${oiTilt.value.pcr ? ` · PCR ${oiTilt.value.pcr}` : ''}` : 'Loading…' },
  { key: 'vix', label: 'India VIX', dir: vixTilt.value?.dir ?? null, text: vixTilt.value ? `${vixTilt.value.value.toFixed(2)} (${vixTilt.value.chg >= 0 ? '+' : ''}${vixTilt.value.chg}%: ${vixTilt.value.chg >= 3 ? 'fear rising' : vixTilt.value.chg <= -3 ? 'fear easing' : 'steady'})` : '—' },
  { key: 'pre', label: 'Pre-open outlook', dir: preTilt.value?.dir ?? null, text: preTilt.value ? `${Math.round(preTilt.value.pUp)}% chance of closing up (made before the open)` : '—' },
])
const agree = computed(() => {
  const tr = c.value?.trend
  if (!tr || tr === 'SIDEWAYS') return null
  const known = signals.value.filter(s => s.dir === 'UP' || s.dir === 'DOWN')
  return { with: known.filter(s => s.dir === tr).length, against: known.filter(s => s.dir !== tr).length }
})

const TONE = { UP: 'text-gain', DOWN: 'text-loss', SIDEWAYS: 'text-warn' } as const
const BG = { UP: 'from-gain/15', DOWN: 'from-loss/15', SIDEWAYS: 'from-warn/15' } as const
const WORD = { UP: 'Up trend', DOWN: 'Down trend', SIDEWAYS: 'Sideways' } as const
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const dirIcon = (d: Dir) => (d === 'UP' ? '▲' : d === 'DOWN' ? '▼' : d === 'MIXED' ? '◆' : '·')
const dirTone = (d: Dir) => (d === 'UP' ? 'text-gain' : d === 'DOWN' ? 'text-loss' : 'text-muted')
const rec = computed(() => {
  const r = t.value?.row
  if (!r || !c.value) return null
  if (c.value.trend === 'SIDEWAYS') return { text: `Sideways at ${hm(r.at)}: the rest of the day stayed small (under ~30% of a normal day) ${r.sideways.stayedSmall}% of ${r.sideways.days} days; it moved ${r.sideways.avgRestPts} pts on average.` }
  const x = c.value.trend === 'UP' ? r.up : r.down
  const pts = x.avgRestPts ?? 0
  const dirWord = c.value.trend === 'UP' ? 'higher' : 'lower'
  return { text: `${WORD[c.value.trend]} at ${hm(r.at)}: kept going to the close ${x.continued}% of ${x.days} days; on average the close was only ${Math.abs(pts)} pts ${pts >= 0 ? dirWord : `back the other way`}.` }
})
</script>

<template>
  <section class="card overflow-hidden" aria-labelledby="tt-title">
    <div v-if="!c" class="p-4">
      <h2 id="tt-title" class="font-semibold">Today's market</h2>
      <div class="mt-2 h-20 animate-pulse rounded-lg bg-raised/60" />
    </div>
    <template v-else>
      <div class="flex flex-wrap items-start justify-between gap-3 bg-gradient-to-r to-transparent px-5 py-4" :class="BG[c.trend]">
        <div>
          <h2 id="tt-title" class="label">{{ t!.live ? "Today's market so far" : `Last session (${new Date(t!.day + 'T00:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })})` }}</h2>
          <div class="mt-0.5 flex items-baseline gap-3">
            <span class="text-3xl font-semibold" :class="TONE[c.trend]">{{ c.trend === 'UP' ? '▲' : c.trend === 'DOWN' ? '▼' : '◆' }} {{ WORD[c.trend] }}</span>
            <span class="num text-sm text-muted">strength {{ c.strength }}/100</span>
          </div>
          <div class="num mt-1 text-[13px]"><span :class="c.movePts >= 0 ? 'text-gain' : 'text-loss'">{{ c.movePts >= 0 ? '+' : '' }}{{ c.movePts }} pts</span> from the open · <span :class="c.fromPrevClose >= 0 ? 'text-gain' : 'text-loss'">{{ c.fromPrevClose >= 0 ? '+' : '' }}{{ c.fromPrevClose }}</span> vs yesterday's close</div>
        </div>
        <div v-if="agree" class="rounded-lg bg-surface/70 px-3 py-2 text-right text-[12px]">
          <div class="num text-lg font-semibold">{{ agree.with }} / {{ agree.with + agree.against }}</div>
          <div class="text-muted">other signals agree</div>
        </div>
      </div>

      <div class="grid gap-4 p-5 lg:grid-cols-2">
        <div>
          <div class="label mb-1">Why ({{ t!.candles }} closed 5m candles)</div>
          <ul class="space-y-0.5 text-[13px]">
            <li v-for="w in c.why" :key="w" class="flex gap-1.5"><span class="text-muted">•</span>{{ w }}</li>
          </ul>
        </div>
        <div>
          <div class="label mb-1">What else says</div>
          <div class="space-y-1.5 text-[12px]">
            <div v-for="s in signals" :key="s.key" class="flex items-start gap-2">
              <span class="w-4 shrink-0 text-center" :class="dirTone(s.dir)">{{ dirIcon(s.dir) }}</span>
              <div class="min-w-0">
                <span class="font-medium">{{ s.label }}</span>
                <span v-if="s.dir && s.dir !== 'MIXED'" class="ml-1 text-[11px]" :class="dirTone(s.dir)">{{ s.dir === 'UP' ? 'bullish' : 'bearish' }}</span>
                <span v-else-if="s.dir === 'MIXED'" class="ml-1 text-[11px] text-muted">mixed</span>
                <div class="num text-muted">{{ s.text }}</div>
                <a v-for="n in (s.key === 'news' ? newsTilt.top : [])" :key="n.id" :href="n.link" target="_blank" rel="noopener noreferrer" class="block truncate font-sans text-[11px] hover:text-brand" :class="dirTone(n.direction)">{{ n.direction === 'UP' ? '▲' : '▼' }} {{ n.title }}</a>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="border-t border-line px-5 py-3 text-[12px]">
        <div class="label mb-1">What it means for your trades</div>
        <ul class="list-disc space-y-0.5 pl-4">
          <template v-if="c.trend === 'UP'">
            <li>CE at a support is <b>with</b> the day. PE only at a strong resistance, after a 5m candle closes back below it.</li>
            <li>Don't chase CE high in the day: buy the pullback to a zone.</li>
          </template>
          <template v-else-if="c.trend === 'DOWN'">
            <li>PE at a resistance is <b>with</b> the day. CE only at a strong support, after a 5m candle closes back above it (the fake-break entry).</li>
            <li>Don't chase PE near the day low: wait for a bounce into a zone.</li>
          </template>
          <template v-else>
            <li>Range day: CE at support, PE at resistance, smaller targets. Breakouts often fail on such days.</li>
          </template>
          <li v-if="rec" class="text-muted">{{ rec.text }} So the trend tells you where the day stands, not where it goes next.</li>
        </ul>
        <p class="mt-1.5 text-[11px] text-muted">
          Trend from closed 5m candles: move from the open vs a normal day ({{ t!.normalDay }} pts), how straight it moved, price vs the day's average price, position in the day range and 5m EMA 9/21.
          Record: {{ t!.record.sessions }} sessions ({{ t!.record.from }} to {{ t!.record.to }}). News, option writers and VIX have no history to test against, so they're shown, not scored.
        </p>
      </div>
    </template>
  </section>
</template>
