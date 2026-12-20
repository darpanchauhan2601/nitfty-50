<script setup lang="ts">
import type { TradingAccount } from '~/types/domain'
import { contractLabel, parseExpiryDate, parseNiftySymbol } from '~/utils/nifty'
import type { ImportCommitResponse, ImportField, ImportPreviewResponse, ImportPreviewRow, ImportRowInput, ImportRowStatus } from '~/types/reports'

definePageMeta({ title: 'Import Data' })
useHead({ title: 'Import · Ledger' })

const { call } = useApi()
const ui = useUiStore()

/* ================= field definitions & auto-mapping ================= */
interface FieldDef { key: ImportField; label: string; required?: boolean; hint?: string; aliases: string[] }
const FIELDS: FieldDef[] = [
  { key: 'symbol', label: 'Symbol', hint: 'e.g. NIFTY26D1624500CE. Or map Expiry, Strike and CE/PE', aliases: ['symbol', 'tradingsymbol', 'scrip', 'instrument', 'ticker', 'contract', 'script'] },
  { key: 'expiry', label: 'Expiry', hint: 'Needed for monthly symbols (NIFTY26DEC…)', aliases: ['expiry', 'expirydate', 'expdate', 'exp'] },
  { key: 'strike', label: 'Strike', aliases: ['strike', 'strikeprice', 'strk'] },
  { key: 'optionType', label: 'CE / PE', aliases: ['optiontype', 'opttype', 'cepe', 'callput', 'right'] },
  { key: 'direction', label: 'Position (BUY/SELL)', required: true, hint: 'BUY/SELL or B/S', aliases: ['direction', 'side', 'tradetype', 'buysell', 'type', 'transactiontype', 'action', 'position'] },
  { key: 'entryAt', label: 'Entry date/time', required: true, hint: 'IST if no timezone', aliases: ['entrydate', 'entrytime', 'entrydatetime', 'opentime', 'opendate', 'buydate', 'tradedate', 'date', 'datetime', 'orderexecutiontime', 'executiontime'] },
  { key: 'exitAt', label: 'Exit date/time', aliases: ['exitdate', 'exittime', 'exitdatetime', 'closetime', 'closedate', 'selldate'] },
  { key: 'entryPrice', label: 'Entry price', required: true, aliases: ['entryprice', 'buyprice', 'openprice', 'avgbuyprice', 'buyavg', 'entry', 'price', 'avgprice', 'tradeprice'] },
  { key: 'exitPrice', label: 'Exit price', aliases: ['exitprice', 'sellprice', 'closeprice', 'avgsellprice', 'sellavg', 'exit'] },
  { key: 'quantity', label: 'Quantity (units)', hint: 'Or map Lots instead', aliases: ['quantity', 'qty', 'totalqty', 'shares', 'units', 'filledqty', 'tradedqty'] },
  { key: 'lots', label: 'Lots', aliases: ['lots', 'lot', 'nooflots', 'numlots'] },
  { key: 'lotSize', label: 'Lot size', hint: 'Defaults to Settings → NIFTY lot size', aliases: ['lotsize', 'marketlot', 'multiplier', 'contractsize'] },
  { key: 'charges', label: 'Charges (₹)', hint: 'Brokerage + taxes', aliases: ['charges', 'brokerage', 'fees', 'commission', 'totalcharges', 'taxes'] },
  { key: 'strategy', label: 'Strategy', aliases: ['strategy', 'setup', 'system', 'playbook'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'remarks', 'comment', 'comments', 'description'] },
]
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function autoMap(headers: string[]): Record<ImportField, string> {
  const out = {} as Record<ImportField, string>
  const used = new Set<string>()
  for (const f of FIELDS) {
    // exact alias match first, then "contains" match
    const exact = headers.find(h => !used.has(h) && f.aliases.includes(norm(h)))
    const fuzzy = exact ?? headers.find(h => !used.has(h) && f.aliases.some(a => a.length > 3 && norm(h).includes(a)))
    out[f.key] = fuzzy ?? ''
    if (fuzzy) used.add(fuzzy)
  }
  return out
}

