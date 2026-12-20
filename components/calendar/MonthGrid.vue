<script setup lang="ts">
/** Monday-first month grid in IST, with a weekly totals column. Cell tint scales with |P&L| relative to the month's largest day. */
import type { CalendarMonth, DailyRow } from '~/types/analytics'

export interface MarketDayMark { openType: 'GAP_UP' | 'FLAT' | 'GAP_DOWN' | null; gapPct: number | null; taken: number; totalR: number }
const props = defineProps<{ month: string; data: CalendarMonth | null; loading?: boolean; selected?: string | null; market?: Record<string, MarketDayMark> | null }>()
const OPEN_MARK = { GAP_UP: { s: '▲', c: 'text-gain', l: 'Gap up' }, FLAT: { s: '▬', c: 'text-muted', l: 'Flat' }, GAP_DOWN: { s: '▼', c: 'text-loss', l: 'Gap down' } } as const
const emit = defineEmits<{ (e: 'select', date: string): void }>()

const today = istToday()
const byDate = computed(() => new Map((props.data?.days ?? []).map(d => [d.date, d])))
const maxAbs = computed(() => Math.max(1, ...(props.data?.days ?? []).map(d => Math.abs(toNum(d.netPnl)))))

interface Cell { date: string; inMonth: boolean; day: number; row: DailyRow | undefined }
const weeks = computed(() => {
  const first = `${props.month}-01`
  const start = istStartOf(first, 'week')
  const [y, m] = props.month.split('-').map(Number) as [number, number]
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const last = `${props.month}-${String(daysInMonth).padStart(2, '0')}`
  const out: { cells: Cell[]; net: number; trades: number; active: boolean }[] = []
  let d = start
  while (d <= last) {
    const cells: Cell[] = []
    for (let i = 0; i < 7; i++) {
      cells.push({ date: d, inMonth: d.startsWith(props.month), day: Number(d.slice(8)), row: d.startsWith(props.month) ? byDate.value.get(d) : undefined })
      d = istShift(d, 1)
    }
    const rows = cells.map(c => c.row).filter(Boolean) as DailyRow[]
    out.push({ cells, net: rows.reduce((a, r) => a + toNum(r.netPnl), 0), trades: rows.reduce((a, r) => a + r.trades, 0), active: rows.length > 0 })
  }
  return out
})

function tint(row: DailyRow | undefined) {
  if (!row || !row.trades) return undefined
  const n = toNum(row.netPnl)
  if (Math.abs(n) < 0.005) return { background: 'rgb(var(--raised))' }
  const a = 0.1 + 0.42 * Math.min(1, Math.abs(n) / maxAbs.value)
  return { background: `rgb(var(${n > 0 ? '--gain' : '--loss'}) / ${a.toFixed(3)})`, borderColor: `rgb(var(${n > 0 ? '--gain' : '--loss'}) / ${(a + 0.15).toFixed(3)})` }
}
const dows = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** Phone-width cell label (≤5 chars): sign + whole rupees, or K/L above 1,000. Full ₹ value is in aria-label and the drawer. */
function short(v: string | number) {
  const n = toNum(v), a = Math.abs(n), sign = n > 0.005 ? '+' : n < -0.005 ? '−' : ''
  const body = a >= 100000 ? `${(a / 100000).toFixed(a >= 1000000 ? 0 : 1)}L` : a >= 1000 ? `${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}K` : a.toFixed(0)
  return `${sign}${body}`
}
</script>

