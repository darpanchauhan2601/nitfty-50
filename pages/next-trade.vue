<script setup lang="ts">
/**
 * Next trade check: before you enter, describe the trade (and optionally drop a chart screenshot).
 * Left: the setup. Right: your exact history for this setup (no AI, instant) and today's state.
 * "Check with AI" asks Claude whether it fits your plan, rules and track record. It never predicts price.
 * Checks are saved on today's daily note (dailyNote.aiNext, last 10).
 * The live scanner setup fills the form (zone, CE/PE, strike, premium SL/target) and a rule gate (trader-risk +
 * trader-budget from day-trader-skill) says PASS / WARN / BLOCK and how many lots fit your max loss.
 */
import type { NextTradeResult, SavedAi } from '~/shared/ai'
import { CONFLUENCES, ENTRY_TRIGGERS, confluenceLabel, type PreMarketPlan } from '~/shared/records'
import type { Candidate, GroupStat } from '~/services/compute/aiContext'
import { istToday } from '~/utils/format'
import { shrinkImage } from '~/utils/image'
import type { TradeAssist } from '~/server/utils/assist'
import type { RiskSettings } from '~/types/planning'
import type { AppSettings } from '~/types/reports'
import { riskGate } from '~/services/compute/riskGate'
import { OPEN_LABEL, emaPosition, type NextSetup, type Side } from '~/services/compute/levels'
import { toNum } from '~/utils/finance'

definePageMeta({ title: 'Next trade check' })
useHead({ title: 'Next trade check · Ledger' })

const { call } = useApi()
const { status, ask } = useAi()
const ui = useUiStore()
const day = istToday()

const c = reactive<Candidate>({ direction: 'BUY', optionType: 'CE', levelType: null, levelPrice: null, ema200Position: null, entryTrigger: 'LEVEL_TOUCH', confluences: [], atPreMarkedLevel: null, stopLoss: '', target: '', strike: '', note: '' })
const LEVEL_TYPES = [['SUPPORT', 'Support'], ['RESISTANCE', 'Resistance'], ['PDH', 'PDH'], ['PDL', 'PDL'], ['PDC', 'PDC'], ['OTHER', 'Other']] as const

/* ---------- instant local view: plan levels, history, today ---------- */
const info = ref<{ similar: { level: string; stat: GroupStat | null }[]; today: { tradesToday: number; openNow: number; netToday: number; lossesToday: number; lossStreakNow: number }; plan: PreMarketPlan | null } | null>(null)
const planLevels = computed(() => {
  const p = info.value?.plan
  if (!p) return [] as { type: string; label: string; price: string }[]
  return [
    ...(p.supports ?? []).map((v, i) => ({ type: 'SUPPORT', label: `S${i + 1}`, price: v })),
    ...(p.resistances ?? []).map((v, i) => ({ type: 'RESISTANCE', label: `R${i + 1}`, price: v })),
    ...(['pdh', 'pdl', 'pdc'] as const).filter(k => p[k]).map(k => ({ type: k.toUpperCase(), label: k.toUpperCase(), price: p[k]! })),
  ]
})
function pickPlanLevel(l: { type: string; price: string }) {
  const on = c.levelPrice === l.price && c.levelType === l.type
  c.levelType = on ? null : l.type; c.levelPrice = on ? null : l.price; c.atPreMarkedLevel = on ? null : true
  // Support → buy CE / Resistance → buy PE is the usual touch trade; prefill but leave editable.
  if (!on && c.direction === 'BUY') c.optionType = l.type === 'RESISTANCE' || l.type === 'PDH' ? 'PE' : l.type === 'SUPPORT' || l.type === 'PDL' ? 'CE' : c.optionType
}
let timer: ReturnType<typeof setTimeout> | undefined
async function refreshInfo() {
  const out = await call<any>('ai.next.context', { body: { candidate: { ...c }, day }, hideSnackbar: true }).catch(() => null)
  if (out) info.value = { similar: out.similar, today: out.today, plan: out.plan }
}
watch(() => JSON.stringify(c), () => { clearTimeout(timer); timer = setTimeout(refreshInfo, 250) })
onMounted(async () => { await refreshInfo(); await loadChecks() })

