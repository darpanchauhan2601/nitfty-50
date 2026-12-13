import { ENDPOINTS, type EndpointKey } from '~/shared/endpoints'

export interface ApiOptions {
  query?: Record<string, unknown>
  body?: unknown
  /** Same flags as int-client-ui's axios plugin. */
  message?: string   // success toast text
  save?: boolean     // "Saved successfully"
  delete?: boolean   // "Deleted successfully"
  loader?: boolean   // global loader while the call runs
  hideSnackbar?: boolean // suppress the error toast
}

/** Pull a human-readable message out of an error from Setu or Nitro. */
export function apiErrorMessage(err: any): string {
  const d = err?.data?.data ?? err?.data
  return d?.error?.message ?? d?.message ?? err?.statusMessage ?? err?.message ?? 'Something went wrong. Please retry.'
}

/**
 * Calls a Setu endpoint through the Nitro proxy: /api/setu/<key>.
 * The HTTP method is defined by the endpoint map on the server, so GET keys send `query` and others send `body`.
 */
export function useApi() {
  const ui = useUiStore()
  const requestFetch = useRequestFetch() // forwards cookies during SSR

  async function call<T = unknown>(key: EndpointKey, opts: ApiOptions = {}): Promise<T> {
    const isGet = ENDPOINTS[key][0] === 'GET'
    if (opts.loader) ui.showLoader()
    try {
      const res = await requestFetch<T>(`/api/setu/${key}`, {
        method: isGet ? 'GET' : 'POST',
        query: opts.query as Record<string, any> | undefined,
        body: isGet ? undefined : ((opts.body ?? {}) as Record<string, any>),
      })
      if (opts.message) ui.toast(opts.message, 'success')
      else if (opts.save) ui.toast('Saved successfully', 'success')
      else if (opts.delete) ui.toast('Deleted successfully', 'success')
      return res as T
    } catch (err: any) {
      if (!opts.hideSnackbar) ui.toast(apiErrorMessage(err), 'error')
      throw err
    } finally {
      if (opts.loader) ui.hideLoader()
    }
  }

  return { call }
}
