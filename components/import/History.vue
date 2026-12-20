<script setup lang="ts">
import type { Paged } from '~/types/domain'
import type { ImportJob, ImportJobDetail, ImportJobStatus, ImportRowStatus } from '~/types/reports'
import type { Column } from '~/components/ui/DataTable.vue'

const { call } = useApi()
const page = ref(1)
const size = 10
const data = ref<Paged<ImportJob> | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try { data.value = await call<Paged<ImportJob>>('import.list', { query: { page: page.value, size, sort: 'createdAt', order: 'desc' }, hideSnackbar: true }) }
  catch (e) { error.value = apiErrorMessage(e) }
  finally { loading.value = false }
}
watch(page, load)
onMounted(load)
defineExpose({ reload: () => { page.value = 1; return load() } })

const columns: Column[] = [
  { key: 'createdAt', label: 'Uploaded' }, { key: 'fileName', label: 'File' }, { key: 'status', label: 'Status' },
  { key: 'totalRows', label: 'Rows', align: 'right' }, { key: 'importedRows', label: 'Imported', align: 'right' },
  { key: 'invalidRows', label: 'Invalid', align: 'right' }, { key: 'duplicateRows', label: 'Duplicates', align: 'right' },
]
const statusTone: Record<ImportJobStatus, string> = { PREVIEWED: 'bg-warn/10 text-warn', COMMITTED: 'bg-gain/10 text-gain', FAILED: 'bg-loss/10 text-loss' }
const rowTone: Record<ImportRowStatus, string> = { VALID: 'text-gain', INVALID: 'text-loss', DUPLICATE: 'text-warn' }

const detailOpen = ref(false)
const detail = ref<(ImportJobDetail & { warnings?: string[] }) | null>(null)
const detailLoading = ref(false)
async function open(row: ImportJob) {
  detailOpen.value = true
  detail.value = null
  detailLoading.value = true
  try { detail.value = await call<ImportJobDetail>('import.get', { query: { id: row.id } }) }
  catch { detailOpen.value = false }
  finally { detailLoading.value = false }
}
</script>

<template>
  <section>
    <div class="mb-2 flex items-center justify-between">
      <h2 class="font-semibold">Import history</h2>
      <button class="btn-ghost px-2.5 py-1 text-xs" :disabled="loading" aria-label="Refresh import history" @click="load">Refresh</button>
    </div>
    <UiDataTable
      :columns="columns" :rows="data?.items ?? []" :total="data?.total ?? 0" :page="page" :size="size"
      :loading="loading" :error="error" clickable empty-title="No imports yet" empty-description="Your uploaded files will be listed here."
      @update:page="page = $event" @retry="load" @row-click="open($event as ImportJob)"
    >
      <template #cell-createdAt="{ row }"><span class="num">{{ dateTime(row.createdAt) }}</span></template>
      <template #cell-fileName="{ row }"><span class="font-medium">{{ row.fileName }}</span></template>
      <template #cell-status="{ row }"><span class="whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold" :class="statusTone[row.status as ImportJobStatus]">{{ row.status }}</span></template>
      <template #cell-totalRows="{ row }"><span class="num">{{ row.totalRows }}</span></template>
      <template #cell-importedRows="{ row }"><span class="num text-gain">{{ row.importedRows }}</span></template>
      <template #cell-invalidRows="{ row }"><span class="num" :class="row.invalidRows ? 'text-loss' : 'text-muted'">{{ row.invalidRows }}</span></template>
      <template #cell-duplicateRows="{ row }"><span class="num" :class="row.duplicateRows ? 'text-warn' : 'text-muted'">{{ row.duplicateRows }}</span></template>
    </UiDataTable>

    <UiModal v-model="detailOpen" :title="detail ? detail.fileName : 'Import details'" width="max-w-3xl" drawer>
      <div v-if="detailLoading" class="space-y-2"><div v-for="i in 6" :key="i" class="h-8 animate-pulse rounded bg-raised" /></div>
      <div v-else-if="detail" class="space-y-4">
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-lg bg-raised p-3"><div class="label">Rows</div><div class="num mt-1 text-lg font-semibold">{{ detail.totalRows }}</div></div>
          <div class="rounded-lg bg-raised p-3"><div class="label">Imported</div><div class="num mt-1 text-lg font-semibold text-gain">{{ detail.importedRows }}</div></div>
          <div class="rounded-lg bg-raised p-3"><div class="label">Invalid</div><div class="num mt-1 text-lg font-semibold text-loss">{{ detail.invalidRows }}</div></div>
          <div class="rounded-lg bg-raised p-3"><div class="label">Duplicates</div><div class="num mt-1 text-lg font-semibold text-warn">{{ detail.duplicateRows }}</div></div>
        </div>
        <div class="text-xs text-muted">Uploaded {{ dateTime(detail.createdAt) }}<template v-if="detail.committedAt"> · committed {{ dateTime(detail.committedAt) }}</template></div>
        <ul v-if="detail.warnings?.length" class="space-y-1 text-xs text-warn">
          <li v-for="w in detail.warnings" :key="w" class="flex items-start gap-2"><UiIcon name="alert" :size="14" class="mt-px shrink-0" /> {{ w }}</li>
        </ul>
        <p v-if="detail.rows.length < detail.totalRows" class="text-xs text-muted">Showing {{ detail.rows.length }} of {{ detail.totalRows }} rows. Problem rows are kept first.</p>
        <div class="overflow-x-auto rounded-lg border border-line">
          <table class="w-full text-[12px]">
            <thead><tr class="bg-raised/60 text-left"><th class="label px-3 py-2">#</th><th class="label px-3 py-2">Status</th><th class="label px-3 py-2">Symbol</th><th class="label px-3 py-2">Side</th><th class="label px-3 py-2">Entry</th><th class="label px-3 py-2">Reason</th></tr></thead>
            <tbody>
              <tr v-for="r in detail.rows" :key="r.rowNumber" class="border-t border-line/60">
                <td class="num px-3 py-1.5 text-muted">{{ r.rowNumber }}</td>
                <td class="px-3 py-1.5 font-semibold" :class="rowTone[r.status]">{{ r.status }}</td>
                <td class="px-3 py-1.5">{{ r.data.symbol || '—' }}</td>
                <td class="px-3 py-1.5">{{ r.data.direction || '—' }}</td>
                <td class="num px-3 py-1.5">{{ r.data.entryAt ? dateTime(r.data.entryAt) : '—' }}</td>
                <td class="min-w-[180px] px-3 py-1.5 text-muted">{{ r.reasons.join('; ') || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </UiModal>
  </section>
</template>
