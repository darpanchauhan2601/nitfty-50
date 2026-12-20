<script setup lang="ts">
import type { TradingAccount } from '~/types/domain'

const selected = defineModel<string | null>('selected', { default: null })
const { call } = useApi()

type AccountRow = TradingAccount & { balance?: string; capital?: string; realizedPnl?: string }
const { data: accounts, pending, error, refresh } = await useAsyncData('settings-accounts', () => call<AccountRow[]>('account.list', { hideSnackbar: true }), { default: () => [] as AccountRow[] })

watch(accounts, (list) => {
  if (!list?.length) return
  if (!selected.value || !list.some(a => a.id === selected.value)) selected.value = (list.find(a => a.isDefault) ?? list[0]!).id
}, { immediate: true })

const open = ref(false)
const saving = ref(false)
const errors = ref<Record<string, string>>({})
const form = reactive({ id: '' as string, name: '', broker: '', currency: 'INR', openingBalance: '', isDefault: false })

function edit(a?: TradingAccount) {
  errors.value = {}
  Object.assign(form, a
    ? { id: a.id, name: a.name, broker: a.broker ?? '', currency: a.currency, openingBalance: a.openingBalance, isDefault: a.isDefault }
    : { id: '', name: '', broker: '', currency: 'INR', openingBalance: '', isDefault: !accounts.value?.length })
  open.value = true
}

function validate() {
  const e: Record<string, string> = {}
  if (!form.name.trim()) e.name = 'Name is required'
  if (form.openingBalance === '' || !/^\d+(\.\d{1,2})?$/.test(String(form.openingBalance).trim())) e.openingBalance = 'Enter a non-negative amount (max 2 decimals)'
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate()) return
  saving.value = true
  try {
    const saved = await call<TradingAccount>('account.save', {
      body: { ...(form.id ? { id: form.id } : {}), name: form.name.trim(), broker: form.broker.trim() || null, currency: form.currency, openingBalance: String(form.openingBalance).trim(), isDefault: form.isDefault },
      save: true,
    })
    open.value = false
    await refresh()
    selected.value = saved.id
  } catch (e: any) {
    const f = (e?.data?.data ?? e?.data)?.error?.fields
    if (f) errors.value = f
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="card min-w-0 self-start">
    <div class="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <h2 class="font-semibold">Trading accounts</h2>
        <p class="text-xs text-muted">Opening balance plus deposits and withdrawals make up your capital. They never count as trading P&L.</p>
      </div>
      <button class="btn-primary shrink-0 whitespace-nowrap" @click="edit()"><UiIcon name="plus" :size="16" /> Add account</button>
    </div>

    <div v-if="pending && !accounts.length" class="space-y-2 p-4">
      <div v-for="i in 2" :key="i" class="h-14 animate-pulse rounded-lg bg-raised" />
    </div>
    <UiEmptyState v-else-if="error" tone="error" title="Couldn't load accounts" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>
    <UiEmptyState v-else-if="!accounts.length" title="No trading accounts yet" description="Create your first account to start journaling trades.">
      <button class="btn-primary" @click="edit()">Create account</button>
    </UiEmptyState>
    <ul v-else class="divide-y divide-line">
      <li
        v-for="a in accounts" :key="a.id"
        class="flex cursor-pointer items-center gap-3 px-4 py-3 transition duration-150 sm:gap-4"
        :class="selected === a.id ? 'bg-brand/5' : 'hover:bg-raised/50'"
        role="button" tabindex="0" :aria-pressed="selected === a.id" :aria-label="`Show transactions for ${a.name}`"
        @click="selected = a.id" @keydown.enter.prevent="selected = a.id" @keydown.space.prevent="selected = a.id"
      >
        <div aria-hidden="true" class="hidden h-9 w-9 shrink-0 place-items-center rounded-lg text-xs font-semibold sm:grid" :class="selected === a.id ? 'bg-brand/15 text-brand' : 'bg-raised text-muted'">
          {{ a.name.slice(0, 2).toUpperCase() }}
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span class="break-words font-medium sm:truncate">{{ a.name }}</span>
            <span v-if="a.isDefault" class="rounded bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand">Default</span>
          </div>
          <div class="text-xs text-muted">{{ a.broker || 'No broker' }} · {{ a.currency }} · opened {{ date(a.createdAt) }}</div>
        </div>
        <div class="shrink-0 text-right">
          <div class="label">Balance</div>
          <div class="num whitespace-nowrap font-medium">{{ money(a.balance ?? a.openingBalance) }}</div>
          <div v-if="a.realizedPnl !== undefined" class="num whitespace-nowrap text-xs" :class="pnlClass(a.realizedPnl)" :title="`Opening ${money(a.openingBalance)} · net capital ${money(a.capital)}`">P&L {{ money(a.realizedPnl, { sign: true }) }}</div>
        </div>
        <button class="btn-ghost px-2.5 py-1.5 text-xs" :aria-label="`Edit ${a.name}`" @click.stop="edit(a)">Edit</button>
      </li>
    </ul>

    <UiModal v-model="open" :title="form.id ? 'Edit account' : 'New trading account'">
      <form class="space-y-4" @submit.prevent="save">
        <label class="block">
          <span class="label">Account name</span>
          <input v-model="form.name" class="field mt-1.5" placeholder="e.g. Zerodha – F&O" maxlength="80" :aria-invalid="!!errors.name">
          <span v-if="errors.name" class="mt-1 block text-xs text-loss">{{ errors.name }}</span>
        </label>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="label">Broker</span>
            <input v-model="form.broker" class="field mt-1.5" placeholder="Zerodha, Upstox…" maxlength="60">
          </label>
          <label class="block">
            <span class="label">Currency</span>
            <select v-model="form.currency" class="field mt-1.5"><option value="INR">INR (₹)</option></select>
          </label>
        </div>
        <label class="block">
          <span class="label">Opening balance (₹)</span>
          <input v-model="form.openingBalance" inputmode="decimal" class="field num mt-1.5" placeholder="500000" :aria-invalid="!!errors.openingBalance">
          <span v-if="errors.openingBalance" class="mt-1 block text-xs text-loss">{{ errors.openingBalance }}</span>
          <span v-else class="mt-1 block text-xs text-muted">Capital before the first recorded trade. Add later funding as deposits.</span>
        </label>
        <label class="flex items-center gap-2.5">
          <input v-model="form.isDefault" type="checkbox" class="h-4 w-4 accent-[rgb(var(--brand))]">
          <span>Use as default account for new trades</span>
        </label>
      </form>
      <template #footer>
        <button class="btn-ghost" @click="open = false">Cancel</button>
        <button class="btn-primary" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save account' }}</button>
      </template>
    </UiModal>
  </section>
</template>
