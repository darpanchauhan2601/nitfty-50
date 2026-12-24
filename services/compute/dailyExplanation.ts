/**
 * Daily market explanation: Detailed analysis of why NIFTY moved up/down each day, with valid reasons
 * for support/resistance behavior, news impact, flows, volatility, and technical factors.
 *
 * Provides comprehensive reasoning for:
 * - Why price went up or down
 * - Which support levels held and why
 * - Which resistance levels broke and why
 * - What were the key drivers (news, flows, global markets, technical)
 */

import type { Bar, Trendline, XBar, Zone } from './levels'
import { istClock, istDay, lineAt, stopBuffer } from './levels'
import type { NewsItem } from '../../server/utils/market'

export interface DailyExplanation {
  day: string

  // Price movement analysis
  movement: {
    direction: 'UP' | 'DOWN' | 'SIDEWAYS'
    changePct: number
    changePts: number
    openPrice: number
    closePrice: number
    high: number
    low: number
    range: number

    // Why it moved
    primaryReason: string
    contributingFactors: string[]
    confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW'
  }

  // Support/Resistance analysis
  levelsAnalysis: {
    support: LevelBehavior[]
    resistance: LevelBehavior[]
    summary: string
  }

  // Market drivers
  drivers: {
    news: NewsDriver[]
    technical: TechnicalDriver[]
    flows: FlowDriver | null
    global: GlobalDriver | null
    volatility: VolatilityDriver | null
  }

  // Session characteristics
  session: {
    openingGap: number
    openingGapReason: string | null
    trendQuality: 'STRONG' | 'WEAK' | 'CHOPPY'
    keyTimeEvents: TimeEvent[]
    sessionType: 'TRENDING_UP' | 'TRENDING_DOWN' | 'RANGE_BOUND' | 'VOLATILE'
  }

  // Synthesis
  fullExplanation: string
  tradingImplications: string[]
}

export interface LevelBehavior {
  level: number
  type: 'PDH' | 'PDL' | 'PDC' | 'PIVOT' | 'PWH' | 'PWL' | 'ZONE' | 'TRENDLINE'
  tested: boolean
  held: boolean
  timesTested: number

  // The key part - WHY it held or broke
  reason: string
  validationPoints: string[]
  side: 'support' | 'resistance'
  brokeAt: string | null
  reclaimedAt: string | null
  firstTestAt: string
}

export interface NewsDriver {
  headline: string
  impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL'
  relevance: 'HIGH' | 'MEDIUM' | 'LOW'
  timing: string
  effect: string // How it affected price
}

export interface TechnicalDriver {
  factor: string
  description: string
  impact: 'BULLISH' | 'BEARISH' | 'NEUTRAL'
  strength: number // 0-100
}

export interface FlowDriver {
  fiiNet: number | null
  diiNet: number | null
  netFlow: number | null
  interpretation: string
  impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL'
}

export interface GlobalDriver {
  usMarkets: 'UP' | 'DOWN' | 'FLAT' | null
  asianMarkets: 'UP' | 'DOWN' | 'FLAT' | null
  crudePriceChange: number | null
  dollarIndex: 'STRONG' | 'WEAK' | null
  impact: string
}

export interface VolatilityDriver {
  vixChange: number
  vixLevel: number
  interpretation: string
  impact: 'FEAR' | 'GREED' | 'NEUTRAL'
}

export interface TimeEvent {
  time: string // IST time HH:MM
  price: number
  event: string
  impact: string
}

/**
 * Generate comprehensive daily explanation from bars, levels, news, and market data
 */
