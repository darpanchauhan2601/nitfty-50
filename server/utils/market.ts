import type { Bar } from '../../services/compute/levels'
import { IST_OFFSET } from '../../services/compute/levels'

/** Yahoo Finance's free chart and search endpoints (unofficial, can lag), cached in memory. */
const UA = 'Mozilla/5.0 (compatible; ledger-trading-journal/1.0)'
const HOSTS = ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com']

const cache = new Map<string, { at: number; value: unknown; pending?: Promise<unknown> }>()

export async function cached<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttlSec * 1000) return hit.value as T
  if (hit?.pending) return hit.pending as Promise<T>
  const pending = load()
  cache.set(key, { at: hit?.at ?? 0, value: hit?.value, pending })
  try {
    const value = await pending
    cache.set(key, { at: Date.now(), value })
    return value
  } catch (e) {
    // keep serving the last good copy if Yahoo hiccups
    if (hit?.value !== undefined) { cache.set(key, { at: hit.at, value: hit.value }); return hit.value as T }
    cache.delete(key)
    throw e
  }
}

async function yahoo(path: string): Promise<any> {
  let last: unknown
  for (const host of HOSTS) {
    try {
      const r = await fetch(host + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12_000) })
      if (r.status === 429 || r.status >= 500) { last = new Error(`HTTP ${r.status}`); continue }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return await r.json()
    } catch (e) { last = e }
  }
  throw createError({ statusCode: 502, statusMessage: `Could not reach Yahoo Finance (${(last as Error)?.message ?? 'unknown error'})` })
}

export interface Chart { bars: Bar[]; price: number | null }

type Interval = '5m' | '1d'
type Range = '60d' | '1y' | '2y' | '5d' | '10y'

export function chart(symbol: '^NSEI' | '^INDIAVIX' | '^GSPC', interval: Interval, range: Range, ttlSec: number): Promise<Chart> {
  return cached(`chart:${symbol}:${interval}:${range}`, ttlSec, async () => {
    const j = await yahoo(`/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`)
    const res = j?.chart?.result?.[0]
    if (!res?.timestamp) throw createError({ statusCode: 502, statusMessage: 'Yahoo Finance returned no bars' })
    const q = res.indicators.quote[0]
    const bars: Bar[] = []
    res.timestamp.forEach((t: number, i: number) => {
      const [o, h, l, c] = [q.open[i], q.high[i], q.low[i], q.close[i]]
      if ([o, h, l, c].some(v => typeof v !== 'number' || !Number.isFinite(v))) return
      // the live tick (e.g. 15:29:41) is not a 5-minute bar
      if (interval === '5m' && (t + IST_OFFSET) % 300 !== 0) return
      bars.push({ t, o: r2(o), h: r2(h), l: r2(l), c: r2(c) })
    })
    return { bars, price: typeof res.meta?.regularMarketPrice === 'number' ? res.meta.regularMarketPrice : null }
  })
}

const r2 = (v: number) => Math.round(v * 100) / 100

export interface NewsItem { id: string; title: string; publisher: string; link: string; time: number; tags: string[] }

const TAGS: [string, RegExp][] = [
  ['RBI / rates', /\b(rbi|repo rate|rate cut|rate hike|monetary policy|mpc)\b/i],
  ['Inflation / GDP', /\b(inflation|cpi|wpi|gdp|iip|pmi|fiscal deficit)\b/i],
  ['FII / DII flows', /\b(fii|fpi|dii|foreign investors?|fund flows?|outflows?|inflows?)\b/i],
  ['Global', /\b(fed|federal reserve|wall street|dow|nasdaq|s&p|us markets?|china|tariff|crude|oil|dollar|treasury|geopolitic\w*|war)\b/i],
  ['Earnings', /\b(results?|earnings|quarterly|q[1-4] (?:results|profit|earnings)|net profit|revenue)\b/i],
  ['Policy / SEBI', /\b(sebi|budget|government|policy|regulat\w*|tax)\b/i],
  ['Rupee', /\b(rupee|inr|forex)\b/i],
  ['Volatility', /\b(vix|volatil\w*|sell-?off|crash|plunge|rally|surge)\b/i],
]