<template>
  <div class="card overflow-hidden p-1.5 sm:p-3">
    <div class="grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(0,0.9fr)] gap-1 sm:gap-1.5">
      <div v-for="d in dows" :key="d" class="label px-0.5 pb-1 text-center"><span class="sm:hidden">{{ d.slice(0, 1) }}</span><span class="hidden sm:inline">{{ d }}</span></div>
      <div class="label px-0.5 pb-1 text-center"><span class="sm:hidden">Wk</span><span class="hidden sm:inline">Week</span></div>

      <template v-for="(w, wi) in weeks" :key="wi">
        <button
          v-for="c in w.cells" :key="c.date" type="button"
          class="group relative flex min-h-[60px] min-w-0 flex-col rounded-md border p-1 text-left transition sm:min-h-[92px] sm:rounded-lg sm:p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
          :class="[
            c.inMonth ? 'border-line hover:border-muted/60' : 'pointer-events-none border-transparent opacity-30',
            selected === c.date ? 'ring-2 ring-brand' : '',
          ]"
          :style="tint(c.row)"
          :disabled="!c.inMonth"
          :aria-label="`${date(c.date)}${c.row ? `, ${money(c.row.netPnl, { sign: true })}, ${c.row.trades} trades` : ', no trades'}`"
          @click="emit('select', c.date)"
        >
          <span class="flex items-center justify-between gap-1">
            <span class="num text-xs" :class="c.date === today ? 'grid h-5 w-5 place-items-center rounded-full bg-brand font-semibold text-white' : 'text-muted'">{{ c.day }}</span>
            <span v-if="c.inMonth && market?.[c.date]?.openType" class="num flex items-center gap-1 text-[10px]" :title="`${OPEN_MARK[market[c.date]!.openType!].l} open${market[c.date]!.gapPct !== null ? ` (${market[c.date]!.gapPct! > 0 ? '+' : ''}${market[c.date]!.gapPct!.toFixed(2)}%)` : ''} · scanner rule ${market[c.date]!.taken} trades, ${market[c.date]!.totalR > 0 ? '+' : ''}${market[c.date]!.totalR.toFixed(1)}R`">
              <span :class="OPEN_MARK[market[c.date]!.openType!].c">{{ OPEN_MARK[market[c.date]!.openType!].s }}</span>
              <span v-if="market[c.date]!.taken" class="hidden sm:inline" :class="market[c.date]!.totalR > 0 ? 'text-gain' : market[c.date]!.totalR < 0 ? 'text-loss' : 'text-muted'">{{ Math.abs(market[c.date]!.totalR) < 0.05 ? '0' : `${market[c.date]!.totalR > 0 ? '+' : ''}${market[c.date]!.totalR.toFixed(1)}` }}R</span>
            </span>
          </span>
          <template v-if="loading && c.inMonth"><div class="mt-auto h-3 w-14 animate-pulse rounded bg-raised" /></template>
          <template v-else-if="c.row && c.row.trades">
            <span class="num mt-auto truncate text-[11px] font-semibold sm:hidden" :class="pnlClass(c.row.netPnl)">{{ short(c.row.netPnl) }}</span>
            <span class="num mt-auto hidden truncate text-[13px] font-semibold sm:block" :class="pnlClass(c.row.netPnl)">{{ money(c.row.netPnl, { sign: true, compact: Math.abs(toNum(c.row.netPnl)) >= 100000 }) }}</span>
            <span class="num hidden truncate text-[10px] text-muted sm:block">{{ c.row.trades }} {{ c.row.trades === 1 ? 'trade' : 'trades' }} · <span class="text-gain">{{ c.row.wins }}W</span> <span class="text-loss">{{ c.row.losses }}L</span></span>
          </template>
        </button>
        <div class="flex min-h-[60px] min-w-0 flex-col justify-end rounded-md bg-raised/50 p-1 text-right sm:min-h-[92px] sm:rounded-lg sm:p-2">
          <template v-if="w.active">
            <span class="num truncate text-[11px] font-semibold sm:hidden" :class="pnlClass(w.net)">{{ short(w.net) }}</span>
            <span class="num hidden truncate text-[13px] font-semibold sm:block" :class="pnlClass(w.net)">{{ money(w.net, { sign: true, compact: Math.abs(w.net) >= 100000 }) }}</span>
            <span class="num hidden text-[10px] text-muted sm:block">{{ w.trades }} {{ w.trades === 1 ? 'trade' : 'trades' }}</span>
          </template>
          <span v-else class="text-[11px] text-muted">—</span>
        </div>
      </template>
    </div>
  </div>
</template>
