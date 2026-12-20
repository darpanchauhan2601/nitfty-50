import { describe, expect, it } from 'vitest'
import type { Bar, Zone } from '../services/compute/levels'
import { candleAt, confluencesOf, excursion, gradeOf, levelAtEntry, measuredDelta, premiumLevels, triggerOf } from '../services/compute/tradeContext'
import { riskGate, type GateInput } from '../services/compute/riskGate'

const open = (ymd: string) => Date.parse(`${ymd}T03:45:00Z`) / 1000
const D = '2026-12-18'
/** 1m bars from [o,h,l,c] starting `startMin` minutes after 09:15. */
const m1 = (ohlc: [number, number, number, number][], startMin = 0): Bar[] => ohlc.map(([o, h, l, c], i) => ({ t: open(D) + (startMin + i) * 60, o, h, l, c }))
const zone = (low: number, high: number, strength: Zone['strength'] = 3, kinds: Zone['kinds'] = ['SWING']): Zone =>
  ({ id: String(low), low, high, mid: (low + high) / 2, score: 3, strength, kinds, turns: 2, label: `Z${low}` })

describe('candles at a time', () => {
  const bars = m1([[100, 101, 99, 100.5], [100.5, 102, 100, 101.5], [101.5, 103, 101, 102]])
  it('finds the candle containing a time', () => {
    expect(candleAt(bars, open(D) + 90)?.c).toBe(101.5)
    expect(candleAt(bars, open(D) - 60)).toBeNull()
  })
  it('measures best/worst premium between entry and exit for a buy', () => {
    expect(excursion(bars, open(D) + 30, open(D) + 120, 'BUY')).toEqual({ best: 103, worst: 99 })
    expect(excursion(bars, open(D) + 60, open(D) + 120, 'SELL')).toEqual({ best: 100, worst: 103 })
  })
})

describe('measured delta', () => {
  it('is the slope of premium on spot, as an absolute value', () => {
    const spot = m1(Array.from({ length: 20 }, (_, i) => { const p = 25000 + i * 5; return [p, p, p, p] as [number, number, number, number] }))
    const pe = spot.map(b => ({ ...b, c: 200 - (b.c - 25000) * 0.4 }))
    expect(measuredDelta(pe, spot, spot.at(-1)!.t)).toBe(0.4)
  })
  it('is null when spot barely moved', () => {
    const spot = m1(Array.from({ length: 20 }, () => [25000, 25000, 25000, 25000] as [number, number, number, number]))
    expect(measuredDelta(spot, spot, spot.at(-1)!.t)).toBeNull()
  })
})

describe('level at entry', () => {
  const zones = [zone(24990, 25000, 4, ['PDL', 'ROUND']), zone(25100, 25110, 3)]
  it('finds the support price dipped into just before a CE entry', () => {
    // dips to 24998 at 09:25, entered at 25004 a minute later
    const bars = m1([[25020, 25022, 25010, 25012], [25012, 25013, 24998, 25003], [25003, 25006, 25002, 25004]], 9)
    const t = bars.at(-1)!.t
    const lv = levelAtEntry({ side: 'LONG', t, spot: 25004, x: 0, spot1m: bars, zones, lines: [] })!
    expect(lv.zone.low).toBe(24990)
    expect(lv.atLevel).toBe(true)
    expect(lv.setup.target).toBe(25100)
    expect(triggerOf(lv, bars, [], t)).toBe('LEVEL_TOUCH')
    expect(confluencesOf(lv, { gapDay: false, gapOpen: false, pdc: null }).sort()).toEqual(['PDL', 'ROUND_LEVEL', 'SUPPORT'])
  })
  it('says not at a level when the nearest support is far away', () => {
    const bars = m1([[25060, 25062, 25055, 25058]], 30)
    const lv = levelAtEntry({ side: 'LONG', t: bars[0]!.t, spot: 25058, x: 0, spot1m: bars, zones, lines: [] })!
    expect(lv.atLevel).toBe(false)
    expect(gradeOf({ level: lv, heldPct: 0.6, openRow: null }).grade).toBe('C')
  })
})

describe('grade', () => {
  const bars = m1([[25001, 25002, 24995, 25000]], 20)
  const lv = levelAtEntry({ side: 'LONG', t: bars[0]!.t, spot: 25000, x: 0, spot1m: bars, zones: [zone(24990, 25000, 5), zone(25100, 25110, 3)], lines: [] })!
  it('rewards a strong zone with room, good hold-rate and a good open-type record', () => {
    const g = gradeOf({ level: lv, heldPct: 0.6, openRow: { type: 'FLAT', sides: { LONG: { taken: 40, wins: 20, winRate: 0.5, avgR: 0.3, totalR: 12 }, SHORT: { taken: 40, wins: 10, winRate: 0.25, avgR: -0.2, totalR: -8 } } } })
    expect(g.grade).toBe('A+')
  })
  it('marks down a side that lost on such days', () => {
    const g = gradeOf({ level: lv, heldPct: 0.4, openRow: { type: 'FLAT', sides: { LONG: { taken: 40, wins: 8, winRate: 0.2, avgR: -0.4, totalR: -16 }, SHORT: { taken: 0, wins: 0, winRate: null, avgR: null, totalR: 0 } } } })
    expect(['B', 'C']).toContain(g.grade)
  })
})

