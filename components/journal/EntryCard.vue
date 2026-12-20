<script setup lang="ts">
import { MISTAKE_LABELS, type JournalListItem } from '~/types/planning'

defineProps<{ entry: JournalListItem }>()

const meter = (v: number | null) => (v === null ? 0 : Math.max(0, Math.min(10, v)) * 10)
</script>

<template>
  <NuxtLink :to="`/trades/${entry.tradeId}`" class="card group block p-4 transition hover:border-brand/40">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span class="rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="entry.direction === 'BUY' ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'">{{ entry.direction }}</span>
      <span class="font-semibold group-hover:text-brand">{{ entry.symbol }}</span>
      <span v-if="entry.strategyName" class="text-xs text-muted">· {{ entry.strategyName }}</span>
      <span v-if="entry.tradeStatus !== 'CLOSED'" class="rounded bg-raised px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted">{{ entry.tradeStatus }}</span>
      <span class="ml-auto text-xs text-muted">{{ dateTime(entry.openedAt) }}</span>
      <UiPnl :value="entry.netPnl" class="text-[15px]" />
    </div>

    <div class="mt-3 grid gap-3 md:grid-cols-3">
      <div>
        <div class="label">Why I entered</div>
        <p class="mt-1 line-clamp-3 text-[13px]" :class="entry.entryReason ? '' : 'italic text-muted'">{{ entry.entryReason || 'Not written' }}</p>
      </div>
      <div>
        <div class="label">Why I exited</div>
        <p class="mt-1 line-clamp-3 text-[13px]" :class="entry.exitReason ? '' : 'italic text-muted'">{{ entry.exitReason || 'Not written' }}</p>
      </div>
      <div>
        <div class="label">Lesson</div>
        <p class="mt-1 line-clamp-3 text-[13px]" :class="entry.lessons ? '' : 'italic text-muted'">{{ entry.lessons || 'Not written' }}</p>
      </div>
    </div>

    <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <span v-if="entry.followedPlan === true" class="inline-flex items-center gap-1 rounded-full bg-gain/15 px-2 py-0.5 text-[11px] font-medium text-gain"><UiIcon name="check" :size="12" /> Followed plan</span>
      <span v-else-if="entry.followedPlan === false" class="inline-flex items-center gap-1 rounded-full bg-loss/15 px-2 py-0.5 text-[11px] font-medium text-loss"><UiIcon name="x" :size="12" /> Broke plan</span>
      <span v-if="entry.emotionallyStable === false" class="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-medium text-warn">Not emotionally stable</span>
      <span v-for="m in entry.mistakes" :key="m" class="rounded-full border border-loss/30 px-2 py-0.5 text-[11px] text-loss">{{ MISTAKE_LABELS[m] ?? m }}</span>
      <div class="ml-auto flex items-center gap-4 text-[11px] text-muted">
        <div v-if="entry.confidence !== null" class="flex items-center gap-1.5" :title="`Confidence ${entry.confidence}/10`">
          Confidence
          <span class="h-1 w-14 overflow-hidden rounded-full bg-raised"><span class="block h-full bg-brand" :style="{ width: `${meter(entry.confidence)}%` }" /></span>
          <span class="num text-ink">{{ entry.confidence }}</span>
        </div>
        <div v-if="entry.fearGreed !== null" class="flex items-center gap-1.5" :title="`1 = fear, 10 = greed`">
          Fear
          <span class="relative h-1 w-14 rounded-full bg-gradient-to-r from-sky-400/60 via-raised to-warn/70"><span class="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 rounded bg-ink" :style="{ left: `${meter(entry.fearGreed)}%` }" /></span>
          Greed
        </div>
      </div>
    </div>
  </NuxtLink>
</template>
