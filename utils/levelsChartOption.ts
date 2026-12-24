/**
 * ECharts option for the NIFTY levels chart: candles, support/resistance zones, trendlines, PDH/PDL/PDC, the
 * scanner's signals and (for trade snapshots) entry/exit markers. Shared by the live chart and the PNG snapshots
 * attached to trades, so both look the same.
 */
import { istClock, istDay, istMinute, lineAt, type DailyLevels, type Trade, type Trendline, type XBar, type Zone } from '~/services/compute/levels'

type Colors = ReturnType<typeof chartColors>

export interface ChartMark { t: number; price: number; label: string; kind: 'entry' | 'exit'; up: boolean }

export interface LevelsChartInput {
  /** candles; `e200` = EMA 200 on that timeframe (from the server, warmed up on older candles) */
  bars: (XBar & { e200?: number | null })[]
  zones: Zone[]
  lines: Trendline[]
  levels: DailyLevels | null
  trades: Trade[]
  price: number
  focus: { low: number; high: number }[]
  showPivots: boolean
  formingLast?: boolean
  officialClose?: boolean
  window?: number
  zoom?: { start: number; end: number } | null
  /** entry/exit markers of a logged trade */
  marks?: ChartMark[]
  /** static image: no zoom slider or tooltip, a title line on top */
  snapshot?: { title: string; subtitle?: string }
  /** empty candle slots after the last candle (room to see trendlines and zones ahead, as on Groww) */
  future?: number
  /** minutes per candle, to label the empty slots */
  tfMin?: number
  /** price-scale stretch: 1 = auto fit, >1 squeezes candles (more price range), <1 stretches them */
  yScale?: number
  /** colour zones as support/resistance relative to this price (default: `price`) */
  colorRef?: number
  /** draw the EMA 200 line (needs `e200` on the bars) */
  ema?: boolean
  /** extra horizontal reference lines (OI walls, volume POC) */
  refLines?: { price: number; label: string; color: 'gain' | 'loss' | 'muted' | 'brand'; dashed?: boolean; width?: number }[]
  /** one candle per session: date labels, no session separators, future slots are the next weekdays */
  daily?: boolean
}

const TL_STYLE = { D: { width: 2.4, type: 'solid', tag: 'D' }, '15m': { width: 1.5, type: 'solid', tag: '15m' }, '5m': { width: 1, type: 'dotted', tag: '5m' } } as const