/* ---------- live setup from the scanner + rule gate ---------- */
const entryMode = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const minRR = useLocalStorage('tj-scan-minrr', 1.5)
const extraStop = useLocalStorage('tj-scan-extrastop', 0)
const deltaSetting = useLocalStorage('tj-scan-delta', 0.5)
const maxLoss = useLocalStorage('tj-scan-maxloss', 1500)
const rule = computed(() => ({ entry: entryMode.value, minRR: Number(minRR.value), extraStop: Number(extraStop.value) }))
const { data: scan, refresh: refreshScan } = useFetch('/api/scanner', { query: rule, lazy: true, server: false })
const { data: riskCfg } = useAsyncData('nt-risk', () => call<RiskSettings>('risk.get', { hideSnackbar: true }).catch(() => null), { lazy: true })
const { data: appSettings } = useAsyncData('nt-settings', () => call<AppSettings>('settings.get', { hideSnackbar: true }).catch(() => null), { lazy: true })
const live = computed(() => scan.value?.market === 'OPEN')
const side = ref<Side | null>(null)
type LiveSetup = NextSetup & { odds: { held: number; broke: number; heldPct: number | null } | null }
const setupOf = (s: Side | null): LiveSetup | null => (s && scan.value ? (s === 'LONG' ? scan.value.setups.long : scan.value.setups.short) as LiveSetup | null : null)
const setup = computed(() => setupOf(side.value))
const opt = shallowRef<TradeAssist | null>(null)
const optBusy = ref(false)
const scanAutoUsed = ref(false)

/** Pick the side to show first: a zone price is in now, else the nearer tradeable one. */
watch(scan, (v) => {
  if (!v || side.value) return
  const l = setupOf('LONG')
  const r = setupOf('SHORT')
  const score = (x: LiveSetup | null) => (!x ? 1e9 : (x.ok ? 0 : 5e8) + (x.status === 'IN_ZONE' ? 0 : x.distance))
  useSetup(score(l) <= score(r) ? 'LONG' : 'SHORT')
})

function useSetup(s: Side) {
  side.value = s
  const st = setupOf(s)
  if (!st || !scan.value) return
  const z = st.zone
  c.direction = 'BUY'
  c.optionType = s === 'LONG' ? 'CE' : 'PE'
  c.levelType = /PDH/.test(z.label) ? 'PDH' : /PDL/.test(z.label) ? 'PDL' : /PDC/.test(z.label) ? 'PDC' : s === 'LONG' ? 'SUPPORT' : 'RESISTANCE'
  c.levelPrice = ((z.low + z.high) / 2).toFixed(0)
  c.entryTrigger = entryMode.value === 'TOUCH' ? 'LEVEL_TOUCH' : 'REJECTION_WICK'
  c.strike = String(Math.round(st.triggerAt / 50) * 50)
  const conf = new Set<string>([s === 'LONG' ? 'SUPPORT' : 'RESISTANCE'])
  if (z.line) conf.add('TRENDLINE_REJECTION')
  for (const k of ['PDH', 'PDL', 'PDC'] as const) if (z.label.includes(k)) conf.add(k)
  if (/round/i.test(z.label)) conf.add('ROUND_LEVEL')
  // NIFTY vs the 5m 200 EMA now, and whether the zone sits on it
  const e = scan.value.ema200?.m5 ?? null
  if (e !== null) {
    c.ema200Position = emaPosition(scan.value.price, e)
    if (e >= z.low - scan.value.price * 0.0005 && e <= z.high + scan.value.price * 0.0005) conf.add('EMA_200')
  }
  c.confluences = [...conf]
  const nums = planLevels.value.map(l => toNum(l.price))
  c.atPreMarkedLevel = nums.length ? nums.some(v => v >= z.low - 10 && v <= z.high + 10) : null
  scanAutoUsed.value = true
  loadOption()
}

/** Live premium and the option's measured delta for the strike (market hours only). */
async function loadOption() {
  opt.value = null
  if (!live.value) { applyPremiums(); return }
  optBusy.value = true
  try {
    opt.value = await $fetch<TradeAssist>('/api/scanner/assist', { query: { at: Math.floor(Date.now() / 1000) - 60, direction: c.direction, optionType: c.optionType, strike: c.strike, ...rule.value } })
  } catch { opt.value = null } finally { optBusy.value = false; applyPremiums() }
}

