<script setup lang="ts">
/**
 * Market headlines (ET, Business Standard, Mint, Yahoo) with an impact label, likely direction, a rough size from
 * India VIX and what NIFTY did after each one; India VIX; and the settings for breaking-news alerts.
 */
import type { MarketNewsItem } from '~/server/utils/news'

interface NewsResp { items: MarketNewsItem[]; vix: { value: number; prev: number | null } | null; dayMove: number | null; sources: { publisher: string; ok: boolean }[] }

const data = ref<NewsResp | null>(null)
const error = ref<string | null>(null)
const loading = ref(false)
async function load() {
  loading.value = true
  try { data.value = await $fetch<NewsResp>('/api/scanner/news'); error.value = null } catch (e: any) { error.value = e?.data?.statusMessage ?? e?.message ?? 'Could not load news' } finally { loading.value = false }
}
onMounted(load)
useIntervalFn(load, 60_000)

// alert settings (shared with the alert pop-ups on every page)
const level = useLocalStorage<'HIGH' | 'MEDIUM' | 'OFF'>('tj-news-alerts', 'HIGH')
const sound = useLocalStorage('tj-news-sound', true)
const desktop = useLocalStorage('tj-news-desktop', false)
const perm = ref<string>('default')
onMounted(() => { perm.value = 'Notification' in window ? Notification.permission : 'unsupported' })
async function toggleDesktop() {
  if (desktop.value) { desktop.value = false; return }
  if (!('Notification' in window)) return
  perm.value = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  desktop.value = perm.value === 'granted'
}

const importantOnly = useLocalStorage('tj-news-important', false)
const list = computed(() => (data.value?.items ?? []).filter(n => !importantOnly.value || (n.impact !== 'LOW' && !n.noise)))

const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60))
  if (m < 60) return `${m}m ago`
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`
  return new Date(t * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
}
const sgn = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`
const IMPACT_TONE = { HIGH: 'bg-loss/15 text-loss', MEDIUM: 'bg-warn/15 text-warn', LOW: 'bg-raised text-muted' } as const
const vixNote = computed(() => {
  const v = data.value?.vix?.value
  if (v === undefined) return ''
  return v >= 20 ? 'High: bigger swings, zones break more often. Use a smaller size.' : v >= 15 ? 'Normal.' : 'Calm: smaller moves, targets take longer.'
})
</script>

<template>
  <div class="card p-4">
    <div class="flex items-center justify-between">
      <h3 class="text-base font-semibold">Market news</h3>
      <button class="btn-ghost px-2 py-1 text-xs" :disabled="loading" aria-label="Refresh news" @click="load"><UiIcon name="refresh" :size="14" :class="loading ? 'animate-spin' : ''" /></button>
    </div>
    <div v-if="data?.vix" class="mt-3 flex items-baseline justify-between rounded-lg bg-raised px-3 py-2">
      <div>
        <div class="label">India VIX</div>
        <div class="text-[11px] text-muted">{{ vixNote }}<template v-if="data.dayMove"> Normal day ≈ ±{{ data.dayMove }} pts.</template></div>
      </div>
      <div class="text-right">
        <div class="num text-lg font-semibold">{{ data.vix.value.toFixed(2) }}</div>
        <div v-if="data.vix.prev" class="num text-[11px]" :class="data.vix.value > data.vix.prev ? 'text-loss' : 'text-gain'">
          {{ data.vix.value > data.vix.prev ? '+' : '' }}{{ (data.vix.value - data.vix.prev).toFixed(2) }}
        </div>
      </div>
    </div>

    <div class="mt-3 rounded-lg border border-line p-2.5 text-[12px]">
      <div class="flex flex-wrap items-center gap-1">
        <span class="label mr-1">Alerts</span>
        <button v-for="o in ([['HIGH', 'High only'], ['MEDIUM', 'High + medium'], ['OFF', 'Off']] as const)" :key="o[0]" class="pill" :class="level === o[0] ? 'pill-on' : ''" @click="level = o[0]">{{ o[1] }}</button>
      </div>
      <div class="mt-1.5 flex flex-wrap items-center gap-1">
        <button class="pill" :class="sound ? 'pill-on' : ''" @click="sound = !sound">Sound</button>
        <button class="pill" :class="desktop ? 'pill-on' : ''" :disabled="perm === 'denied' || perm === 'unsupported'" @click="toggleDesktop">Desktop pop-up</button>
        <span v-if="perm === 'denied'" class="text-[11px] text-loss">Blocked in browser settings</span>
      </div>
      <p class="mt-1.5 text-[11px] text-muted">Checked every minute while this app is open in a tab (also in the background). Desktop pop-ups reach you while you're on Groww.</p>
    </div>

    <div class="mt-3 flex items-center justify-between">
      <label class="flex items-center gap-1.5 text-[12px]"><input v-model="importantOnly" type="checkbox" class="accent-brand"> Important only</label>
      <span v-if="data" class="text-[11px] text-muted">{{ data.sources.filter(s => s.ok).map(s => s.publisher).join(', ') }}, Yahoo</span>
    </div>
    <p v-if="error" class="mt-3 text-xs text-loss">{{ error }}</p>
    <ul class="mt-1 max-h-[620px] divide-y divide-line overflow-y-auto">
      <li v-for="n in list" :key="n.id" class="py-2.5" :class="n.noise ? 'opacity-60' : ''">
        <div class="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span v-if="!n.noise" class="rounded px-1.5 py-0.5 font-medium" :class="IMPACT_TONE[n.impact]" :title="n.why.join(' · ')">{{ n.impact }}</span>
          <span v-if="n.category" class="rounded bg-raised px-1.5 py-0.5">{{ n.category }}</span>
          <span v-if="n.direction" :class="n.direction === 'UP' ? 'text-gain' : 'text-loss'">{{ n.direction === 'UP' ? '▲ may lift NIFTY' : '▼ may weigh on NIFTY' }}</span>
        </div>
        <a :href="n.link" target="_blank" rel="noopener noreferrer" class="text-[13px] leading-snug hover:text-brand">{{ n.title }}</a>
        <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          <span>{{ n.publisher }}</span><span>·</span><span>{{ ago(n.time) }}</span>
          <template v-if="n.expected && n.impact !== 'LOW'"><span>·</span><span class="num">size ~{{ n.expected.lo }}–{{ n.expected.hi }} pts</span></template>
        </div>
        <div v-if="n.reaction && n.reaction.after5 !== null" class="num mt-0.5 text-[11px]">
          NIFTY after:
          <span :class="n.reaction.after5 >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(n.reaction.after5) }} (5m)</span>
          <template v-if="n.reaction.after15 !== null"> · <span :class="n.reaction.after15 >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(n.reaction.after15) }} (15m)</span></template>
          <template v-if="n.reaction.after30 !== null"> · <span :class="n.reaction.after30 >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(n.reaction.after30) }} (30m)</span></template>
          <span v-if="n.reaction.before15 !== null && Math.abs(n.reaction.before15) >= 25" class="text-muted"> · already {{ sgn(n.reaction.before15) }} in the 15m before</span>
        </div>
      </li>
    </ul>
    <p class="mt-2 text-[11px] text-muted">
      Impact and direction come from the headline's words (hover the badge to see which), not a forecast. "Size" is a rough range from India VIX.
      "NIFTY after" is what actually happened, from 1m candles. Free feeds arrive 1–5 minutes after the event, and price often moves first. RBI, Fed, budget or big FII days can gap price straight through a zone.
    </p>
  </div>
</template>
