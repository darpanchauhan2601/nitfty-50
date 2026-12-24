<script setup lang="ts">
import type { Execution, ExecutionSide, Trade, TradeDetail } from '~/types/domain'
import { CHARGE_KINDS } from '~/types/domain'
import { EMA_ALIGNMENT_LABEL, expiryLabel } from '~/utils/nifty'
import { confluenceLabel, ENTRY_TRIGGERS, MARKET_OPEN_TYPES } from '~/shared/records'
import { riskReward, toNum, toScaled } from '~/utils/finance'

definePageMeta({ title: 'Trade' })
const route = useRoute()
const id = computed(() => String(route.params.id))
const { call } = useApi()
const ui = useUiStore()

const { data: trade, error, refresh, status } = await useAsyncData(`trade-${id.value}`, () =>
  call<TradeDetail>('trade.get', { query: { id: id.value }, hideSnackbar: true }), { watch: [id] })
useHead(() => ({ title: `${trade.value?.symbol ?? 'Trade'} · Ledger` }))

const t = computed(() => trade.value!)
const isOpen = computed(() => trade.value?.status === 'OPEN')
const execs = computed(() => [...(trade.value?.executions ?? [])].sort((a, b) => a.executedAt.localeCompare(b.executedAt)))
const plannedRR = computed(() => {
  const x = trade.value
  if (!x?.stopLoss || !x.target || !toNum(x.avgEntryPrice)) return null
  return riskReward(x.direction, toNum(x.avgEntryPrice), toNum(x.stopLoss), toNum(x.target))
})
const live = useLivePnl()
const livePos = computed(() => (trade.value ? live.byId.value.get(trade.value.id) ?? null : null))
/** live (Upstox 1m) when available, else from the LTP you saved */
const openPnl = computed(() => (livePos.value?.open ?? (trade.value?.unrealizedPnl == null ? null : toNum(trade.value.unrealizedPnl))))
const totalPnl = computed(() => toNum(trade.value?.netPnl) + (openPnl.value ?? 0))
const execFees = computed(() => execs.value.reduce((s, e) => s + toNum(e.fees), 0))
const hasContext = computed(() => { const x = trade.value; return !!x && !!(x.spotAtEntry || x.spotAtExit || x.entryTrigger || x.chartTimeframe || x.marketOpenType || x.atPreMarkedLevel !== null || x.mfePrice || x.maePrice || x.confluences?.length) })
const chargeLabel = (k: string) => CHARGE_KINDS.find(c => c.v === k)?.l ?? k

function applyDetail(d: TradeDetail) { trade.value = d }
const imgKey = ref(0)

/* executions */
const execOpen = ref(false)
const execEditing = ref<Execution | null>(null)
const execSide = ref<ExecutionSide>('ENTRY')
function openExec(side: ExecutionSide, e: Execution | null = null) { execEditing.value = e; execSide.value = e?.side ?? side; execOpen.value = true }
async function deleteExec(e: Execution) {
  if (!(await ui.confirm({ title: 'Delete execution?', message: `${e.side === 'ENTRY' ? 'Entry' : 'Exit'} of ${qty(e.quantity)} @ ${num(e.price, 4)} will be removed and P&L recalculated.`, confirmText: 'Delete', danger: true }))) return
  try { applyDetail(await call<TradeDetail>('execution.delete', { body: { id: e.id }, delete: true })) } catch { /* toast */ }
}

/* LTP */
const ltp = ref('')
const ltpSaving = ref(false)
watch(() => trade.value?.currentMarketPrice, v => { ltp.value = v ?? '' }, { immediate: true })
async function saveLtp() {
  const s = toScaled(ltp.value)
  if (s === null || s <= 0n) { ui.toast('Enter a valid LTP', 'warning'); return }
  ltpSaving.value = true
  try {
    const updated = await call<Trade>('trade.ltp', { body: { id: t.value.id, currentMarketPrice: ltp.value.trim() }, message: 'LTP updated' })
    trade.value = { ...t.value, ...updated, executions: t.value.executions, chargesBreakdown: t.value.chargesBreakdown }
  } catch { /* toast */ } finally { ltpSaving.value = false }
}

/* delete trade */
async function deleteTrade() {
  if (!(await ui.confirm({ title: 'Delete this trade?', message: `${t.value.symbol} and its journal will be moved to trash (soft delete) and excluded from analytics.`, confirmText: 'Delete trade', danger: true }))) return
  try { await call('trade.delete', { body: { id: t.value.id }, delete: true }); navigateTo('/trades') } catch { /* toast */ }
}

