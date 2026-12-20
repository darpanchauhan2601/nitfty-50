<script setup lang="ts">
import type { RiskSettings, RiskStatus } from '~/types/planning'
import type { TradingAccount } from '~/types/domain'
import type { AppSettings } from '~/types/reports'
import { toNum } from '~/utils/finance'

definePageMeta({ title: 'Risk Management' })
useHead({ title: 'Risk Management · Ledger' })

const { call } = useApi()

const { data: settings, pending: settingsPending, error: settingsError, refresh: refreshSettings } = await useAsyncData('risk-settings', () =>
  call<RiskSettings>('risk.get', { hideSnackbar: true }))
const { data: status, pending: statusPending, error: statusError, refresh: refreshStatus } = await useAsyncData('risk-status', () =>
  call<RiskStatus>('risk.status', { hideSnackbar: true }))
const { data: accounts } = await useAsyncData('risk-accounts', () =>
  call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => [] as TradingAccount[]), { default: () => [] as TradingAccount[] })

const { data: appSettings } = await useAsyncData('risk-app-settings', () =>
  call<AppSettings>('settings.get', { hideSnackbar: true }).catch(() => null))
const lotSize = computed(() => (appSettings.value?.niftyLotSize ? toNum(appSettings.value.niftyLotSize) : null))

const defaultCapital = computed(() => {
  const a = accounts.value.find(x => x.isDefault) ?? accounts.value[0]
  return a ? toNum(a.openingBalance) : null
})

interface FieldDef { key: keyof RiskSettings; label: string; hint: string; unit: '₹' | '%' | '#' | 'R'; int?: boolean; max?: number }
const fields: FieldDef[] = [
  { key: 'riskPerTradePct', label: 'Risk per trade', hint: '% of capital you are willing to lose on one trade', unit: '%', max: 100 },
  { key: 'maxDailyLoss', label: 'Daily max loss', hint: 'Stop trading for the day after this net loss', unit: '₹' },
  { key: 'maxWeeklyLoss', label: 'Weekly max loss', hint: 'Mon–Sun, IST', unit: '₹' },
  { key: 'maxMonthlyLoss', label: 'Monthly max loss', hint: 'Calendar month, IST', unit: '₹' },
  { key: 'maxTradesPerDay', label: 'Max trades per day', hint: 'Guards against overtrading', unit: '#', int: true },
  { key: 'maxConsecutiveLosses', label: 'Max consecutive losses', hint: 'Pause after this many losses in a row', unit: '#', int: true },
  { key: 'minRiskReward', label: 'Minimum risk : reward', hint: 'Skip trades planned below this ratio', unit: 'R' },
  { key: 'maxDrawdownPct', label: 'Max drawdown', hint: 'Peak-to-trough on trading P&L', unit: '%', max: 100 },
]

const form = reactive<Record<string, string | number>>({})
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
const errors = ref<Record<string, string>>({})
const busy = ref(false)
function load(s: RiskSettings | null) {
  for (const f of fields) {
    const v = s?.[f.key]
    form[f.key] = v === null || v === undefined ? '' : String(v)
  }
}
watch(settings, load, { immediate: true })
const same = (a: unknown, b: unknown) => (str(a) === '' || str(b) === '' ? str(a) === str(b) : Number(str(a)) === Number(str(b)))
const dirty = computed(() => fields.some(f => !same(form[f.key], settings.value?.[f.key])))

function validate() {
  const e: Record<string, string> = {}
  for (const f of fields) {
    const raw = str(form[f.key])
    if (raw === '') continue
    const x = Number(raw)
    if (!Number.isFinite(x)) e[f.key] = 'Must be a number'
    else if (x <= 0) e[f.key] = 'Must be greater than 0'
    else if (f.int && !Number.isInteger(x)) e[f.key] = 'Must be a whole number'
    else if (f.max !== undefined && x > f.max) e[f.key] = `Must be ≤ ${f.max}`
  }
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate()) return
  busy.value = true
  try {
    const body: Record<string, string | number | null> = {}
    for (const f of fields) {
      const raw = str(form[f.key])
      body[f.key] = raw === '' ? null : f.int ? Number.parseInt(raw, 10) : raw
    }
    settings.value = await call<RiskSettings>('risk.save', { body, save: true })
    await refreshStatus()
  } catch (err: any) {
    const fe = (err?.data?.data ?? err?.data)?.error?.fields
    if (fe) errors.value = fe
  } finally { busy.value = false }
}

