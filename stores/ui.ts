import { defineStore } from 'pinia'

export type ToastKind = 'success' | 'error' | 'info' | 'warning'
export interface Toast { id: number; kind: ToastKind; message: string }

interface ConfirmRequest {
  title: string; message: string; confirmText?: string; danger?: boolean
  resolve: (ok: boolean) => void
}

let seq = 0

export const useUiStore = defineStore('ui', {
  state: () => ({
    toasts: [] as Toast[],
    loaderCount: 0,
    sidebarCollapsed: false,
    theme: 'dark' as 'dark' | 'light',
    confirmReq: null as ConfirmRequest | null,
  }),
  getters: {
    loading: s => s.loaderCount > 0,
  },
  actions: {
    toast(message: string, kind: ToastKind = 'info', timeout = 4000) {
      const id = ++seq
      this.toasts.push({ id, kind, message })
      if (import.meta.client) setTimeout(() => this.dismiss(id), timeout)
    },
    dismiss(id: number) { this.toasts = this.toasts.filter(t => t.id !== id) },
    showLoader() { this.loaderCount++ },
    hideLoader() { this.loaderCount = Math.max(0, this.loaderCount - 1) },
    /** Promise-based confirm dialog: `if (await ui.confirm({...})) ...` */
    confirm(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
      return new Promise(resolve => { this.confirmReq = { ...opts, resolve } })
    },
    answerConfirm(ok: boolean) { this.confirmReq?.resolve(ok); this.confirmReq = null },
    setTheme(t: 'dark' | 'light') {
      this.theme = t
      if (import.meta.client) {
        document.documentElement.classList.toggle('dark', t === 'dark')
        localStorage.setItem('tj-theme', t) // UI preference only, not sensitive
      }
    },
    initClientPrefs() {
      const t = localStorage.getItem('tj-theme')
      if (t === 'light' || t === 'dark') this.setTheme(t)
      this.sidebarCollapsed = localStorage.getItem('tj-sidebar') === '1'
    },
    toggleSidebar() {
      this.sidebarCollapsed = !this.sidebarCollapsed
      localStorage.setItem('tj-sidebar', this.sidebarCollapsed ? '1' : '0')
    },
  },
})
