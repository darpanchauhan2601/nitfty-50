import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RULE, aggregate, buildZones, byOpenType, dailyLevels, dayInfo, openTypeOf, setupLadder, istClock, istDay, nextSetups, oddsFor, oddsTable, runSession,
  summarize, swings, withX, zoneTouches, type Bar, type Zone,
} from '../services/compute/levels'

// 09:15 IST on a date = 03:45 UTC
const open = (ymd: string) => Date.parse(`${ymd}T03:45:00Z`) / 1000
/** 5m bars from [o,h,l,c] tuples starting at `startMin` minutes after 09:15. */
function day(ymd: string, ohlc: [number, number, number, number][], startMin = 0): Bar[] {
  return ohlc.map(([o, h, l, c], i) => ({ t: open(ymd) + (startMin + i * 5) * 60, o, h, l, c }))
}
const zone = (low: number, high: number, strength: Zone['strength'] = 3, score = 3): Zone =>
  ({ id: String((low + high) / 2), low, high, mid: (low + high) / 2, score, strength, kinds: ['SWING'], turns: 2, label: `Z${low}` })

describe('time helpers', () => {
  it('reads IST day and clock from unix seconds', () => {
    const t = open('2026-12-18')
    expect(istDay(t)).toBe('2026-12-18')
    expect(istClock(t)).toBe('09:15')
    expect(istClock(t + 75 * 60)).toBe('10:30')
  })
  it('aggregates 5m into 15m buckets from 09:15', () => {
    const b = aggregate(day('2026-12-18', [[10, 12, 9, 11], [11, 15, 10, 14], [14, 14, 8, 9], [9, 10, 7, 8]]), 15)
    expect(b).toHaveLength(2)
    expect(b[0]).toMatchObject({ t: open('2026-12-18'), o: 10, h: 15, l: 8, c: 9 })
    expect(b[1]).toMatchObject({ t: open('2026-12-18') + 900, o: 9, h: 10, l: 7, c: 8 })
  })
})

describe('swings', () => {
  it('finds a fractal high and low', () => {
    const highs = [1, 2, 3, 9, 3, 2, 1].map((h, i) => ({ t: i, o: h, h, l: h - 1, c: h }))
    const lows = [9, 8, 7, 1, 7, 8, 9].map((l, i) => ({ t: i, o: l, h: l + 1, l, c: l }))
    expect(swings(highs, 3).filter(s => s.kind === 'H').map(s => s.p)).toEqual([9])
    expect(swings(lows, 3).filter(s => s.kind === 'L').map(s => s.p)).toEqual([1])
  })
})

describe('daily levels', () => {
  const daily: Bar[] = [
    { t: open('2026-12-08'), o: 0, h: 26100, l: 25800, c: 26000 },
    { t: open('2026-12-11'), o: 0, h: 26200, l: 25900, c: 26050 },
    { t: open('2026-12-17'), o: 0, h: 25900, l: 25600, c: 25700 },
    { t: open('2026-12-18'), o: 0, h: 99999, l: 1, c: 2 }, // today: never used
  ]
  it('uses the previous session and last calendar week', () => {
    const lv = dailyLevels(daily, '2026-12-18')!
    expect(lv).toMatchObject({ day: '2026-12-17', pdh: 25900, pdl: 25600, pdc: 25700, pwh: 26200, pwl: 25800 })
    expect(lv.pivot).toBeCloseTo((25900 + 25600 + 25700) / 3)
    expect(lv.r1).toBeCloseTo(2 * lv.pivot - 25600)
    expect(lv.s1).toBeCloseTo(2 * lv.pivot - 25900)
  })
  it('clusters nearby levels into one stronger zone', () => {
    const { zones } = buildZones(daily, [], '2026-12-18', 25750)
    const pdh = zones.find(z => z.kinds.includes('PDH'))!
    expect(pdh.low).toBeLessThanOrEqual(25900)
    expect(pdh.high).toBeGreaterThanOrEqual(25900)
    expect(zones.some(z => z.kinds.includes('ROUND') && z.low <= 25500 && z.high >= 25500)).toBe(true)
    // nothing from today's bar leaks in
    expect(zones.every(z => z.high < 99999)).toBe(true)
  })
})