/* ================= presets (localStorage, UI-only convenience) ================= */
const PRESET_KEY = 'tj-import-presets'
const presets = ref<Record<string, Record<ImportField, string>>>({})
onMounted(() => { try { presets.value = JSON.parse(localStorage.getItem(PRESET_KEY) || '{}') } catch { presets.value = {} } })
const presetName = ref('')
function savePreset() {
  const name = presetName.value.trim()
  if (!name) return
  presets.value = { ...presets.value, [name]: { ...mapping.value } }
  localStorage.setItem(PRESET_KEY, JSON.stringify(presets.value))
  ui.toast(`Saved mapping preset "${name}"`, 'success')
  presetName.value = ''
}
function applyPreset(name: string) {
  const p = presets.value[name]
  if (!p) return
  const m = {} as Record<ImportField, string>
  for (const f of FIELDS) m[f.key] = p[f.key] && headers.value.includes(p[f.key]) ? p[f.key] : ''
  mapping.value = m
  ui.toast(`Applied "${name}"`, 'info')
}
function deletePreset(name: string) {
  const { [name]: _, ...rest } = presets.value
  presets.value = rest
  localStorage.setItem(PRESET_KEY, JSON.stringify(rest))
}

/* ================= parsing & normalisation ================= */
const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 5000
type Step = 1 | 2 | 3 | 4
const step = ref<Step>(1)
const fileName = ref('')
const headers = ref<string[]>([])
const rawRows = ref<Record<string, string>[]>([])
const mapping = ref<Record<ImportField, string>>({} as Record<ImportField, string>)
const parsing = ref(false)
const dragOver = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

