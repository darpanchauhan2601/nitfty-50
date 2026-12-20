<script setup lang="ts">
import type { DailyNote, Mood } from '~/types/planning'
import { istShift, istToday } from '~/utils/format'

const { call } = useApi()
const day = ref(istToday())

const blank = (d: string): DailyNote => ({ date: d, preMarketPlan: '', postMarketReview: '', mood: null, lessons: '', updatedAt: null })
const note = ref<DailyNote>(blank(day.value))
const saved = ref<string>('')
const loading = ref(false)
const loadErr = ref<string | null>(null)
const busy = ref(false)

const snapshot = (n: DailyNote) => JSON.stringify([n.preMarketPlan ?? '', n.postMarketReview ?? '', n.mood, n.lessons ?? ''])
const dirty = computed(() => snapshot(note.value) !== saved.value)

async function load() {
  loading.value = true
  loadErr.value = null
  try {
    const n = await call<DailyNote | null>('dailynote.get', { query: { date: day.value }, hideSnackbar: true })
    note.value = n ? { ...blank(day.value), ...n, preMarketPlan: n.preMarketPlan ?? '', postMarketReview: n.postMarketReview ?? '', lessons: n.lessons ?? '' } : blank(day.value)
  } catch (e: any) {
    if ((e?.statusCode ?? e?.response?.status) === 404) note.value = blank(day.value)
    else { loadErr.value = apiErrorMessage(e); note.value = blank(day.value) }
  } finally {
    saved.value = snapshot(note.value)
    loading.value = false
  }
}
onMounted(load)
watch(day, load)

async function save() {
  busy.value = true
  try {
    const n = note.value
    const out = await call<DailyNote>('dailynote.save', {
      body: { date: day.value, preMarketPlan: n.preMarketPlan?.trim() || null, postMarketReview: n.postMarketReview?.trim() || null, mood: n.mood, lessons: n.lessons?.trim() || null },
      save: true,
    })
    note.value = { ...blank(day.value), ...out, preMarketPlan: out.preMarketPlan ?? '', postMarketReview: out.postMarketReview ?? '', lessons: out.lessons ?? '' }
    saved.value = snapshot(note.value)
  } finally { busy.value = false }
}

const moods: { v: Mood; l: string; c: string }[] = [
  { v: 'GREAT', l: 'Great', c: 'text-gain border-gain/50 bg-gain/10' },
  { v: 'GOOD', l: 'Good', c: 'text-gain border-gain/30' },
  { v: 'NEUTRAL', l: 'Neutral', c: 'text-ink border-line' },
  { v: 'POOR', l: 'Poor', c: 'text-warn border-warn/40' },
  { v: 'BAD', l: 'Bad', c: 'text-loss border-loss/40 bg-loss/10' },
]
const isToday = computed(() => day.value === istToday())
</script>

<template>
  <section class="card flex flex-col">
    <div class="flex items-center gap-2 border-b border-line px-4 py-3">
      <h2 class="font-semibold">Daily note</h2>
      <div class="ml-auto flex items-center gap-1">
        <button class="btn-ghost p-1.5" aria-label="Previous day" @click="day = istShift(day, -1)"><UiIcon name="chevronLeft" :size="16" /></button>
        <input v-model="day" type="date" class="field w-[9.5rem] py-1 text-xs" :max="istToday()">
        <button class="btn-ghost p-1.5" aria-label="Next day" :disabled="isToday" @click="day = istShift(day, 1)"><UiIcon name="chevronRight" :size="16" /></button>
      </div>
    </div>
    <div v-if="loadErr" class="mx-4 mt-3 rounded-lg border border-loss/30 bg-loss/10 px-3 py-2 text-xs text-loss">{{ loadErr }}</div>
    <form class="space-y-4 p-4" :class="loading ? 'pointer-events-none opacity-60' : ''" @submit.prevent="save">
      <div>
        <div class="label">Mood</div>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <button v-for="m in moods" :key="m.v" type="button" class="rounded-full border px-2.5 py-1 text-xs transition" :class="note.mood === m.v ? m.c : 'border-line text-muted hover:text-ink'" @click="note.mood = note.mood === m.v ? null : m.v">{{ m.l }}</button>
        </div>
      </div>
      <label class="block">
        <span class="label">Pre-market plan</span>
        <textarea v-model="note.preMarketPlan" rows="4" class="field mt-1.5 resize-y" placeholder="Bias, key levels, events, what you will and won't trade…" />
      </label>
      <label class="block">
        <span class="label">Post-market review</span>
        <textarea v-model="note.postMarketReview" rows="4" class="field mt-1.5 resize-y" placeholder="What happened vs the plan? What did you do well?" />
      </label>
      <label class="block">
        <span class="label">Lessons</span>
        <textarea v-model="note.lessons" rows="3" class="field mt-1.5 resize-y" placeholder="One thing to repeat, one thing to stop." />
      </label>
      <div class="flex items-center justify-between">
        <span class="text-[11px] text-muted">{{ note.updatedAt ? `Saved ${dateTime(note.updatedAt)}` : 'Not saved yet' }}</span>
        <button type="submit" class="btn-primary" :disabled="!dirty || busy || loading">{{ busy ? 'Saving…' : 'Save note' }}</button>
      </div>
    </form>
  </section>
</template>
