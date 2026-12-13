import { describe, expect, it } from 'vitest'
import {
  currentStreak, grossPnl, maxDrawdown, outcome, positionSize, replayFills, riskReward,
  rMultiple, stopFromRisk, summarize, toScaled, totalQuantity, unrealizedPnl,
} from '../utils/finance'

describe('decimal parsing', () => {
  it('parses decimal strings exactly', () => {
    expect(toScaled('0.1')).toBe(10_000_000n)
    expect(toScaled('-12.5')).toBe(-1_250_000_000n)
    expect(toScaled('abc')).toBeNull()
    expect(toScaled('')).toBeNull()
  })
})

describe('quantity', () => {
  it('uses lots × lot size for derivatives', () => {
    expect(totalQuantity({ lots: 2, lotSize: 75 })).toBe(150)
  })
  it('uses the direct quantity for equity', () => {
    expect(totalQuantity({ quantity: '40' })).toBe(40)
  })
})

describe('gross P&L', () => {
  it('BUY = (exit − entry) × qty', () => expect(grossPnl('BUY', 100, 110, 150)).toBe(1500))
  it('SELL = (entry − exit) × qty', () => expect(grossPnl('SELL', 100, 110, 150)).toBe(-1500))
  it('avoids float drift', () => expect(grossPnl('BUY', '0.1', '0.3', '3')).toBe(0.6))
})

describe('weighted-average cost basis', () => {
  it('averages entries and realizes partial exits against the average', () => {
    const s = replayFills('BUY', [
      { side: 'ENTRY', price: 100, quantity: 10 },
      { side: 'ENTRY', price: 110, quantity: 10 }, // avg 105
      { side: 'EXIT', price: 120, quantity: 5 },   // +75
      { side: 'EXIT', price: 100, quantity: 15, fees: 20 }, // −75
    ])
    expect(s.avgEntryPrice).toBe(105)
    expect(s.realizedGross).toBe(0)
    expect(s.realizedNet).toBe(-20)
    expect(s.openQty).toBe(0)
    expect(s.avgExitPrice).toBe(105)
  })
  it('keeps the average after a partial exit and on re-entry', () => {
    const s = replayFills('BUY', [
      { side: 'ENTRY', price: 100, quantity: 10 },
      { side: 'EXIT', price: 110, quantity: 4 },  // +40, open 6 @100
      { side: 'ENTRY', price: 106, quantity: 6 }, // avg (600+636)/12 = 103
    ])
    expect(s.openQty).toBe(12)
    expect(s.avgEntryPrice).toBe(103)
    expect(s.realizedGross).toBe(40)
  })
  it('handles shorts', () => {
    const s = replayFills('SELL', [
      { side: 'ENTRY', price: 200, quantity: 50 },
      { side: 'EXIT', price: 190, quantity: 50 },
    ])
    expect(s.realizedGross).toBe(500)
  })
  it('caps exits at the open quantity and flags it', () => {
    const s = replayFills('BUY', [
      { side: 'ENTRY', price: 10, quantity: 1 },
      { side: 'EXIT', price: 12, quantity: 3 },
    ])
    expect(s.realizedGross).toBe(2)
    expect(s.overExit).toBe(true)
  })
})

describe('unrealized and R', () => {
  it('computes unrealized P&L at LTP', () => expect(unrealizedPnl('BUY', 100, 104, 25)).toBe(100))
  it('returns null without an LTP', () => expect(unrealizedPnl('BUY', 100, null, 25)).toBeNull())
  it('R-multiple needs positive risk', () => {
    expect(rMultiple(300, 150)).toBe(2)
    expect(rMultiple(300, 0)).toBeNull()
  })
})

describe('summary statistics', () => {
  it('computes win rate, profit factor and expectancy, with breakeven in the total', () => {
    const s = summarize([100, -50, 200, 0, -50])
    expect(s.total).toBe(5)
    expect(s.wins).toBe(2)
    expect(s.losses).toBe(2)
    expect(s.breakeven).toBe(1)
    expect(s.winRate).toBe(40)
    expect(s.profitFactor).toBe(3)
    expect(s.avgWin).toBe(150)
    expect(s.avgLoss).toBe(50)
    expect(s.expectancy).toBeCloseTo(0.4 * 150 - 0.4 * 50)
    expect(s.largestLoss).toBe(-50)
  })
  it('returns null profit factor with no losses (no division by zero)', () => {
    expect(summarize([10, 20]).profitFactor).toBeNull()
  })
  it('handles the empty set', () => {
    const s = summarize([])
    expect(s.winRate).toBeNull()
    expect(s.expectancy).toBeNull()
  })
  it('treats tiny amounts as breakeven', () => expect(outcome(0.004)).toBe('BREAKEVEN'))
})

describe('drawdown and streaks', () => {
  it('measures peak-to-trough on trading P&L', () => {
    const d = maxDrawdown(100_000, [5_000, -2_000, -8_000, 3_000])
    expect(d.amount).toBe(10_000)
    expect(d.pct).toBeCloseTo((10_000 / 105_000) * 100)
  })
  it('reports zero drawdown on a rising curve', () => expect(maxDrawdown(1000, [1, 2]).amount).toBe(0))
  it('counts the current streak', () => {
    expect(currentStreak([10, -5, -3, -1])).toEqual({ kind: 'LOSS', count: 3 })
    expect(currentStreak([])).toEqual({ kind: null, count: 0 })
  })
})

describe('risk calculators', () => {
  it('sizes positions from capital and risk %', () => {
    const p = positionSize({ capital: 500_000, riskPct: 1, entry: 250, stop: 245 })
    expect(p.riskAmount).toBe(5000)
    expect(p.quantity).toBe(1000)
    expect(p.actualRisk).toBe(5000)
  })
  it('rounds down to whole lots', () => {
    const p = positionSize({ capital: 500_000, riskPct: 1, entry: 100, stop: 60, lotSize: 75 })
    expect(p.lots).toBe(1)
    expect(p.quantity).toBe(75)
  })
  it('returns zero when the stop equals the entry', () => {
    expect(positionSize({ capital: 1, riskPct: 1, entry: 10, stop: 10 }).quantity).toBe(0)
  })
  it('derives the stop from a ₹ risk', () => {
    expect(stopFromRisk('BUY', 100, 500, 100)).toBe(95)
    expect(stopFromRisk('SELL', 100, 500, 100)).toBe(105)
  })
  it('computes risk:reward', () => {
    expect(riskReward('BUY', 100, 95, 115)).toBe(3)
    expect(riskReward('BUY', 100, 105, 115)).toBeNull()
  })
})