describe('the close-back-out rule (CLOSE entry)', () => {
  const support = zone(25600, 25610)
  const resistance = zone(25700, 25710)
  // 09:30 onwards so entries are allowed (bar closing at 09:35+)
  const CLOSE = { ...DEFAULT_RULE, entry: 'CLOSE' as const }
  const run = (bars: [number, number, number, number][], zones = [support, resistance], opts = CLOSE) =>
    runSession(withX(day('2026-12-18', bars, 15), ['2026-12-18']), zones, [], opts)

  it('buys a close back above support and books the next zone', () => {
    const [t] = run([[25630, 25632, 25605, 25615], [25615, 25660, 25614, 25655], [25655, 25702, 25650, 25690]])
    expect(t).toMatchObject({ side: 'LONG', kind: 'BOUNCE', entry: 25615, target: 25700, status: 'TARGET', exit: 25700 })
    expect(t!.stop).toBeCloseTo(25600 - 25615 * 0.0003, 1)
    expect(t!.r).toBeGreaterThan(1.5)
  })
  it('counts a candle that hits stop and target as a loss', () => {
    const [t] = run([[25630, 25632, 25605, 25615], [25615, 25720, 25580, 25650]])
    expect(t).toMatchObject({ status: 'STOP' })
    expect(t!.r).toBe(-1)
  })
  it('skips a setup without enough room to the next zone', () => {
    const [t] = run([[25630, 25632, 25605, 25615]], [support, zone(25625, 25635)])
    expect(t).toMatchObject({ status: 'SKIPPED' })
    expect(t!.note).toMatch(/room/)
  })
  it('shorts a close back below resistance', () => {
    const [t] = run([[25680, 25705, 25678, 25695], [25695, 25696, 25640, 25650], [25650, 25651, 25605, 25612]])
    expect(t).toMatchObject({ side: 'SHORT', entry: 25695, target: 25610, status: 'TARGET' })
  })
  it('ignores a wick that does not close back out of the zone', () => {
    expect(run([[25630, 25632, 25605, 25608]])).toEqual([])
  })
  it('takes no entries before 09:30', () => {
    const bars = withX(day('2026-12-18', [[25630, 25632, 25605, 25615]]), ['2026-12-18'])
    expect(runSession(bars, [support, resistance], [], CLOSE)).toEqual([])
  })
  it('exits at the close when neither stop nor target hits', () => {
    const [t] = run([[25630, 25632, 25605, 25615], [25615, 25640, 25612, 25630]])
    expect(t).toMatchObject({ status: 'TIME', exit: 25630 })
  })
})

describe('touch entry (default)', () => {
  const support = zone(25600, 25610)
  const resistance = zone(25700, 25710)
  const run = (bars: [number, number, number, number][]) => runSession(withX(day('2026-12-18', bars, 15), ['2026-12-18']), [support, resistance], [])

  it('buys at the top of support the moment it is touched', () => {
    const [t] = run([[25640, 25645, 25630, 25635], [25635, 25636, 25604, 25607], [25607, 25705, 25606, 25700]])
    expect(t).toMatchObject({ side: 'LONG', entry: 25610, target: 25700, status: 'TARGET' })
  })
  it('is filled at the open when price gaps into the zone', () => {
    const [t] = run([[25640, 25645, 25630, 25635], [25606, 25608, 25603, 25605]])
    expect(t!.entry).toBe(25606)
  })
  it('can be stopped in the touch candle itself', () => {
    const [t] = run([[25640, 25645, 25630, 25635], [25635, 25636, 25580, 25590]])
    expect(t).toMatchObject({ status: 'STOP', r: -1 })
  })
  it('needs price to arrive from above', () => {
    expect(run([[25590, 25595, 25585, 25592], [25592, 25605, 25590, 25600]]).filter(t => t.side === 'LONG')).toEqual([])
  })
  it('sells at the bottom of resistance on the touch', () => {
    const [t] = run([[25680, 25690, 25675, 25685], [25685, 25703, 25684, 25701], [25701, 25702, 25605, 25609]])
    expect(t).toMatchObject({ side: 'SHORT', entry: 25700, target: 25610, status: 'TARGET' })
  })
})

describe('next setups', () => {
  it('picks the nearest support and resistance and checks the room', () => {
    const zs = [zone(25500, 25510), zone(25600, 25610), zone(25700, 25710), zone(25800, 25810)]
    const { long, short } = nextSetups(25650, 0, zs, [])
    expect(long).toMatchObject({ triggerAt: 25610, target: 25700, status: 'WAITING', distance: 40 })
    expect(short).toMatchObject({ triggerAt: 25700, target: 25610, status: 'WAITING', distance: 50 })
    expect(long!.ok).toBe(long!.rr >= DEFAULT_RULE.minRR)
  })
  it('says IN_ZONE when price is inside the zone', () => {
    expect(nextSetups(25606, 0, [zone(25600, 25610), zone(25700, 25710)], []).long!.status).toBe('IN_ZONE')
  })
})

