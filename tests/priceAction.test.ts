import { describe, expect, it } from 'vitest'
import { emaAlignment, excursion, moneyness, scaledFixed, spotPointsCaptured, tradeBias } from '../utils/nifty'

describe('trade bias', () => {
  it('BUY CE and SELL PE are bullish; BUY PE and SELL CE are bearish', () => {
    expect(tradeBias('BUY', 'CE')).toBe('BULLISH')
    expect(tradeBias('SELL', 'PE')).toBe('BULLISH')
    expect(tradeBias('BUY', 'PE')).toBe('BEARISH')
    expect(tradeBias('SELL', 'CE')).toBe('BEARISH')
    expect(tradeBias('BUY', null)).toBeNull()
  })
})

describe('moneyness', () => {
  it('CE: spot − strike', () => {
    expect(moneyness('CE', '24500', '24515.50')).toEqual({ moneyness: 'ATM', points: '15.50' })
    expect(moneyness('CE', '24500', '24600')).toEqual({ moneyness: 'ITM', points: '100.00' })
    expect(moneyness('CE', '24500', '24400')).toEqual({ moneyness: 'OTM', points: '-100.00' })
  })
  it('PE: strike − spot', () => {
    expect(moneyness('PE', '24500', '24400')).toEqual({ moneyness: 'ITM', points: '100.00' })
    expect(moneyness('PE', '24500', '24600')).toEqual({ moneyness: 'OTM', points: '-100.00' })
  })
  it('the ±50 band is ATM inclusive', () => {
    expect(moneyness('CE', '24500', '24550')!.moneyness).toBe('ATM')
    expect(moneyness('CE', '24500', '24550.05')!.moneyness).toBe('ITM')
    expect(moneyness('CE', '24500', '24449.95')!.moneyness).toBe('OTM')
  })
  it('null without spot (old trades)', () => {
    expect(moneyness('CE', '24500', null)).toBeNull()
    expect(moneyness('CE', '24500', '')).toBeNull()
    expect(moneyness(null, '24500', '24500')).toBeNull()
  })
  it('is exact for decimals (no float error)', () => expect(moneyness('CE', '24500', '24500.10')!.points).toBe('0.10'))
})

describe('spot points captured', () => {
  it('bullish = exit − entry, bearish = entry − exit', () => {
    expect(spotPointsCaptured('BULLISH', '24520.50', '24580.25')).toBe('59.75')
    expect(spotPointsCaptured('BEARISH', '24520.50', '24580.25')).toBe('-59.75')
  })
  it('null unless both are present', () => expect(spotPointsCaptured('BULLISH', '24520', null)).toBeNull())
})

describe('200 EMA alignment (all 4 positions × 3 EMA states)', () => {
  const cases: [Parameters<typeof tradeBias>[0], 'CE' | 'PE', string, string][] = [
    ['BUY', 'CE', 'ABOVE', 'WITH_TREND'], ['BUY', 'CE', 'BELOW', 'COUNTER_TREND'], ['BUY', 'CE', 'AT', 'AT_EMA'],
    ['SELL', 'PE', 'ABOVE', 'WITH_TREND'], ['SELL', 'PE', 'BELOW', 'COUNTER_TREND'], ['SELL', 'PE', 'AT', 'AT_EMA'],
    ['BUY', 'PE', 'BELOW', 'WITH_TREND'], ['BUY', 'PE', 'ABOVE', 'COUNTER_TREND'], ['BUY', 'PE', 'AT', 'AT_EMA'],
    ['SELL', 'CE', 'BELOW', 'WITH_TREND'], ['SELL', 'CE', 'ABOVE', 'COUNTER_TREND'], ['SELL', 'CE', 'AT', 'AT_EMA'],
  ]
  for (const [d, o, pos, want] of cases) it(`${d} ${o} ${pos} → ${want}`, () => expect(emaAlignment(tradeBias(d, o), pos)).toBe(want))
  it('null when not recorded', () => expect(emaAlignment('BULLISH', null)).toBeNull())
})

describe('MFE / MAE', () => {
  it('BUY: favourable is higher premium', () => {
    expect(excursion({ direction: 'BUY', avgEntry: '100', avgExit: '130', qty: '150', mfe: '140', mae: '90' })).toEqual({
      mfePoints: '40.00', maePoints: '10.00', mfePnl: '6000.00', maePnl: '-1500.00', captureEfficiency: '75.0',
    })
  })
  it('SELL: favourable is lower premium', () => {
    expect(excursion({ direction: 'SELL', avgEntry: '100', avgExit: '80', qty: '75', mfe: '60', mae: '115' })).toEqual({
      mfePoints: '40.00', maePoints: '15.00', mfePnl: '3000.00', maePnl: '-1125.00', captureEfficiency: '50.0',
    })
  })
  it('missing values stay null (old trades)', () => {
    expect(excursion({ direction: 'BUY', avgEntry: '100', avgExit: null, qty: '75' })).toEqual({ mfePoints: null, maePoints: null, mfePnl: null, maePnl: null, captureEfficiency: null })
  })
})

describe('scaled formatting', () => {
  it('rounds half away from zero', () => {
    expect(scaledFixed(12_345_000n, 2)).toBe('0.12')
    expect(scaledFixed(-50_000_000n, 2)).toBe('-0.50')
    expect(scaledFixed(-400_000n, 2)).toBe('0.00')
  })
})