export function explainDay(
  bars: Bar[],
  prevClose: number,
  levels: {
    pdh: number
    pdl: number
    pdc: number
    pivot: number
    pwh: number | null
    pwl: number | null
  },
  news: NewsItem[],
  vixChange?: number,
  flows?: { fii: number | null; dii: number | null },
  zones?: Zone[],
  trendlines?: Trendline[]
): DailyExplanation {
  if (bars.length === 0) {
    throw new Error('No bars provided for analysis')
  }

  const day = istDay(bars[0]!.t)
  const open = bars[0]!.o
  const close = bars[bars.length - 1]!.c
  const high = Math.max(...bars.map(b => b.h))
  const low = Math.min(...bars.map(b => b.l))
  const changePts = Math.round((close - prevClose) * 100) / 100
  const changePct = Math.round((changePts / prevClose) * 10000) / 100
  const range = high - low

  // Determine direction
  const direction = Math.abs(changePct) < 0.3
    ? 'SIDEWAYS'
    : changePct > 0
      ? 'UP'
      : 'DOWN'

  // Analyze levels behavior (including dynamic zones)
  const levelsAnalysis = analyzeLevelsBehavior(bars, levels, zones, trendlines)

  // Analyze news impact
  const newsDrivers = analyzeNews(news, direction, bars[0]!.t)

  // Analyze technical factors
  const technicalDrivers = analyzeTechnical(bars, prevClose, levels)

  // Analyze flows
  const flowDriver = flows ? analyzeFlows(flows.fii, flows.dii, direction) : null

  // Analyze volatility
  const volatilityDriver = vixChange !== undefined
    ? analyzeVolatility(vixChange, Math.abs(changePct))
    : null

  // Opening gap analysis
  const openingGap = Math.round((open - prevClose) * 100) / 100
  const openingGapReason = explainOpeningGap(openingGap, newsDrivers)

  // Key time events
  const keyTimeEvents = identifyKeyTimeEvents(bars, levels)

  // Determine trend quality
  const trendQuality = assessTrendQuality(bars, direction)

  // Determine session type
  const sessionType = classifySession(bars, direction, trendQuality, range, prevClose)

  // Synthesize primary reason
  const { primaryReason, contributingFactors, confidenceLevel } = synthesizePrimaryReason(
    direction,
    levelsAnalysis,
    newsDrivers,
    technicalDrivers,
    flowDriver,
    volatilityDriver,
    changePct
  )

  // Build full explanation
  const fullExplanation = buildFullExplanation(
    day,
    direction,
    changePts,
    changePct,
    primaryReason,
    contributingFactors,
    levelsAnalysis,
    openingGap,
    openingGapReason,
    keyTimeEvents
  )

  // Trading implications
  const tradingImplications = deriveTradingImplications(
    direction,
    levelsAnalysis,
    trendQuality,
    sessionType,
    volatilityDriver
  )

  return {
    day,
    movement: {
      direction,
      changePct,
      changePts,
      openPrice: open,
      closePrice: close,
      high,
      low,
      range,
      primaryReason,
      contributingFactors,
      confidenceLevel,
    },
    levelsAnalysis,
    drivers: {
      news: newsDrivers,
      technical: technicalDrivers,
      flows: flowDriver,
      global: null, // Can be enhanced with global market data
      volatility: volatilityDriver,
    },
    session: {
      openingGap,
      openingGapReason,
      trendQuality,
      keyTimeEvents,
      sessionType,
    },
    fullExplanation,
    tradingImplications,
  }
}

/** A level to judge: a price band that can move per candle (flat for zones, sloped for trendlines). */
export interface Band { type: LevelBehavior['type']; name: string; why: string; band: (i: number) => [number, number] }

const r0 = (v: number) => Math.round(v)
const fmtP = (v: number) => r0(v).toLocaleString('en-IN')

/**
 * One rule for every level, the same as the backtest: the side comes from where price opened (above = support,
 * below = resistance); a test is a candle trading into the band; a break is a 5m CLOSE past the band by the stop
 * buffer (a wick through is not a break). Returns null when price never reached the level.
 */
export function judge(bars: Bar[], lv: Band): LevelBehavior | null {
  const [lo0, hi0] = lv.band(0)
  const open = bars[0]!.o
  const support = open >= (lo0 + hi0) / 2
  const buf = stopBuffer(open)
  const tests: number[] = []
  let inside = false
  let broke = -1
  let reclaimed = -1
  let deepest = 0
  bars.forEach((b, i) => {
    const [lo, hi] = lv.band(i)
    const touch = support ? b.l <= hi : b.h >= lo
    if (touch && !inside && broke < 0) tests.push(i)
    inside = touch
    if (broke < 0) {
      deepest = Math.max(deepest, support ? lo - b.l : b.h - hi)
      if (support ? b.c < lo - buf : b.c > hi + buf) broke = i
    } else if (reclaimed < 0 && (support ? b.c > hi : b.c < lo)) reclaimed = i
  })
  if (!tests.length && broke < 0) return null
  const t = (i: number) => istClock(bars[i]!.t)
  const first = tests[0] ?? broke
  const [lo, hi] = lv.band(first)
  const zoneTxt = lo === hi ? fmtP(lo) : `${fmtP(lo)}–${fmtP(hi)}`
  const noun = lv.type === 'TRENDLINE' ? 'line' : 'zone'
  const after = bars.slice((broke >= 0 ? broke : first) + 1)
  const held = broke < 0
  const points: string[] = [
    lv.why,
    `Tested ${tests.length}x: ${tests.slice(0, 5).map(t).join(', ')}${tests.length > 5 ? '…' : ''}`,
    deepest > 0 ? `Deepest wick past the edge: ${r0(deepest)} pts${held ? ' (no close past it)' : ''}` : 'No wick past the edge',
  ]
  let reason: string
  if (held) {
    const bounce = after.length ? (support ? Math.max(...after.map(b => b.h)) - hi : lo - Math.min(...after.map(b => b.l))) : 0
    reason = support
      ? `Price came down into ${lv.name} ${zoneTxt} ${tests.length}x (first at ${t(first)}) but no 5m candle closed below ${fmtP(lo - buf)}. Buyers absorbed the selling there${bounce > 0 ? `; price bounced up to ${r0(bounce)} pts off it` : ''}.`
      : `Price rallied into ${lv.name} ${zoneTxt} ${tests.length}x (first at ${t(first)}) but no 5m candle closed above ${fmtP(hi + buf)}. Sellers absorbed the buying there${bounce > 0 ? `; price fell up to ${r0(bounce)} pts off it` : ''}.`
    points.push(`No 5m close ${support ? 'below' : 'above'} ${fmtP(support ? lo - buf : hi + buf)}`)
  } else {
    const c = bars[broke]!.c
    const run = after.length ? (support ? lo - Math.min(...after.map(b => b.l)) : Math.max(...after.map(b => b.h)) - hi) : 0
    reason = support
      ? `${lv.name} ${zoneTxt} broke at ${t(broke)}: a 5m candle closed at ${fmtP(c)}, below the ${noun}. Buyers who defended it gave up${run > 0 ? ` and price fell another ${r0(run)} pts` : ''}.`
      : `${lv.name} ${zoneTxt} broke at ${t(broke)}: a 5m candle closed at ${fmtP(c)}, above the ${noun}. Sellers who defended it gave up${run > 0 ? ` and price rose another ${r0(run)} pts` : ''}.`
    if (reclaimed >= 0) reason += ` At ${t(reclaimed)} price closed back ${support ? 'above' : 'below'} it, so the break turned into a trap for ${support ? 'sellers' : 'buyers'}.`
    points.push(`Break: 5m close ${fmtP(c)} at ${t(broke)}`, reclaimed >= 0 ? `Reclaimed at ${t(reclaimed)}` : `Not reclaimed by the close`)
  }
  return { level: r0((lo + hi) / 2), type: lv.type, tested: true, held, timesTested: tests.length, reason, validationPoints: points, side: support ? 'support' : 'resistance', brokeAt: held ? null : t(broke), reclaimedAt: reclaimed >= 0 ? t(reclaimed) : null, firstTestAt: t(first) }
}

