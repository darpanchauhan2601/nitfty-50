<script setup lang="ts">
/**
 * Stop placement from ~6 months of history: how far price wicks through zones that still hold, how often the
 * stop is taken before the zone holds (stop hunt), what wider stops did, two zones close together, and the
 * "fake break" entry (buy back above a broken support) compared with buying the first touch.
 */
import type { StopStudy } from '~/services/compute/stopStudy'

type Resp = StopStudy & { source: string; from: string | null; to: string; reclaim: { rr: number; taken: number; winRate: number | null; avgR: number | null; totalR: number }[] }
const props = defineProps<{ entry: 'TOUCH' | 'CLOSE'; minRR: number; touchAvgR: number | null }>()
const { data, pending } = useFetch<Resp>('/api/scanner/stops', { query: computed(() => ({ entry: props.entry, minRR: props.minRR })), lazy: true, server: false })
const r = computed(() => data.value ?? null)
const rTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}R`)
const best = computed(() => r.value?.reclaim.slice().sort((a, b) => (b.avgR ?? -9) - (a.avgR ?? -9))[0] ?? null)
</script>

<template>
  <div class="card p-4">
    <h3 class="text-base font-semibold">Stop loss &amp; stop hunting</h3>
    <p class="text-[11px] text-muted">From {{ r?.sessions ?? '…' }} sessions of NIFTY 5m candles with the zones known each morning.</p>
    <div v-if="!r" class="mt-3 h-48 animate-pulse rounded-lg bg-raised/60" :class="pending ? '' : 'opacity-50'" />

    <template v-else>
      <div class="mt-3 grid grid-cols-3 gap-2 text-center">
        <div class="rounded-lg bg-raised p-2">
          <div class="label">Wick past a zone that held</div>
          <div class="num text-lg font-semibold">{{ r.pierce.p80 ?? '—' }} pts</div>
          <div class="text-[10px] text-muted">80% of holds within this · 90%: {{ r.pierce.p90 }} pts</div>
        </div>
        <div class="rounded-lg bg-raised p-2">
          <div class="label">Stop hunted</div>
          <div class="num text-lg font-semibold text-warn">{{ r.hunted.ofHeld }}%</div>
          <div class="text-[10px] text-muted">of zones that held hit the stop first ({{ r.hunted.n }})</div>
        </div>
        <div class="rounded-lg bg-raised p-2">
          <div class="label">Break, then back</div>
          <div class="num text-lg font-semibold">{{ r.brokeThenRecovered.ofBroke }}%</div>
          <div class="text-[10px] text-muted">of breaks came back the same day</div>
        </div>
      </div>

      <div class="mt-3 rounded-lg border border-line p-3 text-[12px]">
        <div class="label mb-1">Two zones close together (within 0.35%)</div>
        <div class="num grid grid-cols-3 gap-2 text-center">
          <div><div class="text-lg font-semibold text-gain">{{ r.pairs.firstHeldPct }}%</div><div class="text-[10px] text-muted">first one held</div></div>
          <div><div class="text-lg font-semibold text-warn">{{ r.pairs.skipToSecondPct }}%</div><div class="text-[10px] text-muted">broke the first, turned at the second</div></div>
          <div><div class="text-lg font-semibold text-loss">{{ r.pairs.bothBrokePct }}%</div><div class="text-[10px] text-muted">broke both</div></div>
        </div>
        <p class="mt-1 text-[11px] text-muted">{{ r.pairs.days }} cases. Skipping to the second one happens, but price breaks both more often, so a stop under both is a much bigger loss for little gain.</p>
      </div>

      <div class="mt-3">
        <div class="label mb-1">The rule with a wider stop</div>
        <table class="num w-full text-[12px]">
          <thead class="text-left text-[10px] uppercase text-muted"><tr><th class="py-1 font-medium">Extra room</th><th class="font-medium">Trades</th><th class="font-medium">Won</th><th class="font-medium">Avg</th><th class="font-medium">Avg stop</th></tr></thead>
          <tbody>
            <tr v-for="w in r.wider" :key="w.extra" class="border-t border-line">
              <td class="py-1">+{{ w.extra }} pts</td><td>{{ w.taken }}</td><td>{{ w.winRate === null ? '—' : Math.round(w.winRate * 100) + '%' }}</td>
              <td :class="(w.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'">{{ rTxt(w.avgR) }}</td><td>{{ w.avgRiskPts ?? '—' }} pts</td>
            </tr>
          </tbody>
        </table>
        <p class="mt-1 text-[11px] text-muted">A wider stop wins a little more often but needs a further target, so fewer trades pass your {{ minRR }}R minimum, and the average stays negative. Wider stops alone don't fix touch entries.</p>
      </div>

      <div class="mt-3 rounded-lg border border-brand/40 bg-brand/5 p-3 text-[12px]">
        <div class="label mb-1">Trade the stop hunt instead: "fake break" entry</div>
        <p>Wait for a 5m candle to close <b>below</b> the support (the hunt), then buy CE when a 5m candle closes <b>back above</b> it within 30 min. Stop under the low of the break, target a multiple of the risk. (Mirror for PE at resistance.)</p>
        <table class="num mt-2 w-full">
          <thead class="text-left text-[10px] uppercase text-muted"><tr><th class="py-1 font-medium">Target</th><th class="font-medium">Trades</th><th class="font-medium">Won</th><th class="font-medium">Avg</th><th class="font-medium">Total</th></tr></thead>
          <tbody>
            <tr v-for="x in r.reclaim" :key="x.rr" class="border-t border-line">
              <td class="py-1">{{ x.rr }}R</td><td>{{ x.taken }}</td><td>{{ x.winRate ?? '—' }}%</td><td :class="(x.avgR ?? 0) > 0 ? 'text-gain' : 'text-loss'">{{ rTxt(x.avgR) }}</td><td>{{ x.totalR > 0 ? '+' : '' }}{{ x.totalR }}R</td>
            </tr>
          </tbody>
        </table>
        <p class="mt-1 text-[11px] text-muted">Your touch entry: {{ rTxt(touchAvgR) }} a trade on the same days. The fake-break entry did better<template v-if="best"> (best {{ rTxt(best.avgR) }} at {{ best.rr }}R)</template>, but the edge is small: brokerage and slippage (₹40–60 a trade) can eat it. Test it on paper first.</p>
      </div>

      <ul class="mt-3 list-disc space-y-0.5 pl-4 text-[12px]">
        <li>Most zones that held wicked less than <b>{{ r.pierce.p80 }} pts</b> past the edge (80% of them); the rule's stop already sits ~8 pts past it. The hunts that hit it went deeper, and widening the stop didn't pay on average: change the entry, not just the stop.</li>
        <li>If 2 supports are close, don't buy the first one blind: wait for a 5m candle to close back above whichever level price actually turns at.</li>
        <li>Rule of thumb: the stop decides the size. If the wider stop doesn't fit your ₹1,500, take fewer lots or skip.</li>
      </ul>
    </template>
  </div>
</template>
