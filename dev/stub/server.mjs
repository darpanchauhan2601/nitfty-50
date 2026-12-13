/**
 * DEV-ONLY stub of the FarEye gateway, used to look at screens before the real Setu services exist.
 * It is NOT part of the app: the app always calls whatever NUXT_GATEWAY_URL / NUXT_FAREYE_ENV points to.
 *   node dev/stub/server.mjs [port=4010]
 *   NUXT_GATEWAY_URL=http://localhost:4010/ npm run dev
 * Each module adds dev/stub/handlers/<module>.mjs exporting { '<service-code>': (ctx) => body | {status, body} }.
 * ctx = { method, query, body, params }
 */
import http from 'node:http'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const dir = join(dirname(fileURLToPath(import.meta.url)), 'handlers')
const handlers = {}
for (const f of readdirSync(dir).filter(f => f.endsWith('.mjs'))) Object.assign(handlers, (await import(pathToFileURL(join(dir, f)).href)).default)

const port = Number(process.argv[2] ?? 4010)
http.createServer((req, res) => {
  let raw = ''
  req.on('data', c => (raw += c))
  req.on('end', async () => {
    const u = new URL(req.url, 'http://x')
    const m = u.pathname.match(/^\/setu\/[^/]+\/v\d+\/([^/]+)(?:\/(.*))?$/)
    res.setHeader('content-type', 'application/json')
    const h = m && handlers[m[1]]
    if (!h) { res.statusCode = 404; return res.end(JSON.stringify({ error: { code: 'NO_STUB', message: `No stub for ${u.pathname}` } })) }
    try {
      const out = await h({ method: req.method, query: Object.fromEntries(u.searchParams), body: raw ? JSON.parse(raw) : {}, params: m[2]?.split('/') ?? [] })
      if (out && typeof out === 'object' && 'status' in out && 'body' in out) { res.statusCode = out.status; return res.end(JSON.stringify(out.body)) }
      res.end(JSON.stringify(out ?? {}))
    } catch (e) { res.statusCode = 500; res.end(JSON.stringify({ error: { code: 'STUB_ERROR', message: String(e) } })) }
  })
}).listen(port, () => console.log(`stub gateway on :${port} with ${Object.keys(handlers).length} services`))