/* tabs */
const tab = ref<'journal' | 'attachments' | 'notes'>((['journal', 'attachments', 'notes'] as const).find(x => x === route.query.tab) ?? 'journal')
watch(tab, v => navigateTo({ query: { ...route.query, tab: v } }, { replace: true }))
const attachmentCount = ref<number | null>(null)
const chartCount = ref(0)
</script>

<template>
  <div>
    <NuxtLink to="/trades" class="mb-4 inline-flex items-center gap-1 text-xs text-muted hover:text-ink"><UiIcon name="chevronLeft" :size="14" /> All trades</NuxtLink>

    <div v-if="status === 'pending' && !trade" class="space-y-4">
      <div class="card h-28 animate-pulse" /><div class="grid gap-4 md:grid-cols-4"><div v-for="i in 4" :key="i" class="card h-24 animate-pulse" /></div><div class="card h-64 animate-pulse" />
    </div>
    <div v-else-if="error || !trade" class="card">
      <UiEmptyState tone="error" :title="(error as any)?.statusCode === 404 ? 'Trade not found' : 'Couldn\'t load this trade'" :description="apiErrorMessage(error)">
        <div class="flex gap-2"><button class="btn-outline" @click="refresh()">Retry</button><NuxtLink to="/trades" class="btn-ghost">Back to trades</NuxtLink></div>
      </UiEmptyState>
    </div>

    <div v-else class="space-y-5">
      <!-- Header -->
      <div class="card flex flex-wrap items-start justify-between gap-4 p-5">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="font-mono text-xl font-semibold tracking-tight">{{ t.symbol }}</h2>
            <TradeStatusBadge :direction="t.direction" />
            <TradeStatusBadge :status="t.status" />
          </div>
          <p class="mt-1 text-[13px] text-muted">
            NIFTY {{ t.optionType ?? '' }} option · Expiry {{ expiryLabel(t.expiry) }}<template v-if="t.daysToExpiry !== null"> ({{ t.daysToExpiry }} DTE at entry)</template> · Strike {{ t.strike ?? '—' }}<template v-if="t.lotSize"> · lot {{ qty(t.lotSize) }}</template>
          </p>
          <p class="mt-1 text-xs text-muted">
            <template v-if="t.accountName">{{ t.accountName }} · </template>
            <template v-if="t.strategyName">{{ t.strategyName }}<template v-if="t.setupName"> / {{ t.setupName }}</template> · </template>
            Opened {{ dateTime(t.openedAt) }}<template v-if="t.closedAt"> · Closed {{ dateTime(t.closedAt) }}</template>
          </p>
          <div v-if="t.moneyness || t.emaAlignment || t.confluenceCount || t.setupGrade" class="mt-2 flex flex-wrap gap-1.5" aria-label="Setup badges">
            <span v-if="t.setupGrade" class="rounded-md bg-brand/15 px-2 py-0.5 text-xs font-semibold text-ink">Grade {{ t.setupGrade }}</span>
            <span v-if="t.moneyness" class="num rounded-md bg-raised px-2 py-0.5 text-xs">{{ t.moneyness }} ({{ Number(t.moneynessPoints) >= 0 ? '+' : '' }}{{ num(t.moneynessPoints, 0) }} pts)</span>
            <span v-if="t.emaAlignment" class="rounded-md px-2 py-0.5 text-xs" :class="t.emaAlignment === 'WITH_TREND' ? 'bg-gain/10 text-gain' : t.emaAlignment === 'COUNTER_TREND' ? 'bg-loss/10 text-loss' : 'bg-raised'">{{ EMA_ALIGNMENT_LABEL[t.emaAlignment] }}</span>
            <span v-if="t.confluenceCount" class="rounded-md bg-raised px-2 py-0.5 text-xs">{{ t.confluenceCount }} confluence{{ t.confluenceCount === 1 ? '' : 's' }}</span>
          </div>
          <div v-if="t.tags?.length" class="mt-2 flex flex-wrap gap-1.5"><span v-for="g in t.tags" :key="g" class="rounded-md bg-raised px-2 py-0.5 text-xs text-muted">#{{ g }}</span></div>
        </div>
        <div class="flex gap-2">
          <NuxtLink :to="`/trades/${t.id}/edit`" class="btn-outline">Edit</NuxtLink>
          <button class="btn-ghost text-loss" @click="deleteTrade">Delete</button>
        </div>
      </div>

      <!-- KPIs -->
      <div class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div class="card col-span-2 p-4 md:col-span-1 xl:col-span-2">
          <div class="label">{{ isOpen ? 'Realized net P&L' : 'Net P&L' }}</div>
          <div class="num mt-1 text-[28px] font-semibold tracking-tight" :class="pnlClass(t.netPnl)">{{ money(t.netPnl, { sign: true }) }}</div>
          <div class="num mt-1 text-xs text-muted">Gross <UiPnl :value="t.grossPnl" /> · Charges {{ money(t.charges) }}</div>
        </div>
        <UiStatTile label="R-multiple" :value="t.rMultiple !== null ? `${num(t.rMultiple, 2)}R` : '—'" tone="pnl" :raw="t.rMultiple" :hint="t.plannedRisk ? `Risked ${money(t.plannedRisk)}` : 'No planned risk'" />
        <div class="card min-w-0 p-4">
          <div class="label">Avg entry → exit</div>
          <div class="num mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[17px] font-semibold leading-snug tracking-tight" :title="`${num(t.avgEntryPrice, 4)} → ${t.avgExitPrice !== null ? num(t.avgExitPrice, 4) : '—'}`">
            <span class="whitespace-nowrap">{{ num(t.avgEntryPrice, 2) }}</span><span class="text-muted" aria-label="to">→</span><span class="whitespace-nowrap">{{ t.avgExitPrice !== null ? num(t.avgExitPrice, 2) : '—' }}</span>
          </div>
          <div class="num mt-1 text-xs text-muted">Qty {{ qty(t.totalEntryQty) }} in · {{ qty(t.totalExitQty) }} out</div>
        </div>
        <UiStatTile label="Open qty" :value="qty(t.openQty)" :hint="isOpen ? (livePos?.ltp != null ? `Live ${num(livePos.ltp, 2)}${livePos.pct !== null ? ` (${livePos.pct >= 0 ? '+' : ''}${livePos.pct}%)` : ''}` : t.currentMarketPrice ? `LTP ${num(t.currentMarketPrice, 2)}` : 'No LTP set') : 'Position closed'" />
        <UiStatTile :label="isOpen && livePos?.ltp != null ? 'Live P&L' : 'Unrealized'" :value="openPnl !== null ? money(openPnl, { sign: true }) : '—'" tone="pnl" :raw="openPnl" :hint="isOpen ? `Total ${money(totalPnl, { sign: true })}${livePos?.atStop != null ? ` · at SL ${money(livePos.atStop, { sign: true })}` : ''}${livePos?.atTarget != null ? ` · at target ${money(livePos.atTarget, { sign: true })}` : ''}` : 'Closed: realized only'" />
      </div>

      <!-- LTP + plan -->
      <div class="grid gap-5 lg:grid-cols-3">
        <div v-if="isOpen" class="card p-5">
          <div class="label">Current market price (LTP)</div>
          <p class="mt-1 text-xs text-muted">Updated manually for now. Unrealized P&L uses this value.</p>
          <form class="mt-3 flex gap-2" @submit.prevent="saveLtp">
            <input v-model="ltp" inputmode="decimal" class="field num" placeholder="0.00" aria-label="LTP">
            <button class="btn-primary shrink-0" :disabled="ltpSaving">{{ ltpSaving ? 'Saving…' : 'Update' }}</button>
          </form>
        </div>
        <div class="card p-5" :class="isOpen ? 'lg:col-span-2' : 'lg:col-span-3'">
          <div class="label mb-3">Plan vs actual</div>
          <dl class="num grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
            <div><dt class="text-xs text-muted">Stop loss</dt><dd class="mt-0.5">{{ t.stopLoss ? num(t.stopLoss, 2) : '—' }}</dd></div>
            <div><dt class="text-xs text-muted">Target</dt><dd class="mt-0.5">{{ t.target ? num(t.target, 2) : '—' }}</dd></div>
            <div><dt class="text-xs text-muted">Planned risk</dt><dd class="mt-0.5">{{ money(t.plannedRisk) }}</dd></div>
            <div><dt class="text-xs text-muted">Planned reward</dt><dd class="mt-0.5">{{ money(t.plannedReward) }}</dd></div>
            <div><dt class="text-xs text-muted">Planned R:R</dt><dd class="mt-0.5">{{ plannedRR !== null ? `1 : ${plannedRR.toFixed(2)}` : '—' }}</dd></div>
            <div><dt class="text-xs text-muted">Actual</dt><dd class="mt-0.5" :class="pnlClass(t.rMultiple)">{{ t.rMultiple !== null ? `${num(t.rMultiple, 2)}R` : '—' }}</dd></div>
          </dl>
        </div>
      </div>

      <!-- Chart context -->
      <div v-if="hasContext" class="card p-5">
        <div class="label mb-3">Chart context &amp; setup</div>
        <dl class="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
          <div><dt class="text-xs text-muted">Spot entry → exit</dt><dd class="num mt-0.5">{{ t.spotAtEntry ? num(t.spotAtEntry, 2) : '—' }} → {{ t.spotAtExit ? num(t.spotAtExit, 2) : '—' }}</dd></div>
          <div><dt class="text-xs text-muted">Spot points captured</dt><dd class="num mt-0.5" :class="pnlClass(t.spotPoints)">{{ t.spotPoints !== null ? `${Number(t.spotPoints) >= 0 ? '+' : ''}${num(t.spotPoints, 2)}` : '—' }}</dd></div>
          <div><dt class="text-xs text-muted">Entry trigger</dt><dd class="mt-0.5">{{ ENTRY_TRIGGERS.find(x => x.v === t.entryTrigger)?.l ?? '—' }}</dd></div>
          <div><dt class="text-xs text-muted">Timeframe · open</dt><dd class="mt-0.5">{{ t.chartTimeframe ?? '—' }} · {{ MARKET_OPEN_TYPES.find(x => x.v === t.marketOpenType)?.l ?? '—' }}</dd></div>
          <div><dt class="text-xs text-muted">Pre-marked level</dt><dd class="mt-0.5" :class="t.atPreMarkedLevel === false ? 'text-warn' : ''">{{ t.atPreMarkedLevel === true ? 'Waited for it' : t.atPreMarkedLevel === false ? 'Chased' : '—' }}</dd></div>
          <div><dt class="text-xs text-muted">MFE / MAE</dt><dd class="num mt-0.5">{{ t.mfePoints !== null ? `+${num(t.mfePoints, 2)}` : '—' }} / {{ t.maePoints !== null ? `−${num(t.maePoints, 2)}` : '—' }}<span v-if="t.captureEfficiency !== null" class="text-xs text-muted"> · captured {{ num(t.captureEfficiency, 0) }}%</span></dd></div>
        </dl>
        <div v-if="t.confluences.length" class="mt-3 flex flex-wrap gap-1.5">
          <span v-for="c in t.confluences" :key="c" class="rounded-full border border-line px-2.5 py-0.5 text-xs">{{ confluenceLabel(c) }}</span>
        </div>
      </div>

      <!-- Chart at entry / exit (own columns) -->
      <TradeMarketContext :key="`mkt-${t.id}`" :trade="t" :image-count="chartCount" @images="imgKey++" />
      <TradeChartImages :key="`img-${t.id}-${imgKey}`" :trade-id="t.id" @count="chartCount = $event" />

      <!-- AI review -->
      <AiTradeReview :key="`ai-${t.id}`" :trade-id="t.id" :screenshots="Math.min(3, chartCount + (attachmentCount ?? 0))" />

      <!-- Executions + charges -->
      <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div class="card overflow-hidden">
          <div class="flex items-center justify-between border-b border-line px-5 py-3">
            <div><h3 class="font-semibold">Executions</h3><p class="text-xs text-muted">Weighted-average cost basis · IST</p></div>
            <div class="flex gap-2">
              <button class="btn-outline py-1.5 text-xs" @click="openExec('ENTRY')"><UiIcon name="plus" :size="14" /> Entry</button>
              <button class="btn-outline py-1.5 text-xs" :disabled="!toNum(t.openQty)" :title="toNum(t.openQty) ? '' : 'Nothing open to exit'" @click="openExec('EXIT')"><UiIcon name="plus" :size="14" /> Exit</button>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-[13px]">
              <thead><tr class="label border-b border-line bg-raised/50 text-left">
                <th class="px-5 py-2 font-medium">Side</th><th class="px-3 py-2 font-medium">Time</th>
                <th class="px-3 py-2 text-right font-medium">Price</th><th class="px-3 py-2 text-right font-medium">Qty</th>
                <th class="px-3 py-2 text-right font-medium">Value</th><th class="px-3 py-2 text-right font-medium">Fees</th>
                <th class="px-3 py-2 font-medium">Note</th><th class="w-20 px-3 py-2" />
              </tr></thead>
              <tbody>
                <tr v-for="e in execs" :key="e.id" class="group border-b border-line/60 last:border-0">
                  <td class="px-5 py-2.5"><span class="text-xs font-semibold" :class="e.side === 'ENTRY' ? 'text-gain' : 'text-loss'">{{ e.side === 'ENTRY' ? 'ENTRY' : 'EXIT' }}</span></td>
                  <td class="num whitespace-nowrap px-3 py-2.5 text-muted">{{ dateTime(e.executedAt) }}</td>
                  <td class="num px-3 py-2.5 text-right">{{ num(e.price, 4) }}</td>
                  <td class="num px-3 py-2.5 text-right">{{ qty(e.quantity) }}<span v-if="e.lots" class="text-muted"> ({{ qty(e.lots) }}L)</span></td>
                  <td class="num px-3 py-2.5 text-right text-muted">{{ money(toNum(e.price) * toNum(e.quantity)) }}</td>
                  <td class="num px-3 py-2.5 text-right text-muted">{{ toNum(e.fees) ? money(e.fees) : '—' }}</td>
                  <td class="max-w-[200px] truncate px-3 py-2.5 text-muted" :title="e.note ?? ''">{{ e.note ?? '' }}</td>
                  <td class="whitespace-nowrap px-3 py-2.5 text-right">
                    <button class="btn-ghost px-1.5 py-1 text-xs" @click="openExec(e.side, e)">Edit</button>
                    <button class="btn-ghost px-1.5 py-1 text-muted hover:text-loss" :disabled="execs.length === 1" :title="execs.length === 1 ? 'A trade needs at least one execution' : 'Delete'" aria-label="Delete execution" @click="deleteExec(e)"><UiIcon name="trash" :size="13" /></button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="card p-5">
          <div class="mb-3 flex items-center justify-between"><h3 class="font-semibold">Charges</h3><NuxtLink :to="`/trades/${t.id}/edit`" class="text-xs text-brand hover:underline">Edit</NuxtLink></div>
          <dl class="num space-y-2 text-[13px]">
            <div v-for="c in t.chargesBreakdown" :key="c.id" class="flex justify-between"><dt class="text-muted">{{ chargeLabel(c.kind) }}</dt><dd>{{ money(c.amount) }}</dd></div>
            <div v-if="execFees" class="flex justify-between"><dt class="text-muted">Per-fill fees</dt><dd>{{ money(execFees) }}</dd></div>
            <p v-if="!t.chargesBreakdown.length && !execFees" class="text-xs text-muted">No charges recorded.</p>
            <div class="flex justify-between border-t border-line pt-2 font-medium"><dt>Total</dt><dd>{{ money(t.charges) }}</dd></div>
          </dl>
        </div>
      </div>

      <!-- Tabs -->
      <div class="card overflow-hidden">
        <div class="flex gap-1 border-b border-line px-3" role="tablist">
          <button v-for="x in ([['journal', 'Journal & psychology'], ['attachments', `Screenshots${attachmentCount !== null ? ` (${attachmentCount})` : ''}`], ['notes', 'Notes']] as const)" :key="x[0]"
                  role="tab" :aria-selected="tab === x[0]" class="relative px-3 py-3 text-[13px] font-medium transition" :class="tab === x[0] ? 'text-ink' : 'text-muted hover:text-ink'" @click="tab = x[0]">
            {{ x[1] }}<span v-if="tab === x[0]" class="absolute inset-x-3 -bottom-px h-0.5 rounded bg-brand" />
          </button>
        </div>
        <TradeJournalPanel v-if="tab === 'journal'" :key="`j-${t.id}`" :trade="t" />
        <TradeAttachments v-show="tab === 'attachments'" :key="`a-${t.id}`" :trade-id="t.id" @count="attachmentCount = $event" />
        <div v-if="tab === 'notes'" class="p-5 text-[13px]">
          <p v-if="t.notes" class="whitespace-pre-wrap">{{ t.notes }}</p>
          <p v-else class="text-muted">No trade notes. <NuxtLink :to="`/trades/${t.id}/edit`" class="text-brand hover:underline">Add some</NuxtLink>, or use the journal tab for the full review.</p>
        </div>
      </div>

      <TradeExecutionModal v-model="execOpen" :trade="t" :execution="execEditing" :side="execSide" @updated="applyDetail" />
    </div>
  </div>
</template>
