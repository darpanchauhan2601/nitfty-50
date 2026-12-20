import { describe, expect, it } from 'vitest'
import { deriveTrade, type TradeRecord } from '../services/derive'
import {
  breakdown, calendar, dailyRows, closedInRange, equity, istHour, istWeekday, maxStreaks, mistakesOf, monthly,
  psychology, report, riskStatus, startingCapital, summary, type ATrade, type TxnLite,
} from '../services/compute/analytics'

let n = 0
/** Simple closed trade: one entry, one exit, optional single charge row. */
function trade(o: { open: string; close?: string; dir?: 'BUY' | 'SELL'; entry: number; exit?: number; qty: number; charges?: number; account?: string; strategy?: string; opt?: 'CE' | 'PE'; expiry?: string; risk?: number; reward?: number; journal?: Record<string, any> | null; extraExits?: { at: string; price: number; qty: number }[] }): ATrade {
  const id = `t${++n}`
  const ex: TradeRecord['executions'] = [{ id: `${id}-e`, side: 'ENTRY', executedAt: o.open, price: String(o.entry), quantity: String(o.qty) }]
  if (o.close && o.exit !== undefined) ex.push({ id: `${id}-x`, side: 'EXIT', executedAt: o.close, price: String(o.exit), quantity: String(o.qty - (o.extraExits ?? []).reduce((a, x) => a + x.qty, 0)) })
  for (const [i, x] of (o.extraExits ?? []).entries()) ex.push({ id: `${id}-p${i}`, side: 'EXIT', executedAt: x.at, price: String(x.price), quantity: String(x.qty) })
  const rec: TradeRecord = {
    id, accountId: o.account ?? 'a1', underlying: 'NIFTY', expiry: o.expiry ?? '2026-12-31', strike: '24500', optionType: o.opt ?? 'CE',
    symbol: `NIFTY ${o.expiry ?? '2026-12-31'} 24500 ${o.opt ?? 'CE'}`, direction: o.dir ?? 'BUY',
    strategyId: o.strategy ?? null, plannedRisk: o.risk !== undefined ? String(o.risk) : null, plannedReward: o.reward !== undefined ? String(o.reward) : null,
    executions: ex, charges: o.charges ? [{ id: `${id}-c`, kind: 'BROKERAGE', amount: String(o.charges) }] : [],
  }
  const t = deriveTrade(rec, { strategyName: s => ({ s1: 'ORB', s2: 'VWAP' } as Record<string, string>)[s] ?? null })
  return { ...t, mistakes: mistakesOf(o.journal) }
}
const accounts = [{ id: 'a1', openingBalance: '100000.00' }, { id: 'a2', openingBalance: '50000.00' }]

describe('IST time bucketing', () => {
  it('puts 18:29Z on the same IST day and 18:30Z on the next', () => {
    const a = trade({ open: '2026-12-01T04:00:00Z', close: '2026-12-01T18:29:00Z', entry: 100, exit: 101, qty: 1 })
    const b = trade({ open: '2026-12-01T04:00:00Z', close: '2026-12-01T18:30:00Z', entry: 100, exit: 99, qty: 1 })
    expect(dailyRows([a, b]).map(d => [d.date, d.netPnl])).toEqual([['2026-12-01', '1.00'], ['2026-12-02', '-1.00']])
  })
  it('uses the IST entry hour and Monday-first weekday', () => {
    expect(istHour('2026-12-07T03:45:00Z')).toBe(9) // Mon 09:15 IST
    expect(istWeekday('2026-12-07T03:45:00Z')).toBe(1)
    expect(istWeekday('2026-12-06T19:00:00Z')).toBe(1) // Sun 19:00Z = Mon 00:30 IST
    expect(istHour('2026-12-06T19:00:00Z')).toBe(0)
    const t = trade({ open: '2026-12-06T19:00:00Z', close: '2026-12-07T05:00:00Z', entry: 10, exit: 12, qty: 1 })
    const w = breakdown([t], {}, 'weekday').rows[0]!
    expect([w.key, w.label]).toEqual(['1', 'Mon'])
    expect(breakdown([t], {}, 'hour').rows[0]!.label).toBe('00:00–01:00')
  })
})

