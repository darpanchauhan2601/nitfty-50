import { describe, expect, it } from 'vitest'
import { contractKey, contractLabel, daysToExpiry, dteBucket, monthEndExpiry, monthlyExpiryGuess, parseExpiryDate, parseNiftySymbol, strikeError, weeklyExpiry } from '../utils/nifty'

describe('NIFTY contract labels', () => {
  const now = new Date('2026-12-14T06:00:00Z')
  it('builds a canonical key', () => expect(contractKey({ expiry: '2026-12-16', strike: '24500', optionType: 'CE' })).toBe('NIFTY 2026-12-16 24500 CE'))
  it('shows a short label in the current year', () => expect(contractLabel({ expiry: '2026-12-16', strike: 24500, optionType: 'PE' }, now)).toBe('NIFTY 16 Dec 24500 PE'))
  it('adds the year otherwise', () => expect(contractLabel({ expiry: '2027-01-06', strike: '24000', optionType: 'CE' }, now)).toBe('NIFTY 6 Jan 27 24000 CE'))
})

describe('days to expiry (IST)', () => {
  it('is 0 on expiry day', () => expect(daysToExpiry('2026-12-16T04:00:00Z', '2026-12-16')).toBe(0))
  it('uses the IST date of entry (late evening UTC is next day IST)', () => expect(daysToExpiry('2026-12-15T19:00:00Z', '2026-12-16')).toBe(0))
  it('counts calendar days', () => expect(daysToExpiry('2026-12-11T04:00:00Z', '2026-12-16')).toBe(5))
  it('buckets', () => {
    expect(dteBucket(0)).toBe('Expiry day (0 DTE)')
    expect(dteBucket(1)).toBe('1 DTE')
    expect(dteBucket(3)).toBe('2–3 DTE')
    expect(dteBucket(6)).toBe('4+ DTE')
    expect(dteBucket(null)).toBe('Unknown')
  })
})

describe('broker symbol parsing', () => {
  it('parses weekly symbols', () => expect(parseNiftySymbol('NIFTY26D1624500CE')).toEqual({ expiry: '2026-12-16', expiryMonth: null, strike: '24500', optionType: 'CE' }))
  it('parses weekly October (O) symbols', () => expect(parseNiftySymbol('NIFTY26O0725000PE')?.expiry).toBe('2026-10-07'))
  it('parses monthly symbols as month only', () => expect(parseNiftySymbol('NIFTY26DEC24500PE')).toEqual({ expiry: null, expiryMonth: '2026-12', strike: '24500', optionType: 'PE' }))
  it('parses spaced symbols', () => expect(parseNiftySymbol('NIFTY 16 DEC 2026 24500 CE')?.expiry).toBe('2026-12-16'))
  it('rejects other underlyings and non-options', () => {
    expect(parseNiftySymbol('BANKNIFTY26D1653000CE')).toBeNull()
    expect(parseNiftySymbol('FINNIFTY26DEC24000CE')).toBeNull()
    expect(parseNiftySymbol('NIFTY26DECFUT')).toBeNull()
    expect(parseNiftySymbol('RELIANCE')).toBeNull()
  })
})

describe('strike validation', () => {
  it('accepts 50-point strikes', () => expect(strikeError('24550')).toBeNull())
  it('rejects odd strikes and blanks', () => {
    expect(strikeError('24525')).toMatch(/steps of 50/)
    expect(strikeError('')).toMatch(/required/)
  })
})

describe('expiry date parsing (import)', () => {
  it('accepts ISO and day-first Indian formats', () => {
    for (const s of ['2026-12-16', '16-12-2026', '16/12/2026', '16.12.26', '16-Dec-2026', '16 Dec 26', '16DEC2026', '16 December 2026']) expect(parseExpiryDate(s), s).toBe('2026-12-16')
  })
  it('is day-first, never month-first', () => expect(parseExpiryDate('05/12/2026')).toBe('2026-12-05'))
  it('rejects impossible or empty dates', () => {
    expect(parseExpiryDate('31-02-2026')).toBeNull()
    expect(parseExpiryDate('')).toBeNull()
    expect(parseExpiryDate('next week')).toBeNull()
  })
})

describe('monthly expiry guess', () => {
  it('last Tuesday from Sep 2025', () => {
    expect(monthlyExpiryGuess('2026-12')).toBe('2026-12-29')
    expect(monthlyExpiryGuess('2025-09')).toBe('2025-09-30')
  })
  it('last Thursday before Sep 2025', () => expect(monthlyExpiryGuess('2025-08')).toBe('2025-08-28'))
  it('rejects bad input', () => expect(monthlyExpiryGuess('2026-13x')).toBeNull())
})

describe('auto expiry for intraday entry', () => {
  it('this week = next Tuesday, or the same day on expiry day', () => {
    expect(weeklyExpiry('2026-12-14')).toBe('2026-12-15') // Mon → Tue
    expect(weeklyExpiry('2026-12-15')).toBe('2026-12-15') // Tue = expiry day (0 DTE)
    expect(weeklyExpiry('2026-12-16')).toBe('2026-12-22') // Wed → next Tue
  })
  it('next week', () => expect(weeklyExpiry('2026-12-14', 1)).toBe('2026-12-22'))
  it('uses Thursday before Sep 2025', () => expect(weeklyExpiry('2025-08-04')).toBe('2025-08-07'))
  it('month end rolls to next month after the monthly expiry', () => {
    expect(monthEndExpiry('2026-12-14')).toBe('2026-12-29')
    expect(monthEndExpiry('2026-12-30')).toBe('2027-01-26')
  })
  it('rejects bad dates', () => expect(weeklyExpiry('nope')).toBeNull())
})
