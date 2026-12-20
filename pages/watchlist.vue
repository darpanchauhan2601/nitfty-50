<script setup lang="ts">
import type { Paged, TradingAccount } from '~/types/domain'
import type { Setup, Strategy, Watchlist, WatchlistItem, WatchStatus } from '~/types/planning'
import type { Column } from '~/components/ui/DataTable.vue'
import { riskReward, toNum } from '~/utils/finance'

definePageMeta({ title: 'Watchlist' })
useHead({ title: 'Watchlist · Ledger' })

const { call } = useApi()
const ui = useUiStore()

const { data: lists, pending: listsPending, error: listsError, refresh: refreshLists } = await useAsyncData('watchlists', () =>
  call<Watchlist[]>('watchlist.list', { hideSnackbar: true }), { default: () => [] as Watchlist[] })
const { data: strategies } = await useAsyncData('wl-strategies', () =>
  call<Strategy[]>('strategy.list', { hideSnackbar: true }).catch(() => [] as Strategy[]), { default: () => [] as Strategy[] })
const { data: setups } = await useAsyncData('wl-setups', () =>
  call<Setup[]>('setup.list', { hideSnackbar: true }).catch(() => [] as Setup[]), { default: () => [] as Setup[] })

const activeId = ref<string | null>(null)
watch(lists, (l) => { if (!activeId.value || !l.some(x => x.id === activeId.value)) activeId.value = l[0]?.id ?? null }, { immediate: true })
const active = computed(() => lists.value.find(l => l.id === activeId.value) ?? null)

const statusFilter = ref<WatchStatus | ''>('WATCHING')
const page = ref(1)
const size = 25
const sort = ref('createdAt')
const order = ref<'asc' | 'desc'>('desc')
watch([activeId, statusFilter], () => { page.value = 1 })

const { data: items, pending: itemsPending, error: itemsError, refresh: refreshItems } = await useAsyncData('watchlist-items', async () => {
  if (!activeId.value) return { items: [], page: 1, size, total: 0 } as Paged<WatchlistItem>
  return call<Paged<WatchlistItem>>('watchlist.item.list', {
    query: { watchlistId: activeId.value, status: statusFilter.value || undefined, page: page.value, size, sort: sort.value, order: order.value },
    hideSnackbar: true,
  })
}, { watch: [activeId, statusFilter, page, sort, order], default: () => ({ items: [], page: 1, size, total: 0 }) as Paged<WatchlistItem> })

const columns: Column[] = [
  { key: 'expiry', label: 'Contract', sortable: true },
  { key: 'direction', label: 'Position' },
  { key: 'plannedEntry', label: 'Entry', align: 'right' },
  { key: 'plannedStopLoss', label: 'Stop', align: 'right' },
  { key: 'plannedTarget', label: 'Target', align: 'right' },
  { key: 'rr', label: 'R:R', align: 'right' },
  { key: 'strategyName', label: 'Strategy / setup' },
  { key: 'status', label: 'Status', sortable: true },
  { key: 'actions', label: '', align: 'right' },
]

const rrOf = (i: WatchlistItem) => (i.plannedEntry && i.plannedStopLoss && i.plannedTarget ? riskReward(i.direction, toNum(i.plannedEntry), toNum(i.plannedStopLoss), toNum(i.plannedTarget)) : undefined)
const priceFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const price = (v: string | null) => (v === null || v === '' ? '—' : priceFmt.format(toNum(v)))
const statusClass: Record<WatchStatus, string> = { WATCHING: 'bg-brand/15 text-brand', TRIGGERED: 'bg-warn/15 text-warn', EXPIRED: 'bg-raised text-muted', CONVERTED: 'bg-gain/15 text-gain' }

// List create/rename
const listModal = ref(false)
const listForm = reactive({ id: '' as string, name: '', description: '' })
const listErr = ref('')
function newList() { Object.assign(listForm, { id: '', name: '', description: '' }); listErr.value = ''; listModal.value = true }
function renameList() { if (!active.value) return; Object.assign(listForm, { id: active.value.id, name: active.value.name, description: active.value.description ?? '' }); listErr.value = ''; listModal.value = true }
async function saveList() {
  if (!listForm.name.trim()) { listErr.value = 'Name is required'; return }
  const saved = await call<Watchlist>('watchlist.save', { body: { ...(listForm.id ? { id: listForm.id } : {}), name: listForm.name.trim(), description: listForm.description.trim() || null }, save: true })
  listModal.value = false
  await refreshLists()
  activeId.value = saved.id
}

