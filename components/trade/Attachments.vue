<script setup lang="ts">
/**
 * Trade screenshots and files.
 * Flow: images are shrunk in the browser (max 1600 px, JPEG) → attachment.upload saves the file as its own 'file'
 * record through save-data → the trade record keeps only a reference (fileId). Files are fetched one by one by id.
 */
import type { Attachment, AttachmentKind } from '~/types/domain'
import { ATTACHMENT_KINDS } from '~/types/domain'

const props = defineProps<{ tradeId: string }>()
const emit = defineEmits<{ (e: 'count', n: number): void }>()
const { call } = useApi()
const ui = useUiStore()

const MAX_BYTES = 20 * 1024 * 1024 // before compression; PDFs must be ≤ 5 MB
const ACCEPT = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf']

const items = ref<Attachment[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)
const kind = ref<AttachmentKind>('ENTRY_CHART')
const uploads = ref<{ id: number; name: string; progress: 'reading' | 'uploading' | 'error'; error?: string }[]>([])
const dragOver = ref(false)
const viewer = ref<Attachment | null>(null)
const viewerOpen = computed({ get: () => !!viewer.value, set: (v) => { if (!v) viewer.value = null } })
const fileInput = ref<HTMLInputElement | null>(null)
let upSeq = 0

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const res = await call<Attachment[] | { items: Attachment[] }>('attachment.list', { query: { tradeId: props.tradeId }, hideSnackbar: true })
    items.value = Array.isArray(res) ? res : res.items
    emit('count', items.value.length)
  } catch (e) { loadError.value = apiErrorMessage(e) } finally { loading.value = false }
}
onMounted(load)

const grouped = computed(() => ATTACHMENT_KINDS.map(k => ({ ...k, items: items.value.filter(a => a.kind === k.v) })).filter(g => g.items.length))

async function uploadOne(file: File) {
  const id = ++upSeq
  if (!ACCEPT.includes(file.type)) { ui.toast(`${file.name}: only PNG, JPG, WebP, GIF or PDF`, 'warning'); return }
  if (file.size > MAX_BYTES) { ui.toast(`${file.name} is larger than 10 MB`, 'warning'); return }
  const name = file.name || `screenshot-${Date.now()}.png`
  uploads.value.push({ id, name, progress: 'reading' })
  const setState = (p: 'reading' | 'uploading' | 'error', error?: string) => { const u = uploads.value.find(x => x.id === id); if (u) { u.progress = p; u.error = error } }
  try {
    const isImg = file.type.startsWith('image/') && file.type !== 'image/gif'
    const out = isImg ? await shrinkImage(file) : { base64: await readBase64(file), contentType: file.type }
    if (out.base64.length * 0.75 > 5 * 1024 * 1024) throw new Error('File is larger than 5 MB')
    setState('uploading')
    const fileName = isImg ? name.replace(/\.[a-z0-9]+$/i, '') + '.jpg' : name
    const saved = await call<Attachment>('attachment.upload', { body: { tradeId: props.tradeId, kind: kind.value, fileName, contentType: out.contentType, sizeBytes: Math.round(out.base64.length * 0.75), caption: null, base64: out.base64 }, hideSnackbar: true })
    items.value = [saved, ...items.value]
    emit('count', items.value.length)
    uploads.value = uploads.value.filter(u => u.id !== id)
  } catch (e: any) {
    setState('error', e?.data ? apiErrorMessage(e) : e?.message ?? 'Upload failed')
  }
}
/** Image → JPEG, longest side ≤ 1600 px, ~150–400 KB. */
async function shrinkImage(file: File): Promise<{ base64: string; contentType: string }> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  bmp.close?.()
  let q = 0.82, url = canvas.toDataURL('image/jpeg', q)
  while (url.length > 700_000 && q > 0.5) { q -= 0.1; url = canvas.toDataURL('image/jpeg', q) }
  return { base64: url.replace(/^data:[^,]*,/, ''), contentType: 'image/jpeg' }
}
/** File → base64 (without the data: prefix). */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error('Could not read the file'))
    r.readAsDataURL(file)
  })
}
function onFiles(list: FileList | File[] | null | undefined) {
  if (!list) return
  for (const f of Array.from(list)) uploadOne(f)
  if (fileInput.value) fileInput.value.value = ''
}
function onDrop(e: DragEvent) { dragOver.value = false; onFiles(e.dataTransfer?.files) }
function onPaste(e: ClipboardEvent) {
  const files = Array.from(e.clipboardData?.items ?? []).filter(i => i.kind === 'file').map(i => i.getAsFile()).filter((f): f is File => !!f)
  if (files.length) { e.preventDefault(); onFiles(files) }
}
onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))

