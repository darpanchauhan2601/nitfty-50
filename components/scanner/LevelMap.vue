<script setup lang="ts">
/**
 * Every support/resistance of a session in one table: built before it opens, then updated as candles close (new 15m
 * and 5m swings, opening range, day high/low), each with its status today (untested / held / broken / reclaimed).
 */
import type { LevelMap, MapLevel } from '~/services/compute/levelMap'

type Resp = LevelMap & { live: string; liveIsNext: boolean; sessions: string[]; nextUpdate: string | null }

const day = ref<string | null>(null)
const { data, pending, error, refresh } = useFetch<Resp>('/api/scanner/levelmap', { query: computed(() => (day.value ? { day: day.value } : {})), lazy: true, server: false })
const visibility = useDocumentVisibility()
useIntervalFn(() => { if (data.value?.phase === 'LIVE' && visibility.value === 'visible' && !pending.value) refresh() }, 60_000)

const TFS = ['D', '15m', '5m', 'TL', 'Today'] as const
const TF_NAME: Record<string, string> = { D: 'Daily', '15m': '15m', '5m': '5m', TL: 'Trendline', Today: 'Today' }
const tfOn = useLocalStorage<string[]>('tj-lmap-tf', [...TFS])
const strongOnly = useLocalStorage('tj-lmap-strong', false)
const rangePct = useLocalStorage('tj-lmap-range', 1.5)
const openRow = ref<string | null>(null)

const rows = computed(() => {
  const d = data.value
  if (!d) return []
  return d.levels.filter(l => l.tf.some(t => tfOn.value.includes(t))
    && (!strongOnly.value || l.strength >= 2 || l.tf.includes('Today') || l.tf.includes('TL'))
    && Math.abs(l.mid - d.price) <= d.price * rangePct.value / 100)
})
const toggleTf = (t: string) => { tfOn.value = tfOn.value.includes(t) ? tfOn.value.filter(x => x !== t) : [...tfOn.value, t] }

const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 })
const band = (l: MapLevel) => (l.high - l.low < 1 ? fmt(l.mid) : `${fmt(l.low)}–${fmt(l.high)}`)
const dayLbl = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const STATUS: Record<MapLevel['status'], [string, string]> = {
  UNTESTED: ['Not tested', 'bg-raised text-muted'],
  HELD: ['Held', 'bg-gain/15 text-gain'],
  BROKEN: ['Broke', 'bg-loss/15 text-loss'],
  RECLAIMED: ['Broke', 'bg-warn/15 text-warn'],
}
const PHASE: Record<LevelMap['phase'], string> = { PRE_OPEN: 'Before the open: levels ready for the session', LIVE: 'Live: updates as candles close', DONE: 'Session over' }
</script>

