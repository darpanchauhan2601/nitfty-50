import type { H3Event } from 'h3'
import { FAREYE_ENV, type FareyeEnvName } from '../config/env'
import { SETU_SERVICES, setuPath, type JournalRequest } from '../../shared/records'

/** gatewayUrl for the current env (NUXT_FAREYE_ENV); NUXT_GATEWAY_URL overrides it if set. */
export function gatewayUrl(event: H3Event): string {
  const cfg = useRuntimeConfig(event)
  if (cfg.gatewayUrl) return cfg.gatewayUrl.endsWith('/') ? cfg.gatewayUrl : `${cfg.gatewayUrl}/`
  const env = FAREYE_ENV[cfg.fareyeEnv as FareyeEnvName]
  if (!env) throw createError({ statusCode: 500, statusMessage: `Unknown NUXT_FAREYE_ENV "${cfg.fareyeEnv}"` })
  return env.gatewayUrl
}

/**
 * Calls the Setu connector the same way int-client-ui does (gatewayUrl + "setu/..." with a Bearer header):
 *   action "list"  → POST setu/blueyonder/v1/get-data?type=<type>  (body {type} too)
 *   anything else  → POST setu/blueyonder/v1/save-data  with the request as JSON body
 */
/** Accept records returned as JSON strings (a script returning data::text without JSON.parse) as well as objects. */
function normalize(v: unknown): unknown {
  const un = (x: unknown) => { if (typeof x !== 'string') return x; try { return JSON.parse(x) } catch { return x } }
  if (Array.isArray(v)) return v.map(un)
  if (v && typeof v === 'object' && Array.isArray((v as any).items)) return { ...(v as any), items: (v as any).items.map(un) }
  return un(v)
}

export async function callJournalApi<T = unknown>(event: H3Event, req: JournalRequest): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json' }
  // Single-user app: one server-side token. Never sent to the browser.
  const { setuToken: token, setuOrgId } = useRuntimeConfig(event)
  if (token) headers.Authorization = `Bearer ${token}`
  const svc = req.action === 'list' ? SETU_SERVICES.get : SETU_SERVICES.save
  const url = `${gatewayUrl(event)}${setuPath(svc.path, setuOrgId)}`
  try {
    return await $fetch<T>(url, {
      method: svc.method,
      headers,
      ...(req.action === 'list' ? { query: { type: req.type, ...(req.id ? { id: req.id } : {}) }, body: { type: req.type, ...(req.id ? { id: req.id } : {}) } } : { body: req as unknown as Record<string, unknown> }),
      timeout: 30_000,
    }).then(normalize) as T
  } catch (err: any) {
    const statusCode: number = err?.response?.status ?? 502
    throw createError({
      statusCode,
      statusMessage: statusCode === 502 ? 'Backend unreachable' : (err?.response?.statusText || 'Backend error'),
      data: err?.data ?? { error: { code: 'BACKEND_ERROR', message: err?.message ?? 'Unknown error' } },
    })
  }
}