const KIND_TYPE: Partial<Record<string, LevelBehavior['type']>> = { PDH: 'PDH', PDL: 'PDL', PDC: 'PDC', PWH: 'PWH', PWL: 'PWL', CPR: 'PIVOT' }

/**
 * How each support/resistance behaved today. With zones (the scanner's, as they stood at the open) those are judged
 * (they already merge PDH/PDL/PDC/pivot/weekly levels and swings); otherwise the plain daily levels. Plus trendlines.
 */
function analyzeLevelsBehavior(
  bars: Bar[],
  levels: { pdh: number; pdl: number; pdc: number; pivot: number; pwh: number | null; pwl: number | null },
  zones?: Zone[],
  trendlines?: Trendline[],
): DailyExplanation['levelsAnalysis'] {
  const bands: Band[] = []
  if (zones?.length) {
    for (const z of zones.filter(q => q.strength >= 2)) {
      const named = z.kinds.map(k => KIND_TYPE[k]).find(Boolean)
      bands.push({ type: named ?? 'ZONE', name: `${z.label} zone`, why: `Why it is a level: ${z.label} (strength ${z.strength}/5${z.turns ? `, price turned here ${z.turns}x before` : ''})`, band: () => [z.low, z.high] })
    }
  } else {
    const flat = (type: LevelBehavior['type'], name: string, v: number | null, why: string) => { if (v !== null) bands.push({ type, name, why, band: () => [v, v] }) }
    flat('PDH', 'PDH', levels.pdh, 'Previous day high')
    flat('PDL', 'PDL', levels.pdl, 'Previous day low')
    flat('PDC', 'PDC', levels.pdc, 'Previous day close')
    flat('PIVOT', 'Pivot', levels.pivot, 'Floor pivot from previous day H/L/C')
    flat('PWH', 'Last week high', levels.pwh, 'Last week high')
    flat('PWL', 'Last week low', levels.pwl, 'Last week low')
  }
  const xb = bars as XBar[]
  if (trendlines?.length && xb.every(b => typeof b.x === 'number')) {
    for (const l of trendlines) {
      const tf = l.tf === 'D' ? 'Daily' : l.tf ?? '15m'
      bands.push({
        type: 'TRENDLINE',
        name: `${tf} ${l.side === 'support' ? 'rising' : 'falling'} trendline`,
        why: `Why it is a level: line drawn on ${tf} candles through ${l.touches} earlier ${l.side === 'support' ? 'lows' : 'highs'}`,
        band: (i) => { const v = lineAt(l, xb[i]!.x); return [v, v] },
      })
    }
  }

  const judged = bands.map(b => judge(bars, b)).filter((x): x is LevelBehavior => !!x)
  const support = judged.filter(j => j.side === 'support').sort((a, b) => b.level - a.level)
  const resistance = judged.filter(j => j.side === 'resistance').sort((a, b) => a.level - b.level)

  const parts: string[] = []
  const sb = support.filter(s => !s.held)
  const rb = resistance.filter(r => !r.held)
  const sh = support.filter(s => s.held)
  const rh = resistance.filter(r => r.held)
  if (sb.length) parts.push(`Supports broken: ${sb.map(s => `${fmtP(s.level)} (${s.brokeAt})`).join(', ')}.`)
  if (rb.length) parts.push(`Resistances broken: ${rb.map(r => `${fmtP(r.level)} (${r.brokeAt})`).join(', ')}.`)
  if (sh.length) parts.push(`Supports that held: ${sh.map(s => `${fmtP(s.level)} (${s.timesTested}x)`).join(', ')}.`)
  if (rh.length) parts.push(`Resistances that held: ${rh.map(r => `${fmtP(r.level)} (${r.timesTested}x)`).join(', ')}.`)
  return { support, resistance, summary: parts.join(' ') || 'Price did not reach any marked level today.' }
}

