<script setup lang="ts">
import type { Setup, Strategy } from '~/types/planning'
import type { Column } from '~/components/ui/DataTable.vue'
import { toNum } from '~/utils/finance'

definePageMeta({ title: 'Strategies' })
useHead({ title: 'Strategies · Ledger' })

const { call } = useApi()
const ui = useUiStore()

const showInactive = ref(false)
const { data: strategies, pending, error, refresh } = await useAsyncData('strategies', () =>
  call<Strategy[]>('strategy.list', { query: { includeInactive: showInactive.value ? 'true' : 'false' }, hideSnackbar: true }),
{ default: () => [] as Strategy[], watch: [showInactive] })

const { data: setups, refresh: refreshSetups } = await useAsyncData('setups', () =>
  call<Setup[]>('setup.list', { query: { includeInactive: 'true' }, hideSnackbar: true }).catch(() => [] as Setup[]),
{ default: () => [] as Setup[] })

const errMsg = computed(() => (error.value ? apiErrorMessage(error.value) : null))

// Most/least profitable among strategies with at least one closed trade.
const ranked = computed(() => [...strategies.value].filter(s => s.stats.trades > 0).sort((a, b) => toNum(b.stats.netPnl) - toNum(a.stats.netPnl)))
const best = computed(() => ranked.value[0] ?? null)
const worst = computed(() => (ranked.value.length > 1 ? ranked.value[ranked.value.length - 1]! : null))

// Client-side sort of a bounded list (strategies are few and the API returns all of them).
const sortKey = ref('netPnl')
const sortOrder = ref<'asc' | 'desc'>('desc')
const statVal = (s: Strategy, k: string): number | string => {
  if (k === 'name') return s.name.toLowerCase()
  if (k === 'trades') return s.stats.trades
  const v = (s.stats as any)[k]
  return v === null || v === undefined ? (k === 'profitFactor' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY) : toNum(v)
}
const rows = computed(() => [...strategies.value].sort((a, b) => {
  const x = statVal(a, sortKey.value), y = statVal(b, sortKey.value)
  const c = x < y ? -1 : x > y ? 1 : 0
  return sortOrder.value === 'asc' ? c : -c
}))

const columns: Column[] = [
  { key: 'name', label: 'Strategy', sortable: true },
  { key: 'trades', label: 'Trades', sortable: true, align: 'right' },
  { key: 'winRate', label: 'Win rate', sortable: true, align: 'right' },
  { key: 'netPnl', label: 'Net P&L', sortable: true, align: 'right' },
  { key: 'avgWin', label: 'Avg win', sortable: true, align: 'right' },
  { key: 'avgLoss', label: 'Avg loss', sortable: true, align: 'right' },
  { key: 'profitFactor', label: 'Profit factor', sortable: true, align: 'right' },
  { key: 'expectancy', label: 'Expectancy', sortable: true, align: 'right' },
  { key: 'actions', label: '', align: 'right' },
]

const formOpen = ref(false)
const editing = ref<Strategy | null>(null)
function openNew() { editing.value = null; formOpen.value = true }
function openEdit(s: Strategy) { editing.value = s; formOpen.value = true }

const selectedId = ref<string | null>(null)
const selected = computed(() => strategies.value.find(s => s.id === selectedId.value) ?? null)
const selectedSetups = computed(() => setups.value.filter(s => s.strategyId === selectedId.value))
function select(s: Strategy) { selectedId.value = selectedId.value === s.id ? null : s.id }

async function onSaved(s: Strategy) {
  await refresh()
  selectedId.value = s.id
}

async function remove(s: Strategy) {
  const ok = await ui.confirm({
    title: `Delete "${s.name}"?`,
    message: s.stats.trades
      ? `${s.stats.trades} trade(s) reference this strategy. They keep their history, but the strategy is hidden from pickers. It can be recovered from the database.`
      : 'The strategy will be hidden. It can be recovered from the database.',
    confirmText: 'Delete', danger: true,
  })
  if (!ok) return
  await call('strategy.delete', { body: { id: s.id }, delete: true })
  if (selectedId.value === s.id) selectedId.value = null
  await refresh()
}

