import { describe, expect, it } from 'vitest'
import { stopFill } from '../utils/finance'

const entry = 1_700_000_030 // 30 s into a minute
const m0 = Math.floor(entry / 60) * 60

describe('stopFill', () => {
  it('finds the first candle after entry that traded through the stop, filled at the stop', () => {
    const m1: [number, number, number, number][] = [[m0 + 60, 100, 104, 95], [m0 + 120, 95, 96, 79], [m0 + 180, 80, 85, 70]]
    expect(stopFill('BUY', 80, entry, m1)).toEqual({ t: m0 + 120, price: 80 })
  })
  it('fills at the open when the candle opened past the stop (gap)', () => {
    expect(stopFill('BUY', 80, entry, [[m0 + 60, 75, 78, 70]])).toEqual({ t: m0 + 60, price: 75 })
  })
  it('ignores the entry minute (its low may be from before the entry)', () => {
    expect(stopFill('BUY', 80, entry, [[m0, 100, 101, 78], [m0 + 60, 99, 100, 90]])).toBeNull()
  })
  it('works for SELL trades (stop above)', () => {
    expect(stopFill('SELL', 120, entry, [[m0 + 60, 110, 119, 105], [m0 + 120, 118, 125, 117]])).toEqual({ t: m0 + 120, price: 120 })
    expect(stopFill('SELL', 120, entry, [[m0 + 60, 124, 126, 122]])).toEqual({ t: m0 + 60, price: 124 })
  })
})
