import {
  DEFAULT_RULE, GAP_PCT, IST_OFFSET, SESSION_MIN, aggregate, buildZones, byOpenType, lineAt, dailyLevels as dailyLevelsFor, dayInfo, istDay, istMinute, nextSetups, oddsFor, oddsTable,
  ema, prepareDays, trendlinesAll, with5mSwings, withDailySwings, zoneReactions, zoneTfs, runDays, runSession, sessions, setupLadder, summarize, trendlines, withX, type Bar, type NextSetup, type RuleOpts,
} from '../../services/compute/levels'
import { cached, chart, niftyDaily, niftyDay1m, niftyHistory5m, niftyToday1m } from './market'
import { levelMap, next15 } from '../../services/compute/levelMap'

export const ruleFrom = (q: Record<string, unknown>): RuleOpts => {
  const rr = Number(q.minRR)
  const xs = Number(q.extraStop)
  return {
    ...DEFAULT_RULE,
    entry: q.entry === 'CLOSE' ? 'CLOSE' : 'TOUCH',
    minRR: Number.isFinite(rr) ? Math.min(5, Math.max(0.5, Math.round(rr * 10) / 10)) : DEFAULT_RULE.minRR,
    extraStop: Number.isFinite(xs) ? Math.min(100, Math.max(0, Math.round(xs))) : 0,
  }
}

const nowSec = () => Math.floor(Date.now() / 1000)

/** The last `keep` bars with x and EMA 200 (computed over every bar given, so it's warmed up like a broker's). */
function withEma(bars: Bar[], days: string[], keep: number) {
  const e = ema(bars.map(b => b.c), 200)
  return withX(bars.map((b, i) => ({ ...b, e200: e[i] ?? null })).slice(-keep), days)
}
/** Daily candles with EMA 200 (computed over all ~2 years), x = the middle of each session on the intraday axis. */
function dailyBars(daily: Bar[], cur: { day: string; bars: Bar[] }, price: number, days: string[], done: boolean) {
  const prior = daily.filter(b => istDay(b.t) < cur.day)
  const own = daily.find(b => istDay(b.t) === cur.day)
  const b0 = cur.bars[0]
  const todayBar: Bar | null = done && own ? own
    : b0 ? { t: b0.t, o: b0.o, h: Math.max(...cur.bars.map(b => b.h), price), l: Math.min(...cur.bars.map(b => b.l), price), c: price } : own ?? null
  const all = todayBar ? [...prior, todayBar] : prior
  const e = ema(all.map(b => b.c), 200)
  const last = days.length - 1
  return all.map((b, j) => ({ ...b, e200: e[j] ?? null, x: (last - (all.length - 1 - j)) * SESSION_MIN + Math.floor(SESSION_MIN / 2) })).slice(-250)
}
const lastSessions = (bars: Bar[], k: number) => { const d = [...new Set(bars.map(b => istDay(b.t)))].slice(-k); return bars.filter(b => d.includes(istDay(b.t))).length }
const ema200Now = (bars: Bar[]) => ema(bars.map(b => b.c), 200).at(-1) ?? null
const sessionDone = (day: string, now: number) => day < istDay(now) || istMinute(now) >= 15 * 60 + 30

/**
 * NIFTY candles for the live views. Primary: Upstox (NSE feed, the same prints Groww and brokers chart): 5m history
 * up to yesterday, today's 1m candles rolled up to 5m, and daily candles. Falls back to Yahoo (can lag, misses
 * special sessions). `bars5` holds closed candles only (what the rule sees); `forming` is the candle still building.
 */
