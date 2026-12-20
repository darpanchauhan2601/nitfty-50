/** Chart-snapshot input (entry or exit image) for a trade from the trade-assist data. */
import type { TradeAssist } from '~/server/utils/assist'
import { OPEN_LABEL } from '~/services/compute/levels'
import type { ChartMark, LevelsChartInput } from '~/utils/levelsChartOption'

const hm = (u: number) => new Date(u * 1000).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })
const prem = (v: number | null | undefined) => (v === null || v === undefined ? '' : ` ₹${v.toFixed(2)}`)

export function tradeSnapshotInput(a: TradeAssist, exit: boolean, t: { direction: 'BUY' | 'SELL'; name: string; grade?: string | null }): LevelsChartInput {
  const z = a.level
  const en = a.chart.marks.entry
  const marks: ChartMark[] = [{ t: en.t, price: en.spot, label: `IN ${hm(en.t)}${prem(a.option?.atEntry)} · NIFTY ${en.spot.toFixed(0)}`, kind: 'entry', up: a.side === 'LONG' }]
  const ex = a.chart.marks.exit
  if (exit && ex) marks.push({ t: ex.t, price: ex.spot, label: `OUT ${hm(ex.t)}${prem(a.option?.atExit)} · NIFTY ${ex.spot.toFixed(0)}`, kind: 'exit', up: a.side === 'LONG' })
  return {
    bars: (exit ? a.chart.exitBars : a.chart.entryBars) ?? [],
    zones: a.chart.zones, lines: a.chart.lines, levels: a.levels, trades: [],
    price: exit && a.spot.atExit !== null ? a.spot.atExit : a.spot.atEntry,
    colorRef: a.spot.atEntry,
    focus: z ? [z.zone] : [], showPivots: false, marks,
    snapshot: {
      title: `${t.direction} ${t.name} · ${exit ? 'exit' : 'entry'}`,
      subtitle: [date(a.day), a.open ? `${OPEN_LABEL[a.open.openType]} open` : null, z?.atLevel ? `${z.zone.label} ${z.zone.low.toFixed(0)}–${z.zone.high.toFixed(0)}` : 'not at a level', `grade ${t.grade ?? a.grade.grade}`].filter(Boolean).join(' · '),
    },
  }
}
