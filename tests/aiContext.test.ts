import { describe, expect, it } from 'vitest'
import { deriveTrade, type TradeRecord } from '../services/derive'
import { mistakesOf } from '../services/compute/analytics'
import { historyStats, similarSetups, statsText, timeBucket, todayState, tradeLine, tradeNumbers, type Candidate } from '../services/compute/aiContext'

let n = 0
/** hh:mm IST entry, 15 min hold. */
function t(o: { day: string; at: string; opt?: 'CE' | 'PE'; entry: number; exit: number; trig?: string; ema?: 'ABOVE' | 'BELOW' | 'AT'; conf?: string[]; level?: boolean; sl?: number; journal?: any }) {
  const id = `t${++n}`
  const open = new Date(Date.parse(`${o.day}T${o.at}:00+05:30`)).toISOString()
  const close = new Date(Date.parse(open) + 15 * 60_000).toISOString()
  const rec: TradeRecord = {
    id, accountId: 'a1', underlying: 'NIFTY', expiry: o.day, strike: '24500', optionType: o.opt ?? 'CE', symbol: '', direction: 'BUY', lotSize: '75',
    stopLoss: o.sl !== undefined ? String(o.sl) : null, target: null,
    executions: [{ id: `${id}e`, side: 'ENTRY', executedAt: open, price: String(o.entry), quantity: '75' }, { id: `${id}x`, side: 'EXIT', executedAt: close, price: String(o.exit), quantity: '75' }],
    charges: [], entryTrigger: o.trig ?? null, ema200Position: o.ema ?? null, confluences: o.conf ?? [], atPreMarkedLevel: o.level ?? null,
  } as TradeRecord
  return { ...deriveTrade(rec), mistakes: mistakesOf(o.journal) }
}

const trades = [
  t({ day: '2026-12-07', at: '09:20', entry: 100, exit: 120, trig: 'LEVEL_TOUCH', ema: 'ABOVE', conf: ['SUPPORT', 'EMA_200', 'PDL'], level: true, sl: 90 }), // +1500 with trend
  t({ day: '2026-12-07', at: '10:30', entry: 100, exit: 90, trig: 'LEVEL_TOUCH', ema: 'BELOW', conf: ['SUPPORT'], level: false }),                      // −750 counter
  t({ day: '2026-12-07', at: '11:00', entry: 100, exit: 85, trig: 'DIRECT_BREAKOUT', ema: 'BELOW', journal: { revenge: true } }),                      // −1125, after 1 loss
  t({ day: '2026-12-08', at: '09:45', entry: 100, exit: 130, trig: 'LEVEL_TOUCH', ema: 'ABOVE', conf: ['SUPPORT', 'VWAP'], level: true, sl: 90 }),       // +2250
  t({ day: '2026-12-08', at: '14:00', opt: 'PE', entry: 100, exit: 110, trig: 'LEVEL_TOUCH', ema: 'BELOW', conf: ['RESISTANCE'], level: true, sl: 90 }), // +750 PE with trend
]

describe('AI context (exact stats Claude reads)', () => {
  const h = historyStats(trades)
  const g = (dim: string, key: string) => h.groups[dim]!.find(r => r.key === key)
  it('overall totals', () => {
    expect(h).toMatchObject({ closedTrades: 5, wins: 3, losses: 2, winRate: 60, netPnl: 2625, from: '2026-12-07', to: '2026-12-08' })
    expect(h.avgWin).toBe(1500); expect(h.avgLoss).toBe(-937) // −937.5 rounds half up
  })
  it('groups by trigger, 200 EMA, waiting at level, trade number, after losses', () => {
    expect(g('entry trigger', 'Touch of S/R (no wait)')).toMatchObject({ trades: 4, wins: 3, netPnl: 3750 })
    expect(g('vs 200 EMA', 'With 200 EMA')).toMatchObject({ trades: 3, wins: 3, netPnl: 4500 })
    expect(g('vs 200 EMA', 'Counter 200 EMA')).toMatchObject({ trades: 2, losses: 2, netPnl: -1875 })
    expect(g('waited at pre-marked level', 'No, chased')).toMatchObject({ trades: 1, netPnl: -750 })
    expect(g('trade number of the day', '3rd or later')).toMatchObject({ trades: 1, netPnl: -1125 })
    expect(g('after losses earlier that day', 'after 1 loss')).toMatchObject({ trades: 1, netPnl: -1125 })
    expect(g('confluence count', '3+')).toMatchObject({ trades: 1, netPnl: 1500 })
    expect(g('confluence', 'Support')).toMatchObject({ trades: 3 })
    expect(g('mistake tagged', 'Revenge trading')).toMatchObject({ trades: 1, netPnl: -1125 })
    expect(g('stop loss set', 'no SL')).toMatchObject({ trades: 2, netPnl: -1875 })
  })
  it('IST time buckets and trade numbers', () => {
    expect(timeBucket(trades[0]!.openedAt)).toBe('09:15–10:00')
    expect(timeBucket(trades[4]!.openedAt)).toBe('13:30–15:30')
    expect(tradeNumbers(trades).get(trades[2]!.id)).toBe(3)
  })
  it('similar setups: closest match first, exact counts', () => {
    const c: Candidate = { direction: 'BUY', optionType: 'CE', levelType: 'SUPPORT', levelPrice: '24450', ema200Position: 'ABOVE', entryTrigger: 'LEVEL_TOUCH', confluences: ['SUPPORT', 'EMA_200'], atPreMarkedLevel: true }
    const s = similarSetups(trades, c)
    expect(s[0]!.level).toContain('With 200 EMA')
    expect(s[0]!.stat).toMatchObject({ trades: 2, wins: 2, netPnl: 3750 })
    expect(s.find(x => x.level === 'All BUY CE trades')!.stat).toMatchObject({ trades: 4, netPnl: 1875 })
  })
  it("today's state: losses and streak", () => {
    expect(todayState(trades, '2026-12-07')).toMatchObject({ tradesToday: 3, lossesToday: 2, lossStreakNow: 2, netToday: -375 })
    expect(todayState(trades, '2026-12-09')).toMatchObject({ tradesToday: 0, lossStreakNow: 0 })
  })
  it('text is compact and carries the numbers', () => {
    const txt = statsText(h)
    expect(txt).toContain('win rate 60%')
    expect(txt).toContain('With 200 EMA: 3 trades, 3W/0L, win 100%, net ₹4500')
    expect(tradeLine(trades[1]!, 2)).toBe('2026-12-07 10:30 #2 of day | BUY 24500 CE | net ₹-750 | trigger: Touch of S/R (no wait) | Counter 200 EMA | confluences: Support | chased | no SL'.replace('10:30', '10:00–11:30'))
  })
})
