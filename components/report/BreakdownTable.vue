<script setup lang="ts">
import type { BreakdownRow } from '~/types/reports'

const props = defineProps<{ title: string; rows: BreakdownRow[]; labelHeader: string; loading?: boolean }>()
const best = computed(() => (props.rows.length > 1 ? [...props.rows].sort((a, b) => toNum(b.netPnl) - toNum(a.netPnl))[0]?.key : null))
const worst = computed(() => (props.rows.length > 1 ? [...props.rows].sort((a, b) => toNum(a.netPnl) - toNum(b.netPnl))[0]?.key : null))
const maxAbs = computed(() => Math.max(1, ...props.rows.map(r => Math.abs(toNum(r.netPnl)))))
</script>

<template>
  <div class="card overflow-hidden">
    <div class="border-b border-line px-4 py-3 font-semibold">{{ title }}</div>
    <div v-if="loading" class="space-y-2 p-4"><div v-for="i in 4" :key="i" class="h-7 animate-pulse rounded bg-raised" /></div>
    <div v-else-if="!rows.length" class="px-4 py-8 text-center text-[13px] text-muted">No closed trades in this period.</div>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-[13px]">
        <thead>
          <tr class="border-b border-line bg-raised/50 text-left">
            <th class="label px-4 py-2 font-medium">{{ labelHeader }}</th>
            <th class="label px-3 py-2 text-right font-medium">Trades</th>
            <th class="label whitespace-nowrap px-3 py-2 text-right font-medium">Win rate</th>
            <th class="label px-3 py-2 text-right font-medium">PF</th>
            <th class="label px-3 py-2 text-right font-medium">Avg</th>
            <th class="label whitespace-nowrap px-4 py-2 text-right font-medium">Net P&L</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.key" class="border-b border-line/60 last:border-0">
            <td class="px-4 py-2.5">
              <div class="flex items-center gap-2">
                <span class="whitespace-nowrap font-medium">{{ r.label }}</span>
                <span v-if="r.key === best && toNum(r.netPnl) > 0" class="rounded bg-gain/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-gain">Best</span>
                <span v-if="r.key === worst && toNum(r.netPnl) < 0" class="rounded bg-loss/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-loss">Worst</span>
              </div>
            </td>
            <td class="num whitespace-nowrap px-3 py-2.5 text-right">{{ r.trades }} <span class="text-muted">({{ r.wins }}W/{{ r.losses }}L)</span></td>
            <td class="num px-3 py-2.5 text-right">{{ pct(r.winRate) }}</td>
            <td class="num px-3 py-2.5 text-right">{{ ratio(r.profitFactor) }}</td>
            <td class="px-3 py-2.5 text-right"><UiPnl :value="r.avgPnl" /></td>
            <td class="px-4 py-2.5">
              <div class="flex items-center justify-end gap-3">
                <div class="hidden h-1.5 w-24 overflow-hidden rounded-full bg-raised lg:block">
                  <div class="h-full rounded-full" :class="toNum(r.netPnl) >= 0 ? 'bg-gain/70' : 'bg-loss/70'" :style="{ width: `${(Math.abs(toNum(r.netPnl)) / maxAbs) * 100}%` }" />
                </div>
                <UiPnl :value="r.netPnl" class="min-w-[96px] text-right" />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
