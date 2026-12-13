/**
 * Browser → /api/setu/<endpoint-key>[?id=...] → Setu (see server/config/env.ts).
 * Only keys listed in ENDPOINTS are allowed, and the HTTP method comes from the map.
 * The Bearer token (NUXT_SETU_TOKEN) is added on the server, so the browser never sees it.
 */
export default defineEventHandler(async (event) => {
  const key = getRouterParam(event, 'key') ?? ''
  if (!isEndpointKey(key)) {
    throw createError({ statusCode: 404, statusMessage: 'Unknown endpoint' })
  }
  const body = event.method === 'GET' ? undefined : await readBody(event)
  return callSetu(event, key, { query: getQuery(event), body })
})