const pf = (v: string | null, trades: number) => (trades === 0 ? '—' : v === null ? '∞' : toNum(v).toFixed(2))
const rules = (s: Strategy) => [
  { label: 'Entry', v: s.entryRules }, { label: 'Exit', v: s.exitRules }, { label: 'Stop loss', v: s.stopLossRules },
  { label: 'Target', v: s.targetRules }, { label: 'Market conditions', v: s.marketConditions },
]
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="max-w-xl text-[13px] text-muted">Define your playbook and see which strategies actually make money. Stats use closed trades only.</p>
      <div class="flex items-center gap-2">
        <label class="flex items-center gap-2 text-xs text-muted"><input v-model="showInactive" type="checkbox" class="accent-[rgb(var(--brand))]"> Show inactive</label>
        <button class="btn-primary" @click="openNew"><UiIcon name="plus" :size="16" /> New strategy</button>
      </div>
    </div>

    <StrategyScannerPlaybook :strategies="strategies" @created="refresh(); refreshSetups()" />

    <div v-if="ranked.length" class="grid gap-4 md:grid-cols-2">
      <div v-if="best" class="card relative overflow-hidden p-4">
        <div class="absolute inset-y-0 left-0 w-1 bg-gain" />
        <div class="label">Most profitable</div>
        <div class="mt-1.5 flex items-baseline justify-between gap-3">
          <button class="truncate text-lg font-semibold hover:text-brand" @click="select(best)">{{ best.name }}</button>
          <UiPnl :value="best.stats.netPnl" class="text-lg" />
        </div>
        <div class="num mt-1 text-xs text-muted">{{ best.stats.trades }} trades · {{ pct(best.stats.winRate) }} win · PF {{ pf(best.stats.profitFactor, best.stats.trades) }} · Exp {{ money(best.stats.expectancy, { sign: true }) }}</div>
      </div>
      <div v-if="worst" class="card relative overflow-hidden p-4">
        <div class="absolute inset-y-0 left-0 w-1 bg-loss" />
        <div class="label">Least profitable</div>
        <div class="mt-1.5 flex items-baseline justify-between gap-3">
          <button class="truncate text-lg font-semibold hover:text-brand" @click="select(worst)">{{ worst.name }}</button>
          <UiPnl :value="worst.stats.netPnl" class="text-lg" />
        </div>
        <div class="num mt-1 text-xs text-muted">{{ worst.stats.trades }} trades · {{ pct(worst.stats.winRate) }} win · PF {{ pf(worst.stats.profitFactor, worst.stats.trades) }} · Exp {{ money(worst.stats.expectancy, { sign: true }) }}</div>
      </div>
    </div>

    <UiDataTable
      :columns="columns" :rows="rows" :total="rows.length" :page="1" :size="Math.max(rows.length, 1)"
      :sort="sortKey" :order="sortOrder" :loading="pending" :error="errMsg" clickable
      empty-title="No strategies yet" empty-description="Create your first strategy to start tagging trades and comparing performance."
      @sort="(k, o) => { sortKey = k; sortOrder = o }" @row-click="select" @retry="refresh()"
    >
      <template #empty><button class="btn-primary" @click="openNew"><UiIcon name="plus" :size="16" /> New strategy</button></template>
      <template #cell-name="{ row }">
        <div class="flex items-center gap-2">
          <span class="h-1.5 w-1.5 rounded-full" :class="row.isActive ? 'bg-gain' : 'bg-muted'" />
          <span class="font-medium" :class="selectedId === row.id ? 'text-brand' : ''">{{ row.name }}</span>
          <span v-if="!row.isActive" class="rounded bg-raised px-1.5 py-0.5 text-[10px] uppercase text-muted">Inactive</span>
        </div>
      </template>
      <template #cell-trades="{ row }"><span class="num">{{ row.stats.trades }}</span></template>
      <template #cell-winRate="{ row }"><span class="num">{{ pct(row.stats.winRate) }}</span></template>
      <template #cell-netPnl="{ row }"><UiPnl :value="row.stats.netPnl" /></template>
      <template #cell-avgWin="{ row }"><span class="num text-gain">{{ money(row.stats.avgWin) }}</span></template>
      <template #cell-avgLoss="{ row }"><span class="num text-loss">{{ row.stats.avgLoss === null ? '—' : money(row.stats.avgLoss) }}</span></template>
      <template #cell-profitFactor="{ row }"><span class="num">{{ pf(row.stats.profitFactor, row.stats.trades) }}</span></template>
      <template #cell-expectancy="{ row }"><UiPnl :value="row.stats.expectancy" /></template>
      <template #cell-actions="{ row }">
        <div class="flex justify-end gap-1" @click.stop>
          <button class="btn-ghost px-2 py-1 text-xs" @click="openEdit(row)">Edit</button>
          <button class="btn-ghost px-2 py-1 text-xs text-loss" @click="remove(row)">Delete</button>
        </div>
      </template>
    </UiDataTable>

    <div v-if="selected" class="card grid gap-6 p-5 lg:grid-cols-[1fr_360px]">
      <div>
        <div class="flex items-start justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold">{{ selected.name }}</h2>
            <p v-if="selected.description" class="mt-1 text-[13px] text-muted">{{ selected.description }}</p>
          </div>
          <button class="btn-outline px-2.5 py-1.5 text-xs" @click="openEdit(selected)">Edit rules</button>
        </div>
        <dl class="mt-4 grid gap-3 sm:grid-cols-2">
          <div v-for="r in rules(selected)" :key="r.label" class="rounded-lg border border-line bg-raised/40 p-3">
            <dt class="label">{{ r.label }}</dt>
            <dd class="mt-1 whitespace-pre-line text-[13px]" :class="r.v ? '' : 'italic text-muted'">{{ r.v || 'Not defined' }}</dd>
          </div>
        </dl>
      </div>
      <StrategySetupManager :strategy-id="selected.id" :setups="selectedSetups" @changed="refreshSetups()" />
    </div>

    <StrategyForm v-model="formOpen" :strategy="editing" @saved="onSaved" />
  </div>
</template>
