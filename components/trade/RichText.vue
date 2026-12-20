<script setup lang="ts">
/** Rich-text notes (TipTap StarterKit), rendered client-side only. v-model is HTML. */
import { EditorContent, useEditor } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'

const model = defineModel<string | null>({ default: '' })
const props = defineProps<{ placeholder?: string }>()

const editor = useEditor({
  content: model.value ?? '',
  extensions: [StarterKit.configure({ heading: { levels: [3] } })],
  editorProps: { attributes: { class: 'tj-prose min-h-[140px] px-3.5 py-3 outline-none', 'aria-label': props.placeholder ?? 'Notes', role: 'textbox', 'aria-multiline': 'true' } },
  onUpdate: ({ editor }) => { model.value = editor.isEmpty ? '' : editor.getHTML() },
})
watch(model, (v) => {
  const e = editor.value
  if (e && (v ?? '') !== e.getHTML() && !(e.isEmpty && !v)) e.commands.setContent(v ?? '', { emitUpdate: false })
})
onBeforeUnmount(() => editor.value?.destroy())

const tools = [
  { k: 'bold', name: 'Bold', l: 'B', cls: 'font-bold', run: () => editor.value?.chain().focus().toggleBold().run() },
  { k: 'italic', name: 'Italic', l: 'I', cls: 'italic', run: () => editor.value?.chain().focus().toggleItalic().run() },
  { k: 'heading', name: 'Heading', l: 'H', cls: 'font-semibold', run: () => editor.value?.chain().focus().toggleHeading({ level: 3 }).run() },
  { k: 'bulletList', name: 'Bulleted list', l: '•', cls: '', run: () => editor.value?.chain().focus().toggleBulletList().run() },
  { k: 'orderedList', name: 'Numbered list', l: '1.', cls: '', run: () => editor.value?.chain().focus().toggleOrderedList().run() },
  { k: 'blockquote', name: 'Quote', l: '❝', cls: '', run: () => editor.value?.chain().focus().toggleBlockquote().run() },
]
</script>

<template>
  <div class="overflow-hidden rounded-lg border border-line bg-raised focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
    <div class="flex items-center gap-0.5 border-b border-line px-1.5 py-1" role="toolbar" aria-label="Text formatting">
      <button
        v-for="t in tools" :key="t.k" type="button" :title="t.name" :aria-label="t.name" :aria-pressed="!!editor?.isActive(t.k)"
        class="h-7 min-w-7 rounded px-1.5 text-xs transition" :class="[t.cls, editor?.isActive(t.k) ? 'bg-brand/15 text-brand' : 'text-muted hover:bg-surface hover:text-ink']"
        @click="t.run()"
      >{{ t.l }}</button>
    </div>
    <ClientOnly>
      <EditorContent :editor="editor" />
      <template #fallback><div class="min-h-[140px]" /></template>
    </ClientOnly>
  </div>
</template>

<style>
.tj-prose { font-size: 13px; line-height: 1.6; color: rgb(var(--ink)); }
.tj-prose p { margin: 0 0 .5em; }
.tj-prose h3 { font-size: 14px; font-weight: 600; margin: .75em 0 .35em; }
.tj-prose ul { list-style: disc; padding-left: 1.25em; margin: 0 0 .5em; }
.tj-prose ol { list-style: decimal; padding-left: 1.25em; margin: 0 0 .5em; }
.tj-prose blockquote { border-left: 2px solid rgb(var(--brand)); padding-left: .75em; color: rgb(var(--muted)); margin: 0 0 .5em; }
.tj-prose code { background: rgb(var(--surface)); padding: 0 .25em; border-radius: 4px; }
</style>
