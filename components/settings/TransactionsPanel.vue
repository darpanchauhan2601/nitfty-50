<script setup lang="ts">
import type { TxnType } from '~/types/domain'
import type { AccountTxnPage } from '~/types/reports'
import type { Column } from '~/components/ui/DataTable.vue'

const props = defineProps<{ accountId: string | null }>()
const { call } = useApi()
const ui = useUiStore()

const page = ref(1)
const size = 15
const typeFilter = ref<'' | TxnType>('')
const data = ref<AccountTxnPage | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

async function load() {
  if (!props.accountId) { data.value = null; return }
  loading.value = true
  error.value = null
  try {
    data.value = await call<AccountTxnPage>('account.txn.list', {
      query: { accountId: props.accountId, page: page.value, size, sort: 'occurredAt', order: 'desc', ...(typeFilter.value ? { type: typeFilter.value } : {}) },
      hideSnackbar: true,
    })
  } catch (e) {
    error.value = apiErrorMessage(e)
  } finally {
    loading.value = false
  }
}
watch(() => props.accountId, () => { page.value = 1; load() })
watch([page, typeFilter], load)
onMounted(load)

const columns: Column[] = [
  { key: 'occurredAt', label: 'Date' },
  { key: 'type', label: 'Type' },
  { key: 'note', label: 'Note' },
  { key: 'amount', label: 'Amount', align: 'right' },
  { key: 'actions', label: '', align: 'right' },
]
const typeTone: Record<TxnType, string> = { DEPOSIT: 'bg-gain/10 text-gain', WITHDRAWAL: 'bg-loss/10 text-loss', ADJUSTMENT: 'bg-warn/10 text-warn' }

/* ---- form ---- */
const open = ref(false)
const saving = ref(false)
const errors = ref<Record<string, string>>({})
const form = reactive({ id: '', type: 'DEPOSIT' as TxnType, amount: '', date: istToday(), note: '' })

function edit(row?: AccountTxnPage['items'][number]) {
  errors.value = {}
  Object.assign(form, row
    ? { id: row.id, type: row.type, amount: row.amount.replace(/^-/, ''), date: utcToIstLocal(row.occurredAt).slice(0, 10), note: row.note ?? '' }
    : { id: '', type: 'DEPOSIT', amount: '', date: istToday(), note: '' })
  if (row?.type === 'ADJUSTMENT' && row.amount.startsWith('-')) form.amount = row.amount
  open.value = true
}

function validate() {
  const e: Record<string, string> = {}
  const re = form.type === 'ADJUSTMENT' ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/
  if (!re.test(form.amount.trim()) || Number(form.amount) === 0) e.amount = form.type === 'ADJUSTMENT' ? 'Enter a non-zero amount (negative to reduce)' : 'Enter a positive amount'
  if (!form.date) e.date = 'Date is required'
  else if (form.date > istToday()) e.date = 'Date cannot be in the future'
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate() || !props.accountId) return
  saving.value = true
  try {
    await call('account.txn.save', {
      body: { ...(form.id ? { id: form.id } : {}), accountId: props.accountId, type: form.type, amount: form.amount.trim(), occurredAt: istLocalToUtc(`${form.date}T12:00`), note: form.note.trim() || null },
      save: true,
    })
    open.value = false
    await Promise.all([load(), refreshNuxtData('settings-accounts')])
  } catch (e: any) {
    const f = (e?.data?.data ?? e?.data)?.error?.fields
    if (f) errors.value = { ...f, ...(f.occurredAt ? { date: f.occurredAt } : {}) }
  } finally {
    saving.value = false
  }
}

async function remove(row: AccountTxnPage['items'][number]) {
  const ok = await ui.confirm({ title: 'Delete transaction?', message: `${row.type} of ${money(row.amount)} on ${date(row.occurredAt)} will be removed from your capital history.`, confirmText: 'Delete', danger: true })
  if (!ok) return
  await call('account.txn.delete', { body: { id: row.id }, delete: true }).then(() => Promise.all([load(), refreshNuxtData('settings-accounts')])).catch(() => undefined)
}
</script>

