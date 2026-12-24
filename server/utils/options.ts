import { gunzipSync } from 'node:zlib'
import type { Bar } from '../../services/compute/levels'
import { cached, optionCandles1m } from './market'

/**
 * NIFTY option contracts from Upstox's public instrument list (no login, ~2 MB gzipped, refreshed twice a day):
 * expiry dates as NSE actually lists them (holiday shifts included), lot size and the key for candle requests.
 * Expired contracts drop out of the list, so auto-fill works for trades logged before expiry.
 */
export interface OptionContract { key: string; symbol: string; expiry: string; strike: number; type: 'CE' | 'PE'; lotSize: number }

const IST = 19_800_000
const ymdIst = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10)

/** NIFTY F&O rows of the instrument list (options and futures). */
function niftyFo(): Promise<any[]> {
  return cached('upstox:nifty-fo', 12 * 3600, async () => {
    const r = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', { signal: AbortSignal.timeout(30_000) })
    if (!r.ok) throw createError({ statusCode: 502, statusMessage: `Upstox instruments HTTP ${r.status}` })
    const all: any[] = JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8'))
    return all.filter(x => x.segment === 'NSE_FO' && x.name === 'NIFTY')
  })
}

export function niftyContracts(): Promise<OptionContract[]> {
  return cached('upstox:nifty-options', 12 * 3600, async () => (await niftyFo())
    .filter(x => x.instrument_type === 'CE' || x.instrument_type === 'PE')
    .map(x => ({ key: String(x.instrument_key), symbol: String(x.trading_symbol), expiry: ymdIst(Number(x.expiry)), strike: Number(x.strike_price), type: x.instrument_type, lotSize: Number(x.lot_size) })))
}

/** NIFTY futures, nearest expiry first. */
export async function niftyFutures(): Promise<{ key: string; symbol: string; expiry: string }[]> {
  return (await niftyFo())
    .filter(x => x.instrument_type === 'FUT')
    .map(x => ({ key: String(x.instrument_key), symbol: String(x.trading_symbol), expiry: ymdIst(Number(x.expiry)) }))
    .sort((a, b) => a.expiry.localeCompare(b.expiry))
}

/** Listed expiries on or after `day`, nearest first. */
export async function expiriesFrom(day: string): Promise<string[]> {
  return [...new Set((await niftyContracts()).map(c => c.expiry))].filter(e => e >= day).sort()
}

export async function findContract(expiry: string, strike: number, type: 'CE' | 'PE'): Promise<OptionContract | null> {
  return (await niftyContracts()).find(c => c.expiry === expiry && c.strike === strike && c.type === type) ?? null
}

/** One session's 1-minute candles for a contract (today: live, refreshed every ~15 s). */
export function optionDay1m(c: OptionContract, day: string, today: string): Promise<Bar[]> {
  return optionCandles1m(c.key, day, day === today)
}
