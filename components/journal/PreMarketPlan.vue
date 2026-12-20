<script setup lang="ts">
/**
 * Pre-market battle plan for one IST day, stored as dailyNote.preMarket (same record as the daily note, no new type).
 * Built to be filled in ~60 s before 09:15: levels, 200 EMA bias, open type, VIX, no-trade zones.
 * Add Trade shows it as a banner for trades on that day and prefills the market open type.
 */
import type { DailyNote } from '~/types/planning'
import { EMA_BIASES, MARKET_OPEN_TYPES, type EmaBias, type MarketOpenType, type PreMarketPlan } from '~/shared/records'
import { istShift, istToday } from '~/utils/format'

const { call } = useApi()
const ui = useUiStore()
const day = ref(istToday())

interface Form { pdc: string; pdh: string; pdl: string; supports: string[]; resistances: string[]; ema200Bias: EmaBias | null; marketOpenType: MarketOpenType | null; indiaVix: string; noTradeZones: string; planNotes: string }
const blank = (): Form => ({ pdc: '', pdh: '', pdl: '', supports: ['', ''], resistances: ['', ''], ema200Bias: null, marketOpenType: null, indiaVix: '', noTradeZones: '', planNotes: '' })
const f = reactive<Form>(blank())
const savedSnap = ref('')
const loading = ref(false)
const busy = ref(false)
const errors = ref<Record<string, string>>({})
const exists = ref(false)

const snap = () => JSON.stringify(f)
const dirty = computed(() => snap() !== savedSnap.value)
const pad2 = (a: string[] | undefined) => { const x = [...(a ?? [])]; while (x.length < 2) x.push(''); return x }

function fill(p: PreMarketPlan | null | undefined) {
  Object.assign(f, blank(), p ? {
    pdc: p.pdc ?? '', pdh: p.pdh ?? '', pdl: p.pdl ?? '', supports: pad2(p.supports), resistances: pad2(p.resistances),
    ema200Bias: p.ema200Bias ?? null, marketOpenType: p.marketOpenType ?? null, indiaVix: p.indiaVix ?? '',
    noTradeZones: p.noTradeZones ?? '', planNotes: p.planNotes ?? '',
  } : {})
  savedSnap.value = snap()
}

async function load() {
  loading.value = true; errors.value = {}
  try {
    const n = await call<DailyNote | null>('dailynote.get', { query: { date: day.value }, hideSnackbar: true })
    exists.value = !!n?.preMarket
    fill(n?.preMarket)
  } catch { exists.value = false; fill(null) } finally { loading.value = false }
}
onMounted(load)
watch(day, load)

/**
 * Fill from the Chart Scanner: PDH/PDL/PDC, the nearest support/resistance zones for a flat open, today's open
 * type once the market has opened, India VIX and a short plan per open type. Works for the scanner's plan day
 * (today until 15:30, else the next session). Nothing is saved until you press Save.
 */
