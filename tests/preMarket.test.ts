import { describe, expect, it } from 'vitest'
import { cleanPreMarket } from '../services/compute/preMarket'

describe('pre-market plan validation', () => {
  it('keeps levels as strings and drops blanks', () => {
    const [p, e] = cleanPreMarket({ pdc: '24510.25', pdh: '24580', pdl: '24420', supports: ['24450', '', '24400'], resistances: ['24600'], ema200Bias: 'BULLISH', marketOpenType: 'GAP_UP', indiaVix: '13.4', noTradeZones: ' 24480–24520 ' })
    expect(e).toEqual({})
    expect(p).toMatchObject({ pdc: '24510.25', supports: ['24450', '24400'], resistances: ['24600'], ema200Bias: 'BULLISH', marketOpenType: 'GAP_UP', noTradeZones: '24480–24520', planNotes: null })
  })
  it('flags bad numbers, unknown chips and PDH below PDL', () => {
    const [, e] = cleanPreMarket({ pdc: 'abc', pdh: '24400', pdl: '24500', supports: ['-5'], ema200Bias: 'UP' })
    expect(Object.keys(e).sort()).toEqual(['ema200Bias', 'pdc', 'pdh', 'supports.0'])
  })
  it('null plan clears it', () => expect(cleanPreMarket(null)).toEqual([null, {}]))
})
