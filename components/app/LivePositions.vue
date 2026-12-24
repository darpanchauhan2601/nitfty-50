<script setup lang="ts">
/**
 * Floating live P&L of open trades on every page: ₹ profit/loss now, % of premium, where it sits between stop and
 * target, and a beep + notice when the premium reaches the stop or the target. With auto-close on, a stop hit logs the
 * exit in the journal by itself; the broker's SL/OCO order still has to do the real exit.
 */
const { positions, totalOpen, loading, refresh, autoClose } = useLivePnl()
const ui = useUiStore()
const open = useLocalStorage('tj-live-open', true)
const shown = computed(() => positions.value.filter(p => p.trade.status === 'OPEN'))
const fmt = (v: number) => `${v >= 0 ? '+' : '−'}₹${Math.abs(v).toLocaleString('en-IN')}`
const ageTxt = (a: number | null) => (a === null ? '' : a < 90 ? `${a}s ago` : `${Math.round(a / 60)}m ago`)

// alert once per trade and level
const alerted = useLocalStorage<string[]>('tj-live-alerted', [])
let audio: AudioContext | null = null
const beep = (hz: number) => {
  try {
    audio ??= new AudioContext()
    const o = audio.createOscillator(); const g = audio.createGain()
    o.frequency.value = hz; g.gain.setValueAtTime(0.2, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.5)
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.5)
  } catch { /* audio blocked until a click */ }
}
watch(shown, (list) => {
  for (const p of list) {
    if (!p.hit) continue
    const k = `${p.trade.id}:${p.hit}`
    if (alerted.value.includes(k)) continue
    alerted.value = [...alerted.value, k].slice(-100)
    beep(p.hit === 'TARGET' ? 990 : 330)
    if (p.hit === 'STOP' && autoClose.value) continue // the auto-close toast says it
    ui.toast(`${p.trade.symbol}: ${p.hit === 'TARGET' ? 'target' : 'stop loss'} reached (${p.ltp}). Check Groww exited it, then log the exit.`, p.hit === 'TARGET' ? 'success' : 'error', 12000)
  }
}, { deep: true })
</script>

<template>
  <div v-if="shown.length" class="fixed bottom-4 right-4 z-40 w-[330px] max-w-[calc(100vw-2rem)]">
    <div class="card overflow-hidden shadow-xl">
      <button class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left" :aria-expanded="open" @click="open = !open">
        <span class="flex items-center gap-2 text-[13px] font-semibold">
          <span class="h-2 w-2 animate-pulse rounded-full" :class="totalOpen >= 0 ? 'bg-gain' : 'bg-loss'" />
          Live P&amp;L · {{ shown.length }} open
        </span>
        <span class="num text-[15px] font-semibold" :class="totalOpen >= 0 ? 'text-gain' : 'text-loss'">{{ fmt(totalOpen) }}</span>
      </button>
      <div v-if="open" class="max-h-[50vh] divide-y divide-line overflow-y-auto border-t border-line">
        <NuxtLink v-for="p in shown" :key="p.trade.id" :to="`/trades/${p.trade.id}`" class="block px-3 py-2 hover:bg-raised">
          <div class="flex items-baseline justify-between gap-2">
            <span class="truncate text-[12px] font-medium">{{ p.trade.direction }} {{ p.trade.symbol }}</span>
            <span class="num text-[14px] font-semibold" :class="(p.total ?? 0) >= 0 ? 'text-gain' : 'text-loss'">{{ p.total === null ? '—' : fmt(p.total) }}</span>
          </div>
          <div class="num flex justify-between text-[11px] text-muted">
            <span>{{ Number(p.trade.openQty) }} qty · avg {{ Number(p.trade.avgEntryPrice).toFixed(2) }} → <span class="text-ink">{{ p.ltp ?? '—' }}</span><template v-if="p.pct !== null"> ({{ p.pct >= 0 ? '+' : '' }}{{ p.pct }}%)</template></span>
            <span>{{ ageTxt(p.age) }}</span>
          </div>
          <div v-if="p.progress !== null" class="mt-1">
            <div class="relative h-1.5 rounded-full bg-gradient-to-r from-loss/40 via-raised to-gain/40">
              <span class="absolute top-1/2 h-3 w-1 -translate-y-1/2 rounded bg-ink" :style="{ left: `calc(${p.progress * 100}% - 2px)` }" />
            </div>
            <div class="num mt-0.5 flex justify-between text-[10px]">
              <span class="text-loss">SL {{ Number(p.trade.stopLoss) }} · {{ p.atStop !== null ? fmt(p.atStop) : '' }}</span>
              <span class="text-gain">T {{ Number(p.trade.target) }} · {{ p.atTarget !== null ? fmt(p.atTarget) : '' }}</span>
            </div>
          </div>
          <div v-else-if="!p.trade.stopLoss" class="mt-0.5 text-[10px] text-warn">No stop loss set on this trade</div>
          <div v-if="p.hit" class="mt-1 rounded px-1.5 py-0.5 text-[11px] font-medium" :class="p.hit === 'TARGET' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">
            <template v-if="p.hit === 'STOP'">Stop loss hit at {{ p.stopAt!.price }}: {{ autoClose ? 'logging the exit…' : 'check Groww exited, then log the exit' }}</template>
            <template v-else>Target reached: check Groww exited, then log the exit</template>
          </div>
          <div v-if="p.ltp === null" class="mt-0.5 text-[10px] text-muted">No live price (contract expired or not listed)</div>
        </NuxtLink>
        <div class="flex items-center justify-between px-3 py-1.5 text-[10px] text-muted">
          <span>Premium from NSE via Upstox, up to ~1 min behind Groww. Before charges on the open qty.</span>
          <label class="flex shrink-0 items-center gap-1" title="Log the exit in the journal when the stop is hit. Does not place any order in Groww." @click.stop>
            <input v-model="autoClose" type="checkbox" class="h-3 w-3"> Auto-close at SL
          </label>
          <button class="btn-ghost shrink-0 px-1.5 py-0.5" :disabled="loading" aria-label="Refresh live P&L" @click.prevent="refresh()"><UiIcon name="refresh" :size="12" :class="loading ? 'animate-spin' : ''" /></button>
        </div>
      </div>
    </div>
  </div>
</template>