const scanning = ref(false)
async function fillFromScanner() {
  scanning.value = true
  try {
    const entry = localStorage.getItem('tj-scan-entry') === 'CLOSE' ? 'CLOSE' : 'TOUCH'
    const [plan, quote, news] = await Promise.all([
      $fetch<any>('/api/scanner/plan', { query: { entry, minRR: localStorage.getItem('tj-scan-minrr') ?? undefined } }),
      $fetch<any>('/api/scanner/quote').catch(() => null),
      $fetch<any>('/api/scanner/news').catch(() => null),
    ])
    if (plan.planDay !== day.value) { day.value = plan.planDay; await load() }
    const two = (n: number) => n.toFixed(2)
    const flat = plan.scenarios.find((x: any) => x.type === 'FLAT') ?? plan.scenarios[0]
    const sup = flat.ladder.filter((z: any) => z.mid <= flat.open).slice(0, 4).map((z: any) => two(z.mid))
    const res = flat.ladder.filter((z: any) => z.mid > flat.open).reverse().slice(0, 4).map((z: any) => two(z.mid))
    f.pdc = two(plan.refClose)
    if (plan.levels) { f.pdh = two(plan.levels.pdh); f.pdl = two(plan.levels.pdl) }
    f.supports = pad2(sup); f.resistances = pad2(res)
    if (quote?.market === 'OPEN' && quote.day === plan.planDay && quote.open?.openType) f.marketOpenType = quote.open.openType
    if (news?.vix?.value) f.indiaVix = Number(news.vix.value).toFixed(2)
    const L = (s: any) => {
      const bits = [s.long.setup && `CE ${entry === 'TOUCH' ? 'touch' : 'close >'} ${s.long.setup.triggerAt.toFixed(0)} SL ${s.long.setup.stop.toFixed(0)} T ${s.long.setup.target.toFixed(0)}`, s.short.setup && `PE ${entry === 'TOUCH' ? 'touch' : 'close <'} ${s.short.setup.triggerAt.toFixed(0)} SL ${s.short.setup.stop.toFixed(0)} T ${s.short.setup.target.toFixed(0)}`].filter(Boolean)
      return `${s.type.replace('_', ' ').toLowerCase()}${s.threshold ? ` (${s.type === 'GAP_UP' ? '≥' : '≤'} ${s.threshold.toFixed(0)})` : ''}: ${bits.join(' · ') || 'no trade planned'}`
    }
    const MARK = '— Scanner plan —'
    const own = (f.planNotes ?? '').split(MARK)[0]!.trim()
    f.planNotes = `${own ? `${own}\n\n` : ''}${MARK}\n${plan.scenarios.map(L).join('\n')}\nNo entries before 9:30 or after 15:00; flat by 15:15.`.slice(0, 4000)
    ui.toast('Filled from the scanner. Check it, then Save.', 'info')
  } catch (e: any) {
    ui.toast(e?.data?.statusMessage ?? 'Could not reach the scanner', 'error')
  } finally { scanning.value = false }
}

/** Copy levels from the previous day's plan (handy when S/R carry over). */
async function copyPrevious() {
  for (let i = 1; i <= 7; i++) {
    const n = await call<DailyNote | null>('dailynote.get', { query: { date: istShift(day.value, -i) }, hideSnackbar: true }).catch(() => null)
    if (n?.preMarket) {
      const p = n.preMarket
      Object.assign(f, { supports: pad2(p.supports), resistances: pad2(p.resistances), ema200Bias: p.ema200Bias ?? null, noTradeZones: p.noTradeZones ?? '' })
      ui.toast(`Copied S/R, bias and no-trade zones from ${date(istShift(day.value, -i))}. Update PDC/PDH/PDL for today.`, 'info')
      return
    }
  }
  ui.toast('No plan found in the last 7 days', 'warning')
}

async function save() {
  busy.value = true; errors.value = {}
  try {
    const clean = (a: string[]) => a.map(x => x.trim()).filter(Boolean)
    const preMarket: PreMarketPlan = {
      pdc: f.pdc.trim() || null, pdh: f.pdh.trim() || null, pdl: f.pdl.trim() || null,
      supports: clean(f.supports), resistances: clean(f.resistances),
      ema200Bias: f.ema200Bias, marketOpenType: f.marketOpenType, indiaVix: f.indiaVix.trim() || null,
      noTradeZones: f.noTradeZones.trim() || null, planNotes: f.planNotes.trim() || null,
    }
    const out = await call<DailyNote>('dailynote.save', { body: { date: day.value, preMarket }, save: true })
    exists.value = true
    fill(out.preMarket)
  } catch (e: any) {
    const fields = (e?.data?.data ?? e?.data)?.error?.fields
    if (fields) errors.value = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.replace(/^preMarket\./, ''), String(v)]))
  } finally { busy.value = false }
}
const err = (k: string) => errors.value[k]
const isToday = computed(() => day.value === istToday())
</script>

