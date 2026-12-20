<script setup lang="ts">
/**
 * Next session plan: for each way NIFTY can open (gap up / flat / gap down), the first CE and PE zone where the
 * scanner's rule would trade, with stop, target, chances and how that side did on such days. During the session it
 * shows how the market actually opened and can alert when price reaches a planned zone.
 */
import type { AppSettings } from '~/types/reports'
import type { RiskSettings } from '~/types/planning'
import type { DailyNote } from '~/types/planning'
import { OPEN_LABEL, favouredSide, type OpenType } from '~/services/compute/levels'
import { toNum } from '~/utils/finance'

definePageMeta({ title: 'Next session plan' })
useHead({ title: 'Next session plan · Ledger' })

const { call } = useApi()
const ui = useUiStore()
const entry = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const minRR = useLocalStorage('tj-scan-minrr', 1.5)
const extraStop = useLocalStorage('tj-scan-extrastop', 0)
const delta = useLocalStorage('tj-scan-delta', 0.5)
const maxLoss = useLocalStorage('tj-scan-maxloss', 1500)
const rule = computed(() => ({ entry: entry.value, minRR: Number(minRR.value), extraStop: Number(extraStop.value) }))

const { data: settings } = await useAsyncData('plan-settings', () => call<AppSettings>('settings.get', { hideSnackbar: true }).catch(() => null))
const { data: risk } = await useAsyncData('plan-risk', () => call<RiskSettings>('risk.get', { hideSnackbar: true }).catch(() => null))
const lotSize = computed(() => (settings.value?.niftyLotSize ? toNum(settings.value.niftyLotSize) : null))

const { data, pending, error, refresh } = useFetch('/api/scanner/plan', { query: rule })
const d = computed(() => data.value ?? null)

/* ---- live: how the planned session actually opened ---- */
const quote = ref<{ day: string; price: number; market: 'OPEN' | 'CLOSED'; open: { openType: OpenType; gapPct: number } | null } | null>(null)
async function loadQuote() { quote.value = await $fetch('/api/scanner/quote').catch(() => quote.value) as any }
onMounted(loadQuote)
const visibility = useDocumentVisibility()
useIntervalFn(() => { if (visibility.value === 'visible' && quote.value?.market === 'OPEN') { loadQuote().then(checkAlerts) } }, 60_000)
const liveType = computed<OpenType | null>(() => (d.value && quote.value?.market === 'OPEN' && quote.value.day === d.value.planDay ? quote.value.open?.openType ?? null : null))

/* ---- alerts (trader-alerts): ring once per zone per day ---- */
const alertsOn = useLocalStorage('tj-plan-alerts', false)
const rung = useLocalStorage<Record<string, string[]>>('tj-plan-rung', {})
async function toggleAlerts() {
  if (!alertsOn.value && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission()
  alertsOn.value = !alertsOn.value
  ui.toast(alertsOn.value ? 'Alerts on: keep this tab open during the session' : 'Alerts off', 'info')
}
function ring(key: string, text: string) {
  const day = d.value!.planDay
  const list = rung.value[day] ?? []
  if (list.includes(key)) return
  rung.value = { [day]: [...list, key] }
  ui.toast(text, 'warning', 15_000)
  if ('Notification' in window && Notification.permission === 'granted') new Notification('NIFTY plan', { body: text })
}
function checkAlerts() {
  const q = quote.value
  if (!alertsOn.value || !d.value || !q || q.market !== 'OPEN' || q.day !== d.value.planDay) return
  const scen = d.value.scenarios.filter(s => !liveType.value || s.type === liveType.value)
  for (const s of scen) {
    for (const p of [s.long.setup, s.short.setup]) {
      if (!p) continue
      const near = q.price >= p.zone.low - 5 && q.price <= p.zone.high + 5
      if (near) ring(`${p.side}${p.zone.low}`, `NIFTY ${q.price.toFixed(0)} is at your ${p.side === 'LONG' ? 'CE' : 'PE'} zone ${p.zone.low.toFixed(0)}–${p.zone.high.toFixed(0)}. ${entry.value === 'TOUCH' ? 'Touch entry.' : `Wait for a 5m close ${p.side === 'LONG' ? 'above' : 'below'} ${p.triggerAt.toFixed(0)}.`}`)
    }
  }
  const m = new Date(Date.now() + 19_800_000).getUTCHours() * 60 + new Date(Date.now() + 19_800_000).getUTCMinutes()
  if (m >= 15 * 60) ring('noentry', 'It is 3:00 PM: no new entries.')
  if (m >= 15 * 60 + 15) ring('flat', 'It is 3:15 PM: close open positions.')
}

/* ---- text ---- */
const fmt = (v: number | null | undefined, dp = 0) => (v === null || v === undefined ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }))
const dayLabel = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)
const favoured = (s: NonNullable<typeof d.value>['scenarios'][number]) => {
  const side = favouredSide(s.stats)
  return side ? (side === 'LONG' ? 'CE' : 'PE') : null
}