export function news(): Promise<NewsItem[]> {
  return cached('news', 300, async () => {
    const queries = ['nifty', 'sensex', 'indian stock market']
    const results = await Promise.allSettled(queries.map(q => yahoo(`/v1/finance/search?q=${encodeURIComponent(q)}&newsCount=15&quotesCount=0`)))
    const seen = new Set<string>()
    const items: NewsItem[] = []
    for (const r of results) {
      if (r.status !== 'fulfilled') continue
      for (const n of r.value?.news ?? []) {
        const link = String(n.link ?? '')
        const title = String(n.title ?? '').trim()
        if (!title || !/^https?:\/\//i.test(link)) continue
        const key = String(n.uuid ?? link)
        if (seen.has(key) || seen.has(title.toLowerCase())) continue
        seen.add(key); seen.add(title.toLowerCase())
        items.push({ id: key, title, publisher: String(n.publisher ?? ''), link, time: Number(n.providerPublishTime) || 0, tags: TAGS.filter(([, re]) => re.test(title)).map(([t]) => t) })
      }
    }
    if (!items.length && results.every(r => r.status === 'rejected')) throw (results[0] as PromiseRejectedResult).reason
    return items.sort((a, b) => b.time - a.time).slice(0, 30)
  })
}

/**
 * NIFTY 50 5-minute candles from Upstox's public historical API (no login), one calendar month per request.
 * Past months never change, so they are cached for a day. Only 09:15–15:25 candles are kept: the 15:30 and
 * 15:35 prints are post-close.
 */
const UPSTOX_KEY = encodeURIComponent('NSE_INDEX|Nifty 50')

/** Upstox candles for one request path; intraday units keep only 09:15–15:29 (the 15:30+ prints are post-close). */
async function upstoxCandles(path: string, ttlSec: number, intraday: boolean): Promise<Bar[]> {
  return cached(`upstox:${path}`, ttlSec, async () => {
    const r = await fetch(`https://api.upstox.com/v3/historical-candle/${path}`, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw createError({ statusCode: 502, statusMessage: `Upstox HTTP ${r.status}` })
    const j: any = await r.json()
    const bars: Bar[] = []
    for (const c of j?.data?.candles ?? []) {
      const t = Math.floor(Date.parse(c[0]) / 1000)
      const [o, h, l, cl] = [c[1], c[2], c[3], c[4]]
      if (!Number.isFinite(t) || [o, h, l, cl].some(v => typeof v !== 'number' || !Number.isFinite(v))) continue
      if (intraday) {
        const m = Math.floor(((t + IST_OFFSET) % 86_400) / 60)
        if (m < 9 * 60 + 15 || m >= 15 * 60 + 30) continue
      }
      bars.push({ t, o, h, l, c: cl })
    }
    return bars.sort((a, b) => a.t - b.t)
  })
}

/** A candle with traded volume and open interest (F&O contracts; 0 for indices). */
export interface FlowBar extends Bar { v: number; oi: number }

/** Upstox candles keeping volume and open interest (futures/options), for one request path. */
export function upstoxFlow(path: string, ttlSec: number): Promise<FlowBar[]> {
  return cached(`upstoxflow:${path}`, ttlSec, async () => {
    const r = await fetch(`https://api.upstox.com/v3/historical-candle/${path}`, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw createError({ statusCode: 502, statusMessage: `Upstox HTTP ${r.status}` })
    const j: any = await r.json()
    const out: FlowBar[] = []
    for (const c of j?.data?.candles ?? []) {
      const t = Math.floor(Date.parse(c[0]) / 1000)
      if (!Number.isFinite(t) || typeof c[4] !== 'number') continue
      out.push({ t, o: c[1], h: c[2], l: c[3], c: c[4], v: Number(c[5]) || 0, oi: Number(c[6]) || 0 })
    }
    return out.sort((a, b) => a.t - b.t)
  })
}

const upstoxWindow = (from: string, to: string, ttlSec: number) => upstoxCandles(`${UPSTOX_KEY}/minutes/5/${to}/${from}`, ttlSec, true)

/** Today's NIFTY 1-minute candles (Upstox intraday, NSE feed, no login). Empty before 09:15 and on holidays. */
export const niftyToday1m = () => upstoxCandles(`intraday/${UPSTOX_KEY}/minutes/1`, 15, true)

/** A NIFTY option's 1-minute candles for one session: live intraday for today, fixed history otherwise. */
export const optionCandles1m = (key: string, day: string, live: boolean) => {
  const k = encodeURIComponent(key)
  return live ? upstoxCandles(`intraday/${k}/minutes/1`, 15, true) : upstoxCandles(`${k}/minutes/1/${day}/${day}`, 86_400, true)
}

/** One past session's 1-minute candles (fixed once the day is over). */
export const niftyDay1m = (day: string) => upstoxCandles(`${UPSTOX_KEY}/minutes/1/${day}/${day}`, 86_400, true)

/**
 * Daily candles of an NSE index (e.g. 'NSE_INDEX|Nifty 50', 'NSE_INDEX|India VIX') for `years` calendar years up
 * to `untilDay`, one request per year (Upstox limits the span). Past years are cached for a day.
 */
export async function upstoxDailyYears(instrument: string, untilDay: string, years: number): Promise<Bar[]> {
  const k = encodeURIComponent(instrument)
  const y1 = Number(untilDay.slice(0, 4))
  const parts = await Promise.all(Array.from({ length: years + 1 }, (_, i) => y1 - years + i).map(y =>
    upstoxCandles(`${k}/days/1/${y === y1 ? untilDay : `${y}-12-31`}/${y}-01-01`, y === y1 ? 1800 : 86_400, false)))
  const seen = new Set<number>()
  return parts.flat().filter(b => !seen.has(b.t) && seen.add(b.t)).sort((a, b) => a.t - b.t)
}

/** NIFTY daily candles for about `years` years up to `untilDay` (inclusive). Includes special sessions (Budget, Muhurat). */
export function niftyDaily(untilDay: string, years = 1): Promise<Bar[]> {
  const from = new Date(`${untilDay}T00:00:00Z`)
  from.setUTCFullYear(from.getUTCFullYear() - years)
  return upstoxCandles(`${UPSTOX_KEY}/days/1/${untilDay}/${ymd(from)}`, 1800, false)
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

/** About `months` months of completed sessions up to `untilDay` (IST, exclusive), oldest first. */
export async function niftyHistory5m(untilDay: string, months = 6): Promise<Bar[]> {
  const end = new Date(`${untilDay}T00:00:00Z`)
  end.setUTCDate(end.getUTCDate() - 1)
  const start = new Date(end)
  start.setUTCMonth(start.getUTCMonth() - months)
  start.setUTCDate(start.getUTCDate() - 21) // warm-up sessions for the first day's levels
  const windows: [string, string][] = []
  for (let a = new Date(start); a <= end;) {
    const b = new Date(a)
    b.setUTCDate(b.getUTCDate() + 29)
    if (b > end) b.setTime(end.getTime())
    windows.push([ymd(a), ymd(b)])
    a = new Date(b)
    a.setUTCDate(a.getUTCDate() + 1)
  }
  // long look-backs (the trend record) skip a month Upstox refuses instead of failing the whole history
  const parts = await Promise.all(windows.map(([f, t]) => (months > 6 ? upstoxWindow(f, t, 86_400).catch(() => [] as Bar[]) : upstoxWindow(f, t, 86_400))))
  const seen = new Set<number>()
  return parts.flat().filter(b => (seen.has(b.t) ? false : (seen.add(b.t), true))).sort((a, b) => a.t - b.t)
}
