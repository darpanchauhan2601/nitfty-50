<script setup lang="ts">
/**
 * Dashboard view of the S/R + trendline strategy: live NIFTY, how today opened, the next CE/PE zone with chances
 * (or the next-session plan when the market is shut), today's signals, the rule's 6-month record and how the
 * journal's own trades did by open type and entry style.
 */
import type { AppSettings } from '~/types/reports'
import type { Breakdown } from '~/types/analytics'
import { OPEN_LABEL, favouredSide, istClock, type OpenType, type Side, type SideStat } from '~/services/compute/levels'
import { toNum } from '~/utils/finance'

const { call } = useApi()
const filters = useFiltersStore()
const entry = useLocalStorage<'TOUCH' | 'CLOSE'>('tj-scan-entry', 'TOUCH')
const minRR = useLocalStorage('tj-scan-minrr', 1.5)
const extraStop = useLocalStorage('tj-scan-extrastop', 0)
const delta = useLocalStorage('tj-scan-delta', 0.5)
const maxLoss = useLocalStorage('tj-scan-maxloss', 1500)
const rule = computed(() => ({ entry: entry.value, minRR: Number(minRR.value), extraStop: Number(extraStop.value) }))

const { data: settings } = useAsyncData('dash-strat-settings', () => call<AppSettings>('settings.get', { hideSnackbar: true }).catch(() => null), { lazy: true })
const lotSize = computed(() => (settings.value?.niftyLotSize ? toNum(settings.value.niftyLotSize) : null))

const { data: scan, error, refresh } = useFetch('/api/scanner', { query: rule, lazy: true, server: false })
const live = computed(() => scan.value?.market === 'OPEN')
const planReq = useFetch('/api/scanner/plan', { query: rule, lazy: true, server: false, immediate: false, watch: false })
watch([() => scan.value?.market, rule], ([m]) => { if (m && m !== 'OPEN') planReq.execute() }, { immediate: true })
const plan = computed(() => planReq.data.value ?? null)

const visibility = useDocumentVisibility()
useIntervalFn(() => { if (live.value && visibility.value === 'visible') refresh() }, 60_000)

// The journal's own trades, split the same way as the backtest.
const jq = computed(() => filters.query)
const { data: mine } = useAsyncData('dash-strat-mine', async () => {
  const get = (dimension: string) => call<Breakdown>('analytics.breakdown', { query: { ...jq.value, dimension }, hideSnackbar: true }).catch(() => null)
  const [openType, trigger] = await Promise.all([get('openType'), get('entryTrigger')])
  return { openType: openType?.rows ?? [], trigger: trigger?.rows ?? [] }
}, { lazy: true, watch: [jq] })

