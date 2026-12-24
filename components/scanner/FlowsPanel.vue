<script setup lang="ts">
/**
 * Buyers & sellers: open interest by strike for the nearest NIFTY expiry (where option writers sit, what they
 * added or covered today) and the NIFTY futures volume profile (where most contracts traded). The live order book
 * (how many lots wait at each price) needs a broker login, so it isn't here.
 */
import type { OiChain, VolumeProfile } from '~/services/compute/flows'

type Oi = (OiChain & { expiry: string; asOfDay: string | null; live: boolean; lotSize: number | null }) | { error: string }
type Vol = (VolumeProfile & { future: { symbol: string }; sessions: string[]; basis: number; today: { poc: number | null; valueArea: { low: number; high: number } | null } | null }) | { error: string }
export interface FlowsResp { spot: number; oi: Oi; volume: Vol }

const props = defineProps<{ data: FlowsResp | null; pending: boolean; error: string | null; price: number }>()
const emit = defineEmits<{ (e: 'refresh'): void }>()

const oi = computed(() => (props.data && !('error' in props.data.oi) ? props.data.oi : null))
const vol = computed(() => (props.data && !('error' in props.data.volume) ? props.data.volume : null))
const err = computed(() => [props.error, props.data && 'error' in props.data.oi ? `OI: ${props.data.oi.error}` : null, props.data && 'error' in props.data.volume ? `Volume: ${props.data.volume.error}` : null].filter(Boolean).join(' · '))

/** OI is in shares (units); lakh is how Indian platforms show it */
const lakh = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${(v / 1e5).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(v) >= 1e7 ? 0 : 1 })} L`)
const sl = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${lakh(Math.abs(v))}`)
const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })

const span = ref(400)
const ladder = computed(() => (oi.value?.rows ?? []).filter(r => Math.abs(r.strike - props.price) <= span.value).slice().reverse())
const atm = computed(() => Math.round(props.price / 50) * 50)
const wallSet = computed(() => new Set([...(oi.value?.walls.resistance ?? []).slice(0, 1).map(w => `CE${w.strike}`), ...(oi.value?.walls.support ?? []).slice(0, 1).map(w => `PE${w.strike}`)]))

/** plain reading of today's OI change */
const reading = computed(() => {
  const o = oi.value
  if (!o) return []
  const out: { tone: 'gain' | 'loss' | 'muted'; text: string }[] = []
  const rows = o.rows.filter(r => Math.abs(r.strike - props.price) <= 500)
  const peAdd = rows.filter(r => (r.peChange ?? 0) > 0).sort((a, b) => b.peChange! - a.peChange!)[0]
  const ceAdd = rows.filter(r => (r.ceChange ?? 0) > 0).sort((a, b) => b.ceChange! - a.ceChange!)[0]
  const ceCut = rows.filter(r => (r.ceChange ?? 0) < 0).sort((a, b) => a.ceChange! - b.ceChange!)[0]
  const peCut = rows.filter(r => (r.peChange ?? 0) < 0).sort((a, b) => a.peChange! - b.peChange!)[0]
  if (peAdd) out.push({ tone: 'gain', text: `Put writers added most at ${fmt(peAdd.strike)} (${sl(peAdd.peChange)}): they expect NIFTY to stay above it, a support they defend.` })
  if (ceAdd) out.push({ tone: 'loss', text: `Call writers added most at ${fmt(ceAdd.strike)} (${sl(ceAdd.ceChange)}): a ceiling they defend.` })
  if (ceCut && Math.abs(ceCut.ceChange!) > (ceAdd?.ceChange ?? 0)) out.push({ tone: 'gain', text: `Call writers covering at ${fmt(ceCut.strike)} (${sl(ceCut.ceChange)}): resistance there is getting weaker (bullish).` })
  if (peCut && Math.abs(peCut.peChange!) > (peAdd?.peChange ?? 0)) out.push({ tone: 'loss', text: `Put writers covering at ${fmt(peCut.strike)} (${sl(peCut.peChange)}): support there is getting weaker (bearish).` })
  const t = o.totals
  if (t.peChange > 0 && t.ceChange < 0) out.push({ tone: 'gain', text: 'Overall: puts written, calls covered: writers lean bullish.' })
  else if (t.ceChange > 0 && t.peChange < 0) out.push({ tone: 'loss', text: 'Overall: calls written, puts covered: writers lean bearish.' })
  return out
})

