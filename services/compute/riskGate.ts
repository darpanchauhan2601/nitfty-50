/**
 * Pre-trade gate for a NIFTY option buy, after day-trader-skill's trader-risk (PASS / BLOCK with the reason) and
 * trader-budget (the stop decides the size). Pure: the page passes in the setup, premiums, limits and today's state.
 * A BLOCK means don't take it. A PASS means it fits your rules, not that it will win.
 */
import type { SideStat } from './levels'

export type GateStatus = 'PASS' | 'WARN' | 'BLOCK'
export interface GateRow { key: string; status: GateStatus; text: string }

export interface GateInput {
  /** IST minutes since midnight */
  minute: number
  marketOpen: boolean
  side: 'LONG' | 'SHORT'
  /** spot plan from the zone */
  spot: { entry: number; stop: number; target: number } | null
  atLevel: boolean | null
  rr: number | null
  /** option premium now, and the premium stop / target */
  premium: number | null
  premiumStop: number | null
  premiumTarget: number | null
  delta: number
  lotSize: number | null
  /** your ₹ limit for one trade (e.g. 1500) */
  maxLossPerTrade: number
  minRR: number
  limits: { maxDailyLoss: number | null; maxTradesPerDay: number | null; maxConsecutiveLosses: number | null }
  today: { tradesToday: number; netToday: number; lossStreakNow: number; openNow: number }
  /** how this side did on days that opened like today (scanner history) */
  openRecord: (SideStat & { type?: string }) | null
  heldPct: number | null
  firstEntryMin?: number
  lastEntryMin?: number
}

export interface GateResult {
  verdict: GateStatus
  rows: GateRow[]
  /** ₹ lost on one lot if the stop is hit */
  riskPerLot: number | null
  rewardPerLot: number | null
  /** lots that keep the loss at the stop inside your max loss per trade */
  lots: number
}