describe('partial exits', () => {
  it('realizes each exit against the weighted average and nets charges once', () => {
    // BUY 10 @100; exit 4 @110 (+40), exit 6 @95 (−30) → gross 10, charges 5 → net 5
    const t = trade({ open: '2026-12-02T04:00:00Z', close: '2026-12-02T06:00:00Z', entry: 100, exit: 95, qty: 10, charges: 5, extraExits: [{ at: '2026-12-02T05:00:00Z', price: 110, qty: 4 }] })
    expect(t.status).toBe('CLOSED')
    expect(t.grossPnl).toBe('10.00')
    expect(t.netPnl).toBe('5.00')
    expect(summary([t], accounts, [], {}, '2026-12-02').stats.netPnl).toBe('5.00')
  })
})

describe('summary, capital and drawdown', () => {
  const ts = [
    trade({ open: '2026-11-03T04:00:00Z', close: '2026-11-03T05:00:00Z', entry: 100, exit: 150, qty: 100 }), // +5000
    trade({ open: '2026-11-04T04:00:00Z', close: '2026-11-04T05:00:00Z', entry: 100, exit: 20, qty: 100 }), // −8000
    trade({ open: '2026-11-05T04:00:00Z', close: '2026-11-05T05:00:00Z', entry: 100, exit: 120, qty: 100 }), // +2000
  ]
  const txns: TxnLite[] = [{ accountId: 'a1', type: 'DEPOSIT', amount: '50000', occurredAt: '2026-11-04T10:00:00Z' }]
  const s = summary(ts, accounts, txns, { accountId: 'a1' }, '2026-11-05')

  it('excludes deposits from drawdown', () => {
    expect(s.stats.maxDrawdown).toBe('8000.00') // peak 105000 → 97000; the deposit is not a step
    expect(s.stats.maxDrawdownPct).toBe(((8000 / 105000) * 100).toFixed(2))
    expect(s.stats.recoveryFactor).toBe((-1000 / 8000).toFixed(2))
  })
  it('includes deposits in capital and balance', () => {
    expect(s.capital.netCapital).toBe('150000.00')
    expect(s.capital.realizedPnl).toBe('-1000.00')
    expect(s.capital.currentBalance).toBe('149000.00')
  })
  it('computes rates, streaks and best/worst day', () => {
    expect(s.stats.winRate).toBe('66.67')
    expect(s.stats.profitFactor).toBe((7000 / 8000).toFixed(2))
    expect(s.stats.currentStreak).toEqual({ kind: 'WIN', count: 1 })
    expect(s.stats.bestDay).toEqual({ date: '2026-11-03', netPnl: '5000.00' })
    expect(s.stats.worstDay).toEqual({ date: '2026-11-04', netPnl: '-8000.00' })
    expect(s.periods.today).toBe('2000.00')
  })
  it('shows deposits as equity markers, not jumps', () => {
    const e = equity(ts, accounts, txns, { accountId: 'a1' })
    expect(e.points.map(p => p.equity)).toEqual(['105000.00', '97000.00', '99000.00'])
    expect(e.flows).toEqual([{ date: '2026-11-04', type: 'DEPOSIT', amount: '50000.00' }])
  })
  it('starts a range from capital at `from` (prior flows + prior P&L)', () => {
    expect(startingCapital(ts, accounts, txns, { accountId: 'a1', from: '2026-11-05' })).toBe(100000 + 5000 - 8000 + 50000)
  })
  it('returns null profit factor with no losses and excludes open trades', () => {
    const wins = [ts[0]!, ts[2]!, trade({ open: '2026-11-06T04:00:00Z', entry: 100, qty: 1 })]
    const w = summary(wins, accounts, [], {}, '2026-11-06')
    expect(w.stats.profitFactor).toBeNull()
    expect(w.stats.totalTrades).toBe(2)
    expect(w.capital.openTrades).toBe(1)
  })
  it('breakeven breaks streaks', () => {
    expect(maxStreaks([10, 20, 0, 30])).toEqual({ win: 2, loss: 0 })
    expect(maxStreaks([-1, -2, -3, 5, -1])).toEqual({ win: 1, loss: 3 })
  })
})