async function onFile(f: File | undefined) {
  if (!f) return
  if (!/\.(csv|xlsx|xls)$/i.test(f.name)) { ui.toast('Choose a .csv, .xlsx or .xls file', 'error'); return }
  if (f.size > MAX_BYTES) { ui.toast('File is larger than 5 MB. Split it and import in parts.', 'error'); return }
  parsing.value = true
  try {
    let rows: Record<string, string>[] = []
    if (/\.csv$/i.test(f.name)) {
      const Papa = (await import('papaparse')).default
      const text = await f.text()
      const res = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: h => h.trim() })
      if (res.errors.length && !res.data.length) throw new Error(res.errors[0]!.message)
      rows = res.data
    } else {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true })
      const ws = wb.Sheets[wb.SheetNames[0]!]!
      rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: '', raw: false, dateNF: 'yyyy-mm-dd hh:mm:ss' })
    }
    rows = rows.filter(r => Object.values(r).some(v => String(v ?? '').trim() !== ''))
    if (!rows.length) throw new Error('No data rows found')
    if (rows.length > MAX_ROWS) throw new Error(`File has ${rows.length} rows; the limit is ${MAX_ROWS} per import`)
    fileName.value = f.name
    headers.value = Object.keys(rows[0]!).filter(h => h && !/^__EMPTY/.test(h))
    rawRows.value = rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '').trim()])))
    mapping.value = autoMap(headers.value)
    server.value = null
    step.value = 2
  } catch (e: any) {
    ui.toast(`Couldn't read file: ${e?.message ?? e}`, 'error')
  } finally {
    parsing.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

const cleanNum = (s: string) => s.replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1')
const isNum = (s: string) => /^-?\d+(\.\d+)?$/.test(s)

const DIR: Record<string, 'BUY' | 'SELL'> = { buy: 'BUY', b: 'BUY', long: 'BUY', l: 'BUY', sell: 'SELL', s: 'SELL', short: 'SELL', sh: 'SELL' }
const OPT: Record<string, 'CE' | 'PE'> = { ce: 'CE', call: 'CE', c: 'CE', pe: 'PE', put: 'PE', p: 'PE' }

/** Parse a date/time. Values without a timezone are treated as IST wall-clock. Returns UTC ISO or null. */
function parseDateTime(s: string): string | null {
  if (!s) return null
  const t = s.trim()
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(t)) { const d = new Date(t); return isNaN(+d) ? null : d.toISOString() }
  let y: number, mo: number, d: number
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](.*))?$/.exec(t)
  let timePart: string | undefined
  if (m) { y = +m[1]!; mo = +m[2]!; d = +m[3]!; timePart = m[4] }
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[ T,]+(.*))?$/.exec(t))) { d = +m[1]!; mo = +m[2]!; y = +m[3]!; if (y < 100) y += 2000; timePart = m[4] }
  else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]+(\d{2,4})(?:[ T,]+(.*))?$/.exec(t))) {
    const mi = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2]!.toLowerCase())
    if (mi < 0) return null
    d = +m[1]!; mo = mi + 1; y = +m[3]!; if (y < 100) y += 2000; timePart = m[4]
  } else return null
  let hh = 0, mm = 0, ss = 0
  if (timePart) {
    const tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(timePart.trim())
    if (!tm) return null
    hh = +tm[1]!; mm = +tm[2]!; ss = +(tm[3] ?? 0)
    if (tm[4]) { const pm = tm[4].toLowerCase() === 'pm'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12 }
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return null
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`
  const dt = new Date(iso)
  if (isNaN(+dt) || dt.getUTCDate() === undefined) return null
  // reject roll-over dates like 31-02
  const back = utcToIstLocal(dt.toISOString())
  if (back.slice(0, 10) !== iso.slice(0, 10)) return null
  return dt.toISOString()
}

interface LocalRow { input: ImportRowInput; errors: string[] }
const mappedOk = computed(() => FIELDS.filter(f => f.required).every(f => mapping.value[f.key])
  && (!!mapping.value.symbol || (!!mapping.value.expiry && !!mapping.value.strike && !!mapping.value.optionType))
  && (!!mapping.value.quantity || !!mapping.value.lots))

const localRows = computed<LocalRow[]>(() => rawRows.value.map((raw, i) => {
  const get = (k: ImportField) => (mapping.value[k] ? raw[mapping.value[k]] ?? '' : '')
  const errors: string[] = []
  const input: ImportRowInput = { rowNumber: i + 2 } // +2: header row + 1-based

  // Contract: a broker symbol and/or expiry + strike + CE/PE. The NIFTY-only check happens in import.preview.
  const symbol = get('symbol').toUpperCase().trim()
  if (symbol) input.symbol = symbol
  if (get('expiry')) {
    // Day-first Indian formats first (16-12-2026, 16/12/26, 16-Dec-2026), then anything the date parser understands.
    const day = parseExpiryDate(get('expiry'))
    const ex = day ?? parseDateTime(get('expiry'))
    if (!ex) errors.push(`Can't read expiry "${get('expiry')}" (use YYYY-MM-DD or DD-MM-YYYY)`)
    else input.expiry = ex.length === 10 ? ex : utcToIstLocal(ex).slice(0, 10)
  }
  if (get('strike')) input.strike = cleanNum(get('strike'))
  if (get('optionType')) {
    const o = OPT[norm(get('optionType'))]
    if (!o) errors.push(`Option type "${get('optionType')}" isn't CE/PE`); else input.optionType = o
  }
  if (!symbol && !(input.expiry && input.strike && input.optionType)) errors.push('Contract is missing: give a symbol, or expiry + strike + CE/PE')

  const dir = DIR[norm(get('direction'))]
  if (!dir) errors.push(get('direction') ? `Direction "${get('direction')}" isn't BUY/SELL` : 'Direction is missing'); else input.direction = dir

  const entryAt = parseDateTime(get('entryAt'))
  if (!entryAt) errors.push(get('entryAt') ? `Can't read entry date "${get('entryAt')}"` : 'Entry date is missing'); else input.entryAt = entryAt
  if (entryAt && new Date(entryAt) > new Date()) errors.push('Entry date is in the future')

  const ep = cleanNum(get('entryPrice'))
  if (!isNum(ep) || Number(ep) <= 0) errors.push('Entry price must be a positive number'); else input.entryPrice = ep

  const xp = cleanNum(get('exitPrice')), xa = get('exitAt')
  if (xp || xa) {
    if (!isNum(xp) || Number(xp) <= 0) errors.push('Exit price must be a positive number'); else input.exitPrice = xp
    const exitAt = parseDateTime(xa)
    if (!exitAt) errors.push(xa ? `Can't read exit date "${xa}"` : 'Exit price given without exit date'); else input.exitAt = exitAt
    if (entryAt && exitAt && exitAt < entryAt) errors.push('Exit is before entry')
  }

  // Lots × lot size is resolved in import.preview (lot size falls back to Settings).
  const q = cleanNum(get('quantity')), lots = cleanNum(get('lots')), ls = cleanNum(get('lotSize'))
  if (lots) { if (!isNum(lots) || Number(lots) <= 0) errors.push('Lots must be a positive number'); else input.lots = lots }
  if (ls) { if (!isNum(ls) || Number(ls) <= 0) errors.push('Lot size must be a positive number'); else input.lotSize = ls }
  if (q) { if (!isNum(q) || Number(q) <= 0) errors.push('Quantity must be a positive number'); else input.quantity = q }
  else if (!lots) errors.push('Quantity or lots is missing')
  if (input.lots && input.lotSize && input.quantity && Math.abs(Number(input.lots) * Number(input.lotSize) - Number(input.quantity)) > 1e-9) errors.push(`Quantity ${input.quantity} ≠ lots × lot size`)

  const ch = cleanNum(get('charges'))
  if (ch) { if (!isNum(ch) || Number(ch) < 0) errors.push('Charges must be ≥ 0'); else input.charges = ch }
  if (get('strategy')) input.strategy = get('strategy').slice(0, 80)
  if (get('notes')) input.notes = get('notes').slice(0, 2000)
  return { input, errors }
}))

