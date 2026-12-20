import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FONT_SETS, fontById, fontStacks } from '../utils/fonts'
import { THEMES } from '../utils/themes'

const css = readFileSync(new URL('../assets/css/fonts.css', import.meta.url), 'utf8')
const pkg = (family: string) => family.toLowerCase().replace(/ /g, '-')

describe('font sets', () => {
  it('every theme maps to a font set', () => {
    for (const t of THEMES) expect(FONT_SETS.some(f => f.id === t.font), t.id).toBe(true)
  })
  it('every font is self-hosted (imported in fonts.css and installed)', () => {
    for (const f of FONT_SETS) for (const fam of [f.sans, f.heading, f.mono]) {
      expect(css, fam).toContain(`@fontsource/${pkg(fam)}/`)
      expect(() => readFileSync(new URL(`../node_modules/@fontsource/${pkg(fam)}/package.json`, import.meta.url)), fam).not.toThrow()
    }
  })
  it('stacks quote names and keep system fallbacks', () => {
    const s = fontStacks(fontById('lexend'))
    expect(s.heading.startsWith("'Lexend', 'Source Sans 3',")).toBe(true)
    expect(s.mono).toContain('monospace')
    expect(fontById('nope').id).toBe('fira')
  })
})
