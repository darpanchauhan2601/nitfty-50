/**
 * AI coach (Claude) — request/response shapes shared by the browser and the Nuxt server route (server/api/ai.post.ts).
 * The browser builds the context text (services/compute/aiContext.ts); the server adds the prompt + API key and calls Claude.
 */
export const AI_TASKS = ['coach', 'trade', 'next'] as const
export type AiTask = (typeof AI_TASKS)[number]

/** base64 (no data: prefix), or an https link the server downloads (S3 links have no CORS, so the browser can't). */
export type AiImage = { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string; url?: undefined } | { url: string; mediaType?: undefined; data?: undefined }
export interface AiRequest { task: AiTask; context: string; images?: AiImage[] }
export interface AiUsage { inputTokens: number; outputTokens: number; costUsd: number }
export interface AiResponse<T = AiResult> { task: AiTask; model: string; result: T; usage: AiUsage; at: string }

export interface CoachResult {
  headline: string
  keepDoing: { pattern: string; evidence: string }[]
  stopDoing: { pattern: string; evidence: string }[]
  patterns: string[]
  rulesToAdd: string[]
  nextFocus: string
  dataWarning: string
}
export interface TradeReviewResult {
  verdict: 'RIGHT' | 'MIXED' | 'WRONG'
  summary: string
  checks: { rule: string; result: 'PASS' | 'FAIL' | 'UNCLEAR'; why: string }[]
  chartReading: string
  biggestMistake: string
  lesson: string
  historyNote: string
}
export interface NextTradeResult {
  fit: 'FITS' | 'RISKY' | 'DOES_NOT_FIT'
  summary: string
  reasons: { point: string; good: boolean }[]
  conditions: string[]
  avoid: string[]
  todaysBestSetups: { setup: string; why: string }[]
  chartReading: string
}
export type AiResult = CoachResult | TradeReviewResult | NextTradeResult

/** Saved copy (so a review is paid for once). Stored inside existing records: trade.aiReview, dailyNote.aiCoach / dailyNote.aiNext. */
export interface SavedAi<T = AiResult> { at: string; model: string; usage: AiUsage; result: T; input?: unknown }

export const AI_MAX_IMAGES = 3
