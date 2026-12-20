<script setup lang="ts">
/**
 * Next-session outlook: chance of a gap up / gap down at 9:15, of closing above the last close, and how big the day
 * is likely to be, with the reasons and the 5-year walk-forward record (each past day predicted only from data
 * before it). Refreshes by itself: after the NIFTY close (3:30 pm) and after the US close (~2:30 am IST).
 */
const props = defineProps<{ compact?: boolean }>()

const { data, pending, error, refresh } = useFetch('/api/scanner/outlook', { lazy: true, server: false })
useIntervalFn(() => { if (!pending.value) refresh() }, 30 * 60_000)
const visibility = useDocumentVisibility()
watch(visibility, (v) => { if (v === 'visible' && !pending.value) refresh() })

const o = computed(() => data.value ?? null)
const showRecord = ref(false)

const fmt = (v: number, dp = 0) => v.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp })
const sgn = (v: number, dp = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v), dp)}`
const yLabel = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dLabel = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
function nextWeekday(d: string) {
  const x = new Date(`${d}T00:00:00Z`)
  do x.setUTCDate(x.getUTCDate() + 1); while (x.getUTCDay() === 0 || x.getUTCDay() === 6)
  return x.toISOString().slice(0, 10)
}
const forDay = computed(() => (o.value ? (o.value.live ? istTodayStr() : nextWeekday(o.value.asOf)) : ''))
function istTodayStr() { return new Date(Date.now() + 19_800_000).toISOString().slice(0, 10) }

const LEAN = {
  UP: { text: 'Leans up', tone: 'text-gain', bg: 'bg-gain/10 border-gain/40' },
  DOWN: { text: 'Leans down', tone: 'text-loss', bg: 'bg-loss/10 border-loss/40' },
  NONE: { text: 'No clear edge', tone: 'text-ink', bg: 'bg-raised border-line' },
} as const
const lean = computed(() => LEAN[o.value?.outlook.lean ?? 'NONE'])
/** the record row matching today's probability, to say how often such a call came true */
const bin = computed(() => {
  const v = o.value
  if (!v) return null
  const p = v.outlook.pUp / 100
  return v.record.direction.bins.find(b => p >= b.from && p < (b.to === 1 ? 1.01 : b.to)) ?? null
})
const gapPts = computed(() => (o.value ? Math.round(o.value.close * 0.003) : 0))
const factorText = (f: { key: string; value: number }) => {
  switch (f.key) {
    case 'us': return `${sgn(f.value, 2)}%`
    case 'chg1': case 'chg5': case 'ema20': case 'ema50': case 'vixChg': return `${sgn(f.value, 2)}%`
    case 'pos': return f.value > 0.25 ? 'near the high' : f.value < -0.25 ? 'near the low' : 'middle'
    case 'range': return `${sgn(Math.round(f.value * 100))}% vs normal`
    case 'vix': return fmt(f.value, 2)
    case 'mon': return f.value ? 'yes' : 'no'
    default: return String(f.value)
  }
}
const topFactors = computed(() => (o.value?.outlook.factors ?? []).slice(0, props.compact ? 3 : 6))
const maxPush = computed(() => Math.max(0.05, ...topFactors.value.map(f => Math.abs(f.push))))
const gapWord = (g: 'UP' | 'DOWN' | 'FLAT') => (g === 'UP' ? 'Gap up' : g === 'DOWN' ? 'Gap down' : 'Flat')
</script>

<template>
  <section class="card overflow-hidden" aria-labelledby="ndo-title">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-gradient-to-r from-brand/10 to-transparent px-5 py-3">
      <div>
        <h2 id="ndo-title" class="flex items-center gap-2 font-semibold"><UiIcon name="chart-line" :size="16" class="text-brand" /> Next session outlook<template v-if="o"> · {{ dLabel(forDay) }}</template></h2>
        <p v-if="o" class="text-xs text-muted">
          <template v-if="o.live">Made before today's open: </template>
          From the {{ dLabel(o.asOf) }} close ({{ fmt(o.close, 2) }})<template v-if="o.usKnown"> and the US close (S&P 500 {{ sgn(o.us, 2) }}%)</template>. India VIX {{ fmt(o.vix, 2) }}.
          <span class="whitespace-nowrap">Weekend skipped; NSE holidays not checked.</span>
        </p>
        <p v-else class="text-xs text-muted">Gap, direction and size of the next NIFTY session, with a 5-year record.</p>
      </div>
      <div class="flex items-center gap-2">
        <NuxtLink v-if="compact" to="/plan" class="btn-ghost px-2.5 py-1.5 text-[13px]">Full outlook →</NuxtLink>
        <button class="btn-ghost px-2 py-1.5 text-xs" :disabled="pending" aria-label="Refresh outlook" @click="refresh()"><UiIcon name="refresh" :size="14" :class="pending ? 'animate-spin' : ''" /></button>
      </div>
    </div>

    <div v-if="error && !o" class="p-5 text-[13px] text-loss">{{ (error as any)?.data?.statusMessage ?? error.message }}</div>
    <div v-else-if="!o" class="grid gap-3 p-5 md:grid-cols-3">
      <div v-for="k in 3" :key="k" class="h-28 animate-pulse rounded-lg bg-raised/60" />
      <p class="text-[11px] text-muted md:col-span-3">Working out 5 years of history (first load takes a few seconds)…</p>
    </div>

    <div v-else class="space-y-4 p-5">
      <div v-if="!o.usKnown" class="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px]">
        <span class="font-semibold text-warn">US market hasn't closed yet</span> (closes around 2:30 am IST)<template v-if="o.usLive !== null">: S&P 500 {{ sgn(o.usLive, 2) }}% so far</template>.
        The US move is the biggest clue for our open; without it the up/down call is close to a coin flip. This refreshes by itself: check again in the morning.
      </div>

      <div class="grid gap-3 md:grid-cols-3">
        <!-- the open -->
        <div class="rounded-lg bg-raised p-3">
          <div class="label">9:15 open</div>
          <div class="mt-2 space-y-1.5 text-[12px]">
            <div v-for="g in ([['Gap up', o.outlook.gap.up, 'bg-gain'], ['Flat', o.outlook.gap.flat, 'bg-muted'], ['Gap down', o.outlook.gap.down, 'bg-loss']] as const)" :key="g[0]" class="flex items-center gap-2">
              <span class="w-16 shrink-0">{{ g[0] }}</span>
              <span class="h-2 flex-1 overflow-hidden rounded-full bg-surface"><span class="block h-full rounded-full" :class="g[2]" :style="{ width: `${Math.max(2, g[1])}%` }" /></span>
              <span class="num w-11 text-right font-medium">{{ Math.round(g[1]) }}%</span>
            </div>
          </div>
          <p class="mt-2 text-[11px] text-muted">Gap = open {{ gapPts }}+ pts (0.3%) from the close.<template v-if="!compact && o.outlook.gap.up >= 50"> When it said gap up ≥ 50%, a gap up came {{ o.record.gapUp.happened }}% of {{ o.record.gapUp.days }} days.</template><template v-if="!compact && o.outlook.gap.down >= 50"> When it said gap down ≥ 50%, it came {{ o.record.gapDown.happened }}% of {{ o.record.gapDown.days }} days.</template></p>
        </div>

        <!-- direction -->
        <div class="rounded-lg border p-3" :class="lean.bg">
          <div class="label">Close above {{ fmt(o.close, 2) }}?</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="num text-3xl font-semibold" :class="lean.tone">{{ Math.round(o.outlook.pUp) }}%</span>
            <span class="font-medium" :class="lean.tone">{{ lean.text }}</span>
          </div>
          <p v-if="bin && bin.days" class="mt-1 text-[11px] text-muted">On the {{ bin.days }} past days with a call like this ({{ Math.round(bin.from * 100) }}–{{ Math.round(bin.to * 100) }}%), NIFTY closed up {{ bin.wentUp }}% of the time.</p>
          <p class="mt-1 text-[11px] text-muted">Most of it is the gap. After 9:15 the close-vs-open direction is a coin flip (record {{ o.record.intraday.hitRate }}% vs {{ o.record.intraday.base }}% by always guessing the same).</p>
        </div>

        <!-- size -->
        <div class="rounded-lg bg-raised p-3">
          <div class="label">Day size</div>
          <div class="mt-1 flex items-baseline gap-2"><span class="num text-3xl font-semibold">~{{ o.outlook.range.mid }}</span><span class="text-muted">pts high-to-low</span></div>
          <p class="num text-[11px] text-muted">Usually {{ o.outlook.range.lo }}–{{ o.outlook.range.hi }} pts (middle half of days) · normal lately {{ o.normalDay }}</p>
          <div v-if="!compact" class="num mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div><div class="text-[10px] text-muted">Can reach up to</div><span class="text-gain">{{ fmt(o.close + o.outlook.reach.up.lo) }}–{{ fmt(o.close + o.outlook.reach.up.hi) }}</span></div>
            <div><div class="text-[10px] text-muted">Can dip to</div><span class="text-loss">{{ fmt(o.close - o.outlook.reach.down.hi) }}–{{ fmt(o.close - o.outlook.reach.down.lo) }}</span></div>
          </div>
        </div>
      </div>

      <!-- why -->
      <div>
        <div class="label mb-1.5">Why (what pushes the up/down call)</div>
        <div class="space-y-1">
          <div v-for="f in topFactors" :key="f.key" class="grid grid-cols-[minmax(0,1fr)_90px_120px] items-center gap-2 text-[12px]">
            <span class="truncate">{{ f.label }} <span class="num text-muted">{{ factorText(f) }}</span></span>
            <span class="relative h-2 rounded-full bg-raised">
              <span class="absolute top-0 h-2 rounded-full" :class="f.push >= 0 ? 'left-1/2 bg-gain' : 'right-1/2 bg-loss'" :style="{ width: `${Math.min(50, (Math.abs(f.push) / maxPush) * 50)}%` }" />
              <span class="absolute left-1/2 top-[-2px] h-3 w-px bg-line" />
            </span>
            <span class="text-[11px]" :class="Math.abs(f.push) < 0.03 ? 'text-muted' : f.push > 0 ? 'text-gain' : 'text-loss'">{{ Math.abs(f.push) < 0.03 ? 'barely matters' : f.push > 0 ? 'points up' : 'points down' }}</span>
          </div>
        </div>
      </div>

      <template v-if="!compact">
        <div class="rounded-lg border border-line p-3 text-[12px]">
          <div class="label mb-1">How to use it</div>
          <ul class="list-disc space-y-0.5 pl-4">
            <li>Use it to get ready, not to enter: wait for the 9:15 open and trade the plan for that open type below. The open tells you more than any forecast.</li>
            <li v-if="o.outlook.lean !== 'NONE'">The lean ({{ o.outlook.lean === 'UP' ? 'up' : 'down' }}) mostly shows up as the gap. Don't chase it after the open: a gap often fills.</li>
            <li>Size your stop for a ~{{ o.outlook.range.mid }} pt day. A bigger day than normal means zones break more often.</li>
          </ul>
        </div>

        <button class="flex items-center gap-1 text-[13px] text-brand hover:underline" :aria-expanded="showRecord" @click="showRecord = !showRecord">
          {{ showRecord ? 'Hide' : 'Show' }} the 5-year record ({{ o.record.days }} days)
        </button>
        <div v-if="showRecord" class="space-y-4">
          <p class="text-[11px] text-muted">Walk-forward: each session from {{ yLabel(o.record.from!) }} to {{ yLabel(o.record.to!) }} was predicted with a model fitted only on the days before it (up to 10 years of them), refitted every quarter. So this is what you would have seen at the time.</p>
          <div class="overflow-x-auto">
            <table class="num w-full text-[12px]">
              <thead class="text-left text-[10px] uppercase text-muted"><tr><th class="py-1 pr-3 font-medium">Question</th><th class="pr-3 font-medium">The outlook</th><th class="pr-3 font-medium">Simple guess</th><th class="font-medium">Verdict</th></tr></thead>
              <tbody class="font-sans">
                <tr class="border-t border-line"><td class="py-1.5 pr-3">Close up or down (all days)</td><td class="pr-3">{{ o.record.direction.hitRate }}% right</td><td class="pr-3">{{ o.record.direction.alwaysUp }}% (always "up")</td><td :class="o.record.direction.hitRate - o.record.direction.alwaysUp >= 3 ? 'text-gain' : 'text-muted'">{{ o.record.direction.hitRate - o.record.direction.alwaysUp >= 3 ? 'Small edge' : 'No real edge' }}</td></tr>
                <tr class="border-t border-line"><td class="py-1.5 pr-3">… on days it leaned (≥ {{ Math.round(50 + o.record.direction.confident.edge * 100) }}% or ≤ {{ Math.round(50 - o.record.direction.confident.edge * 100) }}%)</td><td class="pr-3">{{ o.record.direction.confident.hitRate }}% right on {{ o.record.direction.confident.days }} days</td><td class="pr-3">—</td><td class="text-gain">Best use</td></tr>
                <tr class="border-t border-line"><td class="py-1.5 pr-3">Gap up when it said ≥ 50%</td><td class="pr-3">came {{ o.record.gapUp.happened ?? '—' }}% of {{ o.record.gapUp.days }} days</td><td class="pr-3">{{ o.record.gapUp.base }}% of all days</td><td :class="o.record.gapUp.days >= 30 ? 'text-gain' : 'text-muted'">{{ o.record.gapUp.days >= 30 ? 'Useful' : 'Few days' }}</td></tr>
                <tr class="border-t border-line"><td class="py-1.5 pr-3">Gap down when it said ≥ 50%</td><td class="pr-3">came {{ o.record.gapDown.happened ?? '—' }}% of {{ o.record.gapDown.days }} days</td><td class="pr-3">{{ o.record.gapDown.base }}% of all days</td><td :class="o.record.gapDown.days >= 30 ? 'text-gain' : 'text-muted'">{{ o.record.gapDown.days >= 30 ? 'Useful' : 'Rarely says it: few days' }}</td></tr>
                <tr class="border-t border-line"><td class="py-1.5 pr-3">After 9:15: close above the open</td><td class="pr-3">{{ o.record.intraday.hitRate }}% right</td><td class="pr-3">{{ o.record.intraday.base }}%</td><td class="text-loss">No edge: trade the open</td></tr>
                <tr class="border-t border-line"><td class="py-1.5 pr-3">Day size (high − low)</td><td class="pr-3">off by {{ o.record.range.mae }} pts on average · within ±30% on {{ o.record.range.within30 }}% of days</td><td class="pr-3">off by {{ o.record.range.naiveMae }} (last 14 days' average)</td><td class="text-muted">Rough guide</td></tr>
              </tbody>
            </table>
          </div>

          <div>
            <div class="label mb-1">Does the % mean what it says?</div>
            <div class="grid grid-cols-5 gap-1.5 text-center text-[11px]">
              <div v-for="b in o.record.direction.bins" :key="b.from" class="rounded-md bg-raised px-1 py-1.5">
                <div class="text-muted">said {{ Math.round(b.from * 100) }}–{{ Math.round(b.to * 100) }}%</div>
                <div class="num text-base font-semibold" :class="b.wentUp === null ? '' : b.wentUp >= 55 ? 'text-gain' : b.wentUp <= 45 ? 'text-loss' : ''">{{ b.wentUp ?? '—' }}%</div>
                <div class="text-muted">went up · {{ b.days }} days</div>
              </div>
            </div>
          </div>

          <div class="overflow-x-auto">
            <div class="label mb-1">Last 20 sessions: what it said vs what happened</div>
            <table class="num w-full text-[12px]">
              <thead class="text-left text-[10px] uppercase text-muted"><tr><th class="py-1 pr-2 font-medium">Session</th><th class="pr-2 font-medium">Said up</th><th class="pr-2 font-medium">Close</th><th class="pr-2 font-medium">Said gap up / down</th><th class="pr-2 font-medium">Open</th><th class="font-medium">Size said / actual</th></tr></thead>
              <tbody>
                <tr v-for="r in o.recent" :key="r.forDay" class="border-t border-line">
                  <td class="py-1 pr-2 font-sans">{{ dLabel(r.forDay) }}</td>
                  <td class="pr-2" :class="r.pUp >= 57 ? 'text-gain' : r.pUp <= 43 ? 'text-loss' : 'text-muted'">{{ Math.round(r.pUp) }}%</td>
                  <td class="pr-2"><span :class="r.actual.closePts >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(r.actual.closePts) }}</span>
                    <span v-if="Math.abs(r.pUp - 50) >= 7" class="ml-1" :class="(r.pUp > 50) === r.actual.up ? 'text-gain' : 'text-loss'">{{ (r.pUp > 50) === r.actual.up ? '✓' : '✗' }}</span></td>
                  <td class="pr-2 text-muted">{{ Math.round(r.pGapUp) }}% / {{ Math.round(r.pGapDown) }}%</td>
                  <td class="pr-2"><span :class="r.actual.gap === 'UP' ? 'text-gain' : r.actual.gap === 'DOWN' ? 'text-loss' : ''">{{ gapWord(r.actual.gap) }}</span> <span class="text-muted">{{ sgn(r.actual.gapPts) }}</span></td>
                  <td>{{ r.range }} / <span :class="Math.abs(r.actual.range - r.range) <= r.range * 0.3 ? '' : 'text-warn'">{{ Math.round(r.actual.range) }}</span></td>
                </tr>
              </tbody>
            </table>
            <p class="mt-1 text-[11px] text-muted">✓ / ✗ only on days it leaned (≥ 57% or ≤ 43%).</p>
          </div>
        </div>
      </template>

      <p class="text-[11px] text-muted">
        From NIFTY and India VIX daily candles (Upstox, NSE) and the S&P 500 (Yahoo). A model of the past, not a promise: news (RBI, Fed, results, war) can override it.
        It is right more often than a coin flip, not every day.
      </p>
    </div>
  </section>
</template>
