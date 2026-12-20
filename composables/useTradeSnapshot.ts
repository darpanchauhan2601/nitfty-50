/**
 * Chart snapshots for trades: the NIFTY levels chart drawn off-screen and returned as a PNG data URL, so Add
 * Trade can attach "Chart at entry" / "Chart at exit" by itself. Same drawing code as the live scanner chart.
 */
import { init, use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { CandlestickChart, LineChart } from 'echarts/charts'
import { GridComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, TitleComponent } from 'echarts/components'
import { levelsChartOption, type LevelsChartInput } from '~/utils/levelsChartOption'
import { fontStacks } from '~/utils/fonts'

use([CanvasRenderer, CandlestickChart, LineChart, GridComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, TitleComponent])

const W = 1280
const H = 680

export function useTradeSnapshot() {
  const ui = useUiStore()
  /** PNG data URL (≈150–300 KB), or null if the chart could not be drawn. */
  function render(input: LevelsChartInput): string | null {
    if (!input.bars.length || typeof document === 'undefined') return null
    const el = document.createElement('div')
    el.style.cssText = `position:fixed;left:-20000px;top:0;width:${W}px;height:${H}px`
    document.body.appendChild(el)
    const chart = init(el, null, { renderer: 'canvas', width: W, height: H })
    try {
      const c = chartColors(ui.theme)
      chart.setOption(levelsChartOption(input, c, fontStacks(ui.font).sans))
      return chart.getDataURL({ type: 'png', pixelRatio: 1.25, backgroundColor: c.surface })
    } catch {
      return null
    } finally {
      chart.dispose()
      el.remove()
    }
  }
  return { render }
}
