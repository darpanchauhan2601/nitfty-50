<script setup lang="ts">
import { TRADE_IMAGE_COLUMNS } from '~/shared/records'
/**
 * Settings → Backup & restore. Export reads every record type through get-data; restore upserts them back
 * through save-data {action:'saveMany'} (by type + id, so it never duplicates). See services/backup.ts.
 */
import type { RecordType } from '~/shared/records'
import { backupFileName, batches, buildBackup, CORE_TYPES, RESTORE_ORDER, validateBackup, type BackupCheck } from '~/services/backup'
import { useRepo } from '~/services/repo'

const ui = useUiStore()
const repo = useRepo()

const LABELS: Record<RecordType, string> = {
  trade: 'Trades', file: 'Screenshots', strategy: 'Strategies', setup: 'Setups', watchlist: 'Watchlists', watchlistItem: 'Watchlist items',
  account: 'Accounts', accountTxn: 'Account transactions', dailyNote: 'Daily notes', risk: 'Risk settings', settings: 'Preferences', importJob: 'Import history',
}

/* ---------- export ---------- */
const includeFiles = ref(false)
const exporting = ref(false)
const exportStep = ref('')
const lastExport = ref<{ name: string; total: number; bytes: number } | null>(null)

async function exportBackup() {
  exporting.value = true
  try {
    const types = includeFiles.value ? [...CORE_TYPES, 'file' as RecordType] : CORE_TYPES
    const records: Partial<Record<RecordType, any[]>> = {}
    for (const t of types) { exportStep.value = `Reading ${LABELS[t].toLowerCase()}…`; records[t] = await repo.fetchAll(t) }
    // Chart at entry / exit live in their own columns, returned only one trade at a time.
    if (includeFiles.value) {
      const trades = records.trade ?? []
      for (const [i, tr] of trades.entries()) {
        exportStep.value = `Reading trade charts ${i + 1}/${trades.length}…`
        const full = await repo.fetchOne<any>('trade', tr.id).catch(() => null)
        for (const k of TRADE_IMAGE_COLUMNS) if (typeof full?.[k] === 'string') tr[k] = full[k]
      }
    }
    const backup = buildBackup(records, { includesFiles: includeFiles.value })
    const text = JSON.stringify(backup, null, 1)
    const name = backupFileName()
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    lastExport.value = { name, total: Object.values(backup.counts).reduce((s, n) => s + (n ?? 0), 0), bytes: text.length }
    ui.toast(`Backup downloaded: ${name}`, 'success')
  } catch (e) {
    ui.toast(`Backup failed: ${apiErrorMessage(e)}`, 'error')
  } finally { exporting.value = false; exportStep.value = '' }
}

/* ---------- restore ---------- */
const fileInput = ref<HTMLInputElement | null>(null)
const check = ref<(BackupCheck & { fileName: string }) | null>(null)
const restoring = ref(false)
const restoreStep = ref('')
const restored = ref<{ total: number } | null>(null)

async function onPick(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (fileInput.value) fileInput.value.value = ''
  if (!f) return
  restored.value = null
  let json: unknown = null
  try { json = JSON.parse(await f.text()) } catch { check.value = { ...validateBackup(null), errors: ['This file is not valid JSON.'], fileName: f.name }; return }
  check.value = { ...validateBackup(json), fileName: f.name }
}

async function restore() {
  const c = check.value
  if (!c?.ok || !c.total) return
  const okd = await ui.confirm({
    title: `Restore ${c.total} records?`,
    message: 'Records in the backup are saved over the ones with the same id. Records that are not in the backup are left alone. Nothing is duplicated, so it is safe to run again.',
    confirmText: 'Restore',
  })
  if (!okd) return
  restoring.value = true
  let done = 0
  try {
    for (const t of RESTORE_ORDER) {
      const rows = c.records[t] ?? []
      const parts = batches(rows, t === 'file' ? 3 * 1024 * 1024 : 4 * 1024 * 1024, t === 'file' ? 20 : 200)
      for (const [i, part] of parts.entries()) {
        restoreStep.value = `${LABELS[t]} ${parts.length > 1 ? `(${i + 1}/${parts.length})` : ''}…`
        done += await repo.putMany(t, part)
      }
    }
    restored.value = { total: done }
    ui.toast(`Restored ${done} records. Reloading…`, 'success')
    setTimeout(() => window.location.reload(), 1200)
  } catch (e) {
    ui.toast(`Restore stopped after ${done} records: ${apiErrorMessage(e)}. Fix the problem and run it again; it won't duplicate.`, 'error')
  } finally { restoring.value = false; restoreStep.value = '' }
}
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
</script>

