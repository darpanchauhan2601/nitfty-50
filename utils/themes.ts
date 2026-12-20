/**
 * Colour themes. Palettes come from the ui-ux-pro-max colours database (src/ui-ux-pro-max/data/colors.csv rows noted
 * below), adjusted so every text colour is ≥ 4.5:1 on cards and raised surfaces (checked with WCAG contrast).
 * Green = profit and red = loss in every theme; brand is only for actions.
 * Applied as CSS variables on <html> (assets/css/main.css reads them); charts read the same values via chartColors().
 */
export type ThemeMode = 'dark' | 'light'
export interface ThemeTokens { bg: string; surface: string; raised: string; line: string; ink: string; muted: string; brand: string; gain: string; loss: string; warn: string }
import type { ChartStyleId } from './chartStyles'
export interface Theme { id: string; name: string; mode: ThemeMode; source: string; tokens: ThemeTokens; /** Default chart style for this theme (utils/chartStyles.ts). */ chartStyle: ChartStyleId; /** Default font set (utils/fonts.ts). */ font: string }

export const THEMES: Theme[] = [
  { id: 'ledger-dark', font: 'fira', chartStyle: 'ledger', name: 'Ledger Dark', mode: 'dark', source: 'Financial Dashboard (#6) · default',
    tokens: { bg: '#020617', surface: '#0E1223', raised: '#1A1E2F', line: '#334155', ink: '#F8FAFC', muted: '#94A3B8', brand: '#60A5FA', gain: '#22C55E', loss: '#F26464', warn: '#FBBF24' } },
  { id: 'ledger-light', font: 'fira', chartStyle: 'ledger', name: 'Ledger Light', mode: 'light', source: 'Financial Dashboard, light',
    tokens: { bg: '#F8FAFC', surface: '#FFFFFF', raised: '#F1F5F9', line: '#CBD5E1', ink: '#0F172A', muted: '#475569', brand: '#2563EB', gain: '#15803D', loss: '#B91C1C', warn: '#B45309' } },
  { id: 'navy', font: 'inter', chartStyle: 'soft', name: 'Navy Pro', mode: 'dark', source: 'Personal Finance Tracker (#91)',
    tokens: { bg: '#0F172A', surface: '#192134', raised: '#101A34', line: '#2B3A55', ink: '#FFFFFF', muted: '#94A3B8', brand: '#60A5FA', gain: '#10B981', loss: '#F87171', warn: '#FBBF24' } },
  { id: 'midnight-gold', font: 'grotesk', chartStyle: 'flat', name: 'Midnight Gold', mode: 'dark', source: 'Fintech / Crypto (#14)',
    tokens: { bg: '#0F172A', surface: '#222735', raised: '#272F42', line: '#334155', ink: '#F8FAFC', muted: '#A3AEC2', brand: '#F59E0B', gain: '#22C55E', loss: '#F87171', warn: '#FB923C' } },
  { id: 'terminal', font: 'terminal', chartStyle: 'hud', name: 'Terminal', mode: 'dark', source: 'Terminal dark (#87, #188)',
    tokens: { bg: '#0D1117', surface: '#161B22', raised: '#21262D', line: '#30363D', ink: '#E6EDF3', muted: '#8B949E', brand: '#58A6FF', gain: '#3FB950', loss: '#F85149', warn: '#D29922' } },
  { id: 'banking', font: 'plex', chartStyle: 'swiss', name: 'Banking', mode: 'light', source: 'Banking / Traditional Finance (#42)',
    tokens: { bg: '#F8FAFC', surface: '#FFFFFF', raised: '#E8ECF1', line: '#CBD5E1', ink: '#020617', muted: '#475569', brand: '#1E3A8A', gain: '#166534', loss: '#B91C1C', warn: '#854D0E' } },
  { id: 'oled', font: 'hud', chartStyle: 'hud', name: 'OLED Black', mode: 'dark', source: 'Video Streaming / OTT (#46) · true black for night',
    tokens: { bg: '#000000', surface: '#0C0C0D', raised: '#181818', line: '#2A2A2E', ink: '#F8FAFC', muted: '#A1A1AA', brand: '#38BDF8', gain: '#22C55E', loss: '#F87171', warn: '#FBBF24' } },
  { id: 'violet', font: 'jakarta', chartStyle: 'soft', name: 'Violet Night', mode: 'dark', source: 'NFT / Web3 Platform (#19)',
    tokens: { bg: '#0F0F23', surface: '#1E1D35', raised: '#27273B', line: '#3B3466', ink: '#F8FAFC', muted: '#A3AEC2', brand: '#A78BFA', gain: '#4ADE80', loss: '#F87171', warn: '#FBBF24' } },
  { id: 'ember', font: 'outfit', chartStyle: 'flat', name: 'Ember', mode: 'dark', source: 'Calculator / Converter (#116) · warm charcoal',
    tokens: { bg: '#1C1917', surface: '#262321', raised: '#302B28', line: '#44403C', ink: '#FAFAF9', muted: '#A8A29E', brand: '#FB923C', gain: '#4ADE80', loss: '#F87171', warn: '#FACC15' } },
  { id: 'analytics', font: 'lexend', chartStyle: 'dense', name: 'Analytics Blue', mode: 'light', source: 'Analytics Dashboard (#7)',
    tokens: { bg: '#F8FAFC', surface: '#FFFFFF', raised: '#E9EEF6', line: '#C7D5EE', ink: '#1E3A8A', muted: '#475569', brand: '#1E40AF', gain: '#166534', loss: '#B91C1C', warn: '#92400E' } },
  { id: 'slate', font: 'inter', chartStyle: 'swiss', name: 'Slate Minimal', mode: 'light', source: 'Inventory & Stock Management (#102)',
    tokens: { bg: '#F8FAFC', surface: '#FFFFFF', raised: '#F2F3F4', line: '#D4D8DD', ink: '#0F172A', muted: '#475569', brand: '#334155', gain: '#15803D', loss: '#B91C1C', warn: '#B45309' } },
  { id: 'paper', font: 'atkinson', chartStyle: 'paper', name: 'Paper Journal', mode: 'light', source: 'Diary & Journal App (#100) · warm cream',
    tokens: { bg: '#FFFBEB', surface: '#FFFFFF', raised: '#F8F3F0', line: '#E7DCD3', ink: '#0F172A', muted: '#57534E', brand: '#4338CA', gain: '#166534', loss: '#B91C1C', warn: '#92400E' } },
]
export const DEFAULT_THEME = 'ledger-dark'