// Items
const itemModal = ref(false)
const editingItem = ref<WatchlistItem | null>(null)
function addItem() { editingItem.value = null; itemModal.value = true }
function editItem(i: WatchlistItem) { editingItem.value = i; itemModal.value = true }
async function onItemSaved() { await Promise.all([refreshItems(), refreshLists()]) }

async function removeItem(i: WatchlistItem) {
  if (!(await ui.confirm({ title: `Remove ${i.symbol}?`, message: 'The item is removed from this watchlist.', confirmText: 'Remove', danger: true }))) return
  await call('watchlist.item.delete', { body: { id: i.id }, delete: true })
  await Promise.all([refreshItems(), refreshLists()])
}

// Convert to trade: ask for the real fill (quantity, account, time); the price defaults to the planned entry.
const converting = ref<string | null>(null)
const convertOpen = ref(false)
const convertItem = ref<WatchlistItem | null>(null)
const convertForm = reactive({ lots: '', accountId: '', executedAt: '' })
const convertErrors = ref<Record<string, string>>({})
const { data: accounts } = await useAsyncData('wl-accounts', () =>
  call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => [] as TradingAccount[]), { default: () => [] as TradingAccount[] })

function convert(i: WatchlistItem) {
  convertItem.value = i
  convertErrors.value = {}
  convertForm.lots = i.lots ?? ''
  convertForm.accountId = accounts.value.find(a => a.isDefault)?.id ?? accounts.value[0]?.id ?? ''
  convertForm.executedAt = utcToIstLocal(new Date().toISOString())
  convertOpen.value = true
}
async function submitConvert() {
  const i = convertItem.value
  if (!i) return
  const errs: Record<string, string> = {}
  if (!(Number(convertForm.lots) > 0)) errs.lots = 'Enter the lots you bought or sold'
  if (!convertForm.executedAt) errs.executedAt = 'Required'
  convertErrors.value = errs
  if (Object.keys(errs).length) return
  converting.value = i.id
  try {
    const res = await call<{ tradeId: string }>('watchlist.item.convert', {
      body: { id: i.id, lots: convertForm.lots, accountId: convertForm.accountId || undefined, executedAt: istLocalToUtc(convertForm.executedAt) },
      message: 'Trade created from watchlist',
    })
    convertOpen.value = false
    if (res?.tradeId) await navigateTo(`/trades/${res.tradeId}`)
    else await refreshItems()
  } catch (e: any) {
    convertErrors.value = e?.data?.error?.fields ?? {}
  } finally { converting.value = null }
}

function openInForm(i: WatchlistItem) {
  const q: Record<string, string> = { optionType: i.optionType, direction: i.direction, watchlistItemId: i.id }
  if (i.expiry) q.expiry = i.expiry
  if (i.strike) q.strike = i.strike
  if (i.plannedEntry) q.entry = i.plannedEntry
  if (i.lots) q.lots = String(i.lots)
  if (i.plannedStopLoss) q.stop = i.plannedStopLoss
  if (i.plannedTarget) q.target = i.plannedTarget
  if (i.strategyId) q.strategyId = i.strategyId
  if (i.setupId) q.setupId = i.setupId
  return navigateTo({ path: '/trades/new', query: q })
}

const itemsErr = computed(() => (itemsError.value ? apiErrorMessage(itemsError.value) : null))
</script>