/**
 * Analyze news impact on price movement
 */
function analyzeNews(news: NewsItem[], direction: 'UP' | 'DOWN' | 'SIDEWAYS', dayStart: number): NewsDriver[] {
  const dayStartTimestamp = dayStart - (dayStart % 86400) // Start of day
  const relevantNews = news
    .filter(n => n.time >= dayStartTimestamp && n.time < dayStartTimestamp + 86400)
    .slice(0, 10)

  return relevantNews.map(n => {
    const title = n.title.toLowerCase()

    // Determine impact
    let impact: NewsDriver['impact'] = 'NEUTRAL'
    const positiveWords = ['gain', 'rally', 'surge', 'jump', 'rise', 'high', 'growth', 'positive', 'up', 'boost', 'optimis']
    const negativeWords = ['fall', 'drop', 'crash', 'plunge', 'decline', 'down', 'loss', 'negative', 'concern', 'fear', 'sell']

    const hasPositive = positiveWords.some(w => title.includes(w))
    const hasNegative = negativeWords.some(w => title.includes(w))

    if (hasPositive && !hasNegative) impact = 'POSITIVE'
    if (hasNegative && !hasPositive) impact = 'NEGATIVE'

    // Determine relevance based on tags
    let relevance: NewsDriver['relevance'] = 'LOW'
    if (n.tags.some(t => ['FII / DII flows', 'RBI / rates', 'Volatility'].includes(t))) relevance = 'HIGH'
    else if (n.tags.some(t => ['Global', 'Earnings', 'Policy / SEBI'].includes(t))) relevance = 'MEDIUM'

    // Effect on price
    let effect = ''
    if (impact === 'POSITIVE' && direction === 'UP') {
      effect = 'Likely contributed to buying pressure'
    } else if (impact === 'NEGATIVE' && direction === 'DOWN') {
      effect = 'Likely triggered selling'
    } else if (impact === 'POSITIVE' && direction === 'DOWN') {
      effect = 'Positive news ignored - bearish sign'
    } else if (impact === 'NEGATIVE' && direction === 'UP') {
      effect = 'Negative news shrugged off - bullish sign'
    } else {
      effect = 'Likely minimal direct impact'
    }

    const time = new Date(n.time * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })

    return {
      headline: n.title,
      impact,
      relevance,
      timing: time,
      effect,
    }
  })
}

/**
 * Analyze technical factors
 */