const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`

export function riskGate(i: GateInput): GateResult {
  const rows: GateRow[] = []
  const add = (key: string, status: GateStatus, text: string) => rows.push({ key, status, text })
  const first = i.firstEntryMin ?? 9 * 60 + 30
  const last = i.lastEntryMin ?? 15 * 60

  // time
  if (!i.marketOpen) add('time', 'BLOCK', 'Market is closed. Plan now, enter after 9:30.')
  else if (i.minute < first) add('time', 'BLOCK', `Before ${hm(first)}: the opening minutes whip through zones. Wait.`)
  else if (i.minute >= last) add('time', 'BLOCK', `After ${hm(last)}: no new entries, flat by 15:15.`)
  else if (i.minute >= 14 * 60 + 30) add('time', 'WARN', 'After 2:30: little time for the target before 15:15.')
  else add('time', 'PASS', `Inside the entry window (${hm(first)}–${hm(last)})`)

  // stop and room
  if (!i.spot && i.premiumStop === null) add('stop', 'BLOCK', 'No stop. Every trade needs one before entry.')
  else add('stop', 'PASS', i.spot ? `Spot stop ${i.spot.stop.toFixed(0)} (zone edge + buffer)` : 'Stop set')
  if (i.atLevel === false) add('level', 'WARN', 'Price is not at a zone or trendline: this is chasing, not your setup.')
  else if (i.atLevel) add('level', 'PASS', 'At a support/resistance zone or trendline')
  if (i.rr !== null) {
    if (i.rr < i.minRR) add('rr', 'BLOCK', `Only ${i.rr.toFixed(1)}R to the next zone (your minimum is ${i.minRR}R). Skip.`)
    else add('rr', 'PASS', `${i.rr.toFixed(1)}R to the next zone`)
  }

  // ₹ at risk and size (the stop decides the size)
  let riskPerLot: number | null = null
  let rewardPerLot: number | null = null
  if (i.lotSize) {
    if (i.premium !== null && i.premiumStop !== null) riskPerLot = Math.abs(i.premium - i.premiumStop) * i.lotSize
    else if (i.spot) riskPerLot = Math.abs(i.spot.entry - i.spot.stop) * i.delta * i.lotSize
    if (i.premium !== null && i.premiumTarget !== null) rewardPerLot = Math.abs(i.premiumTarget - i.premium) * i.lotSize
    else if (i.spot) rewardPerLot = Math.abs(i.spot.target - i.spot.entry) * i.delta * i.lotSize
  }
  let lots = 0
  if (riskPerLot === null) add('size', 'WARN', i.lotSize ? 'Could not price the stop. Size it yourself.' : 'Set your NIFTY lot size in Settings to size the trade.')
  else if (riskPerLot > i.maxLossPerTrade) add('size', 'BLOCK', `1 lot loses ${inr(riskPerLot)} at the stop, over your ${inr(i.maxLossPerTrade)} limit. The stop is too far: skip, don't shrink the stop.`)
  else {
    lots = Math.max(1, Math.floor(i.maxLossPerTrade / riskPerLot))
    add('size', 'PASS', `${inr(riskPerLot)} a lot at the stop → up to ${lots} lot${lots > 1 ? 's' : ''} inside ${inr(i.maxLossPerTrade)}`)
  }

  // the day's limits (getting out is never blocked; these only stop new entries)
  const L = i.limits
  const t = i.today
  if (L.maxDailyLoss !== null) {
    const room = L.maxDailyLoss + Math.min(0, t.netToday)
    const thisRisk = riskPerLot !== null ? riskPerLot * Math.max(1, lots) : 0
    if (room <= 0) add('daily', 'BLOCK', `Daily loss limit ${inr(L.maxDailyLoss)} reached (${inr(t.netToday)} today). Done for the day.`)
    else if (thisRisk > room) {
      add('daily', 'BLOCK', `This stop (${inr(thisRisk)}) would take the day past your ${inr(L.maxDailyLoss)} limit. ${inr(room)} left.`)
    } else add('daily', 'PASS', `${inr(room)} left before the daily loss limit`)
  }
  if (L.maxTradesPerDay !== null) {
    if (t.tradesToday >= L.maxTradesPerDay) add('count', 'BLOCK', `${t.tradesToday} trades today: your limit is ${L.maxTradesPerDay}.`)
    else add('count', 'PASS', `Trade ${t.tradesToday + 1} of ${L.maxTradesPerDay} today`)
  }
  if (L.maxConsecutiveLosses !== null && t.lossStreakNow >= L.maxConsecutiveLosses) add('streak', 'BLOCK', `${t.lossStreakNow} losses in a row: your rule says stop for the day.`)
  else if (t.lossStreakNow >= 2) add('streak', 'WARN', `${t.lossStreakNow} losses in a row: this is when revenge trades happen.`)
  if (t.openNow > 0) add('open', 'WARN', `${t.openNow} position still open. Two at once doubles the day's risk.`)

  // history: how this side and this kind of zone did
  const rec = i.openRecord
  const name = i.side === 'LONG' ? 'CE' : 'PE'
  if (rec && rec.taken >= 15 && rec.avgR !== null) {
    if (rec.avgR < 0) add('history', 'WARN', `${name} trades lost ${rec.avgR.toFixed(2)}R a trade on days that opened like today (${rec.taken} trades). Skip or halve the size.`)
    else if (rec.avgR >= 0.15) add('history', 'PASS', `${name} trades made +${rec.avgR.toFixed(2)}R a trade on days like today (${rec.taken} trades)`)
  }
  if (i.heldPct !== null) {
    if (i.heldPct < 0.42) add('odds', 'WARN', `Zones like this held only ${Math.round(i.heldPct * 100)}% of the time.`)
    else add('odds', 'PASS', `Zones like this held ${Math.round(i.heldPct * 100)}% of the time`)
  }

  const verdict: GateStatus = rows.some(r => r.status === 'BLOCK') ? 'BLOCK' : rows.some(r => r.status === 'WARN') ? 'WARN' : 'PASS'
  return { verdict, rows, riskPerLot: riskPerLot === null ? null : Math.round(riskPerLot), rewardPerLot: rewardPerLot === null ? null : Math.round(rewardPerLot), lots: verdict === 'BLOCK' ? 0 : lots }
}
