<script setup lang="ts">
import type { TradingAccount } from '~/types/domain'
import { CHARGE_KINDS } from '~/types/domain'
import type { AppSettings, ChargeTemplateItem } from '~/types/reports'
import { THEMES, themeById } from '~/utils/themes'
import { CHART_STYLES, chartStyleById } from '~/utils/chartStyles'
import { FONT_SETS, fontById, fontStacks } from '~/utils/fonts'

const { call } = useApi()
const ui = useUiStore()

const { data: accounts } = await useAsyncData('settings-accounts', () => call<TradingAccount[]>('account.list', { hideSnackbar: true }), { default: () => [] as TradingAccount[] })
const { data: settings, pending, error, refresh } = await useAsyncData('settings', () => call<AppSettings>('settings.get', { hideSnackbar: true }))

const form = reactive<AppSettings>({ defaultAccountId: null, defaultRiskPct: '1', currency: 'INR', timezone: 'Asia/Kolkata', theme: 'dark', chartStyle: null, font: null, chargeTemplate: [], niftyLotSize: null })
const errors = ref<Record<string, string>>({})
const saving = ref(false)

watch(settings, (s) => {
  if (!s) return
  Object.assign(form, { ...s, chartStyle: s.chartStyle ?? null, font: s.font ?? null, niftyLotSize: s.niftyLotSize ?? null, chargeTemplate: (s.chargeTemplate ?? []).map(c => ({ ...c })) })
}, { immediate: true })

const dirty = computed(() => !!settings.value && JSON.stringify({ ...form, updatedAt: undefined }) !== JSON.stringify({ ...settings.value, updatedAt: undefined }))

function addCharge() {
  const used = new Set(form.chargeTemplate.map(c => c.kind))
  form.chargeTemplate.push({ kind: CHARGE_KINDS.find(k => !used.has(k.v))?.v ?? 'OTHER', mode: 'FLAT', value: '' })
}
function removeCharge(i: number) { form.chargeTemplate.splice(i, 1) }

function validate() {
  const e: Record<string, string> = {}
  const r = Number(form.defaultRiskPct)
  if (!/^\d+(\.\d{1,2})?$/.test(String(form.defaultRiskPct)) || r <= 0 || r > 100) e.defaultRiskPct = 'Enter a % between 0.01 and 100'
  const lot = form.niftyLotSize === null ? '' : String(form.niftyLotSize).trim()
  if (lot && !/^[1-9]\d*$/.test(lot)) e.niftyLotSize = 'Enter a whole number above 0'
  form.chargeTemplate.forEach((c: ChargeTemplateItem, i: number) => {
    if (!c.kind.trim()) e[`charge${i}`] = 'Name required'
    else if (!/^\d+(\.\d{1,6})?$/.test(String(c.value))) e[`charge${i}`] = 'Enter a non-negative number'
  })
  errors.value = e
  return !Object.keys(e).length
}

async function save() {
  if (!validate()) return
  saving.value = true
  try {
    const saved = await call<AppSettings>('settings.save', {
      body: { defaultAccountId: form.defaultAccountId, defaultRiskPct: String(form.defaultRiskPct), currency: 'INR', timezone: 'Asia/Kolkata', theme: form.theme, chartStyle: form.chartStyle || null, font: form.font || null, niftyLotSize: form.niftyLotSize === null || String(form.niftyLotSize).trim() === '' ? null : String(form.niftyLotSize).trim(), chargeTemplate: form.chargeTemplate.map(c => ({ kind: c.kind.trim(), mode: c.mode, value: String(c.value) })) },
      save: true,
    })
    settings.value = saved
    ui.setTheme(saved.theme)
    ui.setChartStyle(saved.chartStyle ?? null)
    ui.setFont(saved.font ?? null)
  } catch (e: any) {
    const f = (e?.data?.data ?? e?.data)?.error?.fields
    if (f) errors.value = Object.fromEntries(Object.entries(f as Record<string, string>).map(([k, v]) => [k.replace(/^chargeTemplate\.(\d+)\..*$/, 'charge$1'), v]))
  } finally {
    saving.value = false
  }
}