describe('psychology', () => {
  it('merges journal flags into tags and measures loss impact', () => {
    const ts = [
      trade({ open: '2026-12-01T04:00:00Z', close: '2026-12-01T05:00:00Z', entry: 100, exit: 90, qty: 10, journal: { mistakes: ['FOMO'], movedStopLoss: true } }), // −100
      trade({ open: '2026-12-02T04:00:00Z', close: '2026-12-02T05:00:00Z', entry: 100, exit: 70, qty: 10, journal: { fomo: true, followedPlan: false } }), // −300
      trade({ open: '2026-12-03T04:00:00Z', close: '2026-12-03T05:00:00Z', entry: 100, exit: 110, qty: 10, journal: { followedPlan: true } }), // +100
    ]
    expect(mistakesOf({ fomo: true, mistakes: ['FOMO'] })).toEqual(['FOMO'])
    const p = psychology(ts, {})
    expect(p.totalGrossLoss).toBe('400.00')
    expect(p.taggedLoss).toBe('400.00') // not 400 + 100 + 300 from overlapping tags
    const fomo = p.rows.find(r => r.tag === 'FOMO')!
    expect([fomo.trades, fomo.lossImpact, fomo.pctOfLosses]).toEqual([2, '400.00', '100.00'])
    expect(p.rows.find(r => r.tag === 'SL_VIOLATION')!.lossImpact).toBe('100.00')
    expect(p.rows.find(r => r.tag === 'NO_PLAN')!.label).toBe("Didn't follow plan")
    expect(p.clean).toEqual({ trades: 1, netPnl: '100.00', winRate: '100.00' })
  })
})

describe('calendar and monthly', () => {
  const ts = [
    trade({ open: '2026-12-01T04:00:00Z', close: '2026-12-01T05:00:00Z', entry: 100, exit: 110, qty: 2 }), // +20
    trade({ open: '2026-12-01T06:00:00Z', close: '2026-12-01T07:00:00Z', entry: 100, exit: 95, qty: 2 }), // −10
    trade({ open: '2026-11-30T04:00:00Z', close: '2026-11-30T05:00:00Z', entry: 100, exit: 101, qty: 1, account: 'a2' }), // +1
  ]
  it('sums a day exactly', () => {
    const c = calendar(ts, {}, '2026-12')
    expect(c.days).toEqual([{ date: '2026-12-01', netPnl: '10.00', trades: 2, wins: 1, losses: 1 }])
    expect(c.totals.tradingDays).toBe(1)
  })
  it('filters by account and groups by IST month', () => {
    expect(monthly(ts, { accountId: 'a2' }).map(m => [m.month, m.netPnl])).toEqual([['2026-11', '1.00']])
    expect(closedInRange(ts, { from: '2026-12-01', to: '2026-12-01' })).toHaveLength(2)
  })
})

describe('risk status', () => {
  const today = '2026-12-10'
  const ts = [
    trade({ open: '2026-12-10T04:00:00Z', close: '2026-12-10T04:30:00Z', entry: 100, exit: 80, qty: 100 }), // −2000
    trade({ open: '2026-12-10T05:00:00Z', close: '2026-12-10T05:30:00Z', entry: 100, exit: 90, qty: 100 }), // −1000
    trade({ open: '2026-12-10T06:00:00Z', entry: 100, qty: 10, risk: 2000, reward: 1000 }), // open, R:R 0.5
  ]
  const st = riskStatus(ts, accounts, [], { maxDailyLoss: '3500', maxTradesPerDay: 3, maxConsecutiveLosses: 2, riskPerTradePct: '1', minRiskReward: '1.5', maxDrawdownPct: null }, { accountId: 'a1' }, today, '2026-12-10T07:00:00Z')
  const by = (k: string) => st.limits.find(l => l.key === k)!
  it('measures each limit with the documented comparison', () => {
    expect(by('dailyLoss')).toMatchObject({ current: '3000.00', limit: '3500.00', breached: false, warning: true })
    expect(by('tradesPerDay')).toMatchObject({ current: '3', breached: true }) // at the limit = stop
    expect(by('consecutiveLosses')).toMatchObject({ current: '2', breached: true })
    expect(by('drawdown')).toMatchObject({ limit: null, breached: false, pctUsed: null })
    expect(by('riskPerTrade').current).toBe(((2000 / 97000) * 100).toFixed(2))
  })
  it('raises banner alerts, breaches first, including low R:R', () => {
    expect(st.ok).toBe(false)
    expect(st.alerts[0]!.severity).toBe('breach')
    expect(st.alerts.map(a => a.rule)).toContain('minRiskReward')
  })
})