<template>
  <section class="card p-5" aria-labelledby="pm-title">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 id="pm-title" class="font-semibold">Pre-market plan</h2>
        <p class="text-xs text-muted">Fill before 09:15. It shows on Add Trade for this day.</p>
      </div>
      <div class="flex items-center gap-1">
        <button class="btn-ghost p-2" aria-label="Previous day" @click="day = istShift(day, -1)"><UiIcon name="chevronLeft" :size="16" /></button>
        <input v-model="day" type="date" class="field num w-auto py-1.5 text-[13px]" aria-label="Plan date">
        <button class="btn-ghost p-2" aria-label="Next day" :disabled="isToday" @click="day = istShift(day, 1)"><UiIcon name="chevronRight" :size="16" /></button>
      </div>
    </div>

    <div v-if="loading" class="mt-4 h-48 animate-pulse rounded-lg bg-raised/50" />
    <form v-else class="mt-4 space-y-4" novalidate @submit.prevent="save">
      <div class="grid grid-cols-3 gap-3">
        <label v-for="k in (['pdc', 'pdh', 'pdl'] as const)" :key="k" class="block">
          <span class="label">{{ k.toUpperCase() }}</span>
          <input v-model="f[k]" inputmode="decimal" class="field num mt-1 py-1.5" :class="err(k) ? 'border-loss' : ''" :aria-invalid="!!err(k)">
          <span v-if="err(k)" class="mt-1 block text-xs text-loss">{{ err(k) }}</span>
        </label>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div v-for="side in (['supports', 'resistances'] as const)" :key="side">
          <span class="label">{{ side === 'supports' ? 'Supports' : 'Resistances' }}</span>
          <div class="mt-1 space-y-1.5">
            <div v-for="(_, i) in f[side]" :key="i" class="flex items-center gap-1.5">
              <span class="num w-7 shrink-0 text-xs" :class="side === 'supports' ? 'text-gain' : 'text-loss'">{{ side === 'supports' ? 'S' : 'R' }}{{ i + 1 }}</span>
              <input v-model="f[side][i]" inputmode="decimal" class="field num py-1.5" :class="err(`${side}.${i}`) ? 'border-loss' : ''" :aria-label="`${side === 'supports' ? 'Support' : 'Resistance'} ${i + 1}`">
            </div>
            <button v-if="f[side].length < 6" type="button" class="btn-ghost px-2 py-1 text-xs text-muted" @click="f[side].push('')"><UiIcon name="plus" :size="12" /> Add level</button>
          </div>
        </div>
      </div>

      <div>
        <span id="pm-bias" class="label">200 EMA bias</span>
        <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="pm-bias">
          <button v-for="b in EMA_BIASES" :key="b.v" type="button" role="radio" :aria-checked="f.ema200Bias === b.v" class="pill" :class="f.ema200Bias === b.v ? 'pill-on' : ''" @click="f.ema200Bias = f.ema200Bias === b.v ? null : b.v">{{ b.l }}</button>
        </div>
      </div>
      <div class="grid gap-3 sm:grid-cols-[1fr_auto]">
        <div>
          <span id="pm-open" class="label">Market open</span>
          <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="pm-open">
            <button v-for="o in MARKET_OPEN_TYPES" :key="o.v" type="button" role="radio" :aria-checked="f.marketOpenType === o.v" class="pill" :class="f.marketOpenType === o.v ? 'pill-on' : ''" @click="f.marketOpenType = f.marketOpenType === o.v ? null : o.v">{{ o.l }}</button>
          </div>
        </div>
        <label class="block">
          <span class="label">India VIX</span>
          <input v-model="f.indiaVix" inputmode="decimal" class="field num mt-1.5 w-24 py-1.5" :class="err('indiaVix') ? 'border-loss' : ''">
        </label>
      </div>
      <label class="block">
        <span class="label">No-trade zones</span>
        <input v-model="f.noTradeZones" class="field mt-1 py-1.5" placeholder="e.g. 24480–24520 (between PDC and S1)">
      </label>
      <label class="block">
        <span class="label">Plan</span>
        <textarea v-model="f.planNotes" rows="2" class="field mt-1" placeholder="Buy CE on a retest of S1 with 200 EMA support; no trades in the first 15 minutes…" />
      </label>

      <div class="flex items-center justify-between gap-2">
        <button type="button" class="btn-outline px-2.5 py-1 text-xs" :disabled="scanning" @click="fillFromScanner"><UiIcon name="chart-line" :size="13" /> {{ scanning ? 'Reading…' : 'Fill from scanner' }}</button>
        <button type="button" class="btn-ghost px-2 py-1 text-xs text-muted" @click="copyPrevious">Copy last plan's levels</button>
        <button type="submit" class="btn-primary" :disabled="busy || !dirty">{{ busy ? 'Saving…' : exists ? 'Save plan' : 'Save plan' }}</button>
      </div>
    </form>
  </section>
</template>