const localInvalid = computed(() => localRows.value.filter(r => r.errors.length).length)
const sampleRows = computed(() => rawRows.value.slice(0, 3))

/* ================= server preview & commit ================= */
const { data: accounts } = await useAsyncData('import-accounts', () => call<TradingAccount[]>('account.list', { hideSnackbar: true }).catch(() => []), { default: () => [] as TradingAccount[] })
const accountId = ref<string | null>(null)
watch(accounts, (a) => { if (!accountId.value && a.length) accountId.value = (a.find(x => x.isDefault) ?? a[0]!).id }, { immediate: true })

const server = ref<ImportPreviewResponse | null>(null)
const previewing = ref(false)
/** Monthly broker symbols (NIFTY26DEC24500CE) have no expiry day: with this on, the month's last expiry day is assumed and flagged. */
const assumeMonthly = ref(false)
const hasMonthly = computed(() => !mapping.value.expiry && rawRows.value.some(r => { const p = mapping.value.symbol ? parseNiftySymbol(String(r[mapping.value.symbol] ?? '')) : null; return !!p && !p.expiry }))
const committing = ref(false)
const result = ref<(ImportCommitResponse & { warnings?: string[] }) | null>(null)
const statusFilter = ref<'ALL' | ImportRowStatus>('ALL')
const history = ref<{ reload: () => Promise<void> } | null>(null)

async function runPreview() {
  if (!accountId.value) { ui.toast('Create a trading account in Settings first', 'error'); return }
  previewing.value = true
  try {
    server.value = await call<ImportPreviewResponse>('import.preview', {
      body: { fileName: fileName.value, accountId: accountId.value, assumeMonthlyExpiry: assumeMonthly.value, rows: localRows.value.filter(r => !r.errors.length).map(r => r.input) },
      loader: true,
    })
    statusFilter.value = 'ALL'
    step.value = 3
    history.value?.reload()
  } catch { /* toast shown by useApi */ } finally { previewing.value = false }
}

