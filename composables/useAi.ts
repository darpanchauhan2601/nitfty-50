/**
 * AI coach: asks Claude through POST /api/ai (the API key stays on the server).
 * Context is built in the browser from your records by the ai.* local handlers.
 */
import type { AiImage, AiResponse, AiTask, SavedAi } from '~/shared/ai'

const status = ref<{ enabled: boolean; provider?: string | null; model: string; reason?: string | null } | null>(null)
let loading: Promise<void> | null = null

export function useAi() {
  async function loadStatus() {
    if (status.value) return
    loading ??= $fetch<{ enabled: boolean; provider?: string | null; model: string; reason?: string | null }>('/api/ai-status').then(s => { status.value = s }).catch(() => { status.value = { enabled: false, model: '', reason: 'Could not reach the app server.' } })
    await loading
  }
  if (import.meta.client) loadStatus()

  async function ask<T>(task: AiTask, context: string, images: AiImage[] = []): Promise<SavedAi<T>> {
    const r = await $fetch<AiResponse<T>>('/api/ai', { method: 'POST', body: { task, context, images } })
    return { at: r.at, model: r.model, usage: r.usage, result: r.result }
  }
  return { status, loadStatus, ask }
}

/** "≈ ₹2.10 · 3,120 tokens" (USD→INR at a fixed ~₹85 for a rough idea; billing is in USD). */
export function aiCostLabel(s: SavedAi | null | undefined) {
  if (!s) return ''
  const t = s.usage.inputTokens + s.usage.outputTokens
  return `≈ $${s.usage.costUsd.toFixed(3)} (~₹${(s.usage.costUsd * 85).toFixed(2)}) · ${t.toLocaleString('en-IN')} tokens`
}