describe('report', () => {
  it('uses capital at `from`, period flows and the documented signs', () => {
    const ts = [
      trade({ open: '2026-10-01T04:00:00Z', close: '2026-10-01T05:00:00Z', entry: 100, exit: 110, qty: 100, strategy: 's1' }), // +1000 before
      trade({ open: '2026-11-02T04:00:00Z', close: '2026-11-02T05:00:00Z', entry: 100, exit: 130, qty: 100, charges: 100, strategy: 's1', journal: null }), // +2900
      trade({ open: '2026-11-03T04:00:00Z', close: '2026-11-03T05:00:00Z', entry: 100, exit: 90, qty: 100, strategy: 's2', journal: { mistakes: ['REVENGE'] } }), // −1000
    ]
    const txns: TxnLite[] = [
      { accountId: 'a1', type: 'DEPOSIT', amount: '10000', occurredAt: '2026-09-01T04:00:00Z' },
      { accountId: 'a1', type: 'WITHDRAWAL', amount: '5000', occurredAt: '2026-11-10T04:00:00Z' },
    ]
    const r = report(ts, accounts, txns, { from: '2026-11-01', to: '2026-11-30', accountId: 'a1' }, 'monthly', 'now')
    expect(r.startingCapital).toBe('111000.00') // 100000 + 10000 + 1000
    expect(r.withdrawals).toBe('5000.00')
    expect(r.netPnl).toBe('1900.00')
    expect(r.endingCapital).toBe('107900.00') // 111000 − 5000 + 1900
    expect(r.grossLoss).toBe('-1000.00')
    expect(r.avgLoss).toBe('-1000.00')
    expect(r.returnPct).toBe(((1900 / 106000) * 100).toFixed(2))
    expect(r.strategies.map(s => [s.label, s.netPnl])).toEqual([['ORB', '2900.00'], ['VWAP', '-1000.00']])
    expect(r.mistakes).toEqual([{ code: 'REVENGE', label: 'Revenge trading', count: 1, netPnl: '-1000.00' }])
    expect(r.observations.length).toBeGreaterThan(2)
    expect(r.observations.join(' ')).toContain('ORB was your most profitable strategy')
  })
  it('handles an empty period', () => {
    const r = report([], accounts, [], { from: '2026-01-01', to: '2026-01-31' }, 'monthly', 'now')
    expect([r.totalTrades, r.winRate, r.profitFactor, r.netPnl]).toEqual([0, null, null, '0.00'])
    expect(r.observations).toEqual(['No closed trades in this period.'])
  })
})

describe('NIFTY option breakdowns', () => {
  const f = { from: '2026-12-01', to: '2026-12-31' }
  const a = trade({ open: '2026-12-16T04:00:00Z', close: '2026-12-16T05:00:00Z', entry: 100, exit: 130, qty: 75, opt: 'CE', expiry: '2026-12-16' })
  const b = trade({ open: '2026-12-14T04:00:00Z', close: '2026-12-14T05:00:00Z', dir: 'SELL', entry: 80, exit: 90, qty: 75, opt: 'PE', expiry: '2026-12-16' })
  const c = trade({ open: '2026-12-10T04:00:00Z', close: '2026-12-10T05:00:00Z', entry: 50, exit: 60, qty: 75, opt: 'PE', expiry: '2026-12-16' })
  it('groups by CE/PE', () => {
    const r = breakdown([a, b, c], f, 'optionType').rows
    expect(Object.fromEntries(r.map(x => [x.label, [x.trades, x.netPnl]]))).toEqual({ CE: [1, '2250.00'], PE: [2, '0.00'] })
  })
  it('groups by BUY/SELL × CE/PE', () => {
    const r = breakdown([a, b, c], f, 'position').rows
    expect(r.map(x => x.label).sort()).toEqual(['BUY CE', 'BUY PE', 'SELL PE'])
  })
  it('groups by days to expiry (IST)', () => {
    const r = breakdown([a, b, c], f, 'dte').rows
    expect(Object.fromEntries(r.map(x => [x.label, x.trades]))).toEqual({ 'Expiry day (0 DTE)': 1, '2–3 DTE': 1, '4+ DTE': 1 })
  })
  it('labels direction BUY / SELL', () => {
    expect(breakdown([a, b], f, 'direction').rows.map(x => x.label).sort()).toEqual(['BUY', 'SELL'])
  })
})
