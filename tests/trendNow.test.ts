import { describe, expect, it } from 'vitest'
import { trendAt, trendRecord } from '../services/compute/trendNow'

const t0 = Date.parse('2026-12-18T03:45:00Z') / 1000
const day = (path: number[]) => path.map((p, i) => ({ t: t0 + i * 300, o: i ? path[i - 1]! : p, h: Math.max(p, i ? path[i - 1]! : p) + 2, l: Math.min(p, i ? path[i - 1]! : p) - 2, c: p }))

describe('trend so far', () => {
  it('calls a steady fall a down trend', () => {
    const c = trendAt(day(Array.from({ length: 15 }, (_, i) => 25800 - i * 12)), 25810, 270)!
    expect(c.trend).toBe('DOWN')
    expect(c.efficiency).toBeGreaterThan(0.9)
    expect(c.aboveAvg).toBe(false)
  })
  it('calls chop around the open sideways', () => {
    const c = trendAt(day(Array.from({ length: 30 }, (_, i) => 25800 + (i % 2 ? 15 : -15))), 25800, 270)!
    expect(c.trend).toBe('SIDEWAYS')
  })
  it('records what the rest of the day did after each call', () => {
    const up = day(Array.from({ length: 75 }, (_, i) => 25000 + (i < 21 ? i * 10 : 200 + (i - 20)))) // strong run to 11:00, then drifts up
    const r = trendRecord(Array.from({ length: 16 }, () => ({ bars: up })), [11 * 60])
    expect(r.rows[0]!.up.days).toBe(2)
    expect(r.rows[0]!.up.continued).toBe(100)
  })
})
