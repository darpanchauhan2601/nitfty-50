/**
 * Tests for daily explanation module - validates that explanations are generated
 * correctly with proper reasoning for support/resistance and market movements
 */

import { describe, it, expect } from 'vitest'
import { explainDay } from '../services/compute/dailyExplanation'
import type { Bar } from '../services/compute/levels'
import type { NewsItem } from '../server/utils/market'

describe('Daily Explanation Module', () => {
  const mockBars: Bar[] = [
    // Bullish day: Opens at 24000, rallies to 24150
    { t: 1700000000, o: 24000, h: 24050, l: 23990, c: 24040 }, // 09:15
    { t: 1700000300, o: 24040, h: 24060, l: 24030, c: 24055 }, // 09:20
    { t: 1700000600, o: 24055, h: 24080, l: 24050, c: 24075 }, // 09:25
    { t: 1700000900, o: 24075, h: 24100, l: 24070, c: 24095 }, // 09:30
    { t: 1700001200, o: 24095, h: 24120, l: 24090, c: 24110 }, // 09:35
    { t: 1700001500, o: 24110, h: 24130, l: 24105, c: 24125 }, // 09:40
    { t: 1700001800, o: 24125, h: 24150, l: 24120, c: 24145 }, // 09:45
    { t: 1700002100, o: 24145, h: 24155, l: 24140, c: 24150 }, // 09:50
  ]

  const mockLevels = {
    pdh: 24050,
    pdl: 23900,
    pdc: 23980,
    pivot: 23977,
    pwh: 24100,
    pwl: 23850,
  }

  const mockNews: NewsItem[] = [
    {
      id: 'news1',
      title: 'Markets rally on positive global cues',
      publisher: 'Economic Times',
      link: 'https://example.com',
      time: 1700000000,
      tags: ['Global'],
    },
  ]

  it('should generate explanation for bullish day', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(explanation).toBeDefined()
    expect(explanation.day).toBe('2023-11-15')
    expect(explanation.movement.direction).toBe('UP')
    expect(explanation.movement.changePts).toBeGreaterThan(0)
    expect(explanation.movement.changePct).toBeGreaterThan(0)
    expect(explanation.fullExplanation).toContain('Market Analysis')
  })

  it('should detect PDH breakout', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    // Check if PDH (24050) was broken (high reached 24155)
    const pdhResistance = explanation.levelsAnalysis.resistance.find(r => r.type === 'PDH')
    expect(pdhResistance).toBeDefined()
    expect(pdhResistance?.tested).toBe(true)
    expect(pdhResistance?.held).toBe(false)
    expect(pdhResistance?.brokeAt).not.toBeNull()
    expect(pdhResistance?.reason).toContain('broke at')
  })

  it('reports a support that price fell through as a broken support, not a resistance', () => {
    const bars: Bar[] = [
      { t: 1700000000, o: 24100, h: 24110, l: 24060, c: 24070 },
      { t: 1700000300, o: 24070, h: 24075, l: 24000, c: 24010 },
      { t: 1700000600, o: 24010, h: 24020, l: 23940, c: 23950 },
      { t: 1700000900, o: 23950, h: 23960, l: 23900, c: 23910 },
    ]
    const zone = { id: 'z', low: 24040, high: 24050, mid: 24045, score: 4, strength: 3 as const, kinds: ['PDL' as const], turns: 2, label: 'PDL · 2 turns' }
    const e = explainDay(bars, 24120, mockLevels, [], undefined, undefined, [zone])
    expect(e.levelsAnalysis.resistance).toHaveLength(0)
    expect(e.levelsAnalysis.support[0]).toMatchObject({ type: 'PDL', held: false, side: 'support' })
  })

  it('does not count a wick through the zone as a break', () => {
    const bars: Bar[] = [
      { t: 1700000000, o: 24100, h: 24110, l: 24060, c: 24070 },
      { t: 1700000300, o: 24070, h: 24075, l: 24020, c: 24055 },
      { t: 1700000600, o: 24055, h: 24120, l: 24050, c: 24110 },
    ]
    const zone = { id: 'z', low: 24040, high: 24050, mid: 24045, score: 4, strength: 3 as const, kinds: ['SWING' as const], turns: 2, label: '2 turns' }
    const s = explainDay(bars, 24120, mockLevels, [], undefined, undefined, [zone]).levelsAnalysis.support[0]!
    expect(s).toMatchObject({ type: 'ZONE', held: true, timesTested: 1 })
    expect(s.validationPoints.join(' ')).toContain('Deepest wick past the edge: 20 pts')
  })

  it('should provide valid reasons for level behavior', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    // All level behaviors should have reasons and validation points
    for (const level of explanation.levelsAnalysis.support) {
      expect(level.reason).toBeTruthy()
      expect(level.reason.length).toBeGreaterThan(20) // Meaningful reason
      expect(level.validationPoints.length).toBeGreaterThan(0)
    }

    for (const level of explanation.levelsAnalysis.resistance) {
      expect(level.reason).toBeTruthy()
      expect(level.reason.length).toBeGreaterThan(20)
      expect(level.validationPoints.length).toBeGreaterThan(0)
    }
  })

  it('should analyze news impact', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(explanation.drivers.news.length).toBeGreaterThan(0)
    const news = explanation.drivers.news[0]!
    expect(news.headline).toBeTruthy()
    expect(['POSITIVE', 'NEGATIVE', 'NEUTRAL']).toContain(news.impact)
    expect(['HIGH', 'MEDIUM', 'LOW']).toContain(news.relevance)
    expect(news.effect).toBeTruthy()
  })

  it('should generate technical drivers', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(explanation.drivers.technical.length).toBeGreaterThan(0)
    for (const tech of explanation.drivers.technical) {
      expect(tech.factor).toBeTruthy()
      expect(tech.description).toBeTruthy()
      expect(['BULLISH', 'BEARISH', 'NEUTRAL']).toContain(tech.impact)
      expect(tech.strength).toBeGreaterThanOrEqual(0)
      expect(tech.strength).toBeLessThanOrEqual(100)
    }
  })

  it('should provide trading implications', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(explanation.tradingImplications.length).toBeGreaterThan(0)
    for (const implication of explanation.tradingImplications) {
      expect(implication).toBeTruthy()
      expect(implication.length).toBeGreaterThan(10)
    }
  })

  it('should detect opening gap correctly', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    // Open at 24000, prev close 23980 = +20 gap
    expect(explanation.session.openingGap).toBe(20)
    expect(explanation.session.openingGapReason).toBeTruthy()
  })

  it('should classify session type correctly', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(['TRENDING_UP', 'TRENDING_DOWN', 'RANGE_BOUND', 'VOLATILE']).toContain(
      explanation.session.sessionType
    )
  })

  it('should count level tests accurately', () => {
    // Create bars that test PDL (23900) multiple times
    const testBars: Bar[] = [
      { t: 1700000000, o: 24000, h: 24010, l: 23900, c: 23920 },
      { t: 1700000300, o: 23920, h: 23950, l: 23920, c: 23940 },
      { t: 1700000600, o: 23940, h: 23940, l: 23895, c: 23910 }, // Second test
      { t: 1700000900, o: 23910, h: 23930, l: 23900, c: 23920 }, // Third test
    ]

    const prevClose = 23980
    const explanation = explainDay(testBars, prevClose, mockLevels, mockNews)

    const pdlSupport = explanation.levelsAnalysis.support.find(s => s.type === 'PDL')
    expect(pdlSupport).toBeDefined()
    expect(pdlSupport?.timesTested).toBeGreaterThanOrEqual(2) // At least 2 tests
  })

  it('should handle bearish days correctly', () => {
    const bearishBars: Bar[] = [
      { t: 1700000000, o: 24000, h: 24010, l: 23950, c: 23960 },
      { t: 1700000300, o: 23960, h: 23970, l: 23920, c: 23930 },
      { t: 1700000600, o: 23930, h: 23940, l: 23890, c: 23900 },
      { t: 1700000900, o: 23900, h: 23910, l: 23870, c: 23880 },
    ]

    const prevClose = 24000
    const explanation = explainDay(bearishBars, prevClose, mockLevels, mockNews)

    expect(explanation.movement.direction).toBe('DOWN')
    expect(explanation.movement.changePct).toBeLessThan(0)
  })

  it('should handle sideways days correctly', () => {
    const sidewaysBars: Bar[] = [
      { t: 1700000000, o: 24000, h: 24020, l: 23990, c: 24005 },
      { t: 1700000300, o: 24005, h: 24015, l: 23995, c: 24000 },
      { t: 1700000600, o: 24000, h: 24010, l: 23985, c: 23995 },
      { t: 1700000900, o: 23995, h: 24010, l: 23995, c: 24005 },
    ]

    const prevClose = 24000
    const explanation = explainDay(sidewaysBars, prevClose, mockLevels, mockNews)

    expect(explanation.movement.direction).toBe('SIDEWAYS')
    expect(Math.abs(explanation.movement.changePct)).toBeLessThan(0.3)
  })

  it('should produce comprehensive full explanation', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    // Full explanation should contain key sections
    expect(explanation.fullExplanation).toContain('Market Analysis')
    expect(explanation.fullExplanation).toContain('Key Drivers')
    expect(explanation.fullExplanation).toContain('Support/Resistance Analysis')

    // Should mention actual values
    expect(explanation.fullExplanation).toContain('24')  // Price around 24000
    expect(explanation.fullExplanation.length).toBeGreaterThan(200) // Detailed explanation
  })

  it('should assign confidence levels correctly', () => {
    const prevClose = 23980
    const explanation = explainDay(mockBars, prevClose, mockLevels, mockNews)

    expect(['HIGH', 'MEDIUM', 'LOW']).toContain(explanation.movement.confidenceLevel)
  })
})