describe('odds', () => {
  it('records held and broken touches', () => {
    const z = zone(25600, 25610, 4)
    const held = zoneTouches(withX(day('2026-12-18', [[25640, 25641, 25630, 25635], [25635, 25636, 25605, 25615], [25615, 25660, 25614, 25655]], 5), ['2026-12-18']), [z])
    expect(held.find(t => t.side === 'LONG')).toMatchObject({ outcome: 'HELD', strength: 4 })
    const broke = zoneTouches(withX(day('2026-12-18', [[25640, 25641, 25630, 25635], [25635, 25636, 25570, 25580]], 5), ['2026-12-18']), [z])
    expect(broke.find(t => t.side === 'LONG')).toMatchObject({ outcome: 'BROKE' })
  })
  it('widens to neighbouring strengths when the sample is small', () => {
    const rows = oddsTable([
      ...Array.from({ length: 3 }, (_, i) => ({ side: 'LONG' as const, day: 'd', t: i, strength: 4, outcome: 'HELD' as const })),
      ...Array.from({ length: 10 }, (_, i) => ({ side: 'LONG' as const, day: 'd', t: i, strength: 3, outcome: 'BROKE' as const })),
    ])
    const o = oddsFor(rows, 'LONG', 4, 12)
    expect(o).toMatchObject({ held: 3, broke: 10, strengths: [3, 5] })
  })
  it('summarises trades in R', () => {
    const s = summarize([{ status: 'TARGET', r: 2, points: 40, risk: 20, side: 'LONG' }, { status: 'STOP', r: -1, points: -20, risk: 20, side: 'SHORT' }, { status: 'SKIPPED', r: null, points: null, risk: 10, side: 'LONG' }] as any, 1)
    expect(s).toMatchObject({ taken: 2, skipped: 1, wins: 1, losses: 1, totalR: 1, avgR: 0.5, totalPoints: 20, winRate: 0.5 })
  })
})

describe('entry window', () => {
  it('ignores a touch inside the 09:25 candle', () => {
    const bars = withX(day('2026-12-18', [[25640, 25645, 25630, 25635], [25635, 25636, 25604, 25607]], 5), ['2026-12-18'])
    expect(runSession(bars, [zone(25600, 25610), zone(25700, 25710)], [])).toEqual([])
  })
})

describe('open type', () => {
  it('classifies the open against the previous close (0.3%)', () => {
    expect(openTypeOf(25_080, 25_000)).toBe('GAP_UP')
    expect(openTypeOf(25_070, 25_000)).toBe('FLAT')
    expect(openTypeOf(24_920, 25_000)).toBe('GAP_DOWN')
  })
  const lv = dailyLevels([{ t: open('2026-12-17'), o: 0, h: 25_050, l: 24_900, c: 25_000 }], '2026-12-18')!
  it('records the gap, whether it filled and by when', () => {
    const filled = dayInfo(day('2026-12-18', [[25_100, 25_110, 25_060, 25_070], ...Array(15).fill([25_070, 25_080, 25_030, 25_040]), [25_040, 25_041, 24_990, 25_010]]), lv)
    expect(filled).toMatchObject({ openType: 'GAP_UP', gapPct: 0.4, outsideRange: true, gapFilled: true, gapFilledBy11: true, closedUp: false })
    const late = dayInfo(day('2026-12-18', [[25_100, 25_110, 25_060, 25_070], ...Array(30).fill([25_070, 25_080, 25_030, 25_040]), [25_040, 25_041, 24_990, 25_010]]), lv)
    expect(late).toMatchObject({ gapFilled: true, gapFilledBy11: false })
    expect(dayInfo(day('2026-12-18', [[25_010, 25_020, 25_000, 25_015]]), lv)).toMatchObject({ openType: 'FLAT', gapFilled: null })
  })
  it('splits the rule by open type', () => {
    const z = [zone(25_600, 25_610), zone(25_700, 25_710)]
    const mk = (d: string, type: 'GAP_UP' | 'FLAT') => ({
      day: d, zones: z, lines: [],
      bars: withX(day(d, [[25_640, 25_645, 25_630, 25_635], [25_635, 25_636, 25_604, 25_607], [25_607, 25_705, 25_606, 25_700]], 15), [d]),
      info: { day: d, openType: type, gapPct: type === 'GAP_UP' ? 0.5 : 0, open: 25_640, outsideRange: false, gapFilled: type === 'GAP_UP' ? false : null, gapFilledBy11: type === 'GAP_UP' ? false : null, closedUp: true },
    })
    const rows = byOpenType([mk('2026-12-17', 'GAP_UP'), mk('2026-12-18', 'FLAT')])
    const up = rows.find(r => r.type === 'GAP_UP')!
    expect(up).toMatchObject({ days: 1, gapFilledPct: 0, closedUpPct: 1 })
    expect(up.sides.LONG).toMatchObject({ taken: 1, wins: 1 })
    expect(rows.find(r => r.type === 'GAP_DOWN')!.days).toBe(0)
    expect(up.starts.map(s => s.from)).toEqual(['09:30', '09:45', '10:15'])
  })
})

describe('setup ladder', () => {
  it('lists zones outward from the price and flags the ones without room', () => {
    const zs = [zone(25_400, 25_410), zone(25_590, 25_600), zone(25_620, 25_630), zone(25_700, 25_710), zone(25_900, 25_910)]
    const { long, short } = setupLadder(25_650, 0, zs, [], DEFAULT_RULE, 10)
    expect(long.map(s => s.zone.low)).toEqual([25_620, 25_590, 25_400])
    expect(long[1]!.ok).toBe(false) // 25,600 → next zone 25,620: no room
    expect(long[0]).toMatchObject({ target: 25_700, ok: true })
    expect(short.map(s => s.zone.low)).toEqual([25_700, 25_900])
  })
})