describe('premium levels', () => {
  it('turns a spot stop/target into premium with delta', () => {
    expect(premiumLevels({ premium: 120, delta: 0.5, spotEntry: 25000, spotStop: 24980, spotTarget: 25060, direction: 'BUY' })).toEqual({ stop: 110, target: 150, riskPerUnit: 10 })
  })
})

describe('risk gate', () => {
  const base: GateInput = {
    minute: 10 * 60, marketOpen: true, side: 'LONG', spot: { entry: 25000, stop: 24980, target: 25060 }, atLevel: true, rr: 3,
    premium: 120, premiumStop: 110, premiumTarget: 150, delta: 0.5, lotSize: 65, maxLossPerTrade: 1500, minRR: 1.5,
    limits: { maxDailyLoss: 5000, maxTradesPerDay: 3, maxConsecutiveLosses: 2 },
    today: { tradesToday: 0, netToday: 0, lossStreakNow: 0, openNow: 0 }, openRecord: null, heldPct: 0.55,
  }
  it('passes a trade inside every rule and sizes it from the stop', () => {
    const g = riskGate(base)
    expect(g.verdict).toBe('PASS')
    expect(g.riskPerLot).toBe(650)
    expect(g.lots).toBe(2) // 1500 / 650
  })
  it('blocks a stop too far for the max loss instead of shrinking it', () => {
    const g = riskGate({ ...base, premiumStop: 90 })
    expect(g.verdict).toBe('BLOCK')
    expect(g.rows.find(r => r.key === 'size')?.status).toBe('BLOCK')
    expect(g.lots).toBe(0)
  })
  it('blocks outside the entry window, after the daily loss limit and after the trade count', () => {
    expect(riskGate({ ...base, minute: 9 * 60 + 20 }).verdict).toBe('BLOCK')
    expect(riskGate({ ...base, minute: 15 * 60 + 5 }).verdict).toBe('BLOCK')
    expect(riskGate({ ...base, today: { ...base.today, netToday: -5000 } }).rows.find(r => r.key === 'daily')?.status).toBe('BLOCK')
    expect(riskGate({ ...base, today: { ...base.today, tradesToday: 3 } }).rows.find(r => r.key === 'count')?.status).toBe('BLOCK')
    expect(riskGate({ ...base, today: { ...base.today, lossStreakNow: 2 } }).rows.find(r => r.key === 'streak')?.status).toBe('BLOCK')
  })
  it('blocks too little room and warns when chasing or the side lost on such days', () => {
    expect(riskGate({ ...base, rr: 1 }).verdict).toBe('BLOCK')
    const g = riskGate({ ...base, atLevel: false, openRecord: { taken: 30, wins: 6, winRate: 0.2, avgR: -0.3, totalR: -9 } })
    expect(g.verdict).toBe('WARN')
    expect(g.rows.filter(r => r.status === 'WARN').map(r => r.key).sort()).toEqual(['history', 'level'])
  })
})

describe('EMA and timeframe levels', () => {
  it('computes an EMA seeded with the simple average, null until warmed up', async () => {
    const { ema, emaPosition } = await import('../services/compute/levels')
    const e = ema([1, 2, 3, 4, 5], 3)
    expect(e.slice(0, 2)).toEqual([null, null])
    expect(e[2]).toBe(2) // SMA of 1,2,3
    expect(e[3]).toBe(3) // 4*0.5 + 2*0.5
    expect(e[4]).toBe(4)
    expect(emaPosition(25000, 24990)).toBe('AT')
    expect(emaPosition(25000, 24900)).toBe('ABOVE')
    expect(emaPosition(25000, 25100)).toBe('BELOW')
  })
  it('tags zones by timeframe and adds 5m swings without changing the zones', async () => {
    const { with5mSwings, zoneTfs } = await import('../services/compute/levels')
    expect(zoneTfs(['PDL', 'SWING'])).toEqual(['D', '15m'])
    expect(zoneTfs(['SWING_5'])).toEqual(['5m'])
    // a V on 5m bottoming at 25050 (inside the zone) and a peak at 25200 (away from every zone)
    const path = [25120, 25100, 25080, 25060, 25050, 25070, 25090, 25110, 25150, 25180, 25200, 25170, 25140, 25120, 25100]
    const bars = path.map((p, i) => ({ t: open(D) + i * 300, o: p, h: p + 2, l: p - 2, c: p }))
    const z = zone(25040, 25055, 3)
    const out = with5mSwings([z], bars, 25120)
    const same = out.find(q => q.id === z.id)!
    expect(same.kinds).toContain('SWING_5')
    expect([same.low, same.high, same.strength, same.score]).toEqual([z.low, z.high, z.strength, z.score])
    const extra = out.find(q => q.id !== z.id)!
    expect(extra.strength).toBe(1)
    expect(extra.mid).toBe(25202)
  })
})
