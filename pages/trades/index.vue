<script setup lang="ts">
import type { Column } from '~/components/ui/DataTable.vue'
import type { Direction, OptionType, Paged, StrategyRef, Trade, TradeStatus } from '~/types/domain'
import { expiryLabel } from '~/utils/nifty'
import { CONFLUENCES, ENTRY_TRIGGERS, MARKET_OPEN_TYPES, SETUP_GRADES, confluenceLabel } from '~/shared/records'
const GRADE_TONE: Record<string, string> = { 'A+': 'bg-gain/15 text-gain', A: 'bg-gain/10 text-gain', B: 'bg-warn/10 text-warn', C: 'bg-loss/10 text-loss' }

definePageMeta({ title: 'Trades' })
useHead({ title: 'Trades · Ledger' })

const route = useRoute()
const router = useRouter()
const { call } = useApi()
const ui = useUiStore()

/* filters ↔ URL, so views are linkable and survive reloads */
const qs = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : '')
const f = reactive({
  status: qs('status') as TradeStatus | '',
  direction: qs('direction') as Direction | '',
  optionType: qs('optionType') as OptionType | '',
  expiry: qs('expiry'),
  strike: qs('strike'),
  setupGrade: qs('setupGrade'),
  marketOpenType: qs('marketOpenType'),
  entryTrigger: qs('entryTrigger'),
  confluence: qs('confluence'),
  emaAlignment: qs('emaAlignment'),
  moneyness: qs('moneyness'),
  strategyId: qs('strategyId'),
  outcome: qs('outcome') as '' | 'WIN' | 'LOSS' | 'BREAKEVEN',
  from: qs('from'),
  to: qs('to'),
  page: Number(qs('page')) || 1,
  sort: qs('sort') || 'openedAt',
  order: (qs('order') === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc',
})
const SIZE = 25
const strikeInput = ref(f.strike)
const applyStrike = useDebounceFn(() => { f.strike = strikeInput.value.trim(); f.page = 1 }, 300)
watch(strikeInput, applyStrike)

const query = computed(() => {
  const q: Record<string, string | number> = { page: f.page, size: SIZE, sort: f.sort, order: f.order }
  for (const k of ['status', 'direction', 'optionType', 'expiry', 'strike', 'setupGrade', 'marketOpenType', 'entryTrigger', 'confluence', 'emaAlignment', 'moneyness', 'strategyId', 'outcome', 'from', 'to'] as const) if (f[k]) q[k] = f[k]
  return q
})
watch(query, (q) => {
  const { size, ...rest } = q
  router.replace({ query: Object.fromEntries(Object.entries(rest).filter(([k, v]) => !(k === 'page' && v === 1) && !(k === 'sort' && v === 'openedAt') && !(k === 'order' && v === 'desc')).map(([k, v]) => [k, String(v)])) })
})

const { data, status, error, refresh } = await useAsyncData('trade-list',
  () => call<Paged<Trade>>('trade.list', { query: query.value, hideSnackbar: true }),
  { watch: [query], default: () => ({ items: [], page: 1, size: SIZE, total: 0 }) as Paged<Trade> })

const { data: strategies } = await useAsyncData('tl-strategies',
  () => call<Paged<StrategyRef> | StrategyRef[]>('strategy.list', { query: { size: 100 }, hideSnackbar: true }).then(r => (Array.isArray(r) ? r : r.items)).catch(() => []),
  { default: () => [] as StrategyRef[] })

/** Below 1400px the strategy moves under the symbol so the table fits without sideways scrolling. */
const wide = useMediaQuery('(min-width: 1400px)')
const allColumns: Column[] = [
  { key: 'openedAt', label: 'Opened', sortable: true },
  { key: 'expiry', label: 'Expiry', sortable: true },
  { key: 'strike', label: 'Strike · Type', sortable: true },
  { key: 'status', label: 'Position · Status', sortable: true },
  { key: 'strategyName', label: 'Strategy' },
  { key: 'setupGrade', label: 'Setup' },
  { key: 'totalEntryQty', label: 'Qty', align: 'right' },
  { key: 'avgEntryPrice', label: 'Entry → Exit', align: 'right' },
  { key: 'netPnl', label: 'Net P&L', align: 'right', sortable: true },
  { key: 'rMultiple', label: 'R', align: 'right', sortable: true },
  { key: 'actions', label: '', align: 'right' },
]
const columns = computed(() => (wide.value ? allColumns : allColumns.filter(c => c.key !== 'strategyName')))

const filtersOpen = ref(false) // mobile only; filters are always shown from sm up
const activeFilterCount = computed(() => (['status', 'direction', 'optionType', 'expiry', 'setupGrade', 'marketOpenType', 'entryTrigger', 'confluence', 'emaAlignment', 'moneyness', 'strategyId', 'outcome', 'from', 'to'] as const).filter(k => f[k]).length)
const hasFilters = computed(() => !!(f.status || f.direction || f.optionType || f.expiry || f.strike || f.setupGrade || f.marketOpenType || f.entryTrigger || f.confluence || f.emaAlignment || f.moneyness || f.strategyId || f.outcome || f.from || f.to))
function resetFilters() {
  Object.assign(f, { status: '', direction: '', optionType: '', expiry: '', strike: '', setupGrade: '', marketOpenType: '', entryTrigger: '', confluence: '', emaAlignment: '', moneyness: '', strategyId: '', outcome: '', from: '', to: '', page: 1 })
  strikeInput.value = ''
}
function setFilter<K extends keyof typeof f>(k: K, v: (typeof f)[K]) { f[k] = v; f.page = 1 }
function onSort(key: string, order: 'asc' | 'desc') { f.sort = key; f.order = order; f.page = 1 }

async function remove(t: Trade) {
  if (!(await ui.confirm({ title: 'Delete trade?', message: `${t.symbol} (${dateTime(t.openedAt)}) will be moved to trash and excluded from analytics.`, confirmText: 'Delete', danger: true }))) return
  try {
    await call('trade.delete', { body: { id: t.id }, delete: true })
    if (data.value.items.length === 1 && f.page > 1) f.page--
    else refresh()
  } catch { /* toast */ }
}

/* page summary: visible rows only, labelled as such */
const istTime = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const pageNet = computed(() => data.value.items.reduce((s, t) => s + Number(t.netPnl || 0), 0))

// live premium for open trades (shared with the floating Live P&L card)
const live = useLivePnl()
const liveOpen = (t: Trade) => live.byId.value.get(t.id)?.open ?? (t.unrealizedPnl === null ? null : toNum(t.unrealizedPnl))
</script>

<template>
  <div class="space-y-4">
    <!-- Toolbar -->
    <div class="card flex flex-wrap items-end gap-3 p-3">
      <label class="block w-full sm:w-32">
        <span class="label block">Strike</span>
        <div class="relative mt-1">
          <UiIcon name="search" :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input v-model="strikeInput" inputmode="numeric" class="field num py-1.5 pl-8" placeholder="24500">
        </div>
      </label>
      <button type="button" class="btn-outline sm:hidden" :aria-expanded="filtersOpen" aria-controls="trade-filters" @click="filtersOpen = !filtersOpen">
        Filters<span v-if="activeFilterCount" class="num rounded-full bg-brand/15 px-1.5 text-xs text-brand">{{ activeFilterCount }}</span>
        <UiIcon name="chevronDown" :size="14" :class="filtersOpen ? 'rotate-180' : ''" class="transition-transform" />
      </button>
      <div id="trade-filters" class="w-full flex-wrap items-end gap-3 sm:flex sm:w-auto" :class="filtersOpen ? 'flex' : 'hidden'">
      <label class="block">
        <span class="label block">Status</span>
        <select :value="f.status" class="field mt-1 w-32 py-1.5" @change="setFilter('status', ($event.target as HTMLSelectElement).value as any)">
          <option value="">All</option><option value="OPEN">Open</option><option value="CLOSED">Closed</option><option value="CANCELLED">Cancelled</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Position</span>
        <select :value="f.direction" class="field mt-1 w-28 py-1.5" @change="setFilter('direction', ($event.target as HTMLSelectElement).value as any)">
          <option value="">Both</option><option value="BUY">BUY</option><option value="SELL">SELL</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">CE / PE</span>
        <select :value="f.optionType" class="field mt-1 w-24 py-1.5" @change="setFilter('optionType', ($event.target as HTMLSelectElement).value as any)">
          <option value="">Both</option><option value="CE">CE</option><option value="PE">PE</option>
        </select>
      </label>
      <label class="block"><span class="label block">Expiry</span><input :value="f.expiry" type="date" class="field num mt-1 py-1.5" @change="setFilter('expiry', ($event.target as HTMLInputElement).value)"></label>
      <label class="block">
        <span class="label block">Outcome</span>
        <select :value="f.outcome" class="field mt-1 w-32 py-1.5" @change="setFilter('outcome', ($event.target as HTMLSelectElement).value as any)">
          <option value="">Any</option><option value="WIN">Winners</option><option value="LOSS">Losers</option><option value="BREAKEVEN">Breakeven</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Strategy</span>
        <select :value="f.strategyId" class="field mt-1 w-40 py-1.5" @change="setFilter('strategyId', ($event.target as HTMLSelectElement).value)">
          <option value="">All strategies</option><option v-for="s in strategies" :key="s.id" :value="s.id">{{ s.name }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Grade</span>
        <select :value="f.setupGrade" class="field mt-1 w-24 py-1.5" @change="setFilter('setupGrade', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option v-for="g in SETUP_GRADES" :key="g" :value="g">{{ g }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Market open</span>
        <select :value="f.marketOpenType" class="field mt-1 w-28 py-1.5" @change="setFilter('marketOpenType', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option v-for="o in MARKET_OPEN_TYPES" :key="o.v" :value="o.v">{{ o.l }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Entry</span>
        <select :value="f.entryTrigger" class="field mt-1 w-36 py-1.5" @change="setFilter('entryTrigger', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option v-for="o in ENTRY_TRIGGERS" :key="o.v" :value="o.v">{{ o.l }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Confluence</span>
        <select :value="f.confluence" class="field mt-1 w-40 py-1.5" @change="setFilter('confluence', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option v-for="c in CONFLUENCES" :key="c.v" :value="c.v">{{ c.l }}</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">200 EMA</span>
        <select :value="f.emaAlignment" class="field mt-1 w-36 py-1.5" @change="setFilter('emaAlignment', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option value="WITH_TREND">With trend</option><option value="COUNTER_TREND">Counter trend</option><option value="AT_EMA">At EMA</option>
        </select>
      </label>
      <label class="block">
        <span class="label block">Moneyness</span>
        <select :value="f.moneyness" class="field mt-1 w-28 py-1.5" @change="setFilter('moneyness', ($event.target as HTMLSelectElement).value)">
          <option value="">Any</option><option value="ITM">ITM</option><option value="ATM">ATM</option><option value="OTM">OTM</option>
        </select>
      </label>
      <label class="block"><span class="label block">From</span><input :value="f.from" type="date" class="field num mt-1 py-1.5" @change="setFilter('from', ($event.target as HTMLInputElement).value)"></label>
      <label class="block"><span class="label block">To</span><input :value="f.to" type="date" class="field num mt-1 py-1.5" @change="setFilter('to', ($event.target as HTMLInputElement).value)"></label>
      <button v-if="hasFilters" class="btn-ghost py-1.5 text-xs" @click="resetFilters">Clear</button>
      </div>
      <NuxtLink to="/trades/new" class="btn-primary ml-auto"><UiIcon name="plus" :size="16" /> Add trade</NuxtLink>
    </div>

    <div v-if="data.items.length" class="num flex items-center justify-between px-1 text-xs text-muted">
      <span>{{ data.total }} trade{{ data.total === 1 ? '' : 's' }}{{ hasFilters ? ' match' : '' }}</span>
      <span>This page: <UiPnl :value="pageNet" /></span>
    </div>

    <!-- Below 1280px: stacked cards (no sideways scrolling). 1280px and up: full table. -->
    <div class="space-y-2 xl:hidden">
      <template v-if="status === 'pending' && !data.items.length">
        <div v-for="i in 5" :key="i" class="card h-[88px] animate-pulse bg-raised/40" />
      </template>
      <UiEmptyState v-else-if="error" tone="error" title="Couldn't load trades" :description="apiErrorMessage(error)" class="card">
        <button class="btn-outline" @click="refresh()">Retry</button>
      </UiEmptyState>
      <div v-else-if="!data.items.length" class="card">
        <UiEmptyState :title="hasFilters ? 'No trades match these filters' : 'No trades yet'" :description="hasFilters ? 'Try widening the date range or clearing filters.' : 'Log your first trade to start building your journal.'">
          <button v-if="hasFilters" class="btn-outline" @click="resetFilters">Clear filters</button>
          <NuxtLink v-else to="/trades/new" class="btn-primary"><UiIcon name="plus" :size="16" /> Add trade</NuxtLink>
        </UiEmptyState>
      </div>
      <NuxtLink
        v-for="t in data.items" v-else :key="t.id" :to="`/trades/${t.id}`"
        class="card block p-3.5 transition duration-150 hover:bg-raised/50" :class="status === 'pending' ? 'opacity-60' : ''"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="num truncate font-medium">{{ expiryLabel(t.expiry) }} · {{ t.strike }} <span :class="t.optionType === 'CE' ? 'text-gain' : 'text-loss'">{{ t.optionType }}</span></div>
            <div class="num mt-0.5 text-xs text-muted">{{ dateTime(t.openedAt) }}</div>
          </div>
          <div class="text-right">
            <UiPnl :value="t.netPnl" />
            <div v-if="t.status === 'OPEN' && liveOpen(t) !== null" class="num text-xs font-medium" :class="pnlClass(liveOpen(t))"><span v-if="live.byId.value.get(t.id)?.ltp != null" class="mr-0.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-brand" />{{ live.byId.value.get(t.id)?.ltp != null ? 'live' : 'unrl.' }} {{ money(liveOpen(t), { sign: true }) }}</div>
            <div v-else-if="t.rMultiple !== null" class="num text-xs" :class="pnlClass(t.rMultiple)">{{ num(t.rMultiple, 2) }}R</div>
          </div>
        </div>
        <div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <TradeStatusBadge :direction="t.direction" /><TradeStatusBadge :status="t.status" />
          <span class="num">{{ qty(t.totalEntryQty) }} @ {{ num(t.avgEntryPrice, 2) }}</span>
          <span v-if="t.strategyName" class="truncate">· {{ t.strategyName }}</span>
        </div>
      </NuxtLink>
      <div v-if="data.total > SIZE" class="flex items-center justify-between pt-1 text-xs text-muted">
        <button class="btn-outline" :disabled="f.page <= 1" aria-label="Previous page" @click="f.page--"><UiIcon name="chevronLeft" :size="16" /> Prev</button>
        <span class="num">{{ f.page }} / {{ Math.ceil(data.total / SIZE) }}</span>
        <button class="btn-outline" :disabled="f.page >= Math.ceil(data.total / SIZE)" aria-label="Next page" @click="f.page++">Next <UiIcon name="chevronRight" :size="16" /></button>
      </div>
    </div>

    <UiDataTable
      class="hidden xl:block"
      :columns="columns" :rows="data.items" :total="data.total" :page="f.page" :size="SIZE" :sort="f.sort" :order="f.order"
      :loading="status === 'pending'" :error="error ? apiErrorMessage(error) : null" clickable
      :empty-title="hasFilters ? 'No trades match these filters' : 'No trades yet'"
      :empty-description="hasFilters ? 'Try widening the date range or clearing filters.' : 'Log your first trade to start building your journal.'"
      @update:page="f.page = $event" @sort="onSort" @row-click="(r) => navigateTo(`/trades/${r.id}`)" @retry="refresh()"
    >
      <template #empty>
        <button v-if="hasFilters" class="btn-outline" @click="resetFilters">Clear filters</button>
        <NuxtLink v-else to="/trades/new" class="btn-primary"><UiIcon name="plus" :size="16" /> Add trade</NuxtLink>
      </template>
      <template #cell-openedAt="{ row }">
        <div class="num">{{ date(row.openedAt) }}</div>
        <div class="num text-xs text-muted">{{ istTime(row.openedAt) }} IST</div>
      </template>
      <template #cell-expiry="{ row }">
        <div class="num font-medium">{{ expiryLabel(row.expiry) }}</div>
        <div v-if="row.daysToExpiry !== null" class="num text-xs text-muted">{{ row.daysToExpiry === 0 ? 'expiry day' : `${row.daysToExpiry} DTE` }}</div>
      </template>
      <template #cell-strike="{ row }">
        <div class="num font-medium">{{ row.strike ?? '—' }} <span :class="row.optionType === 'CE' ? 'text-gain' : 'text-loss'">{{ row.optionType }}</span></div>
        <div v-if="!wide && row.strategyName" class="max-w-[180px] truncate text-xs text-muted" :title="row.strategyName">{{ row.strategyName }}<template v-if="row.setupName"> · {{ row.setupName }}</template></div>
      </template>
      <template #cell-status="{ row }"><div class="flex gap-1.5"><TradeStatusBadge :direction="row.direction" /><TradeStatusBadge :status="row.status" /></div></template>
      <template #cell-strategyName="{ row }">
        <div class="max-w-[170px] truncate" :class="row.strategyName ? '' : 'text-muted'" :title="row.strategyName ?? ''">{{ row.strategyName ?? '—' }}</div>
        <div v-if="row.setupName" class="max-w-[170px] truncate text-xs text-muted">{{ row.setupName }}</div>
      </template>
      <template #cell-setupGrade="{ row }">
        <div class="flex items-center gap-1.5">
          <span v-if="row.setupGrade" class="rounded px-1.5 py-0.5 text-xs font-semibold" :class="GRADE_TONE[row.setupGrade]">{{ row.setupGrade }}</span>
          <span v-if="row.marketOpenType" class="text-xs" :class="row.marketOpenType === 'GAP_UP' ? 'text-gain' : row.marketOpenType === 'GAP_DOWN' ? 'text-loss' : 'text-muted'">{{ MARKET_OPEN_TYPES.find(o => o.v === row.marketOpenType)?.l }}</span>
          <span v-if="!row.setupGrade && !row.marketOpenType" class="text-muted">—</span>
        </div>
        <div v-if="row.entryTrigger || row.confluences?.length" class="max-w-[170px] truncate text-xs text-muted" :title="(row.confluences ?? []).map(confluenceLabel).join(', ')">
          {{ row.entryTrigger === 'LEVEL_TOUCH' ? 'Touch' : row.entryTrigger === 'REJECTION_WICK' ? '5m close' : ENTRY_TRIGGERS.find(o => o.v === row.entryTrigger)?.l ?? '' }}<template v-if="row.confluences?.length"> · {{ row.confluences.slice(0, 2).map(confluenceLabel).join(', ') }}</template>
        </div>
      </template>
      <template #cell-totalEntryQty="{ row }">
        <div class="num">{{ qty(row.totalEntryQty) }}</div>
        <div v-if="Number(row.openQty) > 0" class="num text-xs text-brand">{{ qty(row.openQty) }} open</div>
      </template>
      <template #cell-avgEntryPrice="{ row }">
        <div class="num">{{ num(row.avgEntryPrice, 2) }}</div>
        <div class="num text-xs text-muted">→ {{ row.avgExitPrice !== null ? num(row.avgExitPrice, 2) : live.byId.value.get(row.id)?.ltp != null ? `live ${num(live.byId.value.get(row.id)!.ltp, 2)}` : row.currentMarketPrice ? `LTP ${num(row.currentMarketPrice, 2)}` : '—' }}</div>
      </template>
      <template #cell-netPnl="{ row }">
        <UiPnl :value="row.netPnl" />
        <div v-if="row.status === 'OPEN' && liveOpen(row) !== null" class="num text-xs font-medium" :class="pnlClass(liveOpen(row))"><span v-if="live.byId.value.get(row.id)?.ltp != null" class="mr-0.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-brand" />{{ live.byId.value.get(row.id)?.ltp != null ? 'live' : 'unrl.' }} {{ money(liveOpen(row), { sign: true }) }}</div>
        <div v-else class="num text-xs text-muted">chg {{ money(row.charges) }}</div>
      </template>
      <template #cell-rMultiple="{ row }"><span class="num" :class="pnlClass(row.rMultiple)">{{ row.rMultiple !== null ? `${num(row.rMultiple, 2)}R` : '—' }}</span></template>
      <template #cell-actions="{ row }">
        <div class="flex justify-end gap-1" @click.stop>
          <NuxtLink :to="`/trades/${row.id}/edit`" class="btn-ghost px-2 py-1 text-xs">Edit</NuxtLink>
          <button class="btn-ghost px-1.5 py-1 text-muted hover:text-loss" aria-label="Delete trade" @click="remove(row as Trade)"><UiIcon name="trash" :size="14" /></button>
        </div>
      </template>
    </UiDataTable>
  </div>
</template>