function planText(): string {
  const v = d.value!
  const L: string[] = [`NIFTY plan for ${dayLabel(v.planDay)} (${entry.value === 'TOUCH' ? 'touch entry' : '5m close entry'}, min ${minRR.value}R)`]
  L.push(`Prev: O ${fmt(v.lastSession.open)} H ${fmt(v.lastSession.high)} L ${fmt(v.lastSession.low)} C ${fmt(v.refClose)}`)
  if (v.levels) L.push(`PDH ${fmt(v.levels.pdh)} · PDL ${fmt(v.levels.pdl)} · Pivot ${fmt(v.levels.pivot)} · R1 ${fmt(v.levels.r1)} · S1 ${fmt(v.levels.s1)}`)
  for (const s of v.scenarios) {
    L.push('', `${OPEN_LABEL[s.type].toUpperCase()}${s.threshold ? ` (open ${s.type === 'GAP_UP' ? '≥' : '≤'} ${fmt(s.threshold)})` : ''}${favoured(s) ? ` · history favours ${favoured(s)}` : ''}`)
    for (const p of [s.long.setup, s.short.setup]) {
      if (!p) continue
      L.push(`  ${p.side === 'LONG' ? 'CE' : 'PE'}: ${entry.value === 'TOUCH' ? 'touch' : '5m close ' + (p.side === 'LONG' ? 'above' : 'below')} ${fmt(p.triggerAt)} · SL ${fmt(p.stop)} · T ${fmt(p.target)} · ${p.rr.toFixed(1)}R${p.odds?.heldPct != null ? ` · holds ${pct(p.odds.heldPct)}` : ''}`)
    }
  }
  L.push('', 'No entries before 9:30 or after 15:00. Flat by 15:15.')
  return L.join('\n')
}
async function copyPlan() {
  try { await navigator.clipboard.writeText(planText()); ui.toast('Plan copied', 'success') } catch { ui.toast('Could not copy', 'error') }
}