/** Client-invalid rows merged with the server verdicts, in file order. */
const combined = computed<ImportPreviewRow[]>(() => {
  const local: ImportPreviewRow[] = localRows.value.filter(r => r.errors.length).map(r => ({ rowNumber: r.input.rowNumber, status: 'INVALID', hash: '', reasons: r.errors, data: r.input }))
  return [...local, ...(server.value?.rows ?? [])].sort((a, b) => a.rowNumber - b.rowNumber)
})
const counts = computed(() => ({
  total: rawRows.value.length,
  valid: combined.value.filter(r => r.status === 'VALID').length,
  invalid: combined.value.filter(r => r.status === 'INVALID').length,
  duplicate: combined.value.filter(r => r.status === 'DUPLICATE').length,
}))
const visibleRows = computed(() => (statusFilter.value === 'ALL' ? combined.value : combined.value.filter(r => r.status === statusFilter.value)).slice(0, 500))

async function commit() {
  if (!server.value) return
  const ok = await ui.confirm({ title: `Import ${counts.value.valid} trades?`, message: `${counts.value.invalid} invalid and ${counts.value.duplicate} duplicate rows will be skipped. You can find this import in the history afterwards.`, confirmText: 'Import trades' })
  if (!ok) return
  committing.value = true
  try {
    result.value = await call<ImportCommitResponse>('import.commit', { body: { jobId: server.value.jobId }, loader: true })
    step.value = 4
    history.value?.reload()
  } catch { /* toast shown */ } finally { committing.value = false }
}

function reset() {
  step.value = 1; fileName.value = ''; headers.value = []; rawRows.value = []; server.value = null; result.value = null
}

async function downloadTemplate() {
  const { downloadCsv } = useExport()
  await downloadCsv(
    [{ symbol: 'NIFTY26D1624500CE', expiry: '', strike: '', optionType: '', direction: 'BUY', entryAt: '16-12-2026 09:21', exitAt: '16-12-2026 10:05', entryPrice: '142.5', exitPrice: '168', quantity: '', lots: '2', lotSize: '75', charges: '64.20', strategy: 'ORB', notes: 'Clean breakout' },
     { symbol: '', expiry: '2026-12-29', strike: '24000', optionType: 'PE', direction: 'SELL', entryAt: '2026-12-22 11:02', exitAt: '2026-12-22 14:40', entryPrice: '88', exitPrice: '61.5', quantity: '75', lots: '', lotSize: '75', charges: '38.75', strategy: 'VWAP reject', notes: '' }],
    FIELDS.map(f => ({ key: f.key, label: f.key })), 'ledger-import-template')
}

const statusTone: Record<ImportRowStatus, string> = { VALID: 'bg-gain/10 text-gain', INVALID: 'bg-loss/10 text-loss', DUPLICATE: 'bg-warn/10 text-warn' }
const stepsMeta = [{ n: 1, l: 'Upload' }, { n: 2, l: 'Map columns' }, { n: 3, l: 'Review' }, { n: 4, l: 'Done' }] as const
</script>