/** EMA 200 colour: purple, apart from green/red zones, the blue price line and amber exits; reads on both themes */
export const EMA_COL = '#a855f7'
const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
export function alpha(hex: string, a: number) {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

export function levelsChartOption(p: LevelsChartInput, c: Colors, fontSans: string): Record<string, any> {
  const bars = p.bars
  const n = bars.length
  // empty slots to the right: session times continue (rolling over to the next 09:15), trendlines keep going
  const step = p.tfMin ?? 5
  const futT: number[] = []
  const futX: number[] = []
  for (let k = 0, t = bars.at(-1)?.t ?? 0, x = bars.at(-1)?.x ?? 0; k < (p.future ?? 0) && n; k++) {
    if (p.daily) {
      do t += 86_400; while ([0, 6].includes(new Date((t + 19_800) * 1000).getUTCDay()))
      x += 375
    } else {
      t += step * 60
      x += step
      if (istMinute(t) >= 15 * 60 + 30) t += (24 * 60 - 375) * 60
    }
    futT.push(t); futX.push(x)
  }
  const total = n + futT.length
  const lo = Math.min(...bars.map(b => b.l))
  const hi = Math.max(...bars.map(b => b.h))
  const pad = (hi - lo) * 0.15 || 20
  // zones where the loaded candles traded, and every zone within 3% of the price: past a fresh low or high the next
  // levels are exactly the ones price has not visited lately. The y axis still fits the candles; far zones clip.
  const ref = p.colorRef ?? p.price
  const inView = (z: Zone) => (z.high >= lo - pad && z.low <= hi + pad) || Math.abs(z.mid - ref) <= ref * 0.03
  // daily candles: price spans thousands of points, so only the stronger zones (the rest crowd into one band)
  const zones = p.zones.filter(z => inView(z) && z.strength >= (p.daily ? 3 : 2))
  // weaker levels (5m swings away from bigger zones, single daily levels such as S2 or a round 500): a dotted line each
  const m5 = p.daily ? [] : p.zones.filter(z => inView(z) && z.strength < 2)
  // setup zones the y axis stretches to include when they are near the visible candles
  const focusLo = Math.min(Infinity, ...p.focus.map(f => f.low))
  const focusHi = Math.max(-Infinity, ...p.focus.map(f => f.high))

  const dateLbl = (t: number) => new Date(t * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
  const labels = p.daily
    ? bars.map(b => dateLbl(b.t)).concat(futT.map(dateLbl))
    : bars.map((b, i) => (i === 0 || istDay(bars[i - 1]!.t) !== istDay(b.t) ? dateLbl(b.t) : istClock(b.t))).concat(futT.map(t => istClock(t)))

  const named: { name: string; v: number }[] = []
  if (p.levels) {
    named.push({ name: 'PDH', v: p.levels.pdh }, { name: 'PDL', v: p.levels.pdl }, { name: 'PDC', v: p.levels.pdc })
    if (p.showPivots) named.push({ name: 'P', v: p.levels.pivot }, { name: 'R1', v: p.levels.r1 }, { name: 'S1', v: p.levels.s1 })
  }

  // the candle that contains each signal (works for 1m/3m/15m as well as 5m)
  const idxAt = (t: number) => {
    for (let i = bars.length - 1; i >= 0; i--) if (bars[i]!.t <= t) return istDay(bars[i]!.t) === istDay(t) ? i : -1
    return -1
  }
  const marks = p.trades.filter(t => idxAt(t.t) >= 0).map((t) => {
    const i = idxAt(t.t)
    const b = bars[i]!
    const long = t.side === 'LONG'
    const col = t.status === 'SKIPPED' ? c.muted : long ? c.gain : c.loss
    return {
      coord: [i, long ? b.l : b.h],
      symbol: 'triangle', symbolSize: 11, symbolRotate: long ? 0 : 180, symbolOffset: [0, long ? 10 : -10],
      itemStyle: { color: col }, label: { show: false },
      tooltip: { formatter: `${istClock(t.t + 300)} ${long ? 'BUY CE' : 'BUY PE'} · ${t.status}<br/>${t.basis}` },
    }
  })

  // a logged trade's entry and exit, on the candle that contains each time
  const tradeMarks = (p.marks ?? []).map((mk) => {
    const i = idxAt(mk.t)
    if (i < 0) return null
    const col = mk.kind === 'exit' ? c.warn : mk.up ? c.gain : c.loss
    return {
      coord: [i, mk.price], symbol: 'pin', symbolSize: 34, itemStyle: { color: col },
      label: { show: true, formatter: mk.kind === 'entry' ? 'IN' : 'OUT', color: '#fff', fontSize: 9, fontWeight: 600 },
    }
  }).filter(Boolean)
  const markLabels = (p.marks ?? []).map(mk => ({
    yAxis: mk.price, lineStyle: { color: mk.kind === 'exit' ? c.warn : mk.up ? c.gain : c.loss, type: 'dotted', width: 1 },
    label: { color: mk.kind === 'exit' ? c.warn : mk.up ? c.gain : c.loss, fontSize: 11, position: 'insideStartTop', formatter: mk.label },
  }))

  // a dashed vertical line where each new session starts
  const dayStarts = p.daily ? [] : bars.map((b, i) => (i > 0 && istDay(bars[i - 1]!.t) !== istDay(b.t) ? i : -1)).filter(i => i > 0)
  const daySep = dayStarts.map(i => ({
    xAxis: i, lineStyle: { color: alpha(c.muted, 0.6), type: 'dashed', width: 1 },
    label: { show: true, position: 'insideEndTop', color: c.muted, fontSize: 10, formatter: new Date(bars[i]!.t * 1000).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) },
  }))

  const first = { start: Math.max(0, 100 - (((p.window ?? 75) + futT.length) / total) * 100), end: 100 }
  const view = p.zoom ? (p.zoom.end >= 99.9 ? { start: Math.max(0, 100 - (p.zoom.end - p.zoom.start)), end: 100 } : p.zoom) : first
  const live = p.formingLast ? n - 1 : -1

  const snap = p.snapshot
  // auto fit to the visible candles (stretched to a nearby setup zone), then the user's stretch around the middle
  // candles in view only: trendlines, the EMA and far zones must not squash the candles
  const i0 = Math.max(0, Math.floor((view.start / 100) * total) - 1)
  const i1 = Math.min(n - 1, Math.ceil((view.end / 100) * total))
  const seen = bars.slice(i0, i1 + 1)
  const yRange = (all: { min: number; max: number }): [number, number] => {
    const v = seen.length ? { min: Math.min(...seen.map(b => b.l)), max: Math.max(...seen.map(b => b.h)) } : all
    const r = (v.max - v.min) || 20
    const a = Math.max(Math.min(v.min, focusLo), v.min - r * 0.6) - r * 0.06
    const b = Math.min(Math.max(v.max, focusHi), v.max + r * 0.6) + r * 0.06
    const k = p.yScale ?? 1
    const mid = (a + b) / 2
    const half = ((b - a) / 2) * k
    return [Math.floor(mid - half), Math.ceil(mid + half)]
  }
  return {
    backgroundColor: snap ? c.surface : 'transparent',
    animation: false,
    textStyle: { fontFamily: fontSans, color: c.muted },
    title: snap ? { text: snap.title, subtext: snap.subtitle ?? '', left: 12, top: 8, textStyle: { color: c.ink, fontSize: 15, fontWeight: 600, fontFamily: fontSans }, subtextStyle: { color: c.muted, fontSize: 11, fontFamily: fontSans } } : undefined,
    grid: snap ? { left: 12, right: 80, top: snap.subtitle ? 58 : 40, bottom: 12, containLabel: true } : { left: 8, right: 72, top: 12, bottom: 56, containLabel: true },
    tooltip: snap ? { show: false } : {
      trigger: 'axis',
      // OHLC read-out pinned top-left (as on Groww), so it never covers the zone hover box at the cursor
      position: [12, 8],
      axisPointer: { type: 'cross', lineStyle: { color: c.muted }, crossStyle: { color: c.muted }, label: { backgroundColor: c.raised, color: c.ink, formatter: (p: any) => (p.axisDimension === 'y' ? Number(p.value).toFixed(2) : String(p.value)) } },
      backgroundColor: c.surface, borderColor: c.line, textStyle: { color: c.ink, fontSize: 12 },
      formatter: (ps: any[]) => {
        const k = ps.find(x => x.seriesType === 'candlestick')
        const b = k ? bars[k.dataIndex] : null
        if (!b) return ''
        const chg = b.c - b.o
        const live = p.formingLast && k.dataIndex === n - 1 ? ' · <b>forming</b>' : ''
        const e = p.ema && typeof b.e200 === 'number' ? `<br/><span style="color:${EMA_COL}">EMA 200 ${b.e200.toFixed(2)}</span> · close ${b.c >= b.e200 ? 'above' : 'below'} by ${Math.abs(b.c - b.e200).toFixed(1)}` : ''
        return `${istDay(b.t)}${p.daily ? '' : ` ${istClock(b.t)}`}${live}<br/>O ${b.o.toFixed(2)} · H ${b.h.toFixed(2)}<br/>L ${b.l.toFixed(2)} · C ${b.c.toFixed(2)}<br/><span style="color:${chg >= 0 ? c.gain : c.loss}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}</span> · range ${(b.h - b.l).toFixed(2)}${e}`
      },
    },
    xAxis: { type: 'category', data: labels, boundaryGap: true, axisLine: { lineStyle: { color: c.line } }, axisTick: { show: false }, axisLabel: { color: c.muted, fontSize: 11 } },
    yAxis: {
      scale: true, position: 'right',
      min: (v: { min: number; max: number }) => yRange(v)[0],
      max: (v: { min: number; max: number }) => yRange(v)[1],
      axisLabel: { color: c.muted, fontSize: 11, formatter: (v: number) => fmt(v) },
      splitLine: { lineStyle: { color: alpha(c.line, 0.5), type: 'dashed' } },
    },
    dataZoom: snap ? [] : [
      // drag = scroll left/right, wheel = zoom, Shift+wheel = scroll
      { type: 'inside', ...view, filterMode: 'filter', zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: 'shift' },
      { type: 'slider', height: 22, bottom: 8, ...view, borderColor: c.line, fillerColor: alpha(c.brand, 0.15), textStyle: { color: c.muted }, dataBackground: { lineStyle: { color: c.muted }, areaStyle: { color: alpha(c.muted, 0.2) } } },
    ],
    series: [
      {
        type: 'candlestick',
        data: bars.map((b, i) => (i === live
          ? { value: [b.o, b.c, b.l, b.h], itemStyle: { color: alpha(c.gain, 0.35), color0: alpha(c.loss, 0.35), borderColor: c.gain, borderColor0: c.loss, borderType: 'dashed' } }
          : [b.o, b.c, b.l, b.h])).concat(futT.map(() => '-' as any)),
        itemStyle: { color: c.gain, color0: c.loss, borderColor: c.gain, borderColor0: c.loss },
        markArea: {
          silent: true,
          data: zones.map((z) => {
            const sup = z.mid <= (p.colorRef ?? p.price)
            const col = sup ? c.gain : c.loss
            return [
              { yAxis: z.low, itemStyle: { color: alpha(col, 0.06 + z.strength * 0.035), borderColor: alpha(col, 0.5), borderWidth: z.strength >= 4 ? 1 : 0 },
                label: { show: z.strength >= (p.daily ? 5 : 3), position: 'insideLeft', color: col, fontSize: 10, formatter: `${sup ? 'S' : 'R'} ${fmt(z.low)}–${fmt(z.high)}` } },
              { yAxis: z.high },
            ]
          }),
        },
        markLine: {
          symbol: 'none', silent: true,
          data: [
            { yAxis: p.price, lineStyle: { color: c.brand, type: 'solid', width: 1 }, label: { color: '#fff', backgroundColor: c.brand, padding: [2, 4], borderRadius: 2, formatter: `${p.officialClose ? 'Close ' : ''}${p.price.toFixed(2)}`, position: 'end' } },
            ...markLabels,
            ...daySep,
            ...(p.refLines ?? []).map(r => ({ yAxis: r.price, lineStyle: { color: alpha(c[r.color], 0.9), type: r.dashed ? 'dashed' : 'solid', width: r.width ?? 1.5 }, label: { color: c[r.color], fontSize: 10, position: 'insideEndTop', formatter: r.label } })),
            ...m5.map(z => ({ yAxis: z.mid, lineStyle: { color: alpha(z.mid <= ref ? c.gain : c.loss, 0.55), type: 'dotted', width: 1 },
              label: { show: z.kinds.some(k => k !== 'SWING_5' && k !== 'SWING'), position: 'insideStartTop', color: alpha(z.mid <= ref ? c.gain : c.loss, 0.8), fontSize: 9, formatter: `${z.label} ${fmt(z.mid)}` } })),
            ...named.map(l => ({ yAxis: l.v, lineStyle: { color: c.muted, type: 'dashed', width: 1 }, label: { color: c.muted, fontSize: 10, position: 'end', formatter: `${l.name} ${fmt(l.v)}` } })),
          ],
        },
        markPoint: { data: [...marks, ...tradeMarks] },
      },
      ...p.lines.map((l) => {
        const st = TL_STYLE[l.tf ?? '15m']
        const col = l.side === 'support' ? c.gain : c.loss
        return {
          type: 'line', name: `${st.tag} ${l.side}`, showSymbol: false, silent: true, connectNulls: false, z: 3,
          lineStyle: { color: col, width: st.width, type: st.type === 'solid' && l.touches < 3 ? 'dashed' : st.type, opacity: l.tf === '5m' ? 0.8 : 1 },
          endLabel: snap ? undefined : { show: true, formatter: `${st.tag} TL`, color: col, fontSize: 9, distance: 4 },
          data: [...bars.map(b => b.x), ...futX].map(x => (x >= l.x1 ? Math.round(lineAt(l, x) * 100) / 100 : null)),
        }
      }),
      ...(p.ema && bars.some(b => typeof b.e200 === 'number')
        ? [{
            type: 'line', name: 'EMA 200', showSymbol: false, silent: true, z: 4,
            lineStyle: { color: EMA_COL, width: 1.6 },
            endLabel: { show: true, formatter: (q: any) => `EMA 200 ${fmt(Number(q.value))}`, color: '#fff', backgroundColor: EMA_COL, padding: [2, 4], borderRadius: 2, fontSize: 10 },
            data: bars.map(b => (typeof b.e200 === 'number' ? b.e200 : null)),
          }]
        : []),
    ],
  }
}
