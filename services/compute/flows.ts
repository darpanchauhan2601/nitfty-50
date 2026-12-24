/**
 * Where option sellers and traders sit (pure): open interest by strike (the option chain) and NIFTY futures volume
 * by price (volume profile). Big put OI below the price = put writers betting it stays above (support they defend);
 * big call OI above = resistance. Volume profile: the prices where most contracts changed hands are where buyers
 * and sellers agreed; price tends to stall there and move fast through thin areas.
 */

export interface StrikeOi { strike: number; ce: LegOi | null; pe: LegOi | null }
export interface LegOi { oi: number; prevOi: number | null; volume: number; ltp: number }

export function oiChain(strikes: StrikeOi[], spot: number) {
  const rows = [...strikes].sort((a, b) => a.strike - b.strike)
  const ceOi = rows.reduce((a, r) => a + (r.ce?.oi ?? 0), 0)
  const peOi = rows.reduce((a, r) => a + (r.pe?.oi ?? 0), 0)
  const chg = (l: LegOi | null) => (l && l.prevOi !== null ? l.oi - l.prevOi : null)
  // max pain: the expiry price at which option buyers' total payoff is smallest (writers keep the most)
  let maxPain: number | null = null
  let best = Infinity
  for (const k of rows) {
    const pay = rows.reduce((a, r) => a + (r.ce?.oi ?? 0) * Math.max(0, k.strike - r.strike) + (r.pe?.oi ?? 0) * Math.max(0, r.strike - k.strike), 0)
    if (pay < best) { best = pay; maxPain = k.strike }
  }
  const top = (side: 'ce' | 'pe', above: boolean) => rows
    .filter(r => r[side] && (above ? r.strike >= spot : r.strike <= spot))
    .sort((a, b) => b[side]!.oi - a[side]!.oi)
    .slice(0, 3)
    .map(r => ({ strike: r.strike, oi: r[side]!.oi, change: chg(r[side]) }))
  const maxLeg = Math.max(1, ...rows.flatMap(r => [r.ce?.oi ?? 0, r.pe?.oi ?? 0]))
  return {
    rows: rows.map(r => ({ ...r, ceChange: chg(r.ce), peChange: chg(r.pe) })),
    maxLeg,
    pcr: ceOi ? Math.round((peOi / ceOi) * 100) / 100 : null,
    totals: { ce: ceOi, pe: peOi, ceChange: rows.reduce((a, r) => a + (chg(r.ce) ?? 0), 0), peChange: rows.reduce((a, r) => a + (chg(r.pe) ?? 0), 0) },
    maxPain,
    /** call writers above the price (resistance), put writers below (support) */
    walls: { resistance: top('ce', true), support: top('pe', false) },
  }
}
export type OiChain = ReturnType<typeof oiChain>

/**
 * Volume by price from 1-minute candles: each candle's volume spread evenly over its high-low range, in `step`-point
 * bins, shifted by `basis` (futures minus spot) so the levels line up with the NIFTY spot chart.
 */
export function volumeProfile(bars: { h: number; l: number; v: number }[], step = 5, basis = 0) {
  const bins = new Map<number, number>()
  for (const b of bars) {
    if (!b.v) continue
    const lo = Math.floor((b.l - basis) / step)
    const hi = Math.floor((b.h - basis) / step)
    const per = b.v / (hi - lo + 1)
    for (let k = lo; k <= hi; k++) bins.set(k, (bins.get(k) ?? 0) + per)
  }
  const list = [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ price: k * step, volume: Math.round(v) }))
  const total = list.reduce((a, x) => a + x.volume, 0)
  if (!list.length) return { bins: [], poc: null, valueArea: null, nodes: [], total: 0 }
  const pocI = list.reduce((bi, x, i) => (x.volume > list[bi]!.volume ? i : bi), 0)
  // value area: grow out from the POC until 70% of the volume is inside
  let a = pocI
  let b = pocI
  let inside = list[pocI]!.volume
  while (inside < total * 0.7 && (a > 0 || b < list.length - 1)) {
    const up = b < list.length - 1 ? list[b + 1]!.volume : -1
    const dn = a > 0 ? list[a - 1]!.volume : -1
    if (up >= dn) inside += list[++b]!.volume
    else inside += list[--a]!.volume
  }
  // high-volume nodes: bins that are the most traded within ±4 bins and above 1.3× the average
  const avg = total / list.length
  const nodes = list.filter((x, i) => x.volume >= avg * 1.3 && list.slice(Math.max(0, i - 4), i + 5).every(y => y.volume <= x.volume))
    .sort((p, q) => q.volume - p.volume).slice(0, 6).map(x => ({ price: x.price + step / 2, volume: x.volume, share: Math.round((x.volume / total) * 1000) / 10 }))
  return { bins: list, poc: list[pocI]!.price + step / 2, valueArea: { low: list[a]!.price, high: list[b]!.price + step }, nodes, total }
}
export type VolumeProfile = ReturnType<typeof volumeProfile>