<template>
  <div class="card p-4">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 class="text-base font-semibold">Level map</h3>
        <p class="text-xs text-muted">
          All supports and resistances of the session, built before 09:15 and updated on every closed candle (new 15m swings once 3 more 15m candles close).
        </p>
      </div>
      <button class="btn-outline px-2.5 py-1 text-[12px]" :disabled="pending" @click="refresh()">
        <UiIcon name="refresh" :size="13" :class="pending ? 'animate-spin' : ''" /> Refresh
      </button>
    </div>

    <div v-if="data" class="mt-3 flex flex-wrap items-center gap-1">
      <button v-for="s in data.sessions" :key="s" class="pill" :class="(day ?? data.live) === s ? 'pill-on' : ''" @click="day = s === data.live ? null : s">
        {{ s === data.live ? (data.liveIsNext ? 'Next session' : 'Today') : dayLbl(s) }}
      </button>
    </div>

    <div v-if="error && !data" class="mt-3 text-[13px] text-loss">{{ (error as any)?.data?.statusMessage ?? error.message }}</div>
    <div v-else-if="!data" class="mt-3 h-40 animate-pulse rounded bg-raised/40" />
    <template v-else>
      <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span class="font-medium">{{ dayLbl(data.day) }}</span>
        <span class="text-muted">{{ PHASE[data.phase] }}</span>
        <span v-if="data.asOf" class="text-muted">as of {{ data.asOf }} IST<template v-if="data.nextUpdate"> · next 15m close {{ data.nextUpdate }}</template></span>
        <span v-if="data.daily" class="num text-muted">PDH {{ fmt(data.daily.pdh) }} · PDL {{ fmt(data.daily.pdl) }} · PDC {{ fmt(data.daily.pdc) }} · Pivot {{ fmt(data.daily.pivot) }}</span>
      </div>

      <div class="mt-2 flex flex-wrap items-center gap-1">
        <button v-for="t in TFS" :key="t" class="pill" :class="tfOn.includes(t) ? 'pill-on' : ''" @click="toggleTf(t)">{{ TF_NAME[t] }}</button>
        <button class="pill" :class="strongOnly ? 'pill-on' : ''" title="Zones with strength 2 or more (plus trendlines and today's levels)" @click="strongOnly = !strongOnly">Strong only</button>
        <span class="ml-2 text-[11px] text-muted">Within</span>
        <button v-for="r in [1, 1.5, 3]" :key="r" class="pill" :class="rangePct === r ? 'pill-on' : ''" @click="rangePct = r">±{{ r }}%</button>
      </div>

      <div class="mt-2 overflow-x-auto">
        <table class="w-full min-w-[720px] text-[13px]">
          <thead class="text-left text-xs text-muted">
            <tr>
              <th class="py-1 font-medium">Level</th><th class="font-medium">Now</th><th class="font-medium">What it is</th>
              <th class="font-medium">From</th><th class="font-medium">Since</th><th class="font-medium">Today</th><th class="text-right font-medium">Distance</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(l, i) in rows" :key="l.id">
              <tr v-if="l.mid < data.price && (i === 0 || rows[i - 1]!.mid >= data.price)" class="border-t border-brand/40 bg-brand/5">
                <td colspan="7" class="num py-1.5 text-brand">— price {{ fmt(data.price) }} —</td>
              </tr>
              <tr class="cursor-pointer border-t border-line hover:bg-raised/50" :class="l.status === 'UNTESTED' && data.phase !== 'PRE_OPEN' ? 'text-muted' : ''" @click="openRow = openRow === l.id ? null : l.id">
                <td class="num py-1.5 font-medium" :class="l.roleNow === 'support' ? 'text-gain' : 'text-loss'">{{ band(l) }}</td>
                <td :class="l.roleNow === 'support' ? 'text-gain' : 'text-loss'">
                  {{ l.roleNow === 'support' ? 'Support' : 'Resistance' }}<span v-if="l.roleNow !== l.sideAtStart" class="block text-[10px] text-muted">was {{ l.sideAtStart }}</span>
                </td>
                <td class="max-w-[280px]">
                  <span class="line-clamp-2">{{ l.what }}</span>
                  <span v-if="l.strength" class="mt-0.5 flex gap-0.5"><span v-for="k in 5" :key="k" class="h-1 w-2 rounded-full" :class="k <= l.strength ? (l.roleNow === 'support' ? 'bg-gain' : 'bg-loss') : 'bg-line'" /></span>
                </td>
                <td><span v-for="t in l.tf" :key="t" class="mr-1 rounded bg-raised px-1 text-[10px] text-muted">{{ TF_NAME[t] ?? t }}</span></td>
                <td class="num text-xs">{{ l.since }}</td>
                <td>
                  <span class="rounded px-1.5 py-0.5 text-[11px] font-medium" :class="STATUS[l.status][1]">
                    {{ STATUS[l.status][0] }}{{ l.brokeAt ? ` ${l.brokeAt}` : '' }}{{ l.reclaimedAt ? `, reclaimed ${l.reclaimedAt}` : '' }}
                  </span>
                  <span v-if="l.tests" class="ml-1 text-[11px] text-muted">{{ l.tests }}x</span>
                </td>
                <td class="num text-right">{{ l.mid < data.price ? '−' : '+' }}{{ fmt(Math.abs(l.mid - data.price)) }}</td>
              </tr>
              <tr v-if="openRow === l.id">
                <td colspan="7" class="pb-2 text-xs text-muted">{{ l.reason ?? 'Price has not reached this level yet today.' }}</td>
              </tr>
            </template>
          </tbody>
        </table>
        <p v-if="!rows.length" class="py-3 text-[13px] text-muted">No levels match these filters.</p>
      </div>
      <p class="mt-2 text-[11px] text-muted">
        Status uses the scanner's rule: a level's side comes from where price was when it existed; it breaks only on a 5m close past it plus a small buffer (a wick through is a test, not a break). A broken support becomes resistance until price closes back above it. Click a row for the reason.
      </p>
    </template>
  </div>
</template>
