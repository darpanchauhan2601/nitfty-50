import { describe, expect, it } from 'vitest'
import { buildRows, fitLogit, predictLogit, nextDayOutlook } from '../services/compute/nextDay'
import type { Bar } from '../services/compute/levels'

// NIFTY sessions at 15:30 IST (bar t = 09:15 IST of that day), US sessions at 9:30 New York (14:30 UTC) of each date
const days = (n: number) => { const out: string[] = []; const d = new Date('2025-01-01T00:00:00Z'); while (out.length < n) { if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1) } return out }

/** a market where the next NIFTY open/close simply follows the US move of the evening before */
function world(n: number, seed = 7) {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const ds = days(n)
  const nifty: Bar[] = []
  const us: Bar[] = []
  let p = 20000
  let u = 5000
  let usMove = 0
  for (const d of ds) {
    const gap = usMove * 0.6 * p
    const o = p + gap
    const c = o + (rnd() - 0.5) * 0.01 * p
    nifty.push({ t: Date.parse(`${d}T03:45:00Z`) / 1000, o, h: Math.max(o, c) + 20, l: Math.min(o, c) - 20, c })
    p = c
    usMove = (rnd() - 0.5) * 0.02
    u *= 1 + usMove
    us.push({ t: Date.parse(`${d}T14:30:00Z`) / 1000, o: u, h: u, l: u, c: u })
  }
  const vix = nifty.map(b => ({ ...b, o: 14, h: 14, l: 14, c: 14 }))
  return { nifty, us, vix }
}

describe('next-day rows', () => {
  it("uses the US session dated the same day as our close (it trades after it), never a later one", () => {
    const { nifty, us, vix } = world(120)
    const rows = buildRows(nifty, vix, us)
    const r = rows[10]!
    const i = nifty.findIndex(b => new Date((b.t + 19800) * 1000).toISOString().slice(0, 10) === r.day)
    expect(r.x.us).toBeCloseTo((us[i]!.c / us[i - 1]!.c - 1) * 100, 6)
    expect(r.next!.day > r.day).toBe(true)
    expect(rows.at(-1)!.next).toBeNull()
  })
  it('learns a real signal and is honest about its record', () => {
    const { nifty, us, vix } = world(900)
    const rows = buildRows(nifty, vix, us)
    const m = fitLogit(rows.filter(r => r.next), ['us'], r => r.next!.gapUp)
    const hi = { ...rows[0]!, x: { ...rows[0]!.x, us: 1 } }
    const lo = { ...rows[0]!, x: { ...rows[0]!.x, us: -1 } }
    expect(predictLogit(m, hi)).toBeGreaterThan(predictLogit(m, lo))
    const o = nextDayOutlook(rows, { testFrom: rows[600]!.day })
    expect(o.record.days).toBeGreaterThan(200)
    expect(o.record.gapUp.skill).toBeGreaterThan(20) // the gap follows the US move here
    expect(Math.abs(o.record.intraday.skill)).toBeLessThan(5) // after the open it's noise
    expect(o.outlook.gap.up + o.outlook.gap.down + o.outlook.gap.flat).toBeCloseTo(100, 0)
  })
})