function analyzeTechnical(bars: Bar[], prevClose: number, levels: any): TechnicalDriver[] {
  const drivers: TechnicalDriver[] = []
  const close = bars[bars.length - 1]!.c
  const open = bars[0]!.o
  const high = Math.max(...bars.map(b => b.h))
  const low = Math.min(...bars.map(b => b.l))
  const range = high - low
  const body = Math.abs(close - open)
  const bodyPercent = (body / range) * 100

  // Candle pattern
  if (close > open && body > range * 0.7) {
    drivers.push({
      factor: 'Strong Bullish Candle',
      description: `Large bullish candle with ${Math.round(bodyPercent)}% body shows strong buying conviction`,
      impact: 'BULLISH',
      strength: Math.min(100, 60 + bodyPercent / 2),
    })
  } else if (close < open && body > range * 0.7) {
    drivers.push({
      factor: 'Strong Bearish Candle',
      description: `Large bearish candle with ${Math.round(bodyPercent)}% body shows strong selling pressure`,
      impact: 'BEARISH',
      strength: Math.min(100, 60 + bodyPercent / 2),
    })
  } else if (body < range * 0.3) {
    drivers.push({
      factor: 'Indecisive Candle',
      description: 'Small body with long wicks shows indecision and battle between bulls and bears',
      impact: 'NEUTRAL',
      strength: 70,
    })
  }

  // Trend continuation
  const closes = bars.map(b => b.c)
  const ema9 = simpleEma(closes, 9)
  const ema21 = simpleEma(closes, 21)

  if (ema9 !== null && ema21 !== null && close > ema9 && ema9 > ema21) {
    drivers.push({
      factor: 'Uptrend Intact',
      description: 'Price above EMA9, EMA9 above EMA21 - short-term bullish structure maintained',
      impact: 'BULLISH',
      strength: 75,
    })
  } else if (ema9 !== null && ema21 !== null && close < ema9 && ema9 < ema21) {
    drivers.push({
      factor: 'Downtrend Active',
      description: 'Price below EMA9, EMA9 below EMA21 - short-term bearish structure intact',
      impact: 'BEARISH',
      strength: 75,
    })
  }

  // Gap analysis
  const gap = open - prevClose
  const gapPercent = Math.abs((gap / prevClose) * 100)

  if (gapPercent > 0.5) {
    if (gap > 0) {
      const filled = low <= prevClose
      drivers.push({
        factor: filled ? 'Gap Up Filled' : 'Gap Up Sustained',
        description: filled
          ? `Opened gap up but filled the gap - shows selling pressure. Gap at ${Math.round(prevClose)}`
          : `Gap up of ${Math.round(gap)} pts sustained - strong opening buying continues`,
        impact: filled ? 'BEARISH' : 'BULLISH',
        strength: 80,
      })
    } else {
      const filled = high >= prevClose
      drivers.push({
        factor: filled ? 'Gap Down Filled' : 'Gap Down Sustained',
        description: filled
          ? `Opened gap down but filled the gap - shows buying support. Gap at ${Math.round(prevClose)}`
          : `Gap down of ${Math.round(Math.abs(gap))} pts sustained - strong opening selling continues`,
        impact: filled ? 'BULLISH' : 'BEARISH',
        strength: 80,
      })
    }
  }

  // Range analysis
  const avgRange = 300 // typical NIFTY range
  if (range > avgRange * 1.3) {
    drivers.push({
      factor: 'Wide Range Day',
      description: `${Math.round(range)} point range - increased volatility and strong directional move`,
      impact: close > open ? 'BULLISH' : 'BEARISH',
      strength: 70,
    })
  } else if (range < avgRange * 0.7) {
    drivers.push({
      factor: 'Narrow Range Day',
      description: `${Math.round(range)} point range - low volatility, consolidation phase`,
      impact: 'NEUTRAL',
      strength: 65,
    })
  }

  return drivers
}

/**
 * Simple EMA calculation (last value only)
 */
function simpleEma(values: number[], period: number): number | null {
  if (values.length < period) return null
  const k = 2 / (period + 1)
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  for (let i = period; i < values.length; i++) {
    ema = values[i]! * k + ema * (1 - k)
  }
  return Math.round(ema * 100) / 100
}

/**
 * Analyze FII/DII flows
 */
function analyzeFlows(fii: number | null, dii: number | null, direction: 'UP' | 'DOWN' | 'SIDEWAYS'): FlowDriver {
  const netFlow = fii !== null && dii !== null ? fii + dii : null

  let interpretation = ''
  let impact: FlowDriver['impact'] = 'NEUTRAL'

  if (fii !== null) {
    if (fii > 1000) {
      interpretation = `Strong FII buying (₹${Math.round(fii)}cr) provided support. `
      impact = 'POSITIVE'
    } else if (fii < -1000) {
      interpretation = `Heavy FII selling (₹${Math.round(Math.abs(fii))}cr) created pressure. `
      impact = 'NEGATIVE'
    } else {
      interpretation = `Moderate FII activity (₹${Math.round(fii)}cr). `
    }
  }

  if (dii !== null) {
    if (dii > 1000) {
      interpretation += `DII buying (₹${Math.round(dii)}cr) absorbed selling.`
      if (impact !== 'NEGATIVE') impact = 'POSITIVE'
    } else if (dii < -1000) {
      interpretation += `DII selling (₹${Math.round(Math.abs(dii))}cr) added to weakness.`
      if (impact !== 'POSITIVE') impact = 'NEGATIVE'
    }
  }

  if (netFlow !== null) {
    if (netFlow > 2000 && direction === 'UP') {
      interpretation += ` Net inflow of ₹${Math.round(netFlow)}cr drove the rally.`
    } else if (netFlow < -2000 && direction === 'DOWN') {
      interpretation += ` Net outflow of ₹${Math.round(Math.abs(netFlow))}cr caused the decline.`
    } else if (netFlow > 2000 && direction === 'DOWN') {
      interpretation += ` Despite ₹${Math.round(netFlow)}cr inflow, market fell - shows weak sentiment.`
    } else if (netFlow < -2000 && direction === 'UP') {
      interpretation += ` Market rose despite ₹${Math.round(Math.abs(netFlow))}cr outflow - shows strong underlying demand.`
    }
  }

  return {
    fiiNet: fii,
    diiNet: dii,
    netFlow,
    interpretation: interpretation || 'No significant flow data available',
    impact,
  }
}

/**
 * Analyze volatility (VIX)
 */
