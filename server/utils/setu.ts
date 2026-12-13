import type { H3Event } from 'h3'
import { FAREYE_ENV, type FareyeEnvName } from '../config/env'
import { ENDPOINTS, type EndpointKey } from '../../shared/endpoints'

export function isEndpointKey(k: string): k is EndpointKey {
  return Object.prototype.hasOwnProperty.call(ENDPOINTS, k)
}

/** gatewayUrl for the current env (NUXT_FAREYE_ENV); NUXT_GATEWAY_URL overrides it if set. */
export function gatewayUrl(event: H3Event): string {
  const cfg = useRuntimeConfig(event)
  if (cfg.gatewayUrl) return cfg.gatewayUrl.endsWith('/') ? cfg.gatewayUrl : `${cfg.gatewayUrl}/`
  const env = FAREYE_ENV[cfg.fareyeEnv as FareyeEnvName]
  if (!env) throw createError({ statusCode: 500, statusMessage: `Unknown NUXT_FAREYE_ENV "${cfg.fareyeEnv}"` })
  return env.gatewayUrl
}

interface SetuCallOptions {
  /** Extra path segments appended after the service code (e.g. a trade id). */
  params?: string[]
  query?: Record<string, unknown>
  body?: unknown
}

/**
 * Calls a Setu service the same way int-client-ui does:
 *   POST/GET  gatewayUrl + "setu/<connector>/v1/<service>"   with  Authorization: Bearer <token>
 */
export async function callSetu<T = unknown>(event: H3Event, key: EndpointKey, opts: SetuCallOptions = {}): Promise<T> {
  const [method, path] = ENDPOINTS[key]
  const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json' }
  // Single-user app: one server-side token (same Bearer header int-client-ui sends). Never sent to the browser.
  const token = useRuntimeConfig(event).setuToken
  if (token) headers.Authorization = `Bearer ${token}`
  const suffix = (opts.params ?? []).map(p => `/${encodeURIComponent(p)}`).join('')
  const url = `${gatewayUrl(event)}${path}${suffix}`

  try {
    return await $fetch<T>(url, {
      method,
      headers,
      query: opts.query,
      body: method === 'GET' ? undefined : ((opts.body ?? {}) as Record<string, unknown>),
      timeout: 30_000,
    })
  } catch (err: any) {
    const statusCode: number = err?.response?.status ?? 502
    throw createError({
      statusCode,
      statusMessage: statusCode === 502 ? 'Backend unreachable' : (err?.response?.statusText || 'Backend error'),
      data: err?.data ?? { error: { code: 'BACKEND_ERROR', message: err?.message ?? 'Unknown error' } },
    })
  }
}