/** Premium you'd pay at the trigger, and the premium stop/target from the zone's spot plan. */
const premiums = computed(() => {
  const st = setup.value
  const o = opt.value?.option
  if (!st || !o?.atEntry) return null
  const d = o.delta ?? Number(deltaSetting.value)
  const atTrigger = Math.max(0.05, o.atEntry - st.distance * d)
  const r = (v: number) => Math.round(v * 20) / 20
  return { now: o.atEntry, atTrigger: r(atTrigger), stop: r(Math.max(0.05, atTrigger - Math.abs(st.triggerAt - st.stop) * d)), target: r(atTrigger + Math.abs(st.target - st.triggerAt) * d), delta: d, measured: o.deltaMeasured }
})
// only fills SL/target that are empty or were filled here before (your own numbers stay)
const autoPrem = { stop: '', target: '' }
function applyPremiums() {
  const p = premiums.value
  if (!p) return
  if (!c.stopLoss || c.stopLoss === autoPrem.stop) { c.stopLoss = autoPrem.stop = p.stop.toFixed(2) }
  if (!c.target || c.target === autoPrem.target) { c.target = autoPrem.target = p.target.toFixed(2) }
}
const { data: listed } = useFetch('/api/scanner/contracts', { lazy: true, server: false })
// NSE's lot size for the contract beats a typed setting (lot sizes change); the setting is the fallback
const lotSize = computed(() => opt.value?.contract?.lotSize ?? listed.value?.lotSize ?? (appSettings.value?.niftyLotSize ? toNum(appSettings.value.niftyLotSize) : null))
const openRecord = computed(() => {
  const v = scan.value
  if (!v?.open || !side.value) return null
  return v.history.byOpen.find(r => r.type === v.open!.openType)?.sides[side.value] ?? null
})
const istMin = () => { const d = new Date(Date.now() + 19_800_000); return d.getUTCHours() * 60 + d.getUTCMinutes() }
const gate = computed(() => {
  const st = setup.value
  if (!st || !scan.value) return null
  const p = premiums.value
  const lim = riskCfg.value
  return riskGate({
    minute: istMin(), marketOpen: live.value, side: st.side,
    spot: { entry: st.triggerAt, stop: st.stop, target: st.target }, atLevel: st.status === 'IN_ZONE' || st.distance <= 10, rr: st.rr,
    premium: p?.atTrigger ?? null, premiumStop: c.stopLoss ? toNum(c.stopLoss) : p?.stop ?? null, premiumTarget: c.target ? toNum(c.target) : p?.target ?? null,
    delta: p?.delta ?? Number(deltaSetting.value), lotSize: lotSize.value, maxLossPerTrade: Number(maxLoss.value), minRR: Number(minRR.value),
    limits: { maxDailyLoss: lim?.maxDailyLoss ? toNum(lim.maxDailyLoss) : null, maxTradesPerDay: lim?.maxTradesPerDay ?? null, maxConsecutiveLosses: lim?.maxConsecutiveLosses ?? null },
    today: info.value?.today ?? { tradesToday: 0, netToday: 0, lossStreakNow: 0, openNow: 0 },
    openRecord: openRecord.value, heldPct: st.odds?.heldPct ?? null,
  })
})
const VERDICT = { PASS: { l: 'PASS · fits your rules', c: 'border-gain/40 bg-gain/10 text-gain', i: 'check' }, WARN: { l: 'CAREFUL · fits, with warnings', c: 'border-warn/40 bg-warn/10 text-warn', i: 'alert' }, BLOCK: { l: "BLOCK · don't take it", c: 'border-loss/40 bg-loss/10 text-loss', i: 'x' } } as const
const logLink = computed(() => ({
  path: '/trades/new',
  query: { direction: c.direction, optionType: c.optionType, strike: c.strike || undefined, expiry: opt.value?.contract?.expiry, stop: c.stopLoss || undefined, target: c.target || undefined, lots: String(Math.max(1, gate.value?.lots ?? 1)) },
}))
const visibilityNt = useDocumentVisibility()
useIntervalFn(() => { if (live.value && visibilityNt.value === 'visible') { refreshScan(); if (side.value) loadOption() } }, 60_000)

/* ---------- screenshot ---------- */
const shot = ref<{ base64: string; url: string } | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
async function setShot(f: Blob | null | undefined) {
  if (!f || !f.type.startsWith('image/')) return
  try { const s = await shrinkImage(f); shot.value = { base64: s.base64, url: `data:image/jpeg;base64,${s.base64}` } } catch { ui.toast('Could not read that image', 'error') }
}
function onPaste(e: ClipboardEvent) { const f = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))?.getAsFile(); if (f) setShot(f) }
onMounted(() => window.addEventListener('paste', onPaste)); onBeforeUnmount(() => window.removeEventListener('paste', onPaste))