/* ---- formatting ---- */
const fmt = (v: number | null | undefined, dp = 0) => (v === null || v === undefined ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }))
const rTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)
const rTone = (v: number | null | undefined, n = 99) => (v === null || v === undefined || n < 15 ? 'text-muted' : v > 0 ? 'text-gain' : 'text-loss')
const pctTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`)
const sideName = (s: Side) => (s === 'LONG' ? 'CE' : 'PE')
const dayLabel = (ymd: string) => new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const inr = (pts: number) => (lotSize.value ? Math.round(pts * delta.value * lotSize.value) : null)

const MARKET = { OPEN: { l: 'Market open', c: 'bg-gain/15 text-gain' }, PRE_OPEN: { l: 'Pre-open', c: 'bg-warn/15 text-warn' }, CLOSED: { l: 'Market closed', c: 'bg-raised text-muted' } } as const
const openTone = (t: OpenType) => (t === 'GAP_UP' ? 'text-gain' : t === 'GAP_DOWN' ? 'text-loss' : 'text-ink')

/* ---- live ---- */
const todayRow = computed(() => (scan.value?.open ? scan.value.history.byOpen.find(r => r.type === scan.value!.open!.openType) ?? null : null))
const todayFav = computed(() => (todayRow.value ? favouredSide(todayRow.value) : null))
const liveSides = computed(() => {
  const v = scan.value
  if (!v) return []
  const sides: Side[] = todayFav.value === 'SHORT' ? ['SHORT', 'LONG'] : ['LONG', 'SHORT']
  return sides.map(side => ({ side, setup: side === 'LONG' ? v.setups.long : v.setups.short, record: todayRow.value?.sides[side] ?? null }))
})
const signals = computed(() => (scan.value?.today ?? []).filter(t => t.status !== 'SKIPPED'))
const signalsR = computed(() => signals.value.reduce((a, t) => a + (t.r ?? 0), 0))
const STATUS = { OPEN: { l: 'running', c: 'text-warn' }, TARGET: { l: 'target', c: 'text-gain' }, STOP: { l: 'stopped', c: 'text-loss' }, TIME: { l: '15:15 exit', c: 'text-muted' }, SKIPPED: { l: 'skipped', c: 'text-muted' } } as const

/* ---- next session ---- */
const ORDER: OpenType[] = ['GAP_UP', 'FLAT', 'GAP_DOWN']
const scenarios = computed(() => ORDER.map(t => plan.value?.scenarios.find(s => s.type === t)).filter((s): s is NonNullable<typeof s> => !!s))

/* ---- record ---- */
const hist = computed(() => scan.value?.history ?? null)
const betterOther = computed(() => {
  const h = hist.value
  if (!h || h.summary.avgR === null || h.other.summary.avgR === null || h.other.summary.taken < 30) return false
  return h.other.summary.avgR > h.summary.avgR + 0.1
})
const entryName = (e: 'TOUCH' | 'CLOSE') => (e === 'TOUCH' ? 'Touch' : '5m close')

/* ---- journal vs rule ---- */
const journalRows = computed(() => ORDER.map((t) => {
  const row = mine.value?.openType.find(r => r.key === t)
  const bt = hist.value?.byOpen.find(r => r.type === t)
  return { type: t, mine: row ?? null, bt: bt?.sides ?? null }
}))
const untagged = computed(() => mine.value?.openType.find(r => r.key === 'none')?.trades ?? 0)
const tagged = computed(() => (mine.value?.openType ?? []).filter(r => r.key !== 'none').reduce((a, r) => a + r.trades, 0))
const touchRow = computed(() => mine.value?.trigger.find(r => r.key === 'LEVEL_TOUCH') ?? null)
const otherTriggers = computed(() => {
  const rows = (mine.value?.trigger ?? []).filter(r => r.key !== 'LEVEL_TOUCH' && r.key !== 'none')
  if (!rows.length) return null
  const trades = rows.reduce((a, r) => a + r.trades, 0)
  const wins = rows.reduce((a, r) => a + r.wins, 0)
  return { trades, winRate: trades ? (wins / trades) * 100 : null, netPnl: rows.reduce((a, r) => a + toNum(r.netPnl), 0) }
})
const sideCell = (s: SideStat | undefined) => (s && s.taken ? `${rTxt(s.avgR)} · ${s.taken}` : '—')
</script>

<template>
  <section class="card overflow-hidden">
    <!-- header -->
    <div class="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line bg-gradient-to-r from-brand/10 via-transparent to-transparent px-4 py-3">
      <div class="flex items-center gap-2.5">
        <div class="grid h-9 w-9 place-items-center rounded-lg bg-brand/15 text-brand"><UiIcon name="chart-line" /></div>
        <div class="leading-tight">
          <div class="font-semibold">My strategy today</div>
          <div class="text-[11px] text-muted">NIFTY S/R + trendlines · {{ entryName(entry) }} entry · min {{ minRR }}R</div>
        </div>
      </div>

      <template v-if="scan">
        <div class="leading-tight">
          <div class="num text-xl font-semibold tracking-tight">{{ fmt(scan.price, 2) }}</div>
          <div v-if="scan.change !== null" class="num text-xs" :class="scan.change >= 0 ? 'text-gain' : 'text-loss'">
            {{ scan.change >= 0 ? '+' : '' }}{{ fmt(scan.change, 2) }} ({{ scan.prevClose ? ((scan.change / scan.prevClose) * 100).toFixed(2) : '—' }}%)
          </div>
        </div>
        <span class="rounded-full px-2.5 py-1 text-xs font-medium" :class="MARKET[scan.market].c">{{ MARKET[scan.market].l }}</span>
        <span v-if="scan.open" class="text-xs text-muted">
          {{ scan.market === 'OPEN' ? 'Opened' : `${dayLabel(scan.day)} opened` }}
          <span class="font-semibold" :class="openTone(scan.open.openType)">{{ OPEN_LABEL[scan.open.openType] }}</span>
          {{ ' ' }}<span class="num">({{ scan.open.gapPct > 0 ? '+' : '' }}{{ scan.open.gapPct.toFixed(2) }}%)</span>
          <template v-if="scan.open.openType !== 'FLAT'"> · gap {{ scan.open.gapFilled ? 'filled' : 'not filled' }}</template>
        </span>
      </template>

      <div class="ml-auto flex flex-wrap items-center gap-2">
        <div class="flex gap-1">
          <button class="pill" :class="entry === 'TOUCH' ? 'pill-on' : ''" @click="entry = 'TOUCH'">Touch</button>
          <button class="pill" :class="entry === 'CLOSE' ? 'pill-on' : ''" @click="entry = 'CLOSE'">5m close</button>
        </div>
        <NuxtLink to="/scanner" class="btn-outline px-3 py-1.5 text-[13px]"><UiIcon name="chart-line" :size="15" /> Chart</NuxtLink>
        <NuxtLink to="/plan" class="btn-outline px-3 py-1.5 text-[13px]"><UiIcon name="calendar" :size="15" /> Plan</NuxtLink>
      </div>
    </div>

    <div v-if="error && !scan" class="flex items-center justify-between gap-3 px-4 py-4 text-[13px]">
      <span class="text-loss">Couldn't load NIFTY data: {{ (error as any)?.data?.statusMessage ?? error.message }}</span>
      <button class="btn-outline px-3 py-1.5 text-[13px]" @click="refresh()">Retry</button>
    </div>
    <div v-else-if="!scan" class="grid gap-3 p-4 lg:grid-cols-3">
      <div class="h-44 animate-pulse rounded-lg bg-raised/60 lg:col-span-2" />
      <div class="h-44 animate-pulse rounded-lg bg-raised/60" />
    </div>

    <div v-else class="grid gap-4 p-4 lg:grid-cols-3">
      <!-- where to trade -->
      <div class="lg:col-span-2">
        <template v-if="live">
          <div class="mb-2 flex items-baseline justify-between gap-2">
            <h3 class="text-[13px] font-semibold">Next zones to trade</h3>
            <span v-if="todayRow && todayFav" class="text-xs" :class="todayFav === 'LONG' ? 'text-gain' : 'text-loss'">
              {{ OPEN_LABEL[todayRow.type] }} days favour {{ sideName(todayFav) }} ({{ rTxt(todayRow.sides[todayFav].avgR) }} over {{ todayRow.sides[todayFav].taken }})
            </span>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <div v-for="x in liveSides" :key="x.side" class="rounded-lg bg-raised p-3"
              :class="x.setup?.ok && x.setup.status === 'IN_ZONE' ? (x.side === 'LONG' ? 'ring-1 ring-gain/60' : 'ring-1 ring-loss/60') : ''">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[15px] font-semibold" :class="x.side === 'LONG' ? 'text-gain' : 'text-loss'">BUY {{ sideName(x.side) }}</span>
                <template v-if="x.setup">
                  <span v-if="!x.setup.ok" class="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] text-warn">Skip · {{ x.setup.rr.toFixed(1) }}R room</span>
                  <span v-else-if="x.setup.status === 'IN_ZONE'" class="rounded-full px-2 py-0.5 text-[11px] font-medium" :class="x.side === 'LONG' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">In the zone now</span>
                  <span v-else class="num rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">{{ Math.round(x.setup.distance) }} pts away</span>
                </template>
              </div>
              <template v-if="x.setup">
                <div class="num mt-2 text-[15px] font-semibold">{{ fmt(x.setup.zone.low) }} – {{ fmt(x.setup.zone.high) }}</div>
                <div class="truncate text-[11px] text-muted">{{ x.setup.zone.label }}</div>
                <div class="mt-1 text-xs text-muted">
                  {{ entry === 'TOUCH' ? 'Enter on the touch of' : `Enter on a 5m close ${x.side === 'LONG' ? 'above' : 'below'}` }}
                  <span class="num font-semibold text-ink">{{ fmt(x.setup.triggerAt) }}</span>
                </div>
                <div class="num mt-2 grid grid-cols-3 gap-2 text-[12px]">
                  <div><div class="text-[10px] uppercase text-muted">Stop</div><span class="text-loss">{{ fmt(x.setup.stop) }}</span></div>
                  <div><div class="text-[10px] uppercase text-muted">Target</div><span class="text-gain">{{ fmt(x.setup.target) }}</span></div>
                  <div><div class="text-[10px] uppercase text-muted">R:R</div><span class="font-semibold">{{ x.setup.rr.toFixed(1) }}R</span></div>
                </div>
                <div class="mt-2 flex items-center gap-2">
                  <template v-if="x.setup.odds?.heldPct != null">
                    <div class="flex h-1.5 flex-1 overflow-hidden rounded-full bg-loss/40"><div class="bg-gain" :style="{ width: `${x.setup.odds.heldPct * 100}%` }" /></div>
                    <span class="num text-[11px]">holds <b>{{ pctTxt(x.setup.odds.heldPct) }}</b> <span class="text-muted">of {{ x.setup.odds.held + x.setup.odds.broke }}</span></span>
                  </template>
                  <span v-else class="text-[11px] text-muted">{{ x.setup.zone.line ? 'Trendline: no touch history' : 'Not enough past touches' }}</span>
                </div>
                <div class="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-muted">
                  <span v-if="inr(x.setup.risk) !== null" :class="inr(x.setup.risk)! > maxLoss ? 'text-warn' : ''">1 lot risks ≈ ₹{{ inr(x.setup.risk)!.toLocaleString('en-IN') }}</span>
                  <span v-if="x.record" :class="rTone(x.record.avgR, x.record.taken)">on such days {{ rTxt(x.record.avgR) }} · {{ x.record.taken }}</span>
                </div>
              </template>
              <p v-else class="mt-2 text-xs text-muted">No {{ x.side === 'LONG' ? 'support' : 'resistance' }} zone strong enough nearby.</p>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="mb-2 flex items-baseline justify-between gap-2">
            <h3 class="text-[13px] font-semibold">
              Plan for {{ plan ? dayLabel(plan.planDay) : 'the next session' }}
              <span v-if="plan" class="num font-normal text-muted">· ref close {{ fmt(plan.refClose, 2) }}</span>
            </h3>
            <NuxtLink to="/plan" class="text-xs text-brand hover:underline">Full plan →</NuxtLink>
          </div>
          <div v-if="!plan" class="h-36 animate-pulse rounded-lg bg-raised/60" />
          <div v-else class="overflow-x-auto">
            <table class="w-full text-[12px]">
              <thead>
                <tr class="text-left text-[10px] uppercase text-muted">
                  <th class="py-1.5 pr-3 font-medium">If it opens</th>
                  <th class="py-1.5 pr-3 font-medium text-gain">Buy CE at</th>
                  <th class="py-1.5 pr-3 font-medium text-loss">Buy PE at</th>
                  <th class="py-1.5 font-medium">History</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in scenarios" :key="s.type" class="border-t border-line align-top">
                  <td class="py-2 pr-3">
                    <div class="font-semibold" :class="openTone(s.type)">{{ OPEN_LABEL[s.type] }}</div>
                    <div class="num text-[11px] text-muted">{{ s.threshold ? `${s.type === 'GAP_UP' ? '≥' : '≤'} ${fmt(s.threshold)}` : `${fmt(plan.refClose * 0.997)}–${fmt(plan.refClose * 1.003)}` }}</div>
                  </td>
                  <td v-for="p in [s.long, s.short]" :key="p === s.long ? 'l' : 's'" class="num py-2 pr-3">
                    <template v-if="p.setup">
                      <div class="font-semibold">{{ fmt(p.setup.triggerAt) }}</div>
                      <div class="text-[11px] text-muted">SL {{ fmt(p.setup.stop) }} · T {{ fmt(p.setup.target) }} · {{ p.setup.rr.toFixed(1) }}R</div>
                      <div v-if="p.setup.odds?.heldPct != null" class="text-[11px] text-muted">holds {{ pctTxt(p.setup.odds.heldPct) }}</div>
                    </template>
                    <span v-else class="text-[11px] text-muted">no trade</span>
                  </td>
                  <td class="py-2">
                    <span v-if="favouredSide(s.stats)" class="rounded-full px-2 py-0.5 text-[11px] font-medium" :class="favouredSide(s.stats) === 'LONG' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">favours {{ sideName(favouredSide(s.stats)!) }}</span>
                    <span v-else class="text-[11px] text-muted">no edge</span>
                    <div class="mt-0.5 text-[11px] text-muted">{{ s.stats.days }} days</div>
                  </td>
                </tr>
              </tbody>
            </table>
            <p class="mt-2 text-[11px] text-muted">No entries before 9:30 or after 15:00 · flat by 15:15 · put the spot stop in first.</p>
          </div>
        </template>
      </div>

      <!-- record + today -->
      <div class="space-y-3">
        <div v-if="hist" class="rounded-lg bg-raised p-3">
          <div class="label">The rule, last {{ hist.summary.sessions }} sessions</div>
          <div class="mt-2 grid grid-cols-2 gap-2">
            <div v-for="x in [{ e: entry, s: hist.summary }, { e: hist.other.entry, s: hist.other.summary }]" :key="x.e"
              class="rounded-md p-2" :class="x.e === entry ? 'bg-surface ring-1 ring-brand/50' : 'bg-surface/50'">
              <div class="text-[11px] text-muted">{{ entryName(x.e) }}{{ x.e === entry ? ' · yours' : '' }}</div>
              <div class="num text-lg font-semibold" :class="rTone(x.s.avgR, x.s.taken)">{{ rTxt(x.s.avgR) }}</div>
              <div class="num text-[11px] text-muted">{{ x.s.taken }} trades · {{ x.s.winRate === null ? '—' : `${Math.round(x.s.winRate * 100)}%` }} won</div>
              <div class="num text-[11px] text-muted">total {{ x.s.totalR > 0 ? '+' : '' }}{{ x.s.totalR.toFixed(1) }}R</div>
            </div>
          </div>
          <p v-if="betterOther" class="mt-2 text-[11px] text-warn">
            {{ entryName(hist.other.entry) }} entry did better on this history.
            <button class="underline" @click="entry = hist.other.entry">Use it</button>
          </p>
        </div>

        <div v-if="scan.market !== 'CLOSED' || signals.length" class="rounded-lg bg-raised p-3">
          <div class="flex items-baseline justify-between">
            <div class="label">Rule signals {{ scan.market === 'OPEN' ? 'today' : `on ${dayLabel(scan.day)}` }}</div>
            <span v-if="signals.length" class="num text-xs"><span class="text-muted">{{ signals.length }} trade{{ signals.length > 1 ? 's' : '' }} · </span><span class="font-semibold" :class="rTone(signalsR)">{{ rTxt(signalsR) }}</span></span>
          </div>
          <div v-if="!signals.length" class="mt-1.5 text-xs text-muted">None yet. The rule waits for price to reach a zone.</div>
          <div v-if="signals.length > 4" class="mt-1 text-[11px] text-muted">last 4 shown</div>
          <div v-for="t in signals.slice(-4)" :key="`${t.t}${t.side}`" class="num mt-1.5 flex items-center justify-between gap-2 text-[12px]">
            <span><span class="text-muted">{{ istClock(t.t) }}</span> <b :class="t.side === 'LONG' ? 'text-gain' : 'text-loss'">{{ sideName(t.side) }}</b> @ {{ fmt(t.entry) }}</span>
            <span :class="STATUS[t.status].c">{{ STATUS[t.status].l }}{{ t.r !== null && t.status !== 'OPEN' ? ` ${rTxt(t.r)}` : '' }}</span>
          </div>
        </div>
      </div>

      <!-- journal vs rule -->
      <div class="border-t border-line pt-3 lg:col-span-3">
        <div class="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 class="text-[13px] font-semibold">My trades vs the rule, by how the market opened</h3>
          <span v-if="untagged" class="text-[11px] text-muted">{{ untagged }} trade{{ untagged > 1 ? 's' : '' }} without “Market open” set in Add Trade</span>
        </div>
        <div class="grid gap-3 sm:grid-cols-3">
          <div v-for="r in journalRows" :key="r.type" class="rounded-lg border border-line p-3">
            <div class="text-[12px] font-semibold" :class="openTone(r.type)">{{ OPEN_LABEL[r.type] }}</div>
            <div class="mt-1.5 flex items-baseline justify-between gap-2">
              <span class="text-[11px] text-muted">Me</span>
              <span v-if="r.mine" class="num text-[12px]">
                <span :class="pnlClass(r.mine.netPnl)">{{ money(r.mine.netPnl, { sign: true }) }}</span>
                <span class="text-muted"> · {{ r.mine.trades }} trade{{ r.mine.trades > 1 ? 's' : '' }} · {{ pct(r.mine.winRate, 0) }} won</span>
              </span>
              <span v-else class="text-[11px] text-muted">no trades</span>
            </div>
            <div class="mt-1 flex items-baseline justify-between gap-2">
              <span class="text-[11px] text-muted">Rule CE</span>
              <span class="num text-[12px]" :class="rTone(r.bt?.LONG.avgR, r.bt?.LONG.taken)">{{ sideCell(r.bt?.LONG) }}</span>
            </div>
            <div class="flex items-baseline justify-between gap-2">
              <span class="text-[11px] text-muted">Rule PE</span>
              <span class="num text-[12px]" :class="rTone(r.bt?.SHORT.avgR, r.bt?.SHORT.taken)">{{ sideCell(r.bt?.SHORT) }}</span>
            </div>
          </div>
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-muted">
          <span v-if="touchRow">My touch entries: <span class="num" :class="pnlClass(touchRow.netPnl)">{{ money(touchRow.netPnl, { sign: true }) }}</span> · {{ touchRow.trades }} trades · {{ pct(touchRow.winRate, 0) }} won</span>
          <span v-if="otherTriggers">Confirmed entries: <span class="num" :class="pnlClass(otherTriggers.netPnl)">{{ money(otherTriggers.netPnl, { sign: true }) }}</span> · {{ otherTriggers.trades }} trades · {{ pct(otherTriggers.winRate, 0) }} won</span>
          <span v-if="!tagged && !touchRow">Set “Market open” and “Entry trigger” when you log trades to see your own split here.</span>
          <span class="ml-auto">Rule figures are history (R a trade · trades), not a forecast. ₹ = points × delta {{ delta }}{{ lotSize ? ` × lot ${lotSize}` : '' }}.</span>
        </div>
      </div>
    </div>
  </section>
</template>