<template>
  <div class="space-y-6">
    <!-- Stepper -->
    <ol class="flex flex-wrap items-center gap-2 text-[13px]" aria-label="Import steps">
      <template v-for="(s, i) in stepsMeta" :key="s.n">
        <li class="flex items-center gap-2" :class="step >= s.n ? 'text-ink' : 'text-muted'" :aria-current="step === s.n ? 'step' : undefined">
          <span class="grid h-6 w-6 place-items-center rounded-full text-xs font-semibold" :class="step > s.n ? 'bg-gain/15 text-gain' : step === s.n ? 'bg-brand text-bg' : 'bg-raised'">
            <UiIcon v-if="step > s.n" name="check" :size="12" /><template v-else>{{ s.n }}</template>
          </span>
          <span class="font-medium" :class="step === s.n ? '' : 'hidden sm:inline'">{{ s.l }}</span>
        </li>
        <li v-if="i < stepsMeta.length - 1" class="h-px w-4 bg-line sm:w-10" aria-hidden="true" />
      </template>
      <li class="ml-auto"><button v-if="step > 1" class="btn-ghost px-2.5 py-1 text-xs" @click="reset">Start over</button></li>
    </ol>

    <!-- 1. Upload -->
    <div v-if="step === 1" class="card p-6">
      <label
        class="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-14 text-center transition"
        :class="dragOver ? 'border-brand bg-brand/5' : 'border-line hover:border-muted/50'"
        @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false"
        @drop.prevent="dragOver = false; onFile($event.dataTransfer?.files?.[0])"
      >
        <div class="grid h-12 w-12 place-items-center rounded-xl bg-brand/10 text-brand"><UiIcon name="upload" :size="22" /></div>
        <div class="mt-4 font-medium">{{ parsing ? 'Reading file…' : 'Drop a CSV or Excel file, or click to browse' }}</div>
        <div class="mt-1 text-xs text-muted">Broker tradebooks or your own sheet · .csv .xlsx .xls · up to 5 MB / {{ MAX_ROWS.toLocaleString('en-IN') }} rows</div>
        <input ref="fileInput" type="file" accept=".csv,.xlsx,.xls" class="sr-only" :disabled="parsing" @change="onFile(($event.target as HTMLInputElement).files?.[0])">
      </label>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <span>One row = one trade (entry plus optional exit). Times without a timezone are read as IST. Re-importing the same rows is detected as duplicates.</span>
        <button class="btn-outline px-3 py-1.5 text-xs" @click="downloadTemplate">Download template</button>
      </div>
    </div>

    <!-- 2. Mapping -->
    <div v-else-if="step === 2" class="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div class="card">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <div class="font-semibold">Map columns</div>
            <div class="text-xs text-muted">{{ fileName }} · {{ rawRows.length }} rows · {{ headers.length }} columns</div>
          </div>
          <div v-if="Object.keys(presets).length" class="flex items-center gap-2">
            <select class="field w-48 py-1.5 text-xs" aria-label="Apply a saved mapping preset" @change="applyPreset(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
              <option value="">Apply saved preset…</option>
              <option v-for="(_, n) in presets" :key="n" :value="n">{{ n }}</option>
            </select>
          </div>
        </div>
        <div class="divide-y divide-line/70">
          <div v-for="f in FIELDS" :key="f.key" class="grid grid-cols-1 items-center gap-1.5 px-4 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)_minmax(0,1fr)] sm:gap-3">
            <div>
              <div :id="`map-${f.key}`" class="text-[13px] font-medium">{{ f.label }} <span v-if="f.required" class="text-loss" aria-hidden="true">*</span><span v-if="f.required" class="sr-only">(required)</span></div>
              <div v-if="f.hint" class="text-xs text-muted">{{ f.hint }}</div>
            </div>
            <select v-model="mapping[f.key]" class="field py-1.5 text-xs" :aria-labelledby="`map-${f.key}`" :aria-invalid="f.required && !mapping[f.key]" :class="f.required && !mapping[f.key] ? 'border-loss/50' : ''">
              <option value="">— not in file —</option>
              <option v-for="h in headers" :key="h" :value="h">{{ h }}</option>
            </select>
            <div class="num truncate text-xs text-muted" :title="sampleRows.map(r => r[mapping[f.key]]).join(' | ')">
              {{ mapping[f.key] ? sampleRows.map(r => r[mapping[f.key]] || '∅').join(' · ') : '' }}
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          <input v-model="presetName" class="field w-full py-1.5 text-xs sm:w-52" aria-label="Preset name" placeholder="Preset name (e.g. Zerodha F&O)" @keyup.enter="savePreset">
          <button class="btn-outline px-3 py-1.5 text-xs" :disabled="!presetName.trim()" @click="savePreset">Save mapping</button>
          <span v-for="(_, n) in presets" :key="n" class="inline-flex items-center gap-1 rounded bg-raised px-2 py-1 text-[11px] text-muted">
            {{ n }} <button class="hover:text-loss" :aria-label="`Delete preset ${n}`" @click="deletePreset(String(n))"><UiIcon name="x" :size="11" /></button>
          </span>
        </div>
      </div>

      <div class="space-y-4">
        <div class="card p-4">
          <div class="font-semibold">Pre-check</div>
          <p class="mt-1 text-xs text-muted">Rows are checked in your browser first, then the backend validates them again and detects duplicates.</p>
          <div class="mt-4 grid grid-cols-3 gap-3">
            <div class="rounded-lg bg-raised p-3"><div class="label">Rows</div><div class="num mt-1 text-lg font-semibold">{{ rawRows.length }}</div></div>
            <div class="rounded-lg bg-raised p-3"><div class="label">Look OK</div><div class="num mt-1 text-lg font-semibold text-gain">{{ mappedOk ? rawRows.length - localInvalid : '—' }}</div></div>
            <div class="rounded-lg bg-raised p-3"><div class="label">Problems</div><div class="num mt-1 text-lg font-semibold" :class="localInvalid ? 'text-loss' : ''">{{ mappedOk ? localInvalid : '—' }}</div></div>
          </div>
          <p v-if="!mappedOk" class="mt-3 flex items-start gap-2 text-xs text-warn"><UiIcon name="alert" :size="14" class="mt-px" /> Map the required fields, the contract (Symbol, or Expiry + Strike + CE/PE) and Quantity or Lots.</p>
          <ul v-else-if="localInvalid" class="mt-3 max-h-40 space-y-1 overflow-y-auto text-xs">
            <li v-for="r in localRows.filter(x => x.errors.length).slice(0, 20)" :key="r.input.rowNumber" class="text-muted"><span class="num text-loss">Row {{ r.input.rowNumber }}:</span> {{ r.errors.join('; ') }}</li>
          </ul>
        </div>
        <div class="card p-4">
          <label class="block">
            <span class="label">Import into account</span>
            <select v-model="accountId" class="field mt-1.5">
              <option v-if="!accounts.length" :value="null" disabled>No accounts. Create one in Settings.</option>
              <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>
          <label v-if="hasMonthly" class="mt-4 flex items-start gap-2.5 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2.5 text-[13px]">
            <input v-model="assumeMonthly" type="checkbox" class="mt-0.5 h-4 w-4 accent-[rgb(var(--warn))]">
            <span>
              <span class="font-medium">Assume monthly expiry</span>
              <span class="mt-0.5 block text-xs text-muted">Some symbols are monthly (e.g. NIFTY26DEC24500CE) and have no expiry day. Without an Expiry column they're rejected. Turn this on to use the month's last expiry day (Tuesday from Sep 2025, Thursday before). Each such row is flagged so you can check it against your contract note.</span>
            </span>
          </label>
          <button class="btn-primary mt-4 w-full" :disabled="!mappedOk || previewing || !accountId || localInvalid === rawRows.length" @click="runPreview">
            {{ previewing ? 'Validating…' : `Validate ${rawRows.length - localInvalid} rows` }}
          </button>
        </div>
      </div>
    </div>

    <!-- 3. Review -->
    <div v-else-if="step === 3" class="space-y-4">
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
        <button v-for="s in ([['ALL', 'Total', counts.total, ''], ['VALID', 'Ready to import', counts.valid, 'text-gain'], ['DUPLICATE', 'Duplicates', counts.duplicate, 'text-warn'], ['INVALID', 'Invalid', counts.invalid, 'text-loss']] as const)" :key="s[0]"
                class="card p-4 text-left transition duration-150" :aria-pressed="statusFilter === s[0]" :class="statusFilter === s[0] ? 'ring-2 ring-brand/40' : 'hover:bg-raised/40'" @click="statusFilter = s[0]">
          <div class="label">{{ s[1] }}</div>
          <div class="num mt-1.5 text-[22px] font-semibold" :class="s[3]">{{ s[2] }}</div>
        </button>
      </div>

      <div class="card overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-[12.5px]">
            <thead>
              <tr class="border-b border-line bg-raised/50 text-left">
                <th class="label px-3 py-2">Row</th><th class="label px-3 py-2">Status</th><th class="label px-3 py-2">Contract</th><th class="label px-3 py-2">Position</th>
                <th class="label px-3 py-2">Entry</th><th class="label px-3 py-2 text-right">Entry ₹</th><th class="label px-3 py-2">Exit</th><th class="label px-3 py-2 text-right">Exit ₹</th>
                <th class="label px-3 py-2 text-right">Qty</th><th class="label px-3 py-2">Strategy</th><th class="label px-3 py-2">Issues</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in visibleRows" :key="r.rowNumber" class="border-b border-line/60 last:border-0">
                <td class="num px-3 py-2 text-muted">{{ r.rowNumber }}</td>
                <td class="px-3 py-2"><span class="whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="statusTone[r.status]">{{ r.status }}</span></td>
                <td class="num whitespace-nowrap px-3 py-2 font-medium">{{ r.data.expiry || r.data.strike ? contractLabel({ expiry: r.data.expiry ?? null, strike: r.data.strike ?? null, optionType: (r.data.optionType as 'CE' | 'PE') ?? null }) : r.data.symbol || '—' }}</td>
                <td class="px-3 py-2" :class="r.data.direction === 'BUY' ? 'text-gain' : r.data.direction === 'SELL' ? 'text-loss' : ''">{{ r.data.direction || '—' }}</td>
                <td class="num whitespace-nowrap px-3 py-2">{{ r.data.entryAt ? dateTime(r.data.entryAt) : '—' }}</td>
                <td class="num px-3 py-2 text-right">{{ num(r.data.entryPrice ?? null) }}</td>
                <td class="num whitespace-nowrap px-3 py-2">{{ r.data.exitAt ? dateTime(r.data.exitAt) : 'Open' }}</td>
                <td class="num px-3 py-2 text-right">{{ num(r.data.exitPrice ?? null) }}</td>
                <td class="num px-3 py-2 text-right">{{ qty(r.data.quantity ?? null) }}</td>
                <td class="px-3 py-2 text-muted">{{ r.data.strategy || '—' }}</td>
                <td class="min-w-[200px] max-w-[320px] px-3 py-2 text-xs" :class="r.status === 'VALID' ? (r.reasons.length ? 'text-warn' : 'text-muted') : r.status === 'DUPLICATE' ? 'text-warn' : 'text-loss'">{{ r.reasons.join('; ') || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <UiEmptyState v-if="!visibleRows.length" title="No rows with this status" />
        <div v-if="combined.length > 500" class="border-t border-line px-4 py-2 text-xs text-muted">Showing the first 500 rows with this status.</div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <button class="btn-ghost" @click="step = 2">← Back to mapping</button>
        <button class="btn-primary" :disabled="!counts.valid || committing" @click="commit">{{ committing ? 'Importing…' : `Import ${counts.valid} trades` }}</button>
      </div>
    </div>

    <!-- 4. Done -->
    <div v-else-if="step === 4 && result" class="card">
      <UiEmptyState icon="check" :title="`Imported ${result.imported} trades`" :description="`${result.skipped + counts.invalid - (server?.counts.invalid ?? 0)} rows skipped (invalid or duplicate). This import is saved in your history below.`">
        <ul v-if="result.warnings?.length" class="mb-4 max-w-lg space-y-1 text-left text-xs text-warn">
          <li v-for="w in result.warnings" :key="w" class="flex items-start gap-2"><UiIcon name="alert" :size="14" class="mt-px shrink-0" /> {{ w }}</li>
        </ul>
        <div class="flex flex-wrap justify-center gap-2">
          <NuxtLink to="/trades" class="btn-primary">View trades</NuxtLink>
          <button class="btn-outline" @click="reset">Import another file</button>
        </div>
      </UiEmptyState>
    </div>

    <ImportHistory ref="history" />
  </div>
</template>