<template>
  <div class="space-y-5">
    <UiEmptyState v-if="listsError" tone="error" title="Couldn't load watchlists" :description="apiErrorMessage(listsError)" class="card">
      <button class="btn-outline" @click="refreshLists()">Retry</button>
    </UiEmptyState>

    <div v-else-if="!listsPending && !lists.length" class="card">
      <UiEmptyState icon="eye" title="No watchlists yet" description="Plan trades before the market opens: entry, stop, target and the strategy you'll use. Convert one to a real trade with one click.">
        <button class="btn-primary" @click="newList"><UiIcon name="plus" :size="16" /> Create watchlist</button>
      </UiEmptyState>
    </div>

    <template v-else>
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-0.5">
          <button v-for="l in lists" :key="l.id" class="flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition" :class="activeId === l.id ? 'bg-raised text-ink shadow-sm' : 'text-muted hover:text-ink'" @click="activeId = l.id">
            {{ l.name }}<span class="num rounded bg-bg/60 px-1.5 text-[10px] text-muted">{{ l.itemCount }}</span>
          </button>
          <button class="rounded-md px-2 py-1.5 text-muted hover:text-ink" title="New watchlist" @click="newList"><UiIcon name="plus" :size="14" /></button>
        </div>
        <button v-if="active" class="btn-ghost px-2 py-1 text-xs" @click="renameList">Rename</button>
        <div class="ml-auto flex items-center gap-2">
          <select v-model="statusFilter" class="field w-36 py-1.5 text-xs">
            <option value="">All statuses</option>
            <option value="WATCHING">Watching</option>
            <option value="TRIGGERED">Triggered</option>
            <option value="EXPIRED">Expired</option>
            <option value="CONVERTED">Converted</option>
          </select>
          <button class="btn-primary" :disabled="!active" @click="addItem"><UiIcon name="plus" :size="16" /> Add contract</button>
        </div>
      </div>

      <UiDataTable
        :columns="columns" :rows="items.items" :total="items.total" :page="page" :size="size" :sort="sort" :order="order"
        :loading="itemsPending || listsPending" :error="itemsErr"
        empty-title="Nothing on this watchlist" :empty-description="statusFilter ? 'No items with this status.' : 'Add the NIFTY contracts you are planning to trade.'"
        @update:page="p => (page = p)" @sort="(k, o) => { sort = k; order = o }" @retry="refreshItems()"
      >
        <template #cell-expiry="{ row }">
          <div class="num font-medium">{{ row.symbol }}</div>
          <div class="text-[11px] text-muted">{{ [row.lots ? `${row.lots} lot${row.lots === '1' ? '' : 's'}` : null, `added ${date(row.createdAt)}`].filter(Boolean).join(' · ') }}</div>
        </template>
        <template #cell-direction="{ row }">
          <span class="rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="row.direction === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">{{ row.direction }}</span>
        </template>
        <template #cell-plannedEntry="{ row }"><span class="num">{{ price(row.plannedEntry) }}</span></template>
        <template #cell-plannedStopLoss="{ row }"><span class="num text-loss">{{ price(row.plannedStopLoss) }}</span></template>
        <template #cell-plannedTarget="{ row }"><span class="num text-gain">{{ price(row.plannedTarget) }}</span></template>
        <template #cell-rr="{ row }">
          <span v-if="rrOf(row) === undefined" class="text-muted">—</span>
          <span v-else-if="rrOf(row) === null" class="text-loss">invalid</span>
          <span v-else class="num font-medium" :class="rrOf(row)! >= 2 ? 'text-gain' : rrOf(row)! >= 1 ? 'text-warn' : 'text-loss'">{{ rrOf(row)!.toFixed(2) }}</span>
        </template>
        <template #cell-strategyName="{ row }">
          <div v-if="row.strategyName">{{ row.strategyName }}</div>
          <div v-if="row.setupName" class="text-[11px] text-muted">{{ row.setupName }}</div>
          <span v-if="!row.strategyName && !row.setupName" class="text-muted">—</span>
          <div v-if="row.notes" class="mt-0.5 max-w-[180px] truncate text-[11px] text-muted" :title="row.notes">{{ row.notes }}</div>
        </template>
        <template #cell-status="{ row }">
          <span class="rounded-full px-2 py-0.5 text-[11px] font-medium" :class="statusClass[row.status as WatchStatus]">{{ row.status.charAt(0) + row.status.slice(1).toLowerCase() }}</span>
        </template>
        <template #cell-actions="{ row }">
          <div class="flex items-center justify-end gap-0.5">
            <template v-if="row.status === 'CONVERTED'">
              <NuxtLink v-if="row.tradeId" :to="`/trades/${row.tradeId}`" class="btn-ghost px-2 py-1 text-xs text-brand">View trade</NuxtLink>
            </template>
            <template v-else>
              <button class="btn-outline px-2 py-1 text-xs" :disabled="converting === row.id" title="Create an OPEN trade from this plan" @click="convert(row)">{{ converting === row.id ? 'Converting…' : 'Convert' }}</button>
              <button class="btn-ghost p-1.5" title="Open in the Add Trade form (pre-filled)" aria-label="Open in trade form" @click="openInForm(row)"><UiIcon name="plus" :size="15" /></button>
              <button class="btn-ghost p-1.5" title="Edit" aria-label="Edit" @click="editItem(row)"><UiIcon name="journal" :size="15" /></button>
            </template>
            <button class="btn-ghost p-1.5 text-loss" title="Remove" aria-label="Remove" @click="removeItem(row)"><UiIcon name="trash" :size="15" /></button>
          </div>
        </template>
      </UiDataTable>
    </template>

    <UiModal v-model="listModal" :title="listForm.id ? 'Rename watchlist' : 'New watchlist'">
      <form class="space-y-4" @submit.prevent="saveList">
        <label class="block">
          <span class="label">Name</span>
          <input v-model="listForm.name" class="field mt-1.5" :class="listErr ? 'border-loss' : ''" placeholder="e.g. Tomorrow's setups" maxlength="60" autofocus>
          <span v-if="listErr" class="mt-1 block text-xs text-loss">{{ listErr }}</span>
        </label>
        <label class="block">
          <span class="label">Description</span>
          <input v-model="listForm.description" class="field mt-1.5" placeholder="Optional">
        </label>
        <button type="submit" class="hidden" />
      </form>
      <template #footer>
        <button class="btn-ghost" @click="listModal = false">Cancel</button>
        <button class="btn-primary" @click="saveList">Save</button>
      </template>
    </UiModal>


    <UiModal v-model="convertOpen" :title="convertItem ? `Convert ${convertItem.symbol} to a trade` : 'Convert to trade'">
      <form v-if="convertItem" id="convert-form" class="space-y-4" novalidate @submit.prevent="submitConvert">
        <p class="text-[13px] text-muted">
          Creates an OPEN {{ convertItem.direction }} {{ convertItem.symbol }} trade at the planned entry premium
          <span class="num text-ink">{{ convertItem.plannedEntry ? money(convertItem.plannedEntry) : '—' }}</span>,
          with the plan's stop, target, strategy and setup. Add more fills on the trade page.
        </p>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="label">Lots</span>
            <input v-model="convertForm.lots" type="number" min="1" step="1" inputmode="numeric" class="field num mt-1.5" :class="convertErrors.lots ? 'border-loss' : ''" :aria-invalid="!!convertErrors.lots" aria-describedby="cv-qty-err" autofocus>
            <span v-if="convertErrors.lots" id="cv-qty-err" class="mt-1 block text-xs text-loss">{{ convertErrors.lots }}</span>
          </label>
          <label class="block">
            <span class="label">Entry time (IST)</span>
            <input v-model="convertForm.executedAt" type="datetime-local" class="field num mt-1.5" :class="convertErrors.executedAt ? 'border-loss' : ''" :aria-invalid="!!convertErrors.executedAt">
            <span v-if="convertErrors.executedAt" class="mt-1 block text-xs text-loss">{{ convertErrors.executedAt }}</span>
          </label>
        </div>
        <label class="block">
          <span class="label">Account</span>
          <select v-model="convertForm.accountId" class="field mt-1.5" :class="convertErrors.accountId ? 'border-loss' : ''">
            <option v-if="!accounts.length" value="">Default account</option>
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
          <span v-if="convertErrors.accountId" class="mt-1 block text-xs text-loss">{{ convertErrors.accountId }}</span>
        </label>
        <p v-if="convertErrors.plannedEntry" class="text-xs text-loss">{{ convertErrors.plannedEntry }}</p>
        <p v-if="convertErrors.lotSize" class="text-xs text-loss">{{ convertErrors.lotSize }} <NuxtLink to="/settings" class="underline">Open Settings</NuxtLink></p>
      </form>
      <template #footer>
        <button type="button" class="btn-ghost" @click="convertOpen = false">Cancel</button>
        <button type="submit" form="convert-form" class="btn-primary" :disabled="!!converting">{{ converting ? 'Creating…' : 'Create trade' }}</button>
      </template>
    </UiModal>
    <WatchlistItemForm v-if="activeId" v-model="itemModal" :item="editingItem" :watchlist-id="activeId" :strategies="strategies" :setups="setups" @saved="onItemSaved" />
  </div>
</template>