/* ---------- AI ---------- */
type Check = SavedAi<NextTradeResult> & { input?: Candidate & { hasImage?: boolean } }
const result = ref<Check | null>(null)
const checks = ref<Check[]>([])
const busy = ref(false)
const err = ref('')
async function loadChecks() { const d = await call<{ aiNext: Check[] }>('ai.day.get', { query: { date: day }, hideSnackbar: true }).catch(() => null); checks.value = d?.aiNext ?? [] }
async function check() {
  busy.value = true; err.value = ''
  try {
    const ctx = await call<{ context: string }>('ai.next.context', { body: { candidate: { ...c }, day, hasImage: !!shot.value }, hideSnackbar: true })
    const out = await ask<NextTradeResult>('next', ctx.context, shot.value ? [{ mediaType: 'image/jpeg', data: shot.value.base64 }] : [])
    const saved: Check = { ...out, input: { ...JSON.parse(JSON.stringify(c)), hasImage: !!shot.value } }
    const d = await call<{ aiNext: Check[] }>('ai.day.save', { body: { date: day, field: 'aiNext', saved }, hideSnackbar: true })
    checks.value = d.aiNext; result.value = saved
  } catch (e) { err.value = apiErrorMessage(e) } finally { busy.value = false }
}
const FIT = { FITS: { l: 'Fits your plan', c: 'bg-gain/10 text-gain border-gain/30', i: 'check' }, RISKY: { l: 'Risky', c: 'bg-warn/10 text-warn border-warn/30', i: 'alert' }, DOES_NOT_FIT: { l: "Doesn't fit", c: 'bg-loss/10 text-loss border-loss/30', i: 'x' } } as const
const toggleConf = (v: string) => { const i = c.confluences.indexOf(v); i >= 0 ? c.confluences.splice(i, 1) : c.confluences.push(v) }
const r = computed(() => result.value?.result)
const candTitle = (x?: Candidate) => (x ? `${x.direction} ${x.strike || ''} ${x.optionType}${x.levelType ? ` at ${x.levelType}${x.levelPrice ? ` ${x.levelPrice}` : ''}` : ''}`.replace(/\s+/g, ' ') : '')
</script>