async function niftyBars(now: number): Promise<{ daily: Bar[]; bars5: Bar[]; bars1: Bar[]; forming: Bar | null; price: number; source: string }> {
  const today = istDay(now)
  try {
    const [daily, hist, live1] = await Promise.all([niftyDaily(today, 2), niftyHistory5m(today, 2), niftyToday1m()])
    const one = live1.filter(b => istDay(b.t) === today)
    const all5 = [...hist.filter(b => istDay(b.t) < today), ...aggregate(one, 5)]
    if (!all5.length || !daily.length) throw new Error('empty')
    const last = all5.at(-1)!
    const forming = last.t + 300 > now ? last : null
    // 1m view: today, or the last session when today has no prints yet
    const day1 = istDay(last.t)
    const cur1 = one.length ? one : await niftyDay1m(day1).catch(() => [])
    // plus the 3 sessions before it, so the 1m/3m EMA 200 is warmed up (charts show the last 2 sessions)
    const priorDays = [...new Set(all5.map(b => istDay(b.t)))].filter(d => d < day1).slice(-3)
    const prior1 = (await Promise.all(priorDays.map(d => niftyDay1m(d).catch(() => [] as Bar[])))).flat()
    const bars1 = cur1.length ? [...prior1, ...cur1] : []
    // After 15:30 NSE's official close (a 15:00–15:30 weighted average) replaces the last traded price, as on Groww.
    const official = sessionDone(istDay(last.t), now) ? daily.find(b => istDay(b.t) === istDay(last.t))?.c : undefined
    return { daily, bars5: forming ? all5.slice(0, -1) : all5, bars1, forming, price: official ?? (one.at(-1) ?? last).c, source: 'Upstox (NSE)' }
  } catch {
    const [daily, intra] = await Promise.all([chart('^NSEI', '1d', '1y', 600), chart('^NSEI', '5m', '60d', 60)])
    const bars5 = intra.bars.filter(b => b.t + 300 <= now)
    if (!bars5.length) throw createError({ statusCode: 502, statusMessage: 'No NIFTY candles from Upstox or Yahoo Finance' })
    const f = intra.bars.at(-1)!
    return { daily: daily.bars, bars5, bars1: [], forming: f.t + 300 > now ? f : null, price: intra.price ?? f.c, source: 'Yahoo Finance (delayed)' }
  }
}

/**
 * ~6 months of completed sessions (Upstox 5m history, up to yesterday) with the levels known at each open.
 * Falls back to Yahoo's 60 days if Upstox is unreachable.
 */
export async function preparedHistory(now: number) {
  const until = istDay(now)
  return cached(`prep:${until}`, 6 * 3600, async () => {
    const daily = await niftyDaily(until, 2).catch(async () => (await chart('^NSEI', '1d', '2y', 3600)).bars)
    try {
      const bars = await niftyHistory5m(until, 6)
      if (sessions(bars).length < 60) throw new Error('short history')
      return { days: prepareDays(bars, daily, 10, 15), source: 'Upstox 5-minute history' }
    } catch {
      const intra = (await chart('^NSEI', '5m', '60d', 60)).bars.filter(b => istDay(b.t) < until)
      return { days: prepareDays(intra, daily, 10, 5), source: 'Yahoo 5-minute bars (60 days only: Upstox unreachable)' }
    }
  })
}

/** The rule replayed on every completed session in the history, plus zone hold-rates and the split by open type. */
export async function history(opts: RuleOpts) {
  const now = nowSec()
  const { days, source } = await preparedHistory(now)
  const last = days.at(-1)?.day ?? 'none'
  return cached(`hist:${opts.entry}:${opts.minRR}:${opts.extraStop}:${last}`, 6 * 3600, async () => {
    const { trades, touches } = runDays(days, opts)
    return {
      source,
      from: days[0]?.day ?? null,
      to: last,
      summary: summarize(trades, days.length),
      trades: trades.slice().reverse(),
      odds: oddsTable(touches),
      byOpen: byOpenType(days, opts),
    }
  })
}

