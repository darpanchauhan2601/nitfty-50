import { describe, expect, it } from 'vitest'
import { RECORD_TYPES } from '../shared/records'
import { backupFileName, batches, buildBackup, CORE_TYPES, RESTORE_ORDER, validateBackup } from '../services/backup'

const trade = (id: string, extra: Record<string, unknown> = {}) => ({ id, underlying: 'NIFTY', strike: '24500', executions: [], charges: [], updatedAt: '2026-12-01T00:00:00.000Z', ...extra })

describe('backup build', () => {
  it('includes every core type, skips deleted rows, counts records', () => {
    const b = buildBackup({ trade: [trade('t1'), trade('t2', { deletedAt: 'x' })], account: [{ id: 'a1' }] }, { includesFiles: false, now: new Date('2026-12-14T10:00:00Z') })
    expect(b.app).toBe('darpan-trade')
    expect(b.version).toBe(1)
    expect(b.counts.trade).toBe(1)
    expect(b.counts.account).toBe(1)
    expect(Object.keys(b.records).sort()).toEqual([...CORE_TYPES].sort())
    expect(b.records.file).toBeUndefined()
  })
  it('includes files only when asked', () => {
    expect(buildBackup({ file: [{ id: 'f1', dataUrl: 'data:' }] }, { includesFiles: true }).counts.file).toBe(1)
  })
  it('names the file by IST date', () => {
    expect(backupFileName(new Date('2026-12-14T20:00:00Z'))).toBe('darpan-trade-backup-2026-12-15.json')
  })
})

describe('backup validation', () => {
  const good = () => JSON.parse(JSON.stringify(buildBackup({ trade: [trade('t1'), trade('t2')], dailyNote: [{ id: 'n1' }] }, { includesFiles: false })))
  it('accepts a backup round-trip and keeps records byte-identical', () => {
    const c = validateBackup(good())
    expect(c.ok).toBe(true)
    expect(c.total).toBe(3)
    expect(c.counts).toMatchObject({ trade: 2, dailyNote: 1 })
    expect(c.records.trade![0]).toEqual(trade('t1'))
  })
  it('rejects files that are not backups', () => {
    expect(validateBackup(null).ok).toBe(false)
    expect(validateBackup([]).ok).toBe(false)
    expect(validateBackup({ app: 'other', kind: 'backup', version: 1, records: {} }).ok).toBe(false)
    expect(validateBackup({ app: 'darpan-trade', kind: 'backup', version: 99, records: {} }).errors[0]).toMatch(/newer/)
    expect(validateBackup({ app: 'darpan-trade', kind: 'backup', version: 1 }).errors[0]).toMatch(/records/)
  })
  it('flags records without id, skips unknown types, de-duplicates ids', () => {
    const b = good()
    b.records.trade.push({ strike: '1' })
    b.records.mystery = [{ id: 'x' }]
    b.records.dailyNote.push({ id: 'n1', v: 2 })
    const c = validateBackup(b)
    expect(c.ok).toBe(false)
    expect(c.errors.join()).toMatch(/trade #3 has no id/)
    expect(c.warnings.join()).toMatch(/unknown record type "mystery"/)
    expect(c.records.dailyNote).toEqual([{ id: 'n1', v: 2 }])
  })
  it('warns when declared counts disagree', () => {
    const b = good(); b.counts.trade = 5
    expect(validateBackup(b).warnings.join()).toMatch(/says 5 records but contains 2/)
  })
})

describe('restore batching', () => {
  it('splits by size and count, keeping order and every row', () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ id: `r${i}`, pad: 'x'.repeat(100) }))
    const out = batches(rows, 10_000, 200)
    expect(out.flat()).toEqual(rows)
    expect(Math.max(...out.map(b => b.length))).toBeLessThanOrEqual(200)
    expect(Math.max(...out.map(b => JSON.stringify(b).length))).toBeLessThan(10_000 + 200)
  })
  it('a single oversized row still gets its own batch', () => expect(batches([{ big: 'x'.repeat(50) }], 10)).toHaveLength(1))
  it('restore order covers every record type exactly once', () => expect([...RESTORE_ORDER].sort()).toEqual([...RECORD_TYPES].sort()))
})
