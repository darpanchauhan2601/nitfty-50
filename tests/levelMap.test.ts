import { describe, expect, it } from 'vitest'
import { levelMap } from '../services/compute/levelMap'
import type { Bar } from '../services/compute/levels'

const t0 = (day: string) => Date.parse(`${day}T03:45:00Z`) / 1000 // 09:15 IST
/** 5m candles from 09:15 walking through `closes` */
function session(day: string, closes: number[]): Bar[] {
  let prev = closes[0]!
  return closes.map((c, i) => { const b = { t: t0(day) + i * 300, o: prev, h: Math.max(prev, c) + 3, l: Math.min(prev, c) - 3, c }; prev = c; return b })
}
const flat = (day: string, lo: number, hi: number) => session(day, Array.from({ length: 75 }, (_, i) => (i % 2 ? hi : lo)))
const dailyOf = (bars: Bar[]): Bar => ({ t: bars[0]!.t, o: bars[0]!.o, h: Math.max(...bars.map(b => b.h)), l: Math.min(...bars.map(b => b.l)), c: bars.at(-1)!.c })

const d1 = flat('2026-12-17', 24050, 24150)
const d2 = flat('2026-12-18', 24000, 24200) // PDL for 21 Dec ≈ 23997
const today = session('2026-12-21', [24050, 24040, 24030, 24020, 24010, 23990, 23960, 23940, 23930, 23925, 23935, 23930, 23928, 23926])
const daily = [dailyOf(d1), dailyOf(d2)]

describe('levelMap', () => {
  it('judges the pre-open levels on the day: PDL broken by a 5m close flips to resistance', () => {
    const m = levelMap({ daily, bars5: [...d1, ...d2, ...today], day: '2026-12-21', price: 23926, done: true })
    expect(m.phase).toBe('DONE')
    const pdl = m.levels.find(l => l.what.includes('PDL'))!
    expect(pdl).toMatchObject({ since: 'pre-open', sideAtStart: 'support', status: 'BROKEN', roleNow: 'resistance', brokeAt: '09:45' })
  })

  it('adds the opening range once the first 15m candle has closed, judged from 09:30', () => {
    const m = levelMap({ daily, bars5: [...d1, ...d2, ...today], day: '2026-12-21', price: 23926, done: true })
    const or = m.levels.find(l => l.what.toLowerCase().includes('opening range low'))!
    expect(or.since).toBe('09:30')
    expect(or.tf).toContain('Today')
  })

  it('builds the next session map before it opens, from the finished day', () => {
    const m = levelMap({ daily, bars5: [...d1, ...d2, ...today], day: '2026-12-22', price: 23926, done: false })
    expect(m.phase).toBe('PRE_OPEN')
    expect(m.daily?.pdl).toBe(Math.min(...today.map(b => b.l)))
    expect(m.levels.every(l => l.status === 'UNTESTED' && l.since === 'pre-open')).toBe(true)
    expect(m.levels.some(l => l.what.includes('PDL'))).toBe(true)
  })
})
