import { defineStore } from 'pinia'
import { applyTheme, DEFAULT_THEME, pairedTheme, themeById } from '~/utils/themes'
import { applyFont, fontById, isFontId } from '~/utils/fonts'
import { chartStyleById, isChartStyleId, type ChartStyleId } from '~/utils/chartStyles'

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
    mobileNavOpen: false,
    /** Theme id from utils/themes.ts (old saved values 'dark' / 'light' map to Ledger Dark / Light). */
    theme: DEFAULT_THEME as string,
    /** Chart style override; null = use the theme's own chart style. */
    chartStyleOverride: null as ChartStyleId | null,
    /** Font set override; null = use the theme's own font. */
    fontOverride: null as string | null,
    confirmReq: null as ConfirmRequest | null,
  }),
  getters: {
    loading: s => s.loaderCount > 0,
    isDark: s => themeById(s.theme).mode === 'dark',
    font: s => fontById(s.fontOverride ?? themeById(s.theme).font),
    chartStyle: s => chartStyleById(s.chartStyleOverride ?? themeById(s.theme).chartStyle),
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
    setTheme(id: string) {
      const t = themeById(id)
      this.theme = t.id
      if (import.meta.client) {
        applyTheme(t)
        applyFont(fontById(this.fontOverride ?? t.font))
        localStorage.setItem('tj-theme', t.id) // UI preference only, not sensitive
        localStorage.setItem(`tj-theme-${t.mode}`, t.id)
      }
    },
    /** Sun/moon button: flip between the last light and the last dark theme. */
    toggleMode() {
      this.setTheme(pairedTheme(this.theme, { dark: localStorage.getItem('tj-theme-dark') ?? undefined, light: localStorage.getItem('tj-theme-light') ?? undefined }).id)
    },
    setChartStyle(id: string | null) {
      this.chartStyleOverride = isChartStyleId(id) ? id : null
      if (import.meta.client) localStorage.setItem('tj-chart-style', this.chartStyleOverride ?? '')
    },
    setFont(id: string | null) {
      this.fontOverride = isFontId(id) ? id : null
      if (import.meta.client) {
        applyFont(fontById(this.fontOverride ?? themeById(this.theme).font))
        localStorage.setItem('tj-font', this.fontOverride ?? '')
      }
    },
    initClientPrefs() {
      this.fontOverride = isFontId(localStorage.getItem('tj-font')) ? localStorage.getItem('tj-font') : null
      this.setChartStyle(localStorage.getItem('tj-chart-style'))
      this.setTheme(localStorage.getItem('tj-theme') ?? DEFAULT_THEME)
      this.sidebarCollapsed = localStorage.getItem('tj-sidebar') === '1'
    },
    toggleSidebar() {
      this.sidebarCollapsed = !this.sidebarCollapsed
      localStorage.setItem('tj-sidebar', this.sidebarCollapsed ? '1' : '0')
    },
  },
})