export async function liveScan(opts: RuleOpts) {
  const now = nowSec()
  const { daily, bars5, bars1, forming, price, source } = await niftyBars(now)
  // Sessions including the forming candle (chart, today's open); the rule itself only ever sees closed candles.
  const chartBars = forming ? [...bars5, forming] : bars5
  const ssAll = sessions(chartBars)
  const days = ssAll.map(s => s.day)
  const cur = ssAll.at(-1)!
  const day = cur.day
  const closed = sessions(bars5)
  const curClosed = closed.at(-1)?.day === day ? closed.at(-1)!.bars : []
  const before = closed.filter(s => s.day < day)
  const to15 = (list: typeof closed) => withX(aggregate(list.flatMap(s => s.bars), 15), days)

  const live15 = to15([...before.slice(curClosed.length ? -9 : -10), ...(curClosed.length ? [closed.at(-1)!] : [])])
  // after the close, levels are for the next session: this session's high/low/close become PDH/PDL/PDC
  const done = sessionDone(day, now)
  const dailyNext = done && !daily.some(b => istDay(b.t) === day)
    ? [...daily, { t: cur.bars[0]!.t, o: cur.bars[0]!.o, h: Math.max(...cur.bars.map(b => b.h)), l: Math.min(...cur.bars.map(b => b.l)), c: price }]
    : daily
  const { zones, levels } = buildZones(dailyNext, live15, done ? nextWeekday(day) : day, price)
  const lines = trendlines(live15.slice(-6 * 25))
  const xNow = withX([chartBars.at(-1)!], days)[0]!.x
  const setups = nextSetups(price, xNow, zones, lines, opts)

  // Today's signals use the levels as they stood at 09:15 (no look-ahead), the same as the backtest.
  const prior15 = to15(before.slice(-10))
  const openZones = buildZones(daily, prior15, day, cur.bars[0]!.o).zones
  const openLines = trendlines(prior15.slice(-6 * 25))
  const today = runSession(withX(curClosed, days), openZones, openLines, opts, sessionDone(day, now))

  // the last 10 sessions (closed candles), for how price reacted at each zone lately
  const recentSessions = closed.slice(-10).map(x => withX(x.bars, days))

  const other = { ...opts, entry: opts.entry === 'TOUCH' ? 'CLOSE' as const : 'TOUCH' as const }
  const [hist, histOther] = await Promise.all([history(opts), history(other)])
  const oddsOf = (s: typeof setups.long) => (s && !s.zone.line ? oddsFor(hist.odds, s.side, s.zone.strength) : null)

  const prevClose = daily.filter((b: Bar) => istDay(b.t) < day).at(-1)?.c ?? null
  const curLevels = done ? dailyLevelsFor(daily, day) : levels
  const open = curLevels ? dayInfo(cur.bars, curLevels) : null
  const wd = new Date((now + IST_OFFSET) * 1000).getUTCDay()
  const m = istMinute(now)
  const weekday = wd >= 1 && wd <= 5
  const market: 'OPEN' | 'PRE_OPEN' | 'CLOSED' = weekday && day === istDay(now) && m >= 9 * 60 + 15 && m < 15 * 60 + 30 ? 'OPEN' : weekday && m < 9 * 60 + 15 ? 'PRE_OPEN' : 'CLOSED'

  return {
    asOf: forming ? Math.min(now, (bars1.at(-1)?.t ?? forming.t) + 60) : chartBars.at(-1)!.t + 300,
    source,
    day,
    market,
    price,
    prevClose,
    change: prevClose ? Math.round((price - prevClose) * 100) / 100 : null,
    rule: opts,
    levels,
    // each zone with how often zones of its strength held when touched (support below the price, resistance above)
    // plus 5m swings (display only: strength-1 zones and a '5m' tag; the rule's zones are unchanged). `tfs` = timeframes it comes from
    zones: withDailySwings(with5mSwings(zones, chartBars, price), dailyNext, done ? nextWeekday(day) : day, price).map((z) => {
      const side = z.mid <= price ? 'LONG' as const : 'SHORT' as const
      return { ...z, tfs: zoneTfs(z.kinds), odds: z.strength >= 2 ? oddsFor(hist.odds, side, z.strength) : null, recent: zoneReactions(recentSessions, z, side, opts) }
    }),
    /** the rule's (15m) trendlines */
    lines,
    /** trendlines on every timeframe (daily, 15m, 5m), for the chart */
    linesAll: trendlinesAll({ daily, bars15: live15, bars5: withX(chartBars, days), days }),
    setups: { long: setups.long && { ...setups.long, odds: oddsOf(setups.long) }, short: setups.short && { ...setups.short, odds: oddsOf(setups.short) } },
    today,
    open,
    history: { source: hist.source, from: hist.from, to: hist.to, summary: hist.summary, byOpen: hist.byOpen, other: { entry: other.entry, summary: histOther.summary } },
    /** last 12 sessions (scroll back ≥ 10 days); the final candle is still forming when `formingT` matches its time. `e200` = EMA 200 of that timeframe */
    bars5: withEma(chartBars, days, 12 * 75),
    bars15: withEma(aggregate(chartBars, 15), days, 20 * 25),
    bars1: withEma(bars1, days, lastSessions(bars1, 2)),
    bars3: withEma(aggregate(bars1, 3), days, Math.ceil(lastSessions(bars1, 2) / 3)),
    /** daily candles (last ~1 year) on the same x axis as the daily trendlines; today's built from its 5m candles until the close */
    barsD: dailyBars(daily, cur, price, days, sessionDone(day, now)),
    ema200: { m5: ema200Now(chartBars), m15: ema200Now(aggregate(chartBars, 15)) },
    formingT: forming?.t ?? null,
  }
}

