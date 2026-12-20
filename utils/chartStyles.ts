/**
 * Chart styles: how marks are drawn (curves, fills, bar shape, grid), independent of colour.
 * Each one is based on a style from the ui-ux-pro-max styles database (src/ui-ux-pro-max/data/styles.csv, row noted),
 * with chart rules from charts.csv (trend: line + ≤20% area fill; bars anchored to the baseline; ≥8px markers).
 * Every theme picks a default style (utils/themes.ts → chartStyle); Settings → Preferences can override it.
 * applyChartStyle() is applied by components/ui/Chart.vue to every chart, so pages keep writing plain ECharts options.
 */
export type ChartStyleId = 'ledger' | 'swiss' | 'hud' | 'soft' | 'paper' | 'flat' | 'dense'
export interface ChartStyle {
  id: ChartStyleId; name: string; source: string; hint: string
  smooth: number | false     // line curvature (0..1) or straight
  lineWidth: number
  glow: boolean              // neon shadow on lines (HUD)
  area: 'gradient' | 'flat' | 'none'  // what happens to series that already have an area fill
  areaOpacity: number        // 0..1 at the top of the fill
  markers: 'none' | 'hollow' // show hollow point markers on line series
  barRadius: number          // rounding on the value end only (the baseline end stays square)
  barOutline: boolean        // light fill + solid border (paper / ink look)
  barScale: number           // multiplies barMaxWidth / barWidth
  grid: 'dashed' | 'solid' | 'dotted' | 'none'
  gridAlpha: number          // 0..1 opacity of grid lines
  vGrid: boolean             // vertical grid lines too
  axisLine: boolean
  fontSize: number
  tooltipRadius: number
  pieRadius: number; piePad: number
  animationMs: number
}

const base = { glow: false, markers: 'none', barOutline: false, barScale: 1, vGrid: false, axisLine: true, fontSize: 11, tooltipRadius: 8, pieRadius: 4, piePad: 2, animationMs: 600 } as const

export const CHART_STYLES: ChartStyle[] = [
  { ...base, id: 'ledger', name: 'Ledger', source: 'Financial Dashboard (#36)', hint: 'Soft gradient under lines, rounded bar ends, dashed grid',
    smooth: 0.2, lineWidth: 2, area: 'gradient', areaOpacity: 0.33, barRadius: 3, grid: 'dashed', gridAlpha: 1 },
  { ...base, id: 'swiss', name: 'Swiss minimal', source: 'Minimalism & Swiss Style (#1)', hint: 'Straight thin lines, no fills, square bars, hairline grid',
    smooth: false, lineWidth: 1.5, area: 'none', areaOpacity: 0, barRadius: 0, grid: 'solid', gridAlpha: 0.55, axisLine: false, tooltipRadius: 2, pieRadius: 0, piePad: 1 },
  { ...base, id: 'hud', name: 'HUD / terminal', source: 'HUD / Sci-Fi FUI (#51) · Cyberpunk UI (#41)', hint: 'Glowing straight lines, square bars, dotted crosshair grid',
    smooth: false, lineWidth: 1.5, glow: true, area: 'flat', areaOpacity: 0.12, barRadius: 0, barScale: 0.8, grid: 'dotted', gridAlpha: 0.9, vGrid: true, tooltipRadius: 0, pieRadius: 0, piePad: 3, animationMs: 300 },
  { ...base, id: 'soft', name: 'Soft UI', source: 'Soft UI Evolution (#19)', hint: 'Smooth curves, deep gradient, pill-shaped bars, faint grid',
    smooth: 0.45, lineWidth: 2.5, area: 'gradient', areaOpacity: 0.45, barRadius: 8, grid: 'solid', gridAlpha: 0.35, axisLine: false, tooltipRadius: 12, pieRadius: 8, piePad: 3, animationMs: 900 },
  { ...base, id: 'paper', name: 'Ink on paper', source: 'E-Ink / Paper (#56)', hint: 'Straight ink lines with point markers, outlined bars',
    smooth: false, lineWidth: 2, area: 'none', areaOpacity: 0, markers: 'hollow', barRadius: 1, barOutline: true, grid: 'solid', gridAlpha: 0.7, tooltipRadius: 4, pieRadius: 1, piePad: 2, animationMs: 0 },
  { ...base, id: 'flat', name: 'Flat', source: 'Flat Design (#12)', hint: 'Bold straight lines, solid light fill, square bars',
    smooth: false, lineWidth: 2.5, area: 'flat', areaOpacity: 0.18, barRadius: 0, barScale: 1.15, grid: 'dashed', gridAlpha: 0.6, axisLine: false, tooltipRadius: 4, pieRadius: 0, piePad: 2 },
  { ...base, id: 'dense', name: 'Data-dense', source: 'Data-Dense Dashboard (#28)', hint: 'Thin lines, slim bars, dotted grid, small labels',
    smooth: false, lineWidth: 1.25, area: 'none', areaOpacity: 0, barRadius: 1, barScale: 0.7, grid: 'dotted', gridAlpha: 0.8, fontSize: 10, tooltipRadius: 4, pieRadius: 2, piePad: 1, animationMs: 300 },
]
export const DEFAULT_CHART_STYLE: ChartStyleId = 'ledger'
export const chartStyleById = (id: string | null | undefined): ChartStyle => CHART_STYLES.find(s => s.id === id) ?? CHART_STYLES[0]!
export const isChartStyleId = (id: unknown): id is ChartStyleId => typeof id === 'string' && CHART_STYLES.some(s => s.id === id)

