import { describe, expect, it } from 'vitest'
import { classifyNews, expectedMove, reactionAround } from '../services/compute/newsImpact'

describe('news impact', () => {
  const c = (t: string) => classifyNews(t)
  it('marks big scheduled events and shocks HIGH, with a direction when the words are clear', () => {
    expect(c('RBI cuts repo rate by 25 bps to 5.25%, keeps stance neutral')).toMatchObject({ impact: 'HIGH', category: 'RBI policy', direction: 'UP' })
    expect(c('Fed raises interest rates by 50 basis points')).toMatchObject({ impact: 'HIGH', category: 'Fed', direction: 'DOWN' })
    expect(c('India retail inflation eases to 3.1% in November')).toMatchObject({ impact: 'HIGH', direction: 'UP' })
    expect(c('Missile attack on border town, army on high alert')).toMatchObject({ impact: 'HIGH', category: 'War / attack', direction: 'DOWN' })
    expect(c('India, Pakistan agree to ceasefire after war fears')).toMatchObject({ impact: 'HIGH', direction: 'UP' })
    expect(c('SEBI tightens F&O rules, raises lot size for index options')).toMatchObject({ impact: 'HIGH', category: 'SEBI F&O rules' })
  })
  it('puts flows, crude, rupee and heavyweight results at MEDIUM', () => {
    expect(c('FIIs sell ₹4,500 crore worth of shares on Monday')).toMatchObject({ impact: 'MEDIUM', direction: 'DOWN' })
    expect(c('Brent crude surges 6% after supply cut')).toMatchObject({ impact: 'MEDIUM', category: 'Crude oil', direction: 'DOWN' })
    expect(c('Rupee hits record low of 91.2 against dollar')).toMatchObject({ impact: 'MEDIUM', direction: 'DOWN' })
    expect(c('Reliance Q3 results: net profit jumps 12%, beats estimates')).toMatchObject({ impact: 'MEDIUM', category: 'Heavyweight results', direction: 'UP' })
    expect(c('Tech Mahindra Q3 profit rises 8%').category).not.toBe('Heavyweight results')
  })
  it('drops previews and opinions one level and ignores tips/listicles', () => {
    expect(c('RBI likely to hold rates steady until Union Budget')).toMatchObject({ impact: 'MEDIUM', direction: null })
    expect(c('Top 3 stocks to buy on Monday: expert recommends')).toMatchObject({ impact: 'LOW', noise: true })
    expect(c('Nifty ends 120 points higher led by banks').impact).toBe('LOW')
  })
})

describe('size and reaction', () => {
  it('turns VIX into a day move and a range by impact', () => {
    const e = expectedMove(25000, 15.87, 'HIGH') // 25000 × 15.87% / √252 ≈ 250
    expect(e.day).toBe(250)
    expect([e.lo, e.hi]).toEqual([125, 250])
  })
  it('measures NIFTY before and after a headline from 1m candles', () => {
    const t0 = Date.parse('2026-12-18T05:00:00Z') / 1000 // 10:30 IST
    const bars = Array.from({ length: 60 }, (_, i) => { const p = 25000 + (i < 20 ? i : 20 - (i - 20) * 2); return { t: t0 - 20 * 60 + i * 60, o: p, h: p + 1, l: p - 1, c: p } })
    const r = reactionAround(bars, t0)!
    expect(r.at).toBe(25020)
    expect(r.before15).toBe(15)
    expect(r.after5).toBe(-10)
    expect(r.after15).toBe(-30)
    expect(r.after30).toBe(-60)
    expect(reactionAround(bars.slice(0, 40), t0)!.after30).toBeNull() // not 30 minutes of candles yet
    expect(reactionAround(bars, t0 + 3 * 3600)).toBeNull()
  })
})
