import { describe, expect, it } from 'vitest'
import { deriveTrade, type TradeRecord } from '../services/derive'
import { mistakesOf } from '../services/compute/analytics'
import { insights } from '../services/compute/insights'

let n = 0
function t(o: { day: string; dir?: 'BUY' | 'SELL'; opt?: 'CE' | 'PE'; entry: number; exit: number; qty?: number; min?: number; sl?: number; tg?: number; exitType?: string; charges?: number; journal?: any }) {
  const id = `t${++n}`
  const qty = o.qty ?? 75
  const open = `${o.day}T04:00:00.000Z`
  const close = new Date(Date.parse(open) + (o.min ?? 30) * 60_000).toISOString()
  const rec: TradeRecord = {
    id, accountId: 'a1', underlying: 'NIFTY', expiry: o.day, strike: '24500', optionType: o.opt ?? 'CE', symbol: '', direction: o.dir ?? 'BUY',
    lotSize: '75', stopLoss: o.sl !== undefined ? String(o.sl) : null, target: o.tg !== undefined ? String(o.tg) : null, exitType: o.exitType ?? null,
    executions: [{ id: `${id}e`, side: 'ENTRY', executedAt: open, price: String(o.entry), quantity: String(qty) }, { id: `${id}x`, side: 'EXIT', executedAt: close, price: String(o.exit), quantity: String(qty) }],
    charges: o.charges ? [{ id: `${id}c`, kind: 'BROKERAGE', amount: String(o.charges) }] : [],
  }
  return { ...deriveTrade(rec), mistakes: mistakesOf(o.journal) }
}

describe('insights', () => {
  const trades = [
    t({ day: '2026-12-01', entry: 100, exit: 120, sl: 90, tg: 130, exitType: 'EARLY', min: 20 }),      // +1500, 10 short of target
    t({ day: '2026-12-01', entry: 100, exit: 130, sl: 90, tg: 130, exitType: 'TARGET', min: 40 }),     // +2250
    t({ day: '2026-12-02', opt: 'PE', entry: 100, exit: 80, sl: 90, exitType: 'STOP_LOSS', min: 90 }), // −1500, planned risk 750
    t({ day: '2026-12-02', opt: 'PE', entry: 100, exit: 90, min: 120, journal: { fomo: true } }),      // −750, no stop
  ]
  const r = insights(trades, {})
  it('totals and break-even win rate', () => {
    expect(r.totals.trades).toBe(4)
    expect(r.totals.netPnl).toBe('1500.00')
    expect(r.totals.winRate).toBe('50.00')
    expect(r.totals.payoff).toBe('1.67') // 1875 / 1125
    expect(r.totals.breakevenWinRate).toBe('37.50')
  })
  it('finds where money is made and lost', () => {
    expect(r.makers[0]).toMatchObject({ dimension: 'Position', label: 'BUY CE', netPnl: '3750.00' })
    expect(r.leaks.some(l => l.label === 'BUY PE' && l.netPnl === '-2250.00')).toBe(true)
  })
  it('hold time, discipline and mistakes', () => {
    expect(r.hold).toEqual({ winnersMin: 30, losersMin: 105 })
    expect(r.discipline.beyondPlan).toEqual({ count: 1, extra: '750.00' })
    expect(r.discipline.beforeTarget).toEqual({ count: 1, left: '750.00' })
    expect(r.discipline.noStop).toEqual({ count: 1, netPnl: '-750.00' })
    expect(r.mistakes[0]).toMatchObject({ tag: 'FOMO', count: 1, netPnl: '-750.00' })
    expect(r.groups.exitType.find(g => g.key === 'TARGET')?.netPnl).toBe('2250.00')
  })
  it('writes plain-language findings', () => {
    expect(r.sentences.join(' ')).toMatch(/need 37% wins to break even/)
    expect(r.sentences.join(' ')).toMatch(/best money comes from BUY CE trades/)
    expect(r.sentences.join(' ')).toMatch(/hold losing trades 3\.5× longer/)
  })
  it('empty journal', () => expect(insights([], {}).sentences).toEqual([]))
})
