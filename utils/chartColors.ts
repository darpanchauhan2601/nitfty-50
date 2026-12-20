import { SERIES_EXTRA, themeById } from './themes'

/** Hex colours of the active theme (utils/themes.ts), for ECharts (which can't read CSS vars). */
export function chartColors(themeId: string) {
  const t = themeById(themeId)
  const k = Object.fromEntries(Object.entries(t.tokens).map(([n, v]) => [n, v.toLowerCase()])) as typeof t.tokens
  const extra = SERIES_EXTRA[t.mode].filter(c => c !== k.warn && c !== k.brand)
  return { ink: k.ink, muted: k.muted, line: k.line, surface: k.surface, raised: k.raised, brand: k.brand, gain: k.gain, loss: k.loss, warn: k.warn, series: [k.brand, k.gain, k.warn, ...extra] }
}