function analyzeVolatility(vixChange: number, moveSize: number): VolatilityDriver {
  const vixLevel = 15 + vixChange // Approximate VIX level (assuming base of 15)

  let interpretation = ''
  let impact: VolatilityDriver['impact'] = 'NEUTRAL'

  if (vixChange > 10) {
    interpretation = `VIX spiked ${Math.round(vixChange)}% - Fear increased significantly. Big move day with panic ${moveSize > 1 ? 'confirmed by ' + moveSize.toFixed(1) + '% move' : ''}.`
    impact = 'FEAR'
  } else if (vixChange > 5) {
    interpretation = `VIX rose ${Math.round(vixChange)}% - Increased uncertainty. Volatility uptick suggests nervousness.`
    impact = 'FEAR'
  } else if (vixChange < -10) {
    interpretation = `VIX dropped ${Math.round(Math.abs(vixChange))}% - Fear subsided sharply. Calm returned to market.`
    impact = 'GREED'
  } else if (vixChange < -5) {
    interpretation = `VIX declined ${Math.round(Math.abs(vixChange))}% - Complacency increased. Market participants more confident.`
    impact = 'GREED'
  } else {
    interpretation = `VIX stable (${vixChange > 0 ? '+' : ''}${Math.round(vixChange)}%) - Normal volatility conditions.`
    impact = 'NEUTRAL'
  }

  return {
    vixChange: Math.round(vixChange * 100) / 100,
    vixLevel: Math.round(vixLevel * 100) / 100,
    interpretation,
    impact,
  }
}

/**
 * Explain opening gap
 */
function explainOpeningGap(gap: number, newsDrivers: NewsDriver[]): string | null {
  if (Math.abs(gap) < 20) return null // Small gaps are normal

  const gapPercent = Math.abs(gap) > 1000 ? Math.round((gap / 24000) * 100 * 10) / 10 : null
  const highImpactNews = newsDrivers.filter(n => n.relevance === 'HIGH' && n.impact !== 'NEUTRAL')

  if (gap > 0) {
    if (highImpactNews.some(n => n.impact === 'POSITIVE')) {
      return `Gap up of ${Math.round(gap)} pts${gapPercent ? ` (${gapPercent}%)` : ''} driven by positive overnight news/global cues - traders rushed to buy at open.`
    }
    return `Gap up of ${Math.round(gap)} pts${gapPercent ? ` (${gapPercent}%)` : ''} - likely overnight global strength or positive sentiment. No major local news.`
  } else {
    if (highImpactNews.some(n => n.impact === 'NEGATIVE')) {
      return `Gap down of ${Math.round(Math.abs(gap))} pts${gapPercent ? ` (${gapPercent}%)` : ''} triggered by negative overnight news/events - panic selling at open.`
    }
    return `Gap down of ${Math.round(Math.abs(gap))} pts${gapPercent ? ` (${gapPercent}%)` : ''} - likely overnight global weakness or negative sentiment. Watch for gap fill.`
  }
}

/**
 * Identify key time events during the session
 */
function identifyKeyTimeEvents(bars: Bar[], levels: any): TimeEvent[] {
  const events: TimeEvent[] = []
  const high = Math.max(...bars.map(b => b.h))
  const low = Math.min(...bars.map(b => b.l))
  const open = bars[0]! .o
  const close = bars[bars.length - 1]!.c

  // Find high/low times
  const highBar = bars.find(b => b.h === high)
  const lowBar = bars.find(b => b.l === low)

  if (highBar) {
    const time = new Date((highBar.t + 19800) * 1000).toISOString().slice(11, 16)
    events.push({
      time,
      price: high,
      event: 'Day High',
      impact: close < high * 0.995 ? 'Rejected from highs - sellers active' : 'Closed near high - strong bullish session',
    })
  }

  if (lowBar) {
    const time = new Date((lowBar.t + 19800) * 1000).toISOString().slice(11, 16)
    events.push({
      time,
      price: low,
      event: 'Day Low',
      impact: close > low * 1.005 ? 'Recovered from lows - buyers emerged' : 'Closed near low - weak session',
    })
  }

  // Detect sharp moves (>50 pts in 15 mins)
  for (let i = 3; i < bars.length; i++) {
    const segment = bars.slice(i - 3, i + 1)
    const segmentHigh = Math.max(...segment.map(b => b.h))
    const segmentLow = Math.min(...segment.map(b => b.l))
    const move = segmentHigh - segmentLow

    if (move > 50) {
      const time = new Date((bars[i]!.t + 19800) * 1000).toISOString().slice(11, 16)
      events.push({
        time,
        price: bars[i]!.c,
        event: 'Sharp Move',
        impact: `${Math.round(move)} point move in 15 minutes - ${bars[i]!.c > bars[i - 3]!.c ? 'sudden buying' : 'quick selling'}`,
      })
    }
  }

  return events.slice(0, 5) // Top 5 events
}

/**
 * Assess trend quality
 */