// volume profile near the price, as bars
const volBins = computed(() => {
  const v = vol.value
  if (!v) return []
  const near = v.bins.filter(b => Math.abs(b.price - props.price) <= 250)
  // 25-point rows so it fits
  const rows = new Map<number, number>()
  for (const b of near) { const k = Math.floor(b.price / 25) * 25; rows.set(k, (rows.get(k) ?? 0) + b.volume) }
  const list = [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([p, v2]) => ({ price: p, volume: v2 }))
  const max = Math.max(1, ...list.map(x => x.volume))
  return list.map(x => ({ ...x, w: (x.volume / max) * 100 }))
})
</script>

<template>
  <div class="card p-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-base font-semibold">Buyers &amp; sellers</h3>
      <div class="flex items-center gap-2 text-[11px] text-muted">
        <template v-if="oi">Expiry {{ new Date(oi.expiry + 'T00:00:00+05:30').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) }} · {{ oi.live ? 'live, ~2 min' : `as of ${oi.asOfDay}` }}</template>
        <button class="btn-ghost px-2 py-1" :disabled="pending" aria-label="Refresh OI" @click="emit('refresh')"><UiIcon name="refresh" :size="14" :class="pending ? 'animate-spin' : ''" /></button>
      </div>
    </div>
    <p v-if="err" class="mt-2 text-xs text-loss">{{ err }}</p>
    <div v-if="!data && pending" class="mt-3 h-64 animate-pulse rounded-lg bg-raised/60" />

    <template v-if="oi">
      <div class="mt-3 grid grid-cols-3 gap-2 text-center">
        <div class="rounded-lg bg-raised p-2"><div class="label">PCR</div><div class="num text-lg font-semibold" :class="(oi.pcr ?? 1) >= 1.2 ? 'text-gain' : (oi.pcr ?? 1) <= 0.8 ? 'text-loss' : ''">{{ oi.pcr ?? '—' }}</div><div class="text-[10px] text-muted">put OI ÷ call OI</div></div>
        <div class="rounded-lg bg-raised p-2"><div class="label">Max pain</div><div class="num text-lg font-semibold">{{ oi.maxPain ? fmt(oi.maxPain) : '—' }}</div><div class="text-[10px] text-muted">writers' best expiry</div></div>
        <div class="rounded-lg bg-raised p-2"><div class="label">Walls</div><div class="num text-[13px] font-semibold"><span class="text-loss">{{ oi.walls.resistance[0] ? fmt(oi.walls.resistance[0].strike) : '—' }}</span> / <span class="text-gain">{{ oi.walls.support[0] ? fmt(oi.walls.support[0].strike) : '—' }}</span></div><div class="text-[10px] text-muted">CE above / PE below</div></div>
      </div>

      <ul v-if="reading.length" class="mt-3 space-y-1 text-[12px]">
        <li v-for="(r, i) in reading" :key="i" :class="r.tone === 'gain' ? 'text-gain' : r.tone === 'loss' ? 'text-loss' : 'text-muted'">{{ r.text }}</li>
      </ul>

      <div class="mt-3">
        <div class="mb-1 flex items-center justify-between">
          <span class="label">OI by strike <span class="normal-case text-muted">(change today)</span></span>
          <span class="flex gap-1"><button v-for="s in [250, 400, 600]" :key="s" class="pill px-2 py-0.5 text-[11px]" :class="span === s ? 'pill-on' : ''" @click="span = s">±{{ s }}</button></span>
        </div>
        <div class="num space-y-px text-[11px]">
          <div class="grid grid-cols-[1fr_56px_1fr] gap-1 pb-1 text-[10px] uppercase text-muted"><span class="text-right">CE writers (resistance)</span><span class="text-center">Strike</span><span>PE writers (support)</span></div>
          <div v-for="r in ladder" :key="r.strike" class="grid grid-cols-[1fr_56px_1fr] items-center gap-1" :class="r.strike === atm ? 'rounded bg-brand/10' : ''">
            <div class="flex items-center justify-end gap-1">
              <span class="text-muted" :class="(r.ceChange ?? 0) > 0 ? '!text-loss' : ''">{{ sl(r.ceChange) }}</span>
              <span class="w-12 text-right" :class="wallSet.has(`CE${r.strike}`) ? 'font-semibold text-loss' : ''">{{ lakh(r.ce?.oi) }}</span>
              <span class="h-2.5 w-20 overflow-hidden rounded-l bg-raised"><span class="float-right block h-full bg-loss/70" :style="{ width: `${((r.ce?.oi ?? 0) / oi.maxLeg) * 100}%` }" /></span>
            </div>
            <span class="text-center" :class="r.strike === atm ? 'font-semibold text-brand' : ''">{{ fmt(r.strike) }}</span>
            <div class="flex items-center gap-1">
              <span class="h-2.5 w-20 overflow-hidden rounded-r bg-raised"><span class="block h-full bg-gain/70" :style="{ width: `${((r.pe?.oi ?? 0) / oi.maxLeg) * 100}%` }" /></span>
              <span class="w-12" :class="wallSet.has(`PE${r.strike}`) ? 'font-semibold text-gain' : ''">{{ lakh(r.pe?.oi) }}</span>
              <span class="text-muted" :class="(r.peChange ?? 0) > 0 ? '!text-gain' : ''">{{ sl(r.peChange) }}</span>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div v-if="vol" class="mt-4 border-t border-line pt-3">
      <div class="flex items-baseline justify-between">
        <span class="label">Futures volume by price</span>
        <span class="text-[10px] text-muted">{{ vol.sessions.length }} sessions · {{ vol.future.symbol }} − {{ vol.basis }} pts premium</span>
      </div>
      <div class="num mt-1 text-[12px]">
        Most traded (POC) <span class="font-semibold">{{ vol.poc ? fmt(vol.poc) : '—' }}</span>
        <template v-if="vol.valueArea"> · 70% of volume {{ fmt(vol.valueArea.low) }}–{{ fmt(vol.valueArea.high) }}</template>
        <template v-if="vol.today?.poc"> · today {{ fmt(vol.today.poc) }}</template>
      </div>
      <div class="num mt-2 space-y-px text-[10px]">
        <div v-for="b in volBins" :key="b.price" class="grid grid-cols-[48px_1fr] items-center gap-1" :class="props.price >= b.price && props.price < b.price + 25 ? 'text-brand' : 'text-muted'">
          <span class="text-right">{{ fmt(b.price) }}</span>
          <span class="h-2 rounded-r" :class="props.price >= b.price && props.price < b.price + 25 ? 'bg-brand/70' : 'bg-muted/40'" :style="{ width: `${Math.max(2, b.w)}%` }" />
        </div>
      </div>
    </div>

    <p class="mt-3 text-[11px] text-muted">
      OI = open option contracts (in shares; L = lakh). Big PE OI under the price and big CE OI above it are where option writers, mostly big players, have money to defend.
      When a wall breaks they cover fast, so the move speeds up. Thick volume = price tends to stall; thin = it moves fast through.
      The live order book (lots waiting at each price) needs a broker login, so it isn't shown; big orders are hidden there anyway.
    </p>
  </div>
</template>