<template>
  <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
    <div class="min-w-0 space-y-5">
      <!-- live setup from the scanner -->
      <section class="card overflow-hidden" aria-labelledby="nt-live">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-gradient-to-r from-brand/10 to-transparent px-5 py-3">
          <div>
            <h2 id="nt-live" class="flex items-center gap-2 font-semibold"><UiIcon name="chart-line" :size="16" class="text-brand" /> Next setup from the scanner</h2>
            <p class="text-xs text-muted">Fills the form below: CE/PE, zone, ATM strike, trigger and the premium stop/target. Tap the other side to switch.</p>
          </div>
          <div class="flex items-center gap-2">
            <button v-for="sd in (['LONG', 'SHORT'] as const)" :key="sd" type="button" class="pill" :class="side === sd ? 'pill-on' : ''" :disabled="!setupOf(sd)" @click="useSetup(sd)">
              {{ sd === 'LONG' ? 'CE at support' : 'PE at resistance' }}
            </button>
            <NuxtLink to="/scanner" class="btn-ghost px-2 py-1 text-xs">Chart →</NuxtLink>
          </div>
        </div>
        <div class="px-5 py-3 text-[13px]">
          <div v-if="!scan" class="h-16 animate-pulse rounded-lg bg-raised/50" />
          <template v-else-if="setup">
            <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span class="font-semibold" :class="setup.side === 'LONG' ? 'text-gain' : 'text-loss'">BUY {{ setup.side === 'LONG' ? 'CE' : 'PE' }}</span>
              <span class="num">zone {{ setup.zone.low.toFixed(0) }}–{{ setup.zone.high.toFixed(0) }}</span>
              <span class="text-muted">{{ setup.zone.label }} · strength {{ setup.zone.strength }}/5</span>
              <span class="rounded-full px-2 py-0.5 text-[11px]" :class="setup.status === 'IN_ZONE' ? 'bg-brand/15 text-brand' : 'bg-raised text-muted'">{{ setup.status === 'IN_ZONE' ? 'price is in the zone' : `${Math.round(setup.distance)} pts away` }}</span>
              <span class="num ml-auto text-muted">NIFTY {{ scan.price.toFixed(2) }}<template v-if="scan.open"> · {{ OPEN_LABEL[scan.open.openType] }} open</template></span>
            </div>
            <div class="num mt-2 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
              <div class="rounded-md bg-raised px-2 py-1.5"><div class="text-[10px] uppercase text-muted">{{ entryMode === 'TOUCH' ? 'Touch at' : '5m close past' }}</div>{{ setup.triggerAt.toFixed(0) }}</div>
              <div class="rounded-md bg-raised px-2 py-1.5"><div class="text-[10px] uppercase text-muted">Spot stop</div><span class="text-loss">{{ setup.stop.toFixed(0) }}</span> <span class="text-muted">{{ Math.round(Math.abs(setup.triggerAt - setup.stop)) }}p</span></div>
              <div class="rounded-md bg-raised px-2 py-1.5"><div class="text-[10px] uppercase text-muted">Spot target</div><span class="text-gain">{{ setup.target.toFixed(0) }}</span></div>
              <div class="rounded-md bg-raised px-2 py-1.5"><div class="text-[10px] uppercase text-muted">Premium at trigger</div>{{ premiums ? `≈ ₹${premiums.atTrigger.toFixed(2)}` : optBusy ? '…' : '—' }}</div>
              <div class="rounded-md bg-raised px-2 py-1.5"><div class="text-[10px] uppercase text-muted">Delta</div>{{ premiums ? `${premiums.delta}${premiums.measured ? ' (measured)' : ''}` : deltaSetting }}</div>
            </div>
            <p class="mt-2 text-[11px] text-muted">
              <template v-if="opt?.contract">{{ opt.contract.symbol }} · lot {{ opt.contract.lotSize }} · premium now ₹{{ premiums?.now.toFixed(2) }}. </template>
              <template v-else-if="!live">Market closed: premiums fill in during the session; levels are for the next session. </template>
              Premium at the trigger = premium now − distance × delta. A guide, not a quote.
            </p>
          </template>
          <p v-else class="text-muted">No support or resistance zone close enough to trade right now.</p>
        </div>
      </section>

      <section class="card p-5" aria-labelledby="nt-title">
        <h2 id="nt-title" class="flex items-center gap-2 font-semibold"><UiIcon name="target" :size="17" class="text-brand" /> The trade you're thinking of</h2>
        <p class="text-xs text-muted">Before you enter: fill this in 20 seconds. Your history for this setup updates on the right instantly; Claude can then check it against your plan and rules. It does not predict where NIFTY goes.</p>

        <div class="mt-4 grid gap-4 sm:grid-cols-[auto_auto_1fr]">
          <div>
            <span id="nt-dir" class="label">Position</span>
            <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="nt-dir">
              <button v-for="d in (['BUY', 'SELL'] as const)" :key="d" type="button" role="radio" :aria-checked="c.direction === d" class="pill min-w-[56px]" :class="c.direction === d ? 'pill-on' : ''" @click="c.direction = d">{{ d }}</button>
            </div>
          </div>
          <div>
            <span id="nt-ot" class="label">Option</span>
            <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="nt-ot">
              <button v-for="o in (['CE', 'PE'] as const)" :key="o" type="button" role="radio" :aria-checked="c.optionType === o" class="pill min-w-[56px]" :class="c.optionType === o ? 'pill-on' : ''" @click="c.optionType = o">{{ o }}</button>
            </div>
          </div>
          <label class="block max-w-[160px]"><span class="label">Strike (optional)</span><input v-model="c.strike" inputmode="numeric" class="field num mt-1.5" placeholder="24500"></label>
        </div>

        <div class="mt-4">
          <span id="nt-lvl" class="label">Level price is at</span>
          <div class="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-labelledby="nt-lvl">
            <button v-for="l in planLevels" :key="l.label" type="button" :aria-pressed="c.levelPrice === l.price && c.levelType === l.type" class="pill num" :class="c.levelPrice === l.price && c.levelType === l.type ? 'pill-on' : ''" @click="pickPlanLevel(l)">{{ l.label }} {{ l.price }}</button>
            <span v-if="!planLevels.length" class="self-center text-xs text-muted">No pre-market plan today. <NuxtLink to="/journal" class="text-brand hover:underline">Add levels</NuxtLink> or pick a type:</span>
          </div>
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <button v-for="t in LEVEL_TYPES" :key="t[0]" type="button" :aria-pressed="c.levelType === t[0]" class="pill" :class="c.levelType === t[0] ? 'pill-on' : ''" @click="c.levelType = c.levelType === t[0] ? null : t[0]">{{ t[1] }}</button>
            <input v-model="c.levelPrice" inputmode="decimal" class="field num h-[36px] w-28 py-1 text-[13px]" placeholder="Price" aria-label="Level price">
          </div>
          <div class="mt-2 flex gap-1.5" role="radiogroup" aria-label="Was this level marked before the open?">
            <button type="button" role="radio" :aria-checked="c.atPreMarkedLevel === true" class="pill" :class="c.atPreMarkedLevel === true ? 'pill-on' : ''" @click="c.atPreMarkedLevel = c.atPreMarkedLevel === true ? null : true">Pre-marked level</button>
            <button type="button" role="radio" :aria-checked="c.atPreMarkedLevel === false" class="pill" :class="c.atPreMarkedLevel === false ? 'pill-warn' : ''" @click="c.atPreMarkedLevel = c.atPreMarkedLevel === false ? null : false">New level / chasing</button>
          </div>
        </div>

        <div class="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <span id="nt-ema" class="label">NIFTY vs 200 EMA</span>
            <div class="mt-1.5 flex gap-1.5" role="radiogroup" aria-labelledby="nt-ema">
              <button v-for="p in ([['ABOVE', 'Above'], ['AT', 'At'], ['BELOW', 'Below']] as const)" :key="p[0]" type="button" role="radio" :aria-checked="c.ema200Position === p[0]" class="pill" :class="c.ema200Position === p[0] ? 'pill-on' : ''" @click="c.ema200Position = c.ema200Position === p[0] ? null : p[0]">{{ p[1] }}</button>
            </div>
          </div>
          <div>
            <span id="nt-trig" class="label">Entry trigger</span>
            <div class="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="nt-trig">
              <button v-for="t in ENTRY_TRIGGERS" :key="t.v" type="button" role="radio" :aria-checked="c.entryTrigger === t.v" class="pill" :class="c.entryTrigger === t.v ? 'pill-on' : ''" @click="c.entryTrigger = c.entryTrigger === t.v ? null : t.v">{{ t.l }}</button>
            </div>
          </div>
        </div>

        <div class="mt-4">
          <span id="nt-conf" class="label">Confluences</span>
          <div class="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-labelledby="nt-conf">
            <button v-for="x in CONFLUENCES" :key="x.v" type="button" :aria-pressed="c.confluences.includes(x.v)" class="pill" :class="c.confluences.includes(x.v) ? 'pill-on' : ''" @click="toggleConf(x.v)">{{ x.l }}</button>
          </div>
        </div>

        <div class="mt-4 grid gap-4 sm:grid-cols-3">
          <label class="block"><span class="label">Planned SL (premium)</span><input v-model="c.stopLoss" inputmode="decimal" class="field num mt-1.5"></label>
          <label class="block"><span class="label">Planned target (premium)</span><input v-model="c.target" inputmode="decimal" class="field num mt-1.5"></label>
          <label class="block sm:col-span-1"><span class="label">Note</span><input v-model="c.note" class="field mt-1.5" placeholder="e.g. 3rd touch, strong rejection"></label>
        </div>

        <div class="mt-4">
          <span class="label">Chart screenshot (optional)</span>
          <div class="mt-1.5 flex flex-wrap items-center gap-3">
            <button type="button" class="btn-outline" @click="fileInput?.click()"><UiIcon name="upload" :size="16" /> {{ shot ? 'Change' : 'Add screenshot' }}</button>
            <span class="text-xs text-muted">or paste it (Ctrl+V). Show the price axis, your S/R lines and the 200 EMA.</span>
            <input ref="fileInput" type="file" accept="image/*" class="hidden" aria-label="Chart screenshot" @change="setShot(($event.target as HTMLInputElement).files?.[0])">
          </div>
          <div v-if="shot" class="relative mt-2 inline-block">
            <img :src="shot.url" alt="Chart screenshot to check" class="max-h-56 rounded-lg border border-line">
            <button type="button" class="absolute right-1 top-1 rounded-md bg-bg/80 p-1" aria-label="Remove screenshot" @click="shot = null"><UiIcon name="x" :size="14" /></button>
          </div>
        </div>

        <div class="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button class="btn-primary" :disabled="busy || status?.enabled === false" @click="check"><UiIcon name="sparkles" :size="16" /> {{ busy ? 'Checking…' : 'Check with AI' }}</button>
          <span v-if="status?.enabled === false" class="text-xs text-warn">AI is off. {{ status.reason }} The history on the right still works.</span>
          <span v-else class="text-xs text-muted">Uses your plan, rules and history. About ₹2–4 per check.</span>
        </div>
        <p v-if="err" class="mt-2 text-xs text-loss" role="alert">{{ err }}</p>
      </section>

      <!-- AI result -->
      <section v-if="busy || r" class="card p-5" aria-live="polite" aria-labelledby="nt-res">
        <h2 id="nt-res" class="sr-only">AI check result</h2>
        <div v-if="busy" class="h-40 animate-pulse rounded-lg bg-raised/50" />
        <div v-else-if="r" class="space-y-4">
          <div class="flex flex-wrap items-center gap-3">
            <span class="flex items-center gap-1.5 rounded-full border px-3 py-1 text-[14px] font-semibold" :class="FIT[r.fit].c"><UiIcon :name="FIT[r.fit].i" :size="16" /> {{ FIT[r.fit].l }}</span>
            <p class="min-w-0 flex-1 text-[14px] leading-relaxed">{{ r.summary }}</p>
          </div>
          <ul class="space-y-1.5" aria-label="Reasons">
            <li v-for="(x, i) in r.reasons" :key="i" class="flex gap-2 text-[13px]"><UiIcon :name="x.good ? 'check' : 'x'" :size="15" class="mt-0.5 shrink-0" :class="x.good ? 'text-gain' : 'text-loss'" /><span>{{ x.point }}</span></li>
          </ul>
          <div class="grid gap-3 md:grid-cols-2">
            <div v-if="r.conditions.length" class="rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-[13px]">
              <span class="label block">Only enter if</span>
              <ul class="mt-1 list-disc space-y-0.5 pl-4"><li v-for="(x, i) in r.conditions" :key="i">{{ x }}</li></ul>
            </div>
            <div v-if="r.avoid.length" class="rounded-lg border border-loss/20 bg-loss/5 px-3 py-2 text-[13px]">
              <span class="label block text-loss">Avoid</span>
              <ul class="mt-1 list-disc space-y-0.5 pl-4"><li v-for="(x, i) in r.avoid" :key="i">{{ x }}</li></ul>
            </div>
          </div>
          <div v-if="r.todaysBestSetups.length">
            <h3 class="text-[13px] font-semibold">Best setups for you today</h3>
            <ul class="mt-1.5 space-y-1.5"><li v-for="(x, i) in r.todaysBestSetups" :key="i" class="rounded-lg bg-raised/50 px-3 py-2 text-[13px]"><span class="font-medium">{{ x.setup }}</span><span class="block text-xs text-muted">{{ x.why }}</span></li></ul>
          </div>
          <p v-if="r.chartReading" class="rounded-lg bg-raised/50 px-3 py-2 text-[13px]"><span class="label block">What the chart shows</span>{{ r.chartReading }}</p>
          <p class="num text-[11px] text-muted">{{ dateTime(result!.at) }} · {{ result!.model }} · {{ aiCostLabel(result) }} · Not financial advice; based only on your own journal.</p>
        </div>
      </section>
    </div>

    <!-- Right column: exact numbers, no AI -->
    <aside class="space-y-5 xl:sticky xl:top-20 xl:self-start">
      <section v-if="gate" class="card overflow-hidden" aria-labelledby="nt-gate" aria-live="polite">
        <div class="flex items-center gap-2 border-b px-5 py-3 font-semibold" :class="VERDICT[gate.verdict].c">
          <UiIcon :name="VERDICT[gate.verdict].i" :size="17" /> <span id="nt-gate">{{ VERDICT[gate.verdict].l }}</span>
        </div>
        <div class="px-5 py-3">
          <div class="num grid grid-cols-3 gap-2 text-center text-[12px]">
            <div class="rounded-md bg-raised py-1.5"><div class="text-[10px] uppercase text-muted">Lots</div><span class="text-lg font-semibold">{{ gate.lots || '—' }}</span></div>
            <div class="rounded-md bg-raised py-1.5"><div class="text-[10px] uppercase text-muted">Risk / lot</div><span class="text-loss">{{ gate.riskPerLot !== null ? `₹${gate.riskPerLot.toLocaleString('en-IN')}` : '—' }}</span></div>
            <div class="rounded-md bg-raised py-1.5"><div class="text-[10px] uppercase text-muted">Reward / lot</div><span class="text-gain">{{ gate.rewardPerLot !== null ? `₹${gate.rewardPerLot.toLocaleString('en-IN')}` : '—' }}</span></div>
          </div>
          <ul class="mt-3 space-y-1.5">
            <li v-for="row in gate.rows" :key="row.key" class="flex gap-2 text-[12.5px]">
              <UiIcon :name="row.status === 'PASS' ? 'check' : row.status === 'WARN' ? 'alert' : 'x'" :size="15" class="mt-0.5 shrink-0" :class="row.status === 'PASS' ? 'text-gain' : row.status === 'WARN' ? 'text-warn' : 'text-loss'" />
              <span :class="row.status === 'BLOCK' ? 'text-loss' : ''">{{ row.text }}</span>
            </li>
          </ul>
          <NuxtLink v-if="gate.verdict !== 'BLOCK'" :to="logLink" class="btn-primary mt-3 w-full text-[13px]"><UiIcon name="plus" :size="15" /> Took it: log in Add Trade</NuxtLink>
          <p class="mt-2 text-[11px] text-muted">From your Risk Management limits, max loss ₹{{ Number(maxLoss).toLocaleString('en-IN') }} a trade and min {{ minRR }}R (Chart Scanner settings). PASS means it fits your rules. It doesn't mean it will win.</p>
          <NuxtLink v-if="!riskCfg?.maxDailyLoss" to="/risk" class="mt-1 block text-[11px] text-brand hover:underline">Set your daily loss / trades-per-day limits</NuxtLink>
        </div>
      </section>
      <section class="card p-5" aria-labelledby="nt-hist">
        <h2 id="nt-hist" class="font-semibold">Your history for this setup</h2>
        <p class="text-xs text-muted">Exact, from your closed trades. Closest match first.</p>
        <ul class="mt-3 space-y-2">
          <li v-for="s in info?.similar ?? []" :key="s.level" class="rounded-lg border border-line px-3 py-2">
            <div class="text-[13px] font-medium">{{ s.level }}</div>
            <div v-if="s.stat" class="num mt-0.5 flex flex-wrap gap-x-3 text-xs">
              <span>{{ s.stat.trades }} trades</span>
              <span :class="(s.stat.winRate ?? 0) >= 50 ? 'text-gain' : 'text-loss'">win {{ s.stat.winRate ?? '—' }}%</span>
              <span :class="pnlClass(s.stat.netPnl)">{{ money(s.stat.netPnl, { sign: true }) }}</span>
              <span v-if="s.stat.trades < 5" class="text-warn">few trades</span>
            </div>
            <div v-else class="mt-0.5 text-xs text-muted">No past trades like this yet</div>
          </li>
        </ul>
      </section>
      <section v-if="info" class="card p-5" aria-labelledby="nt-today">
        <h2 id="nt-today" class="font-semibold">Today so far</h2>
        <dl class="num mt-3 grid grid-cols-2 gap-2 text-[13px]">
          <dt class="text-muted">Trades</dt><dd class="text-right">{{ info.today.tradesToday }}{{ info.today.openNow ? ` (${info.today.openNow} open)` : '' }}</dd>
          <dt class="text-muted">Net</dt><dd class="text-right" :class="pnlClass(info.today.netToday)">{{ money(info.today.netToday, { sign: true }) }}</dd>
          <dt class="text-muted">Losing trades</dt><dd class="text-right" :class="info.today.lossesToday >= 2 ? 'text-loss' : ''">{{ info.today.lossesToday }}</dd>
        </dl>
        <p v-if="info.today.lossStreakNow >= 2" class="mt-3 flex gap-2 rounded-lg border border-loss/30 bg-loss/5 px-3 py-2 text-xs text-loss"><UiIcon name="alert" :size="15" class="shrink-0" /> {{ info.today.lossStreakNow }} losses in a row today. This is when revenge trades happen.</p>
      </section>
      <section v-if="checks.length" class="card p-5" aria-labelledby="nt-prev">
        <h2 id="nt-prev" class="font-semibold">Today's checks</h2>
        <ul class="mt-2 divide-y divide-line">
          <li v-for="(x, i) in checks" :key="i">
            <button type="button" class="flex min-h-[44px] w-full items-center justify-between gap-2 py-2 text-left text-[13px]" @click="result = x">
              <span class="truncate">{{ candTitle(x.input) }}</span>
              <span class="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium" :class="FIT[x.result.fit].c">{{ FIT[x.result.fit].l }}</span>
            </button>
          </li>
        </ul>
      </section>
    </aside>
  </div>
</template>
