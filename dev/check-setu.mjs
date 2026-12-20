/**
 * Checks the REAL Setu journal service round-trip, the same way the app calls it.
 * Nothing is hardcoded. It reads the same settings the Nuxt server uses, from the environment or .env:
 *   NUXT_GATEWAY_URL   (or NUXT_FAREYE_ENV: development|staging|uat|gcc|us|au|ca|eu|usaz|sg)
 *   NUXT_SETU_TOKEN    Bearer token (not needed for public services)
 *   NUXT_SETU_ORG_ID   org id → public paths setu/public/<orgId>/...
 *
 *   node dev/check-setu.mjs
 *
 * It saves a clearly-marked test trade (id "selftest-…"), lists it back and compares every field
 * (executions, charges, journal). It then edits it (removes an exit, changes a charge) and checks nothing was
 * duplicated, and finally deletes it and checks it's gone from the list. Exit code 0 = all checks passed.
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import dns from 'node:dns'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Minimal .env loader (KEY=VALUE lines); real env vars win.
if (existsSync(join(root, '.env'))) {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
  }
}
if (['1', 'true', 'yes'].includes(String(process.env.NUXT_SETU_IPV4 ?? '').toLowerCase())) {
  const orig = dns.lookup
  dns.lookup = function (host, opts, cb) { if (typeof opts === 'function') { cb = opts; opts = {} } else if (typeof opts === 'number') opts = { family: opts }; return orig.call(this, host, { ...opts, family: 4 }, cb) }
}
// Same env map and service path as the app (server/config/env.ts, shared/records.ts).
const envSrc = readFileSync(join(root, 'server/config/env.ts'), 'utf8')
const recSrc = readFileSync(join(root, 'shared/records.ts'), 'utf8')
const getPath = /get: \{ method: '[A-Z]+', path: '([^']+)'/.exec(recSrc)?.[1]
const savePath = /save: \{ method: 'POST', path: '([^']+)'/.exec(recSrc)?.[1]
const envName = process.env.NUXT_FAREYE_ENV || 'development'
const envUrl = new RegExp(`\\b${envName}: \\{ gatewayUrl: '([^']+)'`).exec(envSrc)?.[1]
let gateway = process.env.NUXT_GATEWAY_URL || envUrl
if (!gateway || !getPath || !savePath) { console.error('Cannot resolve gateway URL / service path. Set NUXT_GATEWAY_URL or NUXT_FAREYE_ENV.'); process.exit(2) }
if (!gateway.endsWith('/')) gateway += '/'
const orgId = process.env.NUXT_SETU_ORG_ID
const pub = p => (orgId ? p.replace(/^setu\//, `setu/public/${orgId}/`) : p)
const getUrl = gateway + pub(getPath), saveUrl = gateway + pub(savePath)
const token = process.env.NUXT_SETU_TOKEN

let failures = 0
const stringly = new Set()
const ok = (cond, msg) => { console.log(`${cond ? '  ✔' : '  ✘'} ${msg}`); if (!cond) failures++ }
async function call(body) {
  const headers = { 'content-type': 'application/json', accept: 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const r = body.action === 'list'
    ? await fetch(`${getUrl}?type=${encodeURIComponent(body.type)}`, { method: 'POST', headers, body: JSON.stringify({ type: body.type }) })
    : await fetch(saveUrl, { method: 'POST', headers, body: JSON.stringify(body) })
  const text = await r.text()
  let json; try { json = JSON.parse(text) } catch { json = text }
  if (typeof json === 'string' || (Array.isArray(json) && typeof json[0] === 'string')) stringly.add(body.action)
  json = typeof json === 'string' ? unwrap(json) : json
  return { status: r.status, json }
}
// Records may come back as JSON strings (script returned data::text without JSON.parse); the app accepts both.
const unwrap = x => { if (typeof x !== 'string') return x; try { return JSON.parse(x) } catch { return x } }
process.on('exit', () => { if (stringly.size) console.log(`\n⚠ ${[...stringly].join('/')} returned records as JSON strings, not objects. The app handles it, but fix the script: JSON.parse(r.data) before returning.`) })
const listOf = j => { const a = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : null; return a && a.map(unwrap) }
// Order-insensitive for object keys (PostgreSQL JSONB reorders keys); array order still matters.
const canon = v => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v)
const sameJson = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b))

console.log(`get-data:  POST ${getUrl}?type=trade\nsave-data: POST ${saveUrl}\n(token ${token ? 'set' : 'NOT set'})\n`)
const id = `selftest-${randomUUID()}`
const now = new Date().toISOString()
const trade = {
  id, accountId: 'selftest-account', underlying: 'NIFTY', expiry: '2026-12-16', strike: '24500', optionType: 'CE',
  symbol: 'NIFTY 2026-12-16 24500 CE', direction: 'BUY', lotSize: '75',
  stopLoss: '95.00', target: '180.00', plannedRisk: null, plannedReward: null, currentMarketPrice: null,
  strategyId: null, setupId: null, notes: 'Setu self-test trade. Safe to delete.', tags: ['selftest'], cancelled: false,
  executions: [
    { id: randomUUID(), side: 'ENTRY', executedAt: '2026-12-12T04:00:00.000Z', price: '120.50', quantity: '150', lots: '2', fees: '0', note: null },
    { id: randomUUID(), side: 'EXIT', executedAt: '2026-12-12T05:00:00.000Z', price: '150.00', quantity: '75', lots: '1', fees: '0', note: 'partial' },
    { id: randomUUID(), side: 'EXIT', executedAt: '2026-12-12T06:00:00.000Z', price: '171.25', quantity: '75', lots: '1', fees: '0', note: null },
  ],
  charges: [
    { id: randomUUID(), kind: 'BROKERAGE', amount: '60.00' },
    { id: randomUUID(), kind: 'STT', amount: '23.10' },
    { id: randomUUID(), kind: 'GST', amount: '12.40' },
  ],
  journal: { entryReason: 'ORB with volume', followedPlan: true, fomo: false, confidence: 7, mistakes: [], notesHtml: '<p>test ₹ ✓</p>', updatedAt: now },
  attachments: [], importHash: null, createdAt: now, updatedAt: now,
}

try {
  console.log('1. save (save-data)')
  const s = await call({ action: 'save', type: 'trade', data: trade })
  ok(s.status === 200, `HTTP 200 (got ${s.status}${s.status !== 200 ? `: ${JSON.stringify(s.json).slice(0, 200)}` : ''})`)
  ok(s.json && s.json.id === id, 'response is the saved record with the same id')

  console.log('2. list (get-data) → find the record and compare every field')
  const l = await call({ action: 'list', type: 'trade' })
  const rows = listOf(l.json)
  ok(l.status === 200 && rows !== null, 'list returns an array')
  const got = rows?.find(r => r.id === id)
  ok(!!got, 'saved trade is in the list')
  if (got) {
    ok(sameJson(got.executions, trade.executions), `executions round-trip exactly (${got.executions?.length ?? 0}/3)`)
    ok(sameJson(got.charges, trade.charges), `charges round-trip exactly (${got.charges?.length ?? 0}/3)`)
    ok(sameJson(got.journal, trade.journal), 'journal round-trips exactly (incl. ₹ and ✓ characters)')
    for (const k of ['expiry', 'strike', 'optionType', 'direction', 'stopLoss', 'target', 'lotSize', 'notes']) ok(got[k] === trade[k], `${k} = ${JSON.stringify(trade[k])}`)
    ok(typeof got.executions?.[0]?.price === 'string', 'prices stay strings (no float conversion)')
  }

  console.log('3. edit (remove one exit, change brokerage) → no duplicates')
  const edited = { ...trade, executions: trade.executions.slice(0, 2), charges: trade.charges.map(c => (c.kind === 'BROKERAGE' ? { ...c, amount: '40.00' } : c)), updatedAt: new Date().toISOString() }
  const e = await call({ action: 'save', type: 'trade', data: edited })
  ok(e.status === 200, 'edit save HTTP 200')
  const l2 = listOf((await call({ action: 'list', type: 'trade' })).json) ?? []
  const copies = l2.filter(r => r.id === id)
  ok(copies.length === 1, `exactly one record with this id after edit (got ${copies.length})`)
  ok(copies[0]?.executions?.length === 2, `executions replaced, not appended (got ${copies[0]?.executions?.length})`)
  ok(copies[0]?.charges?.length === 3 && copies[0]?.charges.find(c => c.kind === 'BROKERAGE')?.amount === '40.00', 'charges replaced, not appended')

  console.log('4. delete → gone from list')
  const d = await call({ action: 'delete', type: 'trade', id })
  ok(d.status === 200 && d.json?.deleted === true, 'delete returns { id, deleted: true }')
  const l3 = listOf((await call({ action: 'list', type: 'trade' })).json) ?? []
  ok(!l3.some(r => r.id === id), 'deleted trade no longer listed (soft delete)')

  console.log('5. screenshots (type "file", fetched by id)')
  const fid = `selftest-file-${randomUUID()}`
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const fs1 = await call({ action: 'save', type: 'file', data: { id: fid, tradeId: id, fileName: 'x.png', contentType: 'image/png', sizeBytes: 70, dataUrl: `data:image/png;base64,${png}` } })
  ok(fs1.status === 200 && fs1.json?.id === fid, `save type "file" accepted (got ${fs1.status}${fs1.status !== 200 ? `: ${JSON.stringify(fs1.json).slice(0, 160)}` : ''})`)
  // id filter: send it as the app does (query + body)
  const r = await fetch(`${getUrl}?type=file&id=${encodeURIComponent(fid)}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ type: 'file', id: fid }) })
  const one = listOf(await r.json().catch(() => null)) ?? []
  ok(one.length === 1 && one[0]?.dataUrl?.endsWith(png), `get-data ?type=file&id= returns exactly that file (got ${one.length})`)
  await call({ action: 'delete', type: 'file', id: fid })
} catch (err) {
  failures++
  console.error(`\n  ✘ request failed: ${err.message}`)
}

console.log(failures ? `\nFAILED: ${failures} check(s)` : '\nALL CHECKS PASSED: this Setu service works with the app')
process.exit(failures ? 1 : 0)
