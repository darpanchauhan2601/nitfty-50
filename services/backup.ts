/**
 * Full JSON backup / restore of every record type, through the existing get-data / save-data services.
 * Pure helpers (build, validate, batch) live here and are unit-tested; Settings → Backup does the I/O.
 *
 * File format (version 1):
 * { "app": "darpan-trade", "kind": "backup", "version": 1, "exportedAt": ISO, "includesFiles": bool,
 *   "counts": { "<type>": n }, "records": { "<type>": [ {…record…} ] } }
 *
 * Restore is an upsert by (type, id) via saveMany, so running it twice never duplicates anything.
 * Records keep their original createdAt/updatedAt.
 */
import { RECORD_TYPES, type BaseRecord, type RecordType } from '~/shared/records'

export const BACKUP_APP = 'darpan-trade'
export const BACKUP_VERSION = 1
/** Everything except screenshots, which are optional because they're large. */
export const CORE_TYPES = RECORD_TYPES.filter(t => t !== 'file') as RecordType[]

export interface BackupFile {
  app: typeof BACKUP_APP
  kind: 'backup'
  version: number
  exportedAt: string
  includesFiles: boolean
  counts: Partial<Record<RecordType, number>>
  records: Partial<Record<RecordType, BaseRecord[]>>
}

export function buildBackup(records: Partial<Record<RecordType, BaseRecord[]>>, opts: { includesFiles: boolean; now?: Date }): BackupFile {
  const clean: Partial<Record<RecordType, BaseRecord[]>> = {}
  const counts: Partial<Record<RecordType, number>> = {}
  for (const t of RECORD_TYPES) {
    if (t === 'file' && !opts.includesFiles) continue
    const list = (records[t] ?? []).filter(r => r && typeof r.id === 'string' && !(r as any).deletedAt)
    clean[t] = list
    counts[t] = list.length
  }
  return { app: BACKUP_APP, kind: 'backup', version: BACKUP_VERSION, exportedAt: (opts.now ?? new Date()).toISOString(), includesFiles: opts.includesFiles, counts, records: clean }
}

/** darpan-trade-backup-YYYY-MM-DD.json (IST date). */
export function backupFileName(now = new Date()): string {
  return `darpan-trade-backup-${new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)}.json`
}

export interface BackupCheck {
  ok: boolean
  errors: string[]
  warnings: string[]
  exportedAt: string | null
  counts: Partial<Record<RecordType, number>>
  total: number
  records: Partial<Record<RecordType, BaseRecord[]>>
}

/** Validates a parsed backup. Unknown record types are skipped with a warning; bad records are errors. */
export function validateBackup(json: unknown): BackupCheck {
  const out: BackupCheck = { ok: false, errors: [], warnings: [], exportedAt: null, counts: {}, total: 0, records: {} }
  const j = json as Partial<BackupFile> | null
  if (!j || typeof j !== 'object' || Array.isArray(j)) { out.errors.push('This is not a darpan-trade backup file.'); return out }
  if (j.app !== BACKUP_APP || j.kind !== 'backup') { out.errors.push('This is not a darpan-trade backup file (missing "app": "darpan-trade").'); return out }
  if (typeof j.version !== 'number' || j.version > BACKUP_VERSION) { out.errors.push(`Backup version ${String(j.version)} is newer than this app understands (${BACKUP_VERSION}).`); return out }
  if (!j.records || typeof j.records !== 'object' || Array.isArray(j.records)) { out.errors.push('The backup has no "records" section.'); return out }
  out.exportedAt = typeof j.exportedAt === 'string' ? j.exportedAt : null

  for (const [type, list] of Object.entries(j.records)) {
    if (!(RECORD_TYPES as readonly string[]).includes(type)) { out.warnings.push(`Skipping unknown record type "${type}".`); continue }
    if (!Array.isArray(list)) { out.errors.push(`"${type}" must be a list of records.`); continue }
    const seen = new Set<string>()
    const good: BaseRecord[] = []
    list.forEach((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r) || typeof (r as any).id !== 'string' || !(r as any).id) { out.errors.push(`${type} #${i + 1} has no id.`); return }
      if (seen.has((r as any).id)) { out.warnings.push(`${type} "${(r as any).id}" appears twice; the last copy wins.`); good.splice(good.findIndex(g => g.id === (r as any).id), 1) }
      seen.add((r as any).id)
      good.push(r as BaseRecord)
    })
    const declared = j.counts?.[type as RecordType]
    if (typeof declared === 'number' && declared !== list.length) out.warnings.push(`${type}: the file says ${declared} records but contains ${list.length}.`)
    out.records[type as RecordType] = good
    out.counts[type as RecordType] = good.length
    out.total += good.length
  }
  if (!out.total && !out.errors.length) out.warnings.push('The backup contains no records.')
  out.ok = out.errors.length === 0
  return out
}

/**
 * Splits records into saveMany batches that stay well under the 12 MB /api/journal body limit
 * (by serialized size, and at most `maxCount` records per batch).
 */
export function batches<T>(rows: T[], maxBytes = 4 * 1024 * 1024, maxCount = 200): T[][] {
  const out: T[][] = []
  let cur: T[] = [], size = 0
  for (const r of rows) {
    const n = JSON.stringify(r).length
    if (cur.length && (size + n > maxBytes || cur.length >= maxCount)) { out.push(cur); cur = []; size = 0 }
    cur.push(r); size += n
  }
  if (cur.length) out.push(cur)
  return out
}

/** Restore order: referenced records first (accounts, strategies…), trades after, files last. */
export const RESTORE_ORDER: RecordType[] = ['settings', 'account', 'accountTxn', 'strategy', 'setup', 'risk', 'watchlist', 'watchlistItem', 'dailyNote', 'importJob', 'trade', 'file']