/** "#22c55e" + 0.3 → "#22c55e4d". Non-hex colours are returned unchanged. */
export function withAlpha(c: unknown, a: number): unknown {
  if (typeof c !== 'string' || !/^#[0-9a-f]{6}$/i.test(c)) return c
  return c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')
}
const valueOf = (d: any): number => {
  const v = d && typeof d === 'object' && !Array.isArray(d) ? d.value : d
  return typeof v === 'number' ? v : Array.isArray(v) ? Number(v[v.length - 1]) : Number(v)
}
const firstAxis = (a: any) => (Array.isArray(a) ? a[0] : a)

/** Line colour of a series (for its fill / glow). */
const seriesColor = (s: any, fallback: string) => s.lineStyle?.color ?? s.itemStyle?.color ?? s.color ?? fallback

/**
 * Restyles an ECharts option. Pure: returns a new object. Reference lines (silent or dashed) and heatmaps are left alone,
 * and colours are never changed, so profit stays green and loss stays red.
 */
export function applyChartStyle(option: Record<string, any>, st: ChartStyle, colors: { line: string; brand: string; muted: string }): Record<string, any> {
  const horizontal = firstAxis(option.yAxis)?.type === 'category'
  const grid = (axis: 'x' | 'y') => {
    const show = st.grid !== 'none' && (axis === 'y' ? !horizontal || st.vGrid : horizontal || st.vGrid)
    return { show, lineStyle: { color: withAlpha(colors.line, st.gridAlpha), type: st.grid === 'none' ? 'solid' : st.grid } }
  }
  const styleAxis = (a: any, axis: 'x' | 'y') => {
    if (a === undefined) return a
    const one = (x: any) => ({
      ...x,
      // A chart that hides its grid on purpose (splitLine.show === false) keeps it hidden.
      splitLine: x?.splitLine?.show === false ? x.splitLine : grid(axis),
      axisLine: x?.axisLine?.show === false ? x.axisLine : { ...(x?.axisLine ?? {}), show: st.axisLine && (axis === 'x' ? !horizontal : horizontal) },
      axisLabel: { ...(x?.axisLabel ?? {}), fontSize: st.fontSize },
    })
    return Array.isArray(a) ? a.map(one) : one(a)
  }
  const scale = (n: unknown) => (typeof n === 'number' ? Math.max(4, Math.round(n * st.barScale)) : n)
  const radius = (v: number) => {
    const r = st.barRadius
    if (!r) return 0
    if (horizontal) return v >= 0 ? [0, r, r, 0] : [r, 0, 0, r]
    return v >= 0 ? [r, r, 0, 0] : [0, 0, r, r]
  }
  const barItem = (it: any, v: number, fallback: string) => {
    const color = it?.color ?? fallback
    return st.barOutline
      ? { ...it, color: withAlpha(color, 0.22), borderColor: color, borderWidth: 1.5, borderRadius: radius(v) }
      : { ...it, borderRadius: radius(v) }
  }

  const series = (Array.isArray(option.series) ? option.series : option.series ? [option.series] : []).map((s: any) => {
    if (!s || typeof s !== 'object') return s
    if (s.type === 'line') {
      const reference = s.silent || s.lineStyle?.type === 'dashed' || s.lineStyle?.type === 'dotted'
      if (reference) return s
      const color = seriesColor(s, colors.brand)
      const out: any = { ...s, smooth: st.smooth === false ? false : st.smooth, lineStyle: { ...(s.lineStyle ?? {}), width: st.lineWidth } }
      if (st.glow) Object.assign(out.lineStyle, { shadowColor: withAlpha(color, 0.8), shadowBlur: 10 })
      if (s.areaStyle) {
        if (st.area === 'none') delete out.areaStyle
        else if (st.area === 'flat') out.areaStyle = { color: withAlpha(color, st.areaOpacity) }
        else out.areaStyle = { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: withAlpha(color, st.areaOpacity) }, { offset: 1, color: withAlpha(color, 0) }] } }
      }
      if (st.markers === 'hollow' && Array.isArray(s.data) && s.data.length <= 60) Object.assign(out, { showSymbol: true, symbol: 'emptyCircle', symbolSize: 8 })
      return out
    }
    if (s.type === 'bar') {
      const fallback = s.itemStyle?.color ?? colors.brand
      return {
        ...s,
        barMaxWidth: scale(s.barMaxWidth), barWidth: scale(s.barWidth),
        itemStyle: barItem(s.itemStyle ?? {}, 1, fallback),
        data: Array.isArray(s.data) ? s.data.map((d: any) => {
          const v = valueOf(d)
          if (d && typeof d === 'object' && !Array.isArray(d)) return { ...d, itemStyle: barItem(d.itemStyle ?? {}, v, d.itemStyle?.color ?? fallback) }
          return st.barRadius || st.barOutline ? { value: d, itemStyle: barItem({}, v, fallback) } : d
        }) : s.data,
      }
    }
    if (s.type === 'pie') return { ...s, padAngle: st.piePad, itemStyle: { ...(s.itemStyle ?? {}), borderRadius: st.pieRadius } }
    return s
  })

  return {
    ...option,
    series,
    xAxis: styleAxis(option.xAxis, 'x'),
    yAxis: styleAxis(option.yAxis, 'y'),
    animationDuration: st.animationMs,
    animation: st.animationMs > 0,
    animationEasing: st.id === 'soft' ? 'cubicOut' : 'linear',
  }
}
