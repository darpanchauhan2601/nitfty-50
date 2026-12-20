/**
 * Client-side record store over the single Setu API (shared/records.ts).
 * Each record type is fetched once with {action:'list'} and cached. Writes go through the API first,
 * then update the cache, so the UI only shows data the backend accepted.
 */
import { defineStore } from 'pinia'
import { TRADE_IMAGE_COLUMNS, isImageDataUrl, type BaseRecord, type JournalRequest, type RecordType } from '~/shared/records'

type Bucket = Map<string, BaseRecord>

async function post<T>(body: JournalRequest): Promise<T> {
  return $fetch<T>('/api/journal', { method: 'POST', body })
}

export const nowIso = () => new Date().toISOString()
export const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)

/**
 * Raw image data (base64) never stays in the cached lists. Image LINKS do: they're short, and keeping them means any
 * later save of the trade (journal, LTP, AI review) sends the same link back instead of dropping the image.
 */
const lean = <T>(r: T): T => {
  if (!r || typeof r !== 'object' || !TRADE_IMAGE_COLUMNS.some(k => isImageDataUrl((r as any)[k]))) return r
  const o = { ...(r as Record<string, unknown>) }
  for (const k of TRADE_IMAGE_COLUMNS) if (isImageDataUrl(o[k])) delete o[k]
  return o as T
}

export const useRepo = defineStore('repo', () => {
  const buckets = shallowReactive(new Map<RecordType, Bucket>())
  const inflight = new Map<RecordType, Promise<Bucket>>()
  /** Bumped on every change so computed analytics re-run. */
  const version = ref(0)

  function asBucket(rows: unknown): Bucket {
    const list = Array.isArray(rows) ? rows : Array.isArray((rows as any)?.items) ? (rows as any).items : []
    const m: Bucket = new Map()
    for (const r of list as BaseRecord[]) if (r && typeof r.id === 'string' && !(r as any).deletedAt) m.set(r.id, lean(r))
    return m
  }

  async function load(type: RecordType, force = false): Promise<Bucket> {
    if (!force && buckets.has(type)) return buckets.get(type)!
    if (!force && inflight.has(type)) return inflight.get(type)!
    const p = post<unknown>({ action: 'list', type }).then((rows) => {
      const b = asBucket(rows)
      buckets.set(type, b)
      version.value++
      return b
    }).finally(() => inflight.delete(type))
    inflight.set(type, p)
    return p
  }

  async function all<T extends BaseRecord = BaseRecord>(type: RecordType): Promise<T[]> {
    return [...(await load(type)).values()] as T[]
  }
  async function get<T extends BaseRecord = BaseRecord>(type: RecordType, id: string): Promise<T | null> {
    return ((await load(type)).get(id) as T | undefined) ?? null
  }

  /** Upsert. Assigns id/createdAt when missing and always stamps updatedAt. */
  async function save<T extends BaseRecord>(type: RecordType, data: Omit<T, 'id'> & { id?: string }): Promise<T> {
    const prev = data.id ? (await load(type)).get(data.id) : undefined
    const rec = { ...data, id: data.id ?? newId(), createdAt: (prev?.createdAt as string) ?? (data as any).createdAt ?? nowIso(), updatedAt: nowIso() } as unknown as T
    const saved = await post<T>({ action: 'save', type, data: rec })
    const out = lean((saved && typeof saved === 'object' && (saved as any).id ? saved : rec) as T)
    ;(await load(type)).set(out.id, out)
    version.value++
    return out
  }

  async function saveMany<T extends BaseRecord>(type: RecordType, rows: (Omit<T, 'id'> & { id?: string })[]): Promise<T[]> {
    if (!rows.length) return []
    const stamped = rows.map(r => ({ ...r, id: r.id ?? newId(), createdAt: (r as any).createdAt ?? nowIso(), updatedAt: nowIso() })) as unknown as T[]
    const saved = await post<T[]>({ action: 'saveMany', type, data: stamped })
    const out = (Array.isArray(saved) && saved.length === stamped.length ? saved : stamped).map(lean)
    const b = await load(type)
    for (const r of out) b.set(r.id, r)
    version.value++
    return out
  }

  async function remove(type: RecordType, id: string): Promise<void> {
    await post({ action: 'delete', type, id })
    ;(await load(type)).delete(id)
    version.value++
  }

  /** One record by id straight from get-data (not cached in the type list). Includes the image columns. Used for files and trade charts. */
  async function fetchOne<T extends BaseRecord = BaseRecord>(type: RecordType, id: string): Promise<T | null> {
    const rows = await post<unknown>({ action: 'list', type, id })
    const list = (Array.isArray(rows) ? rows : (rows as any)?.items ?? []) as T[]
    return list.find(r => r && r.id === id) ?? null
  }
  /** Save without loading the whole type first (files are large and never listed). */
  async function put<T extends BaseRecord>(type: RecordType, data: T): Promise<T> {
    const rec = { ...data, createdAt: data.createdAt ?? nowIso(), updatedAt: nowIso() }
    const saved = await post<T>({ action: 'save', type, data: rec })
    return (saved && typeof saved === 'object' && (saved as any).id ? saved : rec) as T
  }
  /** Fresh list straight from get-data, bypassing (and not filling) the cache. Used by backup. */
  async function fetchAll<T extends BaseRecord = BaseRecord>(type: RecordType): Promise<T[]> {
    return [...asBucket(await post<unknown>({ action: 'list', type })).values()] as T[]
  }
  /** saveMany exactly as given (keeps createdAt/updatedAt), then drops the cached list so it's re-read. Used by restore. */
  async function putMany<T extends BaseRecord>(type: RecordType, rows: T[]): Promise<number> {
    if (!rows.length) return 0
    const saved = await post<unknown>({ action: 'saveMany', type, data: rows })
    buckets.delete(type)
    version.value++
    return Array.isArray(saved) ? saved.length : rows.length
  }
  async function removeOne(type: RecordType, id: string): Promise<void> { await post({ action: 'delete', type, id }) }

  async function upload(file: { fileName: string; contentType: string; base64: string }): Promise<{ url: string; key: string }> {
    return post({ action: 'upload', type: 'file', data: file })
  }

  return { version, load, all, get, save, saveMany, remove, upload, fetchOne, put, removeOne, fetchAll, putMany }
})