function assessTrendQuality(bars: Bar[], direction: 'UP' | 'DOWN' | 'SIDEWAYS'): 'STRONG' | 'WEAK' | 'CHOPPY' {
  if (direction === 'SIDEWAYS') return 'CHOPPY'

  const closes = bars.map(b => b.c)
  const open = bars[0]!.o
  const close = bars[bars.length - 1]!.c
  const path = closes.reduce((sum, c, i) => sum + (i > 0 ? Math.abs(c - closes[i - 1]!) : 0), 0)
  const netMove = Math.abs(close - open)
  const efficiency = path > 0 ? netMove / path : 0

  if (efficiency > 0.6) return 'STRONG'
  if (efficiency > 0.35) return 'WEAK'
  return 'CHOPPY'
}

/**
 * Classify session type
 */
function classifySession(
  bars: Bar[],
  direction: 'UP' | 'DOWN' | 'SIDEWAYS',
  trendQuality: 'STRONG' | 'WEAK' | 'CHOPPY',
  range: number,
  prevClose: number
): DailyExplanation['session']['sessionType'] {
  if (direction === 'UP' && trendQuality === 'STRONG') return 'TRENDING_UP'
  if (direction === 'DOWN' && trendQuality === 'STRONG') return 'TRENDING_DOWN'
  if (direction === 'SIDEWAYS' || trendQuality === 'CHOPPY') {
    return range > prevClose * 0.015 ? 'VOLATILE' : 'RANGE_BOUND'
  }
  if (range > prevClose * 0.02) return 'VOLATILE'
  return 'RANGE_BOUND'
}

/**
 * Synthesize primary reason for move
 */
function synthesizePrimaryReason(
  direction: 'UP' | 'DOWN' | 'SIDEWAYS',
  levelsAnalysis: DailyExplanation['levelsAnalysis'],
  newsDrivers: NewsDriver[],
  technicalDrivers: TechnicalDriver[],
  flowDriver: FlowDriver | null,
  volatilityDriver: VolatilityDriver | null,
  changePct: number
): { primaryReason: string; contributingFactors: string[]; confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW' } {
  const factors: string[] = []
  let confidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'MEDIUM'

  // Check news impact
  const highImpactNews = newsDrivers.filter(n => n.relevance === 'HIGH' && n.impact !== 'NEUTRAL')
  const newsAligned = highImpactNews.some(n =>
    (n.impact === 'POSITIVE' && direction === 'UP') || (n.impact === 'NEGATIVE' && direction === 'DOWN')
  )

  if (newsAligned && highImpactNews.length > 0) {
    factors.push(`${highImpactNews[0]!.headline.slice(0, 100)}`)
    confidence = 'HIGH'
  }

  // Check flows
  if (flowDriver && flowDriver.impact !== 'NEUTRAL') {
    const flowAligned =
      (flowDriver.impact === 'POSITIVE' && direction === 'UP') || (flowDriver.impact === 'NEGATIVE' && direction === 'DOWN')
    if (flowAligned) {
      factors.push(flowDriver.interpretation)
      confidence = confidence === 'HIGH' ? 'HIGH' : 'MEDIUM'
    }
  }

  // Check technical
  const strongTech = technicalDrivers.filter(t => t.strength > 75)
  const techAligned = strongTech.some(t =>
    (t.impact === 'BULLISH' && direction === 'UP') || (t.impact === 'BEARISH' && direction === 'DOWN')
  )
  if (techAligned) {
    factors.push(strongTech[0]!.description)
  }

  // Check levels
  if (direction === 'UP' && levelsAnalysis.resistance.some(r => !r.held)) {
    factors.push(`Broke key resistance: ${levelsAnalysis.resistance.filter(r => !r.held).map(r => r.type).join(', ')}`)
  }
  if (direction === 'DOWN' && levelsAnalysis.support.some(s => !s.held)) {
    factors.push(`Broke key support: ${levelsAnalysis.support.filter(s => !s.held).map(s => s.type).join(', ')}`)
  }

  // Build primary reason
  let primaryReason = ''
  if (direction === 'UP') {
    primaryReason = `Market rallied ${Math.abs(changePct).toFixed(2)}% driven by `
    if (newsAligned) primaryReason += 'positive news/sentiment'
    else if (flowDriver && flowDriver.impact === 'POSITIVE') primaryReason += 'strong institutional buying'
    else if (techAligned) primaryReason += 'bullish technical setup'
    else primaryReason += 'buying pressure and momentum'
  } else if (direction === 'DOWN') {
    primaryReason = `Market declined ${Math.abs(changePct).toFixed(2)}% due to `
    if (newsAligned) primaryReason += 'negative news/concerns'
    else if (flowDriver && flowDriver.impact === 'NEGATIVE') primaryReason += 'heavy institutional selling'
    else if (techAligned) primaryReason += 'bearish technical breakdown'
    else primaryReason += 'selling pressure and weak sentiment'
  } else {
    primaryReason = 'Market traded sideways in consolidation mode with no clear directional bias'
    confidence = 'LOW'
  }

  if (factors.length === 0) {
    factors.push('No single dominant factor - market moved on general sentiment')
    confidence = 'LOW'
  }

  return { primaryReason, contributingFactors: factors.slice(0, 4), confidenceLevel: confidence }
}

