/**
 * DEV-ONLY stand-in for the Setu connector "blueyonder": POST get-data (?type=) + POST save-data (see shared/records.ts), so the UI can run before Setu is ready.
 * It stores records in dev/stub/data.json, so data survives restarts.
 *   node dev/stub/server.mjs [port=4010]
 *   NUXT_GATEWAY_URL=http://localhost:4010/ npm run dev
 *   node dev/stub/seed.mjs          # optional: fill it with realistic sample data
 * Setu should behave the same: list/save/saveMany/delete/upload on {type, id, data}.
 */
import http from 'node:http'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
const DB = process.env.STUB_DB ?? join(here, 'data.json')
const FILES = join(here, 'files')
mkdirSync(FILES, { recursive: true })
const db = existsSync(DB) ? JSON.parse(readFileSync(DB, 'utf8')) : {}
const persist = () => writeFileSync(DB, JSON.stringify(db))
const bucket = t => (db[t] ??= {})
const now = () => new Date().toISOString()
const port = Number(process.argv[2] ?? 4010)
// Same service paths as the app (shared/records.ts)
const recSrc = readFileSync(join(here, '../../shared/records.ts'), 'utf8')
const GET_PATH = '/' + /get: \{ method: '[A-Z]+', path: '([^']+)'/.exec(recSrc)[1]
const SAVE_PATH = '/' + /save: \{ method: 'POST', path: '([^']+)'/.exec(recSrc)[1]

// Emulates your Setu save-data for chart images: a data URL is uploaded (here: dev/stub/files) and replaced by its
// https-style link; a link is kept as-is; null clears. Like real Setu, links are returned in lists too.
const COLS = ['start_trade_image', 'end_trade_image']
function store(t, d) {
  const r = { ...d, id: d.id ?? randomUUID() }
  for (const k of COLS) {
    const m = typeof r[k] === 'string' && /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(r[k])
    if (m) {
      const key = `${k.replace('_image', '')}_${randomUUID()}.${m[2] === 'jpeg' ? 'jpg' : m[2]}`
      writeFileSync(join(FILES, key), Buffer.from(m[3], 'base64')); writeFileSync(join(FILES, `${key}.type`), m[1])
      r[k] = `http://localhost:${port}/files/${key}`
    } else if (r[k] === null) delete r[k]
  }
  bucket(t)[r.id] = r
  return r
}
function handle(b) {
  switch (b.action) {
    case 'list': return Object.values(bucket(b.type)).filter(r => !r.deletedAt && (!b.id || r.id === b.id))
    case 'save': { const r = store(b.type, b.data); persist(); return r }
    case 'saveMany': { const out = b.data.map(d => store(b.type, d)); persist(); return out }
    case 'delete': { const r = bucket(b.type)[b.id]; if (!r) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Record not found' } } }; r.deletedAt = now(); persist(); return { id: b.id, deleted: true } }
    case 'upload': {
      const key = `${randomUUID()}-${String(b.data.fileName).replace(/[^\w.-]+/g, '_')}`
      writeFileSync(join(FILES, key), Buffer.from(b.data.base64, 'base64'))
      writeFileSync(join(FILES, `${key}.type`), b.data.contentType)
      return { key, url: `http://localhost:${port}/files/${key}` }
    }
    default: return { status: 400, body: { error: { code: 'BAD_ACTION', message: `Unknown action ${b.action}` } } }
  }
}

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.startsWith('/files/')) {
    const key = decodeURIComponent(req.url.slice(7)); const p = join(FILES, key)
    if (!existsSync(p) || key.includes('/')) { res.statusCode = 404; return res.end() }
    res.setHeader('content-type', readFileSync(`${p}.type`, 'utf8')); return res.end(readFileSync(p))
  }
  let raw = ''
  req.on('data', c => (raw += c))
  req.on('end', () => {
    res.setHeader('content-type', 'application/json')
    const u = new URL(req.url, 'http://x'); const path = u.pathname.replace(/\/$/, '')
    let body
    if (path === GET_PATH && (req.method === 'GET' || req.method === 'POST')) { const j = JSON.parse(raw || '{}'); body = { action: 'list', type: u.searchParams.get('type') ?? j.type, id: u.searchParams.get('id') ?? j.id } }
    else if (path === SAVE_PATH && req.method === 'POST') body = JSON.parse(raw || '{}')
    else { res.statusCode = 404; return res.end(JSON.stringify({ error: { code: 'NO_SERVICE', message: `Only GET ${GET_PATH} and POST ${SAVE_PATH} exist (got ${req.method} ${u.pathname})` } })) }
    if (body.action === 'list' && path !== GET_PATH) { res.statusCode = 400; return res.end(JSON.stringify({ error: { code: 'BAD_ACTION', message: 'list goes to get-data' } })) }
    try {
      const out = handle(body)
      if (out && typeof out === 'object' && 'status' in out && 'body' in out) { res.statusCode = out.status; return res.end(JSON.stringify(out.body)) }
      res.end(JSON.stringify(out))
    } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ error: { code: 'STUB_ERROR', message: String(e) } })) }
  })
}).listen(port, () => console.log(`stub journal API on :${port} (db ${DB})`))