const breached = computed(() => status.value?.limits.filter(l => l.breached) ?? [])
const warnings = computed(() => status.value?.limits.filter(l => !l.breached && l.warning) ?? [])
</script>

<template>
  <div class="space-y-5">
    <div v-if="breached.length" class="flex items-start gap-3 rounded-xl border border-loss/40 bg-loss/10 p-4" role="alert">
      <UiIcon name="alert" class="mt-0.5 text-loss" :size="20" />
      <div>
        <div class="font-semibold text-loss">{{ breached.length === 1 ? 'A risk limit is breached' : `${breached.length} risk limits are breached` }}</div>
        <p class="mt-0.5 text-[13px]">{{ breached.map(b => b.label).join(' · ') }}. Your own rules say: stop, step away, and review before the next trade.</p>
      </div>
    </div>
    <div v-else-if="warnings.length" class="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn/10 p-4" role="status">
      <UiIcon name="alert" class="mt-0.5 text-warn" :size="20" />
      <div>
        <div class="font-semibold text-warn">Approaching your limits</div>
        <p class="mt-0.5 text-[13px]">{{ warnings.map(b => b.label).join(' · ') }} at 80% or more of the limit. Size down.</p>
      </div>
    </div>

    <section class="card p-5">
      <div class="flex items-center justify-between">
        <div>
          <h2 class="font-semibold">Live status</h2>
          <p class="text-xs text-muted">Today, this week and this month in IST. <span v-if="status">Updated {{ dateTime(status.asOf) }}.</span></p>
        </div>
        <button class="btn-ghost px-2.5 py-1.5 text-xs" :disabled="statusPending" @click="refreshStatus()">Refresh</button>
      </div>
      <div v-if="statusPending && !status" class="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div v-for="i in 7" :key="i" class="h-[92px] animate-pulse rounded-lg bg-raised" />
      </div>
      <UiEmptyState v-else-if="statusError" tone="error" title="Couldn't load risk status" :description="apiErrorMessage(statusError)">
        <button class="btn-outline" @click="refreshStatus()">Retry</button>
      </UiEmptyState>
      <div v-else-if="status" class="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <RiskLimitMeter v-for="l in status.limits" :key="l.key" :limit="l" />
      </div>
    </section>

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <section class="card p-5">
        <h2 class="font-semibold">Your risk rules</h2>
        <p class="text-xs text-muted">Leave a field empty to disable that limit.</p>
        <UiEmptyState v-if="settingsError" tone="error" title="Couldn't load settings" :description="apiErrorMessage(settingsError)">
          <button class="btn-outline" @click="refreshSettings()">Retry</button>
        </UiEmptyState>
        <form v-else class="mt-4 grid gap-4 sm:grid-cols-2" :class="settingsPending ? 'pointer-events-none opacity-60' : ''" @submit.prevent="save">
          <label v-for="f in fields" :key="f.key" class="block">
            <span class="label">{{ f.label }}</span>
            <div class="relative mt-1.5">
              <span v-if="f.unit === '₹'" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
              <input v-model="form[f.key]" type="number" :step="f.int ? 1 : 'any'" min="0" class="field num" :class="[f.unit === '₹' ? 'pl-7' : '', f.unit === '%' || f.unit === 'R' ? 'pr-8' : '', errors[f.key] ? 'border-loss' : '']" placeholder="Off">
              <span v-if="f.unit === '%' || f.unit === 'R'" class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">{{ f.unit }}</span>
            </div>
            <span v-if="errors[f.key]" class="mt-1 block text-xs text-loss">{{ errors[f.key] }}</span>
            <span v-else class="mt-1 block text-[11px] text-muted">{{ f.hint }}</span>
          </label>
          <div class="flex justify-end gap-2 sm:col-span-2">
            <button type="button" class="btn-ghost" :disabled="!dirty || busy" @click="load(settings ?? null); errors = {}">Reset</button>
            <button type="submit" class="btn-primary" :disabled="!dirty || busy">{{ busy ? 'Saving…' : 'Save rules' }}</button>
          </div>
        </form>
      </section>

      <section class="space-y-3">
        <div>
          <h2 class="font-semibold">Calculators</h2>
          <p class="text-xs text-muted">Plan the trade before you place it.</p>
        </div>
        <RiskCalculators :default-capital="defaultCapital" :lot-size="lotSize" :default-risk-pct="settings?.riskPerTradePct ? toNum(settings.riskPerTradePct) : null" />
      </section>
    </div>
  </div>
</template>
