import { describe, expect, it } from 'vitest'
import { oiChain, volumeProfile } from '../services/compute/flows'

const leg = (oi: number, prevOi: number | null = null) => ({ oi, prevOi, volume: 0, ltp: 0 })

describe('option OI chain', () => {
  const rows = [
    { strike: 25500, ce: leg(10), pe: leg(900, 600) },
    { strike: 25600, ce: leg(50), pe: leg(500) },
    { strike: 25700, ce: leg(300), pe: leg(300) },
    { strike: 25800, ce: leg(700, 900), pe: leg(40) },
    { strike: 25900, ce: leg(1000), pe: leg(5) },
  ]
  const c = oiChain(rows, 25720)
  it('finds call walls above and put walls below the price', () => {
    expect(c.walls.resistance[0]!.strike).toBe(25900)
    expect(c.walls.support[0]!.strike).toBe(25500)
    expect(c.walls.support[0]!.change).toBe(300)
    expect(c.rows.find(r => r.strike === 25800)!.ceChange).toBe(-200)
  })
  it('computes PCR and max pain', () => {
    expect(c.pcr).toBe(Math.round((1745 / 2060) * 100) / 100)
    expect(c.maxPain).toBe(25700)
  })
})

describe('volume profile', () => {
  it('puts the point of control where most volume traded, shifted to spot by the basis', () => {
    const bars = [
      { h: 25810, l: 25800, v: 100 },
      { h: 25810, l: 25800, v: 900 },
      { h: 25850, l: 25840, v: 50 },
    ]
    const p = volumeProfile(bars, 5, 40)
    expect(p.poc).toBe(25762.5) // 25800–25810 futures − 40 basis, bin 25760–25765
    expect(p.total).toBe(1050)
    expect(p.valueArea!.low).toBeLessThanOrEqual(25760)
  })
})
