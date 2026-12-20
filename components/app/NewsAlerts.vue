<script setup lang="ts">
/**
 * Breaking-news alerts on every page: checks the market headlines every minute and pops an alert for new HIGH
 * (or HIGH + MEDIUM) impact stories, with the likely direction, a rough size from India VIX and, once candles
 * exist, what NIFTY actually did after it. Optional desktop notification and sound, so it reaches you on Groww.
 */
import type { MarketNewsItem } from '~/server/utils/news'

type Level = 'HIGH' | 'MEDIUM' | 'OFF'
const level = useLocalStorage<Level>('tj-news-alerts', 'HIGH')
const sound = useLocalStorage('tj-news-sound', true)
const desktop = useLocalStorage('tj-news-desktop', false)
const seen = useLocalStorage<string[]>('tj-news-seen', [])

const latest = ref<Map<string, MarketNewsItem>>(new Map())
const shown = ref<string[]>([])
const RANK = { HIGH: 2, MEDIUM: 1, LOW: 0 } as const
const FRESH = 30 * 60
let first = true

const qualifies = (n: MarketNewsItem) => level.value !== 'OFF' && !n.noise && RANK[n.impact] >= RANK[level.value] && n.time >= Date.now() / 1000 - FRESH

async function check() {
  if (level.value === 'OFF') return
  let items: MarketNewsItem[]
  try { items = (await $fetch<{ items: MarketNewsItem[] }>('/api/scanner/news')).items } catch { return }
  latest.value = new Map(items.map(n => [n.id, n]))
  const known = new Set(seen.value)
  // first check after opening the app: only what came in the last 10 minutes, so you aren't flooded
  const fresh = items.filter(n => !known.has(n.id) && qualifies(n) && (!first || n.time >= Date.now() / 1000 - 600))
  seen.value = [...items.map(n => n.id), ...seen.value.filter(id => !latest.value.has(id))].slice(0, 400)
  first = false
  for (const n of fresh.reverse()) {
    shown.value = [n.id, ...shown.value].slice(0, 4)
    notify(n)
  }
}
onMounted(() => { check(); unlockAudio() })
// hidden tabs still run this about once a minute, so alerts arrive while you're on Groww
useIntervalFn(check, 60_000)
watch(level, () => { first = true; check() })

/* ---- desktop notification and sound ---- */
async function enableDesktop() {
  if (!('Notification' in window)) return
  const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  desktop.value = p === 'granted'
}
let audio: AudioContext | null = null
function unlockAudio() {
  const go = () => { audio ??= new AudioContext(); window.removeEventListener('pointerdown', go) }
  window.addEventListener('pointerdown', go)
}
function beep(times: number) {
  if (!audio || !sound.value) return
  for (let i = 0; i < times; i++) {
    const o = audio.createOscillator()
    const g = audio.createGain()
    o.frequency.value = 880
    const t = audio.currentTime + i * 0.22
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.2)
  }
}
function notify(n: MarketNewsItem) {
  beep(n.impact === 'HIGH' ? 3 : 1)
  if (desktop.value && 'Notification' in window && Notification.permission === 'granted') {
    const nt = new Notification(`${n.impact === 'HIGH' ? '⚠ HIGH' : 'MEDIUM'} · ${n.category ?? 'Market news'}${dirWord(n) ? ` · ${dirWord(n)}` : ''}`, { body: `${n.title}\n${sizeText(n)}`, tag: n.id, requireInteraction: n.impact === 'HIGH' })
    nt.onclick = () => { window.focus(); window.open(n.link, '_blank', 'noopener'); nt.close() }
  }
}

const cards = computed(() => shown.value.map(id => latest.value.get(id)).filter(Boolean) as MarketNewsItem[])
const dismiss = (id: string) => { shown.value = shown.value.filter(x => x !== id) }
const dirWord = (n: MarketNewsItem) => (n.direction === 'UP' ? 'NIFTY may go up' : n.direction === 'DOWN' ? 'NIFTY may fall' : '')
const sizeText = (n: MarketNewsItem) => (n.expected ? `Rough size: ${n.expected.lo}–${n.expected.hi} pts (today's normal day ≈ ${n.expected.day} pts, from VIX)` : '')
const ago = (t: number) => { const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60)); return m < 1 ? 'just now' : `${m} min ago` }
const sgn = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}`

defineExpose({ level, sound, desktop, enableDesktop })
</script>

<template>
  <div class="pointer-events-none fixed right-4 top-16 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="assertive">
    <div v-for="n in cards" :key="n.id" class="card pointer-events-auto border-l-4 p-3 shadow-xl" :class="n.impact === 'HIGH' ? 'border-l-loss' : 'border-l-warn'" role="alert">
      <div class="flex items-start justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span class="rounded px-1.5 py-0.5 font-semibold" :class="n.impact === 'HIGH' ? 'bg-loss/15 text-loss' : 'bg-warn/15 text-warn'">{{ n.impact }} impact</span>
          <span v-if="n.category" class="rounded bg-raised px-1.5 py-0.5">{{ n.category }}</span>
          <span class="text-muted">{{ n.publisher }} · {{ ago(n.time) }}</span>
        </div>
        <button class="text-muted hover:text-ink" aria-label="Dismiss" @click="dismiss(n.id)"><UiIcon name="x" :size="14" /></button>
      </div>
      <a :href="n.link" target="_blank" rel="noopener noreferrer" class="mt-1.5 block text-[13px] font-medium leading-snug hover:text-brand">{{ n.title }}</a>
      <div v-if="dirWord(n)" class="mt-1.5 text-[12px] font-medium" :class="n.direction === 'UP' ? 'text-gain' : 'text-loss'">{{ n.direction === 'UP' ? '▲' : '▼' }} {{ dirWord(n) }} (from the headline's words)</div>
      <div v-if="n.expected" class="num mt-1 text-[11px] text-muted">{{ sizeText(n) }}</div>
      <div v-if="n.reaction && n.reaction.after5 !== null" class="num mt-1 text-[11px]">
        NIFTY since: <span :class="n.reaction.after5 >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(n.reaction.after5) }} in 5m</span>
        <template v-if="n.reaction.after15 !== null"> · <span :class="n.reaction.after15 >= 0 ? 'text-gain' : 'text-loss'">{{ sgn(n.reaction.after15) }} in 15m</span></template>
        <template v-if="n.reaction.before15 !== null && Math.abs(n.reaction.before15) >= 25"> · moved {{ sgn(n.reaction.before15) }} in the 15m before</template>
      </div>
      <div class="mt-1.5 text-[10px] text-muted">Read the story first. Big news can jump straight through a zone: wait for the first 5m candle to close, keep the stop.</div>
    </div>
  </div>
</template>