async function remove(a: Attachment) {
  if (!(await ui.confirm({ title: 'Delete attachment?', message: `${a.fileName} will be removed from this trade.`, confirmText: 'Delete', danger: true }))) return
  try {
    await call('attachment.delete', { body: { id: a.id }, delete: true })
    items.value = items.value.filter(x => x.id !== a.id)
    emit('count', items.value.length)
    if (viewer.value?.id === a.id) viewer.value = null
  } catch { /* toast shown */ }
}
const isImage = (a: Attachment) => a.contentType.startsWith('image/')
const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
</script>

<template>
  <div class="p-5">
    <div
      class="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-8 text-center transition"
      :class="dragOver ? 'border-brand bg-brand/5' : 'border-line'"
      @dragover.prevent="dragOver = true" @dragleave="dragOver = false" @drop.prevent="onDrop"
    >
      <UiIcon name="upload" :size="22" class="text-muted" />
      <div class="text-[13px]">Drop screenshots here, <button type="button" class="text-brand hover:underline" @click="fileInput?.click()">browse</button>, or paste with <kbd class="rounded border border-line bg-raised px-1 text-xs">Ctrl V</kbd></div>
      <div class="flex items-center gap-2 text-xs text-muted">
        Save as
        <select v-model="kind" class="field w-auto py-1 text-xs"><option v-for="k in ATTACHMENT_KINDS" :key="k.v" :value="k.v">{{ k.l }}</option></select>
        · Images are compressed automatically · PDF up to 5 MB
      </div>
      <input ref="fileInput" type="file" multiple :accept="ACCEPT.join(',')" class="hidden" @change="onFiles(($event.target as HTMLInputElement).files)">
    </div>

    <ul v-if="uploads.length" class="mt-3 space-y-1.5">
      <li v-for="u in uploads" :key="u.id" class="flex items-center justify-between gap-3 rounded-lg bg-raised px-3 py-2 text-xs">
        <span class="truncate">{{ u.name }}</span>
        <span v-if="u.progress === 'error'" class="flex items-center gap-2 text-loss">{{ u.error }} <button class="text-muted hover:text-ink" aria-label="Dismiss" @click="uploads = uploads.filter(x => x.id !== u.id)"><UiIcon name="x" :size="12" /></button></span>
        <span v-else class="text-muted">{{ u.progress === 'reading' ? 'Reading…' : 'Uploading…' }}</span>
      </li>
    </ul>

    <div v-if="loading" class="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4"><div v-for="i in 4" :key="i" class="aspect-video animate-pulse rounded-lg bg-raised" /></div>
    <UiEmptyState v-else-if="loadError" tone="error" title="Couldn't load attachments" :description="loadError"><button class="btn-outline" @click="load">Retry</button></UiEmptyState>
    <p v-else-if="!items.length" class="mt-5 text-center text-xs text-muted">No screenshots yet. Before/after charts make reviews much more useful.</p>

    <template v-else>
    <div v-for="g in grouped" :key="g.v" class="mt-5">
      <h4 class="label mb-2">{{ g.l }}</h4>
      <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div v-for="a in g.items" :key="a.id" class="group relative overflow-hidden rounded-lg border border-line bg-raised">
          <button type="button" class="block aspect-video w-full" @click="viewer = a">
            <img v-if="isImage(a) && a.viewUrl" :src="a.viewUrl" :alt="a.caption ?? a.fileName" class="h-full w-full object-cover" loading="lazy">
            <span v-else class="grid h-full place-items-center text-xs text-muted"><UiIcon name="report" :size="22" /></span>
          </button>
          <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
            <span class="truncate text-muted" :title="a.fileName">{{ a.fileName }} · {{ size(a.sizeBytes) }}</span>
            <button type="button" class="text-muted opacity-0 transition hover:text-loss group-hover:opacity-100 focus:opacity-100" aria-label="Delete attachment" @click="remove(a)"><UiIcon name="trash" :size="13" /></button>
          </div>
        </div>
      </div>
    </div>
    </template>

    <UiModal v-model="viewerOpen" :title="viewer?.fileName" width="max-w-5xl">
      <template v-if="viewer">
        <img v-if="isImage(viewer) && viewer.viewUrl" :src="viewer.viewUrl" :alt="viewer.fileName" class="mx-auto max-h-[70vh] rounded-lg">
        <div v-else class="py-10 text-center">
          <a v-if="viewer.viewUrl" :href="viewer.viewUrl" target="_blank" rel="noopener" class="btn-primary">Open file</a>
          <p v-else class="text-muted">No preview link available.</p>
        </div>
        <p class="mt-3 text-center text-xs text-muted">{{ ATTACHMENT_KINDS.find(k => k.v === viewer!.kind)?.l }} · {{ size(viewer.sizeBytes) }} · {{ dateTime(viewer.createdAt) }}</p>
      </template>
      <template #footer>
        <button class="btn-danger" @click="viewer && remove(viewer)">Delete</button>
        <button class="btn-outline" @click="viewer = null">Close</button>
      </template>
    </UiModal>
  </div>
</template>