const nextWeekday = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`)
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6)
  return d.toISOString().slice(0, 10)
}

/**
 * The plan for the next session (or for today until 15:30), from levels known before it opens: one scenario per open
 * type (gap up / flat / gap down) at that type's typical gap, each with the CE and PE setup, chances and history.
 */
export async function nextSessionPlan(opts: RuleOpts) {
  const now = nowSec()
  const today = istDay(now)
  const wd = new Date((now + IST_OFFSET) * 1000).getUTCDay()
  const planDay = wd >= 1 && wd <= 5 && istMinute(now) < 15 * 60 + 30 ? today : nextWeekday(today)
  const [{ daily, bars5 }, hist] = await Promise.all([niftyBars(now), history(opts)])
  const ss = sessions(bars5.filter(b => istDay(b.t) < planDay))
  const days = ss.map(s => s.day)
  const last = ss.at(-1)!
  const levels = dailyLevelsFor(daily, planDay)
  const refClose = levels?.pdc ?? last.bars.at(-1)!.c
  const b15 = withX(aggregate(ss.slice(-10).flatMap(s => s.bars), 15), days)
  const lines = trendlines(b15.slice(-6 * 25))
  const xOpen = days.length * SESSION_MIN

  const scenarios = hist.byOpen.map((row) => {
    const gap = row.type === 'FLAT' ? 0 : (row.avgGapPct ?? (row.type === 'GAP_UP' ? 0.5 : -0.5)) / 100
    const open = Math.round(refClose * (1 + gap) * 100) / 100
    const { zones } = buildZones(daily, b15, planDay, open)
    const ladderSetups = setupLadder(open, xOpen, zones, lines, opts, 10)
    const withOdds = (s: NextSetup) => ({ ...s, odds: s.zone.line ? null : oddsFor(hist.odds, s.side, s.zone.strength) })
    // the first zone on each side where the rule would actually take the trade, and the closer ones it skips
    const pick = (list: NextSetup[]) => {
      const i = list.findIndex(s => s.ok)
      return { setup: i >= 0 ? withOdds(list[i]!) : null, skipped: (i >= 0 ? list.slice(0, i) : list).map(s => ({ low: s.zone.low, high: s.zone.high, label: s.zone.label, rr: s.rr })) }
    }
    const strong = zones.filter(z => z.strength >= 2)
    const ladder = [
      ...strong.filter(z => z.mid > open).sort((a, b) => a.mid - b.mid).slice(0, 4).reverse(),
      ...strong.filter(z => z.mid <= open).sort((a, b) => b.mid - a.mid).slice(0, 4),
    ]
    return {
      type: row.type, open, gapPct: Math.round(gap * 10_000) / 100,
      threshold: row.type === 'GAP_UP' ? refClose * (1 + GAP_PCT) : row.type === 'GAP_DOWN' ? refClose * (1 - GAP_PCT) : null,
      stats: row,
      long: pick(ladderSetups.long),
      short: pick(ladderSetups.short),
      ladder,
    }
  })

  const lb = last.bars
  return {
    planDay,
    planningToday: planDay === today,
    lastSession: { day: last.day, open: lb[0]!.o, high: Math.max(...lb.map(b => b.h)), low: Math.min(...lb.map(b => b.l)), close: refClose },
    levels,
    refClose,
    lines: lines.map(l => ({ ...l, atOpen: Math.round(lineAt(l, xOpen) * 100) / 100 })),
    scenarios,
    rule: opts,
    history: { source: hist.source, sessions: hist.summary.sessions, summary: hist.summary },
  }
}

/** Live price and how today opened, for the plan page's alerts. */
export async function quote() {
  const now = nowSec()
  const { daily, bars5, forming, price } = await niftyBars(now)
  const cur = sessions(forming ? [...bars5, forming] : bars5).at(-1)!
  const lv = dailyLevelsFor(daily, cur.day)
  const wd = new Date((now + IST_OFFSET) * 1000).getUTCDay()
  const m = istMinute(now)
  const open = cur.day === istDay(now) && wd >= 1 && wd <= 5 && m >= 9 * 60 + 15 && m < 15 * 60 + 30
  return { day: cur.day, asOf: Math.min(now, cur.bars.at(-1)!.t + 300), price, market: open ? 'OPEN' as const : 'CLOSED' as const, open: lv ? dayInfo(cur.bars, lv) : null }
}

/**
 * Per session between `from` and `to` (IST dates): how it opened and what the scanner's rule did (levels as at
 * 09:15). Completed sessions come from the ~6-month history; the current/last session from the live scan.
 */
export async function marketDays(opts: RuleOpts, from: string, to: string) {
  const now = nowSec()
  const [hist, prep] = await Promise.all([history(opts), preparedHistory(now)])
  const pick = (t: { t: number; side: 'LONG' | 'SHORT'; entry: number; stop: number; target: number; status: string; r: number | null; basis: string }) =>
    ({ t: t.t, side: t.side, entry: t.entry, stop: t.stop, target: t.target, status: t.status, r: t.r, basis: t.basis })
  const sum = (tr: { r: number | null }[]) => ({ taken: tr.length, wins: tr.filter(t => (t.r ?? 0) > 0).length, totalR: Math.round(tr.reduce((a, t) => a + (t.r ?? 0), 0) * 100) / 100 })
  const out = prep.days.filter(d => d.day >= from && d.day <= to).map((d) => {
    const tr = hist.trades.filter(t => t.day === d.day && t.status !== 'SKIPPED').reverse()
    return { day: d.day, open: d.info, live: false, rule: { ...sum(tr), signals: tr.map(pick) } }
  })
  if (to >= (prep.days.at(-1)?.day ?? '')) {
    const ls = await liveScan(opts).catch(() => null)
    if (ls && ls.day >= from && ls.day <= to && !out.some(x => x.day === ls.day)) {
      const tr = ls.today.filter(t => t.status !== 'SKIPPED')
      out.push({ day: ls.day, open: ls.open, live: ls.market === 'OPEN', rule: { ...sum(tr), signals: tr.map(pick) } })
    }
  }
  return { entry: opts.entry, days: out }
}

/**
 * The level map of `day` (default: today while it trades, else the next session, already built before it opens),
 * from the same candles as the live scan. Also lists the recent sessions that can be opened.
 */
export async function levelMapFor(dayParam?: string) {
  const now = nowSec()
  const { daily, bars5, price } = await niftyBars(now)
  const ss = sessions(bars5)
  const lastDay = ss.at(-1)!.day
  const live = sessionDone(lastDay, now) ? nextWeekday(lastDay) : lastDay
  const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : live
  const own = ss.find(s => s.day === day)
  const map = levelMap({ daily, bars5, day, price: own && day !== lastDay ? own.bars.at(-1)!.c : price, done: day !== live || sessionDone(day, now) })
  return { ...map, live, liveIsNext: live !== lastDay, sessions: [live, ...ss.slice(-10).map(s => s.day).reverse()].filter((d, i, a) => a.indexOf(d) === i), nextUpdate: map.phase === 'LIVE' ? next15(now) : null }
}
