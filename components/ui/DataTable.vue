<script setup lang="ts" generic="T extends Record<string, any>">
/**
 * Server-side table: the parent owns the data and fetching, and this component emits sort/page changes.
 * Cells can be customised with  <template #cell-<key>="{ row }">.
 */
export interface Column { key: string; label: string; sortable?: boolean; align?: 'left' | 'right' | 'center'; class?: string }

const props = withDefaults(defineProps<{
  columns: Column[]; rows: T[]; total: number; page: number; size: number
  sort?: string; order?: 'asc' | 'desc'; loading?: boolean; error?: string | null
  rowKey?: string; emptyTitle?: string; emptyDescription?: string; clickable?: boolean
}>(), { rowKey: 'id', emptyTitle: 'Nothing here yet', order: 'desc' })

const emit = defineEmits<{ (e: 'update:page', v: number): void; (e: 'sort', key: string, order: 'asc' | 'desc'): void; (e: 'row-click', row: T): void; (e: 'retry'): void }>()

const pages = computed(() => Math.max(1, Math.ceil(props.total / props.size)))
const fromIdx = computed(() => (props.total === 0 ? 0 : (props.page - 1) * props.size + 1))
const toIdx = computed(() => Math.min(props.total, props.page * props.size))

function toggleSort(c: Column) {
  if (!c.sortable) return
  const next = props.sort === c.key && props.order === 'desc' ? 'asc' : 'desc'
  emit('sort', c.key, next)
}
const alignClass = (a?: string) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left')
</script>

<template>
  <div class="card overflow-hidden">
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-[13px]">
        <thead>
          <tr class="border-b border-line bg-raised/50">
            <th v-for="c in columns" :key="c.key" class="label whitespace-nowrap px-4 py-2.5 font-medium" :class="[alignClass(c.align), c.sortable ? 'cursor-pointer select-none hover:text-ink' : '']" @click="toggleSort(c)">
              <span class="inline-flex items-center gap-1">
                {{ c.label }}
                <UiIcon v-if="c.sortable" :name="sort === c.key ? (order === 'asc' ? 'chevronDown' : 'chevronDown') : 'sort'" :size="12" :class="sort === c.key ? (order === 'asc' ? 'rotate-180 text-ink' : 'text-ink') : 'opacity-40'" />
              </span>
            </th>
          </tr>
        </thead>
        <tbody v-if="loading && !rows.length">
          <tr v-for="i in 6" :key="i" class="border-b border-line/60">
            <td v-for="c in columns" :key="c.key" class="px-4 py-3"><div class="h-3.5 animate-pulse rounded bg-raised" :class="c.align === 'right' ? 'ml-auto w-16' : 'w-24'" /></td>
          </tr>
        </tbody>
        <tbody v-else-if="rows.length" :class="loading ? 'opacity-60' : ''">
          <tr v-for="row in rows" :key="row[rowKey]" class="border-b border-line/60 transition last:border-0" :class="clickable ? 'cursor-pointer hover:bg-raised/60' : ''" @click="clickable && emit('row-click', row)">
            <td v-for="c in columns" :key="c.key" class="whitespace-nowrap px-4 py-2.5" :class="[alignClass(c.align), c.class]">
              <slot :name="`cell-${c.key}`" :row="row" :value="row[c.key]">{{ row[c.key] ?? '—' }}</slot>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <UiEmptyState v-if="error && !loading" tone="error" title="Couldn't load data" :description="error">
      <button class="btn-outline" @click="emit('retry')">Retry</button>
    </UiEmptyState>
    <UiEmptyState v-else-if="!rows.length && !loading" :title="emptyTitle" :description="emptyDescription"><slot name="empty" /></UiEmptyState>

    <div v-if="total > 0" class="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-muted">
      <span class="num">{{ fromIdx }}–{{ toIdx }} of {{ total }}</span>
      <div class="flex items-center gap-1">
        <button class="btn-ghost px-2 py-1" :disabled="page <= 1 || loading" aria-label="Previous page" @click="emit('update:page', page - 1)"><UiIcon name="chevronLeft" :size="14" /></button>
        <span class="num px-2">{{ page }} / {{ pages }}</span>
        <button class="btn-ghost px-2 py-1" :disabled="page >= pages || loading" aria-label="Next page" @click="emit('update:page', page + 1)"><UiIcon name="chevronRight" :size="14" /></button>
      </div>
    </div>
  </div>
</template>