<template>
  <section class="card min-w-0 self-start">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <h2 class="font-semibold">Capital transactions</h2>
        <p class="text-xs text-muted">Deposits, withdrawals and adjustments. They're excluded from P&L, ROI and drawdown.</p>
      </div>
      <div class="flex items-center gap-2">
        <select v-model="typeFilter" class="field w-36 py-1.5 text-xs" :disabled="!accountId" aria-label="Filter by type">
          <option value="">All types</option>
          <option value="DEPOSIT">Deposits</option>
          <option value="WITHDRAWAL">Withdrawals</option>
          <option value="ADJUSTMENT">Adjustments</option>
        </select>
        <button class="btn-primary" :disabled="!accountId" @click="edit()"><UiIcon name="plus" :size="16" /> Add</button>
      </div>
    </div>

    <UiEmptyState v-if="!accountId" title="Select an account" description="Choose a trading account to see its funding history." />
    <template v-else>
      <div class="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-4">
        <div class="bg-surface px-4 py-3">
          <div class="label">Deposits</div>
          <div class="num mt-1 font-semibold text-gain">{{ data ? money(data.summary.deposits) : '—' }}</div>
        </div>
        <div class="bg-surface px-4 py-3">
          <div class="label">Withdrawals</div>
          <div class="num mt-1 font-semibold text-loss">{{ data ? money(data.summary.withdrawals) : '—' }}</div>
        </div>
        <div class="bg-surface px-4 py-3">
          <div class="label">Adjustments</div>
          <div class="num mt-1 font-semibold">{{ data ? money(data.summary.adjustments, { sign: true }) : '—' }}</div>
        </div>
        <div class="bg-surface px-4 py-3">
          <div class="label">Account balance</div>
          <div class="num mt-1 font-semibold">{{ data ? money(data.summary.balance) : '—' }}</div>
        </div>
      </div>

      <UiDataTable
        class="!rounded-none !border-0"
        :columns="columns" :rows="data?.items ?? []" :total="data?.total ?? 0" :page="page" :size="size"
        :loading="loading" :error="error" empty-title="No transactions" empty-description="Record deposits and withdrawals so capital and returns stay accurate."
        @update:page="page = $event" @retry="load"
      >
        <template #cell-occurredAt="{ row }"><span class="num">{{ date(row.occurredAt) }}</span></template>
        <template #cell-type="{ row }"><span class="rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="typeTone[row.type as TxnType]">{{ row.type }}</span></template>
        <template #cell-note="{ row }"><span class="text-muted">{{ row.note || '—' }}</span></template>
        <template #cell-amount="{ row }">
          <span class="num font-medium" :class="row.type === 'WITHDRAWAL' ? 'text-loss' : row.type === 'DEPOSIT' ? 'text-gain' : pnlClass(row.amount)">
            {{ row.type === 'WITHDRAWAL' ? '−' : row.type === 'DEPOSIT' ? '+' : '' }}{{ row.type === 'ADJUSTMENT' ? money(row.amount, { sign: true }) : money(row.amount) }}
          </span>
        </template>
        <template #cell-actions="{ row }">
          <div class="flex justify-end gap-1">
            <button class="btn-ghost px-2 py-1 text-xs" :aria-label="`Edit ${row.type.toLowerCase()} on ${date(row.occurredAt)}`" @click="edit(row as any)">Edit</button>
            <button class="btn-ghost px-2 py-1 text-xs text-loss" :aria-label="`Delete ${row.type.toLowerCase()} on ${date(row.occurredAt)}`" @click="remove(row as any)">Delete</button>
          </div>
        </template>
      </UiDataTable>
    </template>

    <UiModal v-model="open" :title="form.id ? 'Edit transaction' : 'New capital transaction'">
      <form class="space-y-4" @submit.prevent="save">
        <div>
          <span id="txn-type-label" class="label">Type</span>
          <div class="mt-1.5 grid grid-cols-3 gap-1 rounded-lg border border-line bg-raised p-1" role="radiogroup" aria-labelledby="txn-type-label">
            <button v-for="t in (['DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT'] as TxnType[])" :key="t" type="button" role="radio" :aria-checked="form.type === t" class="rounded-md py-1.5 text-xs font-medium transition duration-150" :class="form.type === t ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'" @click="form.type = t">{{ t[0] + t.slice(1).toLowerCase() }}</button>
          </div>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="label">Amount (₹)</span>
            <input v-model="form.amount" inputmode="decimal" :aria-invalid="!!errors.amount" class="field num mt-1.5" :placeholder="form.type === 'ADJUSTMENT' ? '-250 or 250' : '50000'">
            <span v-if="errors.amount" class="mt-1 block text-xs text-loss">{{ errors.amount }}</span>
          </label>
          <label class="block">
            <span class="label">Date (IST)</span>
            <input v-model="form.date" type="date" :max="istToday()" class="field mt-1.5">
            <span v-if="errors.date" class="mt-1 block text-xs text-loss">{{ errors.date }}</span>
          </label>
        </div>
        <label class="block">
          <span class="label">Note</span>
          <input v-model="form.note" class="field mt-1.5" maxlength="200" placeholder="Optional">
        </label>
      </form>
      <template #footer>
        <button class="btn-ghost" @click="open = false">Cancel</button>
        <button class="btn-primary" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save' }}</button>
      </template>
    </UiModal>
  </section>
</template>
