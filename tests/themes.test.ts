import { describe, expect, it } from 'vitest'
import { THEMES, hexToRgbVar, isThemeId, pairedTheme, themeById } from '../utils/themes'
import { chartColors } from '../utils/chartColors'

const lum = (h: string) => {
  const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }

describe('themes', () => {
  it('has unique ids and full token sets', () => {
    expect(new Set(THEMES.map(t => t.id)).size).toBe(THEMES.length)
    for (const t of THEMES) for (const v of Object.values(t.tokens)) expect(v).toMatch(/^#[0-9A-Fa-f]{6}$/)
  })
  it('every text colour is ≥ 4.5:1 on surface and raised (WCAG AA)', () => {
    for (const t of THEMES) for (const bg of [t.tokens.surface, t.tokens.raised]) for (const k of ['ink', 'muted', 'brand', 'gain', 'loss', 'warn'] as const)
      expect(contrast(t.tokens[k], bg), `${t.id} ${k}`).toBeGreaterThanOrEqual(4.5)
  })
  it('maps legacy dark/light and unknown ids', () => {
    expect(themeById('dark').id).toBe('ledger-dark')
    expect(themeById('light').id).toBe('ledger-light')
    expect(themeById('nope').id).toBe('ledger-dark')
    expect(themeById(null).id).toBe('ledger-dark')
    expect(isThemeId('dark')).toBe(true)
    expect(isThemeId('terminal')).toBe(true)
    expect(isThemeId('pink')).toBe(false)
  })
  it('sun/moon pairs with the last theme of the other mode', () => {
    expect(pairedTheme('terminal').id).toBe('ledger-light')
    expect(pairedTheme('banking').id).toBe('ledger-dark')
    expect(pairedTheme('navy', { light: 'banking' }).id).toBe('banking')
    expect(pairedTheme('navy', { light: 'terminal' }).id).toBe('ledger-light') // wrong mode is ignored
  })
  it('chart colours follow the theme', () => {
    expect(chartColors('dark').surface).toBe('#0e1223')
    expect(chartColors('midnight-gold').brand).toBe('#f59e0b')
    expect(new Set(chartColors('midnight-gold').series).size).toBe(chartColors('midnight-gold').series.length)
    expect(hexToRgbVar('#0E1223')).toBe('14 18 35')
  })
})