/** Accepts old saved values ('dark' / 'light'). */
export function themeById(id: string | null | undefined): Theme {
  const legacy = id === 'dark' ? 'ledger-dark' : id === 'light' ? 'ledger-light' : id
  return THEMES.find(t => t.id === legacy) ?? THEMES[0]!
}
export type ThemeId = string
/** The theme the sun/moon button switches to: the last theme used in the other mode, else Ledger Light/Dark. */
export function pairedTheme(current: string, lastOf: Partial<Record<ThemeMode, string>> = {}): Theme {
  const other: ThemeMode = themeById(current).mode === 'dark' ? 'light' : 'dark'
  const remembered = lastOf[other] ? themeById(lastOf[other]) : null
  return remembered && remembered.mode === other ? remembered : themeById(other === 'dark' ? 'ledger-dark' : 'ledger-light')
}
export const isThemeId = (id: unknown) => typeof id === 'string' && (id === 'dark' || id === 'light' || THEMES.some(t => t.id === id))

/** "#0E1223" → "14 18 35" (the format main.css uses inside rgb(var(--x) / α)). */
export const hexToRgbVar = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(' ')

/** Extra series colours (after brand/gain/warn) for multi-series charts, per mode. */
export const SERIES_EXTRA: Record<ThemeMode, string[]> = {
  dark: ['#f472b6', '#a78bfa', '#2dd4bf', '#fb923c'],
  light: ['#be185d', '#7c3aed', '#0f766e', '#c2410c'],
}

export function applyTheme(t: Theme, el: HTMLElement = document.documentElement) {
  el.classList.toggle('dark', t.mode === 'dark')
  el.dataset.theme = t.id
  for (const [k, v] of Object.entries(t.tokens)) el.style.setProperty(`--${k}`, hexToRgbVar(v))
  el.style.colorScheme = t.mode
}