/**
 * Build full textual explanation
 */
function buildFullExplanation(
  day: string,
  direction: 'UP' | 'DOWN' | 'SIDEWAYS',
  changePts: number,
  changePct: number,
  primaryReason: string,
  contributingFactors: string[],
  levelsAnalysis: DailyExplanation['levelsAnalysis'],
  openingGap: number,
  openingGapReason: string | null,
  keyTimeEvents: TimeEvent[]
): string {
  let explanation = `**${day} Market Analysis:**\n\n`

  explanation += `${primaryReason}. `
  explanation += `NIFTY ${direction === 'UP' ? 'gained' : direction === 'DOWN' ? 'lost' : 'moved'} ${Math.abs(changePts).toFixed(0)} points (${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%).\n\n`

  if (openingGapReason) {
    explanation += `**Opening:** ${openingGapReason}\n\n`
  } else if (Math.abs(openingGap) > 10) {
    explanation += `**Opening:** ${openingGap > 0 ? 'Positive' : 'Negative'} start with ${Math.abs(openingGap).toFixed(0)} point ${openingGap > 0 ? 'gap up' : 'gap down'}.\n\n`
  }

  explanation += `**Key Drivers:**\n`
  contributingFactors.forEach((factor, i) => {
    explanation += `${i + 1}. ${factor}\n`
  })
  explanation += '\n'

  explanation += `**Support/Resistance Analysis:**\n`
  explanation += levelsAnalysis.summary + '\n\n'

  if (levelsAnalysis.support.length > 0) {
    explanation += `**Support Levels:**\n`
    levelsAnalysis.support.forEach(s => {
      explanation += `- ${s.type} at ${s.level}: ${s.reason}\n`
    })
    explanation += '\n'
  }

  if (levelsAnalysis.resistance.length > 0) {
    explanation += `**Resistance Levels:**\n`
    levelsAnalysis.resistance.forEach(r => {
      explanation += `- ${r.type} at ${r.level}: ${r.reason}\n`
    })
    explanation += '\n'
  }

  if (keyTimeEvents.length > 0) {
    explanation += `**Key Time Events:**\n`
    keyTimeEvents.forEach(e => {
      explanation += `- ${e.time}: ${e.event} at ${Math.round(e.price)} - ${e.impact}\n`
    })
  }

  return explanation
}

/**
 * Derive trading implications
 */
function deriveTradingImplications(
  direction: 'UP' | 'DOWN' | 'SIDEWAYS',
  levelsAnalysis: DailyExplanation['levelsAnalysis'],
  trendQuality: 'STRONG' | 'WEAK' | 'CHOPPY',
  sessionType: DailyExplanation['session']['sessionType'],
  volatilityDriver: VolatilityDriver | null
): string[] {
  const implications: string[] = []

  if (sessionType === 'TRENDING_UP') {
    implications.push('Strong bullish session - look for pullback entries on dips')
    if (levelsAnalysis.resistance.some(r => !r.held)) {
      implications.push('Breakout confirmed - momentum likely to continue')
    }
  } else if (sessionType === 'TRENDING_DOWN') {
    implications.push('Strong bearish session - avoid catching falling knives')
    if (levelsAnalysis.support.some(s => !s.held)) {
      implications.push('Support broken - further downside possible')
    }
  } else if (sessionType === 'RANGE_BOUND') {
    implications.push('Sideways market - trade support/resistance bounces')
    implications.push('Wait for breakout confirmation before trending trades')
  } else if (sessionType === 'VOLATILE') {
    implications.push('High volatility - use wider stops and smaller positions')
    if (volatilityDriver && volatilityDriver.impact === 'FEAR') {
      implications.push('Fear elevated - cautious approach recommended')
    }
  }

  if (trendQuality === 'CHOPPY') {
    implications.push('Choppy price action - difficult trading environment')
  }

  // Support/resistance implications
  const keySupport = levelsAnalysis.support.filter(s => s.held && ['PDL', 'PWL', 'PIVOT'].includes(s.type))[0]
  const keyResistance = levelsAnalysis.resistance.filter(r => r.held && ['PDH', 'PWH', 'PIVOT'].includes(r.type))[0]

  if (keySupport) {
    implications.push(`Watch ${keySupport.type} at ${keySupport.level} as key support for longs`)
  }
  if (keyResistance) {
    implications.push(`${keyResistance.type} at ${keyResistance.level} is key resistance for shorts`)
  }

  return implications.slice(0, 5)
}

/**
 * Generate explanations for multiple days
 */
export function explainDays(
  days: { day: string; bars: Bar[]; prevClose: number; levels: any }[],
  allNews: NewsItem[]
): DailyExplanation[] {
  return days.map(d => {
    const dayNews = allNews.filter(n => {
      const newsDay = new Date(n.time * 1000).toISOString().slice(0, 10)
      return newsDay === d.day
    })

    return explainDay(d.bars, d.prevClose, d.levels, dayNews)
  })
}