<template>
  <div class="grid gap-5 xl:grid-cols-2">
    <!-- Export -->
    <section class="card p-5" aria-labelledby="bk-export">
      <h2 id="bk-export" class="font-semibold">Export backup</h2>
      <p class="mt-1 text-[13px] text-muted">Downloads every record you've saved (trades with executions, charges and journals, accounts, strategies, watchlist, daily notes, risk settings, preferences and import history) as one JSON file.</p>
      <label class="mt-4 flex min-h-[44px] items-center gap-2.5 text-[13px]">
        <input v-model="includeFiles" type="checkbox" class="h-4 w-4 accent-[rgb(var(--brand))]">
        Include screenshots and trade charts <span class="text-xs text-muted">(larger file, slower)</span>
      </label>
      <button class="btn-primary mt-3" :disabled="exporting" @click="exportBackup">
        <UiIcon name="report" :size="16" /> {{ exporting ? exportStep || 'Exporting…' : 'Download backup' }}
      </button>
      <p v-if="lastExport" class="num mt-3 text-xs text-muted">{{ lastExport.name }} · {{ lastExport.total }} records · {{ kb(lastExport.bytes) }}</p>
    </section>

    <!-- Restore -->
    <section class="card p-5" aria-labelledby="bk-restore">
      <h2 id="bk-restore" class="font-semibold">Restore backup</h2>
      <p class="mt-1 text-[13px] text-muted">Choose a <span class="font-mono text-xs">darpan-trade-backup-*.json</span> file. You'll see what's inside before anything is saved.</p>
      <button class="btn-outline mt-4" :disabled="restoring" @click="fileInput?.click()"><UiIcon name="upload" :size="16" /> Choose backup file</button>
      <input ref="fileInput" type="file" accept="application/json,.json" class="hidden" aria-label="Backup file" @change="onPick">

      <div v-if="check" class="mt-4 rounded-lg border border-line">
        <div class="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <span class="truncate text-[13px] font-medium">{{ check.fileName }}</span>
          <span class="num shrink-0 text-xs text-muted">{{ check.exportedAt ? `exported ${dateTime(check.exportedAt)}` : '' }}</span>
        </div>
        <ul v-if="check.errors.length" class="space-y-1 px-4 py-3 text-xs text-loss" role="alert">
          <li v-for="e in check.errors.slice(0, 8)" :key="e">{{ e }}</li>
          <li v-if="check.errors.length > 8">…and {{ check.errors.length - 8 }} more</li>
        </ul>
        <table v-if="check.total" class="w-full text-[13px]" aria-label="Records in this backup">
          <tbody>
            <tr v-for="t in RESTORE_ORDER.filter(t => check!.counts[t] !== undefined)" :key="t" class="border-b border-line/60 last:border-0">
              <td class="px-4 py-1.5 text-muted">{{ LABELS[t] }}</td><td class="num px-4 py-1.5 text-right">{{ check.counts[t] }}</td>
            </tr>
            <tr class="bg-raised/40"><td class="px-4 py-2 font-medium">Total</td><td class="num px-4 py-2 text-right font-medium">{{ check.total }}</td></tr>
          </tbody>
        </table>
        <ul v-if="check.warnings.length" class="space-y-1 border-t border-line px-4 py-3 text-xs text-warn">
          <li v-for="w in check.warnings.slice(0, 6)" :key="w">{{ w }}</li>
        </ul>
        <div class="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
          <span class="text-xs text-muted">{{ restoring ? restoreStep : check.ok ? 'Upserts by id. Safe to run twice.' : 'Fix the file and choose it again.' }}</span>
          <button class="btn-primary" :disabled="!check.ok || !check.total || restoring" @click="restore">{{ restoring ? 'Restoring…' : 'Restore' }}</button>
        </div>
      </div>
      <p v-if="restored" class="num mt-3 text-xs text-gain">Restored {{ restored.total }} records.</p>
    </section>
  </div>
</template>
