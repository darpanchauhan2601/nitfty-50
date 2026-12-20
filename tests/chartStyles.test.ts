import { describe, expect, it } from 'vitest'
import { applyChartStyle, chartStyleById, CHART_STYLES, withAlpha } from '../utils/chartStyles'
import { THEMES } from '../utils/themes'

const C = { line: '#334155', brand: '#60a5fa', muted: '#94a3b8' }
const opt = () => ({
  xAxis: { type: 'category', data: ['a', 'b'] }, yAxis: { type: 'value' },
  series: [
    { type: 'bar', barMaxWidth: 20, data: [{ value: 5, itemStyle: { color: '#22c55e' } }, { value: -3, itemStyle: { color: '#f26464' } }] },
    { type: 'line', data: [1, 2], lineStyle: { color: '#60a5fa' }, areaStyle: { color: '#60a5fa' } },
    { type: 'line', silent: true, data: [0, 0], lineStyle: { type: 'dashed', width: 1 } },
  ],
})

describe('chart styles', () => {
  it('every theme maps to a real chart style', () => {
    for (const t of THEMES) expect(CHART_STYLES.some(s => s.id === t.chartStyle), t.id).toBe(true)
  })
  it('rounds only the value end of bars (baseline stays square)', () => {
    const o = applyChartStyle(opt(), chartStyleById('soft'), C)
    expect(o.series[0].data[0].itemStyle.borderRadius).toEqual([8, 8, 0, 0])
    expect(o.series[0].data[1].itemStyle.borderRadius).toEqual([0, 0, 8, 8])
    const h = applyChartStyle({ ...opt(), xAxis: { type: 'value' }, yAxis: { type: 'category' } }, chartStyleById('soft'), C)
    expect(h.series[0].data[0].itemStyle.borderRadius).toEqual([0, 8, 8, 0])
  })
  it('never changes profit/loss colours', () => {
    for (const s of CHART_STYLES) {
      const o = applyChartStyle(opt(), s, C)
      const it0 = o.series[0].data[0].itemStyle, it1 = o.series[0].data[1].itemStyle
      expect(s.barOutline ? it0.borderColor : it0.color).toBe('#22c55e')
      expect(s.barOutline ? it1.borderColor : it1.color).toBe('#f26464')
    }
  })
  it('styles lines: curve, width, fill, glow; leaves reference lines alone', () => {
    const swiss = applyChartStyle(opt(), chartStyleById('swiss'), C)
    expect(swiss.series[1].smooth).toBe(false)
    expect(swiss.series[1].areaStyle).toBeUndefined()
    const soft = applyChartStyle(opt(), chartStyleById('soft'), C)
    expect(soft.series[1].smooth).toBe(0.45)
    expect(soft.series[1].areaStyle.color.colorStops[0].color).toBe('#60a5fa73')
    const hud = applyChartStyle(opt(), chartStyleById('hud'), C)
    expect(hud.series[1].lineStyle.shadowBlur).toBe(10)
    expect(hud.series[2]).toEqual(opt().series[2])
  })
  it('grid follows the style, but a chart that hid its grid keeps it hidden', () => {
    const d = applyChartStyle(opt(), chartStyleById('dense'), C)
    expect(d.yAxis.splitLine.lineStyle.type).toBe('dotted')
    const hidden = applyChartStyle({ ...opt(), yAxis: { type: 'value', splitLine: { show: false } } }, chartStyleById('hud'), C)
    expect(hidden.yAxis.splitLine.show).toBe(false)
    expect(d.series[0].barMaxWidth).toBe(14)
  })
  it('does not mutate the input', () => {
    const o = opt(); const snap = JSON.stringify(o)
    applyChartStyle(o, chartStyleById('paper'), C)
    expect(JSON.stringify(o)).toBe(snap)
  })
  it('withAlpha', () => {
    expect(withAlpha('#22c55e', 0.3)).toBe('#22c55e4d')
    expect(withAlpha('rgb(1,2,3)', 0.3)).toBe('rgb(1,2,3)')
  })
})