function setTheme(id: string) { form.theme = id; ui.setTheme(id) }
const activeTheme = computed(() => themeById(form.theme).id)
function setFont(id: string | null) { form.font = id; ui.setFont(id) }
const themeFont = computed(() => fontById(themeById(form.theme).font))
const activeFont = computed(() => form.font ?? null)
function setChartStyle(id: string | null) { form.chartStyle = id; ui.setChartStyle(id) }
const themeChartStyle = computed(() => chartStyleById(themeById(form.theme).chartStyle))
/** Sample week for the live preview (not your data). */
const preview = computed(() => {
  const c = chartColors(ui.theme)
  const pnl = [1800, -900, 2600, -1400, 3100, 1200, -600]
  let run = 0
  return {
    tooltip: false,
    grid: { left: 4, right: 8, top: 10, bottom: 4 },
    xAxis: { type: 'category', data: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Mon', 'Tue'] },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => `${v / 1000}K` } },
    series: [
      { type: 'bar', barMaxWidth: 18, data: pnl.map(v => ({ value: v, itemStyle: { color: v >= 0 ? c.gain : c.loss } })) },
      { type: 'line', showSymbol: false, data: pnl.map(v => (run += v)), lineStyle: { color: c.brand }, areaStyle: { color: c.brand } },
    ],
  }
})
</script>

<template>
  <section class="card min-w-0">
    <div class="flex items-center justify-between border-b border-line px-4 py-3">
      <div>
        <h2 class="font-semibold">Preferences</h2>
        <p class="text-xs text-muted">Defaults used when you add trades and size positions.</p>
      </div>
      <button class="btn-primary" :disabled="saving || !dirty" @click="save">{{ saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved' }}</button>
    </div>

    <div v-if="pending && !settings" class="space-y-3 p-4"><div v-for="i in 3" :key="i" class="h-10 animate-pulse rounded-lg bg-raised" /></div>
    <UiEmptyState v-else-if="error" tone="error" title="Couldn't load settings" :description="apiErrorMessage(error)">
      <button class="btn-outline" @click="refresh()">Retry</button>
    </UiEmptyState>

    <div v-else class="divide-y divide-line">
      <div class="grid gap-4 p-4 md:grid-cols-2">
        <label class="block">
          <span class="label">Default account</span>
          <select v-model="form.defaultAccountId" class="field mt-1.5">
            <option :value="null">None</option>
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label class="block">
          <span class="label">Default risk per trade (%)</span>
          <input v-model="form.defaultRiskPct" inputmode="decimal" class="field num mt-1.5">
          <span v-if="errors.defaultRiskPct" class="mt-1 block text-xs text-loss">{{ errors.defaultRiskPct }}</span>
        </label>
        <label class="block">
          <span class="label">NIFTY lot size (units per lot)</span>
          <input v-model="form.niftyLotSize" inputmode="numeric" class="field num mt-1.5" placeholder="e.g. 75" :aria-invalid="!!errors.niftyLotSize">
          <span v-if="errors.niftyLotSize" class="mt-1 block text-xs text-loss">{{ errors.niftyLotSize }}</span>
          <span v-else class="mt-1 block text-xs text-muted">Pre-fills Add Trade. Each trade keeps its own lot size, so changing this never alters old trades.</span>
        </label>
        <div>
          <span class="label">Currency</span>
          <div class="field mt-1.5 cursor-default text-muted">INR (₹)</div>
        </div>
        <div>
          <span class="label">Timezone</span>
          <div class="field mt-1.5 cursor-default text-muted">Asia/Kolkata (IST). All calendar and time analytics use IST.</div>
        </div>
        <div class="md:col-span-2">
          <span id="theme-label" class="label">Theme</span>
          <p class="text-xs text-muted">Green is always profit and red is always loss. Saved with your preferences.</p>
          <div class="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-3" role="radiogroup" aria-labelledby="theme-label">
            <button
              v-for="t in THEMES" :key="t.id" type="button" role="radio" :aria-checked="activeTheme === t.id"
              class="flex min-h-[44px] items-center gap-3 rounded-lg border p-2.5 text-left transition"
              :class="activeTheme === t.id ? 'border-brand ring-1 ring-brand' : 'border-line hover:border-muted'"
              @click="setTheme(t.id)"
            >
              <span class="flex h-9 w-12 shrink-0 flex-col justify-between overflow-hidden rounded-md border p-1" :style="{ background: t.tokens.surface, borderColor: t.tokens.line }" aria-hidden="true">
                <span class="h-1.5 w-7 rounded-sm" :style="{ background: t.tokens.ink }" />
                <span class="flex gap-0.5">
                  <span class="h-2 flex-1 rounded-sm" :style="{ background: t.tokens.brand }" />
                  <span class="h-2 flex-1 rounded-sm" :style="{ background: t.tokens.gain }" />
                  <span class="h-2 flex-1 rounded-sm" :style="{ background: t.tokens.loss }" />
                </span>
              </span>
              <span class="min-w-0">
                <span class="block truncate text-[13px] font-medium">{{ t.name }}</span>
                <span class="block truncate text-[11px] text-muted">{{ t.mode === 'dark' ? 'Dark' : 'Light' }} · {{ t.source }}</span>
              </span>
            </button>
          </div>
        </div>
        <div class="md:col-span-2">
          <span id="font-label" class="label">Font</span>
          <p class="text-xs text-muted">Letters for text, headings and numbers. Numbers always line up in columns. Each theme has its own; pick one here to use it with any theme.</p>
          <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-labelledby="font-label">
            <button
              v-for="fs in [null, ...FONT_SETS]" :key="fs?.id ?? 'theme'" type="button" role="radio" :aria-checked="activeFont === (fs?.id ?? null)"
              class="min-h-[44px] rounded-lg border p-2.5 text-left transition"
              :class="activeFont === (fs?.id ?? null) ? 'border-brand ring-1 ring-brand' : 'border-line hover:border-muted'"
              @click="setFont(fs?.id ?? null)"
            >
              <span class="block truncate text-[15px] font-semibold" :style="{ fontFamily: fontStacks(fs ?? themeFont).heading }">{{ fs ? fs.name : `Match theme · ${themeFont.name}` }}</span>
              <span class="mt-0.5 block truncate text-[13px] text-muted" :style="{ fontFamily: fontStacks(fs ?? themeFont).sans }">Bought NIFTY 24500 CE on a support touch</span>
              <span class="mt-0.5 block truncate text-[13px] text-gain" :style="{ fontFamily: fontStacks(fs ?? themeFont).mono, fontVariantNumeric: 'tabular-nums' }">+₹4,734.50 · 120.50 → 150.00</span>
              <span class="mt-1 block truncate text-[11px] text-muted">{{ (fs ?? themeFont).source }}</span>
            </button>
          </div>
        </div>
        <div class="md:col-span-2">
          <span id="chart-style-label" class="label">Chart style</span>
          <p class="text-xs text-muted">How lines, fills, bars and grids are drawn on every chart. Each theme has its own; pick one here to use it with any theme.</p>
          <div class="mt-2 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div class="flex flex-wrap content-start gap-1.5" role="radiogroup" aria-labelledby="chart-style-label">
              <button type="button" role="radio" :aria-checked="!form.chartStyle" class="pill" :class="!form.chartStyle ? 'pill-on' : ''" @click="setChartStyle(null)">Match theme · {{ themeChartStyle.name }}</button>
              <button v-for="cs in CHART_STYLES" :key="cs.id" type="button" role="radio" :aria-checked="form.chartStyle === cs.id" class="pill" :class="form.chartStyle === cs.id ? 'pill-on' : ''" :title="`${cs.hint} · ${cs.source}`" @click="setChartStyle(cs.id)">{{ cs.name }}</button>
              <p class="w-full pt-1 text-xs text-muted">{{ ui.chartStyle.hint }} <span class="opacity-70">· from ui-ux-pro-max “{{ ui.chartStyle.source }}”</span></p>
            </div>
            <div class="rounded-lg border border-line bg-bg/40 p-2" aria-label="Chart style preview (sample data)">
              <UiChart :option="preview" height="150px" />
              <p class="px-1 text-[11px] text-muted">Preview with sample data</p>
            </div>
          </div>
        </div>
      </div>

      <div class="p-4">
        <div class="mb-3 flex items-center justify-between">
          <div>
            <div class="font-medium">Default charges template</div>
            <p class="text-xs text-muted">Pre-fills charges on new trades. Flat ₹ per trade, or % of turnover.</p>
          </div>
          <button class="btn-outline px-2.5 py-1.5 text-xs" @click="addCharge"><UiIcon name="plus" :size="14" /> Add charge</button>
        </div>
        <div v-if="!form.chargeTemplate.length" class="rounded-lg border border-dashed border-line px-4 py-6 text-center text-xs text-muted">No default charges. Charges will be entered per trade.</div>
        <div v-else class="space-y-2">
          <div v-for="(c, i) in form.chargeTemplate" :key="i" class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,140px)_minmax(0,110px)_auto] items-start gap-2">
            <div>
              <select v-model="c.kind" class="field py-1.5" :aria-label="`Charge ${i + 1} name`" :aria-invalid="!!errors[`charge${i}`]">
                <option v-if="!CHARGE_KINDS.some(k => k.v === c.kind)" :value="c.kind">{{ c.kind }} (old)</option>
                <option v-for="k in CHARGE_KINDS" :key="k.v" :value="k.v">{{ k.l }}</option>
              </select>
              <span v-if="errors[`charge${i}`]" class="mt-1 block text-xs text-loss">{{ errors[`charge${i}`] }}</span>
            </div>
            <select v-model="c.mode" class="field py-1.5" :aria-label="`Charge ${i + 1} type`"><option value="FLAT">Flat ₹</option><option value="PCT_TURNOVER">% of turnover</option></select>
            <input v-model="c.value" inputmode="decimal" :aria-label="`Charge ${i + 1} value`" class="field num py-1.5" :placeholder="c.mode === 'FLAT' ? '20' : '0.025'">
            <button class="btn-ghost p-2 text-muted hover:text-loss" :aria-label="`Remove charge ${i + 1}`" @click="removeCharge(i)"><UiIcon name="x" :size="14" /></button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
