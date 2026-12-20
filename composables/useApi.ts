import type { LocalKey } from '~/services/keys'
import { HANDLERS } from '~/services/local'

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

/** Pull a human-readable message out of a local-handler or network error. */
export function apiErrorMessage(err: any): string {
  const d = err?.data?.data ?? err?.data
  return d?.error?.message ?? d?.message ?? err?.statusMessage ?? err?.message ?? 'Something went wrong. Please retry.'
}

/**
 * Runs an operation. Each key is a local handler (services/local/*) that uses the single Setu API
 * for storage and computes everything else in the browser.
 */
export function useApi() {
  const ui = useUiStore()

  async function call<T = unknown>(key: LocalKey, opts: ApiOptions = {}): Promise<T> {
    if (opts.loader) ui.showLoader()
    try {
      const res = await HANDLERS[key]({ query: (opts.query ?? {}) as Record<string, any>, body: opts.body ?? {} })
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