/* ---- save into the journal's pre-market plan for that day ---- */
const saving = ref(false)
const MARK = '— Scanner plan —'
async function savePlan() {
  const v = d.value!
  saving.value = true
  try {
    const prev = await call<DailyNote | null>('dailynote.get', { query: { date: v.planDay }, hideSnackbar: true }).catch(() => null)
    const pm = prev?.preMarket ?? {}
    const two = (n: number) => n.toFixed(2)
    const flat = v.scenarios.find(s => s.type === 'FLAT') ?? v.scenarios[0]!
    const sup = flat.ladder.filter(z => z.mid <= flat.open).slice(0, 6).map(z => two(z.mid))
    const res = flat.ladder.filter(z => z.mid > flat.open).reverse().slice(0, 6).map(z => two(z.mid))
    const notes = (pm.planNotes ?? '').split(MARK)[0]!.trim()
    await call('dailynote.save', {
      body: {
        date: v.planDay,
        preMarket: {
          ...pm,
          pdc: two(v.refClose), pdh: v.levels ? two(v.levels.pdh) : pm.pdh ?? null, pdl: v.levels ? two(v.levels.pdl) : pm.pdl ?? null,
          supports: sup, resistances: res,
          planNotes: `${notes ? `${notes}\n\n` : ''}${MARK}\n${planText()}`.slice(0, 4000),
        },
      },
      message: `Saved to the pre-market plan for ${dayLabel(v.planDay)}`,
    })
  } catch { /* the call already showed the error */ } finally { saving.value = false }
}
const order: OpenType[] = ['GAP_UP', 'FLAT', 'GAP_DOWN']
const scenarios = computed(() => order.map(t => d.value?.scenarios.find(s => s.type === t)).filter((s): s is NonNullable<typeof s> => !!s))
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-semibold">Next session plan</h1>
        <p class="mt-1 text-[13px] text-muted">
          <template v-if="d">For <span class="text-ink">{{ dayLabel(d.planDay) }}</span> (weekend skipped; NSE holidays not checked). Levels as known before the open.</template>
          <template v-else>Where to buy CE or PE for each way the market can open.</template>
        </p>
      </div>
      <div v-if="d" class="flex flex-wrap gap-2">
        <div class="flex gap-1">
          <button class="pill" :class="entry === 'TOUCH' ? 'pill-on' : ''" @click="entry = 'TOUCH'">Touch entry</button>
          <button class="pill" :class="entry === 'CLOSE' ? 'pill-on' : ''" @click="entry = 'CLOSE'">5m close entry</button>
        </div>
        <button class="btn-outline px-3 py-1.5 text-[13px]" @click="copyPlan">Copy plan</button>
        <button class="btn-outline px-3 py-1.5 text-[13px]" :disabled="saving" @click="savePlan">{{ saving ? 'Saving…' : 'Save to pre-market plan' }}</button>
        <button class="px-3 py-1.5 text-[13px]" :class="alertsOn ? 'btn-primary' : 'btn-outline'" @click="toggleAlerts">{{ alertsOn ? 'Alerts on' : 'Alert me at zones' }}</button>
      </div>
    </div>

    <div v-if="error && !d" class="card p-6 text-center">
      <p class="text-loss">{{ (error as any)?.data?.statusMessage ?? error.message }}</p>
      <button class="btn-primary mt-3" @click="refresh()">Try again</button>
    </div>
    <div v-else-if="!d" class="card h-[420px] animate-pulse bg-raised/40" />

    <template v-else>
      <div v-if="liveType && quote" class="flex flex-wrap items-center gap-2 rounded-lg border border-brand/40 bg-brand/10 px-4 py-2.5 text-[13px]">
        <span class="font-semibold">Today opened {{ OPEN_LABEL[liveType] }} ({{ quote.open!.gapPct > 0 ? '+' : '' }}{{ quote.open!.gapPct.toFixed(2) }}%).</span>
        Follow the highlighted plan. NIFTY now <span class="num font-semibold">{{ fmt(quote.price, 2) }}</span>.
        <NuxtLink to="/scanner" class="ml-auto text-brand hover:underline">Live scanner →</NuxtLink>
      </div>

      <MarketNextDayOutlook />

      <div class="grid gap-3 md:grid-cols-4">
        <div class="card p-4 md:col-span-2">
          <div class="label">Last session · {{ new Date(d.lastSession.day + 'T00:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }}</div>
          <div class="num mt-1 text-[13px]">O {{ fmt(d.lastSession.open) }} · H {{ fmt(d.lastSession.high) }} · L {{ fmt(d.lastSession.low) }} · C <span class="font-semibold">{{ fmt(d.refClose, 2) }}</span></div>
          <div v-if="d.levels" class="num mt-1.5 text-xs text-muted">Pivot {{ fmt(d.levels.pivot) }} · R1 {{ fmt(d.levels.r1) }} · R2 {{ fmt(d.levels.r2) }} · S1 {{ fmt(d.levels.s1) }} · S2 {{ fmt(d.levels.s2) }}<template v-if="d.levels.pwh"> · last week {{ fmt(d.levels.pwl) }}–{{ fmt(d.levels.pwh) }}</template></div>
          <div v-if="d.lines.length" class="mt-1.5 text-xs text-muted">
            Trendlines at the open:
            <span v-for="l in d.lines" :key="l.id" class="num mr-2" :class="l.side === 'support' ? 'text-gain' : 'text-loss'">{{ l.side === 'support' ? '↗' : '↘' }} {{ fmt(l.atOpen) }} ({{ l.touches }} touches)</span>
          </div>
        </div>
        <div class="card p-4">
          <div class="label">How it opens decides the plan</div>
          <div class="num mt-1 text-[13px]"><span class="text-gain">≥ {{ fmt(d.refClose * 1.003) }}</span> gap up</div>
          <div class="num text-[13px]"><span class="text-loss">≤ {{ fmt(d.refClose * 0.997) }}</span> gap down</div>
          <div class="text-xs text-muted">in between: flat</div>
        </div>
        <div class="card p-4">
          <div class="label">Your day rules</div>
          <ul class="mt-1 space-y-0.5 text-xs">
            <li v-if="risk?.maxTradesPerDay">Max {{ risk.maxTradesPerDay }} trades</li>
            <li v-if="risk?.maxDailyLoss">Stop the day at −₹{{ fmt(toNum(risk.maxDailyLoss)) }}</li>
            <li v-if="risk?.maxConsecutiveLosses">Stop after {{ risk.maxConsecutiveLosses }} losses in a row</li>
            <li>Max loss ₹{{ fmt(maxLoss) }} a lot<template v-if="lotSize"> ≈ {{ Math.round(maxLoss / (delta * lotSize)) }} NIFTY pts</template></li>
            <li class="text-muted">No entries before 9:30 or after 15:00; flat by 15:15</li>
            <li v-if="!risk?.maxDailyLoss && !risk?.maxTradesPerDay"><NuxtLink to="/risk" class="text-brand hover:underline">Set daily limits</NuxtLink></li>
          </ul>
        </div>
      </div>

      <div class="grid gap-4 xl:grid-cols-3">
        <div v-for="s in scenarios" :key="s.type" class="card flex flex-col p-4" :class="liveType === s.type ? 'ring-2 ring-brand' : liveType ? 'opacity-60' : ''">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-base font-semibold">If it opens {{ OPEN_LABEL[s.type].toLowerCase() }}</div>
              <div class="num text-xs text-muted">
                <template v-if="s.threshold">open {{ s.type === 'GAP_UP' ? '≥' : '≤' }} {{ fmt(s.threshold) }} · </template>planned at {{ fmt(s.open) }}<template v-if="s.gapPct"> ({{ s.gapPct > 0 ? '+' : '' }}{{ s.gapPct.toFixed(2) }}%, typical)</template>
              </div>
            </div>
            <span v-if="favoured(s)" class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium" :class="favoured(s) === 'CE' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">History favours {{ favoured(s) }}</span>
          </div>
          <div class="mt-2 text-[11px] text-muted">
            {{ s.stats.days }} such days in {{ d.history.sessions }} sessions · closed above the open {{ pct(s.stats.closedUpPct) }}<template v-if="s.type !== 'FLAT'"> · gap filled {{ pct(s.stats.gapFilledPct) }}</template>
          </div>

          <div class="mt-3 space-y-2">
            <ScannerPlanSide v-for="side in (favoured(s) === 'PE' ? ['SHORT', 'LONG'] as const : ['LONG', 'SHORT'] as const)" :key="side" :side="side"
              :plan="side === 'LONG' ? s.long : s.short" :record="s.stats.sides[side]" :entry="entry" :lot-size="lotSize" :delta="delta" :max-loss="maxLoss" />
          </div>

          <div class="mt-3 border-t border-line pt-2">
            <div class="label mb-1">Levels around this open</div>
            <div v-for="z in s.ladder" :key="z.id" class="num flex justify-between py-0.5 text-[12px]">
              <span :class="z.mid > s.open ? 'text-loss' : 'text-gain'">{{ fmt(z.low) }}–{{ fmt(z.high) }}</span>
              <span class="truncate px-2 text-muted">{{ z.label }}</span>
              <span class="flex shrink-0 items-center gap-0.5"><span v-for="k in 5" :key="k" class="h-1 w-2 rounded-full" :class="k <= z.strength ? (z.mid > s.open ? 'bg-loss' : 'bg-gain') : 'bg-line'" /></span>
            </div>
          </div>
        </div>
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <div class="card p-4 lg:col-span-2">
          <h3 class="text-base font-semibold">Morning checklist</h3>
          <ol class="mt-2 list-decimal space-y-1.5 pl-5 text-[13px]">
            <li>Before 9:15: read the news on the right. RBI, Fed, budget or a big FII day can push price straight through a zone.</li>
            <li>At 9:15: compare the open with <span class="num">{{ fmt(d.refClose * 1.003) }}</span> / <span class="num">{{ fmt(d.refClose * 0.997) }}</span> and pick the matching plan above. If the gap is much bigger than planned, open the <NuxtLink to="/scanner" class="text-brand hover:underline">live scanner</NuxtLink>: the zones near the price change.</li>
            <li>Wait till 9:30. Trade only the zones in the plan, {{ entry === 'TOUCH' ? 'on the touch' : 'after a 5m candle closes back out of the zone' }}. Skip zones marked “too little room”.</li>
            <li>Put the spot stop in before anything else. Book at the target. No new trades after 15:00; flat by 15:15.</li>
            <li>After the close: log the trades in <NuxtLink to="/trades/new" class="text-brand hover:underline">Add Trade</NuxtLink> and come back here for the next plan.</li>
          </ol>
          <p class="mt-3 text-[11px] text-muted">
            Plans come from the scanner's zones and rule; “holds” and the R figures are history on {{ d.history.sessions }} sessions ({{ d.history.source }}), not a forecast.
            Entry style: {{ entry === 'TOUCH' ? 'touch' : '5m close' }} ({{ d.history.summary.avgR === null ? '—' : `${d.history.summary.avgR > 0 ? '+' : ''}${d.history.summary.avgR.toFixed(2)}R` }} a trade overall).
            ₹ = spot points × delta {{ delta }}{{ lotSize ? ` × lot ${lotSize}` : '' }}, before option decay, IV and charges. Nothing here places an order.
          </p>
        </div>
        <ScannerNewsPanel />
      </div>
    </template>
  </div>
</template>
