/** DEV-ONLY seed: watchlists and items, about 15 daily notes, and the risk settings record (single-API protocol). */
export default async function seedPlanning({ post, ctx }) {
  const { randomUUID } = ctx
  const now = new Date().toISOString()
  const ago = d => new Date(Date.now() - d * 86400000).toISOString()
  const istDay = d => new Date(Date.now() - d * 86400000 + 330 * 60000).toISOString().slice(0, 10)

  const { contractKey, nextTuesday } = ctx
  const lists = [
    { id: 'wl-tomorrow', name: "Tomorrow's setups", description: null, createdAt: ago(10), updatedAt: ago(10) },
    { id: 'wl-expiry', name: 'Expiry-day plan', description: 'Levels for Tuesday', createdAt: ago(40), updatedAt: ago(40) },
  ]
  const wk = nextTuesday(istDay(0)), nx = nextTuesday(istDay(0), 1)
  const I = (wl, expiry, strike, optionType, direction, lots, e, sl, t, strategyId, setupId, status, notes, d) => ({
    id: randomUUID(), watchlistId: wl, underlying: 'NIFTY', expiry, strike: String(strike), optionType, symbol: contractKey(expiry, strike, optionType),
    direction, lots, plannedEntry: e, plannedStopLoss: sl, plannedTarget: t,
    strategyId, setupId, notes, status, tradeId: null, createdAt: ago(d), updatedAt: ago(d),
  })
  const items = [
    I('wl-tomorrow', wk, 24600, 'CE', 'BUY', '2', '118.00', '82.00', '190.00', 'st-orb', 'su-orb15', 'WATCHING', 'Only above 24,620 spot. Skip if the gap is > 0.6%.', 0),
    I('wl-tomorrow', wk, 24500, 'PE', 'BUY', '2', '96.00', '67.00', '155.00', 'st-orb', 'su-orb15', 'WATCHING', 'Mirror plan below 24,480.', 0),
    I('wl-tomorrow', wk, 24400, 'PE', 'BUY', '1', '72.50', '50.00', '115.00', 'st-vwap', 'su-vwap-rej', 'TRIGGERED', null, 1),
    I('wl-tomorrow', nx, 25000, 'CE', 'SELL', '1', '64.00', '96.00', '25.00', 'st-short', 'su-otm-sell', 'WATCHING', 'Sell only if VIX stays above 13.', 1),
    I('wl-tomorrow', wk, 24700, 'CE', 'BUY', null, '88.00', '61.00', '140.00', 'st-vwap', null, 'EXPIRED', null, 4),
    I('wl-expiry', wk, 24550, 'CE', 'BUY', '3', '42.00', '25.00', '85.00', 'st-expiry', 'su-dayhigh', 'WATCHING', 'Break of day high after 11:00.', 2),
    I('wl-expiry', wk, 24450, 'PE', 'BUY', '3', '38.00', '23.00', '80.00', 'st-expiry', 'su-dayhigh', 'WATCHING', null, 2),
  ]

  const moods = ['GREAT', 'GOOD', 'NEUTRAL', 'POOR', 'BAD']
  const notes = []
  for (let d = 0, n = 0; n < 15 && d < 40; d++) {
    const date = istDay(d)
    const dow = new Date(`${date}T00:00:00Z`).getUTCDay()
    if (dow === 0 || dow === 6) continue
    n++
    notes.push({
      id: date, date,
      preMarketPlan: n % 3 === 0 ? 'Gap-up expected. Only ORB CE buys above the range; max 3 trades.' : 'Wait for the first 15 minutes. Trade only A+ setups.',
      postMarketReview: n % 4 === 1 ? 'Took a revenge trade after the first stop. Stop trading after 2 losses.' : 'Followed the plan; sizing was right.',
      mood: moods[(n * 2) % moods.length], lessons: n % 2 ? 'Patience beats activity.' : null,
      content: n % 5 === 0 ? 'Market was choppy; sat out most of the afternoon.' : null,
      createdAt: now, updatedAt: now,
    })
  }

  const risk = {
    id: 'risk', riskPerTradePct: '1.00', maxDailyLoss: '6000.00', maxWeeklyLoss: '15000.00', maxMonthlyLoss: '40000.00',
    maxTradesPerDay: 5, maxConsecutiveLosses: 3, minRiskReward: '1.50', maxDrawdownPct: '10.00', createdAt: now, updatedAt: now,
  }

  await post({ action: 'saveMany', type: 'watchlist', data: lists })
  await post({ action: 'saveMany', type: 'watchlistItem', data: items })
  await post({ action: 'saveMany', type: 'dailyNote', data: notes })
  await post({ action: 'save', type: 'risk', data: risk })
}
