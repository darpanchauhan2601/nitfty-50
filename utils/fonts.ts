/**
 * Font sets (the letters), from the ui-ux-pro-max typography database (src/ui-ux-pro-max/data/typography.csv, row noted).
 * Each set has a UI text font, a heading font and a numbers font. Numbers always use tabular figures (.num in main.css),
 * so ₹ amounts line up in columns. All fonts are self-hosted via @fontsource (assets/css/fonts.css); a browser only
 * downloads a font when it is actually used.
 * Every theme picks a default set (utils/themes.ts → font); Settings → Preferences can override it.
 */
export interface FontSet { id: string; name: string; source: string; hint: string; sans: string; heading: string; mono: string }

const SANS_FALLBACK = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
const MONO_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, monospace"

export const FONT_SETS: FontSet[] = [
  { id: 'fira', name: 'Fira', source: 'Dashboard Data (#42)', hint: 'Fira Sans + Fira Code. Built for dashboards and data', sans: 'Fira Sans', heading: 'Fira Sans', mono: 'Fira Code' },
  { id: 'inter', name: 'Inter', source: 'Modern Dark Cinema (#60) · fintech/trading', hint: 'Inter + JetBrains Mono. Crisp and neutral', sans: 'Inter', heading: 'Inter', mono: 'JetBrains Mono' },
  { id: 'plex', name: 'IBM Plex', source: 'Financial Trust (#31)', hint: 'IBM Plex Sans + Plex Mono. Banking, serious', sans: 'IBM Plex Sans', heading: 'IBM Plex Sans', mono: 'IBM Plex Mono' },
  { id: 'jakarta', name: 'Plus Jakarta', source: 'Friendly SaaS (#13)', hint: 'Plus Jakarta Sans + JetBrains Mono. Modern, friendly', sans: 'Plus Jakarta Sans', heading: 'Plus Jakarta Sans', mono: 'JetBrains Mono' },
  { id: 'grotesk', name: 'Space Grotesk', source: 'Tech Startup (#3) · Web3 (#70)', hint: 'Space Grotesk headings, DM Sans text, Space Mono numbers', sans: 'DM Sans', heading: 'Space Grotesk', mono: 'Space Mono' },
  { id: 'outfit', name: 'Outfit', source: 'Geometric Modern (#11)', hint: 'Outfit headings, Work Sans text, DM Mono numbers', sans: 'Work Sans', heading: 'Outfit', mono: 'DM Mono' },
  { id: 'lexend', name: 'Lexend', source: 'Corporate Trust (#16)', hint: 'Lexend headings, Source Sans 3 text, Source Code Pro numbers. Very readable', sans: 'Source Sans 3', heading: 'Lexend', mono: 'Source Code Pro' },
  { id: 'atkinson', name: 'Atkinson', source: 'Accessibility First (#48)', hint: 'Atkinson Hyperlegible text, JetBrains Mono numbers. Easiest to read, clear 0/O and 1/l', sans: 'Atkinson Hyperlegible', heading: 'Atkinson Hyperlegible', mono: 'JetBrains Mono' },
  { id: 'terminal', name: 'Terminal mono', source: 'Terminal CLI Monospace (#62)', hint: 'JetBrains Mono everywhere. Code-editor look', sans: 'JetBrains Mono', heading: 'JetBrains Mono', mono: 'JetBrains Mono' },
  { id: 'hud', name: 'HUD mono', source: 'Tech/HUD Mono (#51)', hint: 'Share Tech Mono headings, Fira Code text. Sci-fi console', sans: 'Fira Code', heading: 'Share Tech Mono', mono: 'Fira Code' },
]
export const DEFAULT_FONT = 'fira'
export const fontById = (id: string | null | undefined): FontSet => FONT_SETS.find(f => f.id === id) ?? FONT_SETS[0]!
export const isFontId = (id: unknown): id is string => typeof id === 'string' && FONT_SETS.some(f => f.id === id)

/** CSS font-family stacks for a set. */
export function fontStacks(f: FontSet) {
  const q = (n: string) => `'${n}'`
  return { sans: `${q(f.sans)}, ${SANS_FALLBACK}`, heading: `${q(f.heading)}, ${q(f.sans)}, ${SANS_FALLBACK}`, mono: `${q(f.mono)}, ${MONO_FALLBACK}` }
}
export function applyFont(f: FontSet, el: HTMLElement = document.documentElement) {
  const s = fontStacks(f)
  el.style.setProperty('--font-sans', s.sans)
  el.style.setProperty('--font-heading', s.heading)
  el.style.setProperty('--font-mono', s.mono)
  el.dataset.font = f.id
}
