import type { H3Event } from 'h3'

export type AiProvider = 'anthropic' | 'openrouter'
export interface AiCreds { provider: AiProvider; apiKey: string; baseURL: string; model: string }
export interface AiKeyState { creds: AiCreds | null; reason: string | null }

const ANTHROPIC = { baseURL: 'https://api.anthropic.com', model: 'claude-opus-5-5' }
/** OpenRouter's Anthropic-compatible Messages endpoint (the same one Claude Code uses through ANTHROPIC_BASE_URL). */
const OPENROUTER = { baseURL: 'https://openrouter.ai/api', model: 'anthropic/claude-opus-5.5' }
const hostOf = (u?: string) => { try { return u ? new URL(u).host : '' } catch { return '' } }

/**
 * Credentials for the AI coach (server-only; never sent to the browser). Choose with NUXT_AI_PROVIDER:
 *  - anthropic (default): NUXT_ANTHROPIC_API_KEY, or the shell's ANTHROPIC_API_KEY if it is an Anthropic key.
 *  - openrouter: NUXT_AI_API_KEY, or the shell's ANTHROPIC_API_KEY when the shell's ANTHROPIC_BASE_URL is openrouter.ai
 *    (Claude Code via OpenRouter). Your trade data then goes through OpenRouter to Anthropic.
 * NUXT_AI_MODEL overrides the model. The base URL is always set explicitly, never taken from the shell.
 */
export function aiKeyState(event?: H3Event): AiKeyState {
  const cfg = useRuntimeConfig(event) as { aiProvider?: string; aiApiKey?: string; aiModel?: string; anthropicApiKey?: string; anthropicBaseUrl?: string; aiBaseUrl?: string }
  const provider: AiProvider = cfg.aiProvider === 'openrouter' ? 'openrouter' : 'anthropic'
  const envKey = process.env.ANTHROPIC_API_KEY
  const envHost = hostOf(process.env.ANTHROPIC_BASE_URL)

  if (provider === 'openrouter') {
    const key = cfg.aiApiKey || (envKey && envHost === 'openrouter.ai' ? envKey : '')
    if (!key) return { creds: null, reason: 'No OpenRouter key yet. Add a line NUXT_AI_API_KEY=sk-or-… to the .env file in the project folder, then restart the app (npm run dev).' }
    return { creds: { provider, apiKey: key, baseURL: cfg.aiBaseUrl || OPENROUTER.baseURL, model: cfg.aiModel || OPENROUTER.model }, reason: null }
  }
  const key = cfg.anthropicApiKey || cfg.aiApiKey || (envKey && (!envHost || envHost === 'api.anthropic.com') ? envKey : '')
  if (key) return { creds: { provider, apiKey: key, baseURL: cfg.aiBaseUrl || cfg.anthropicBaseUrl || ANTHROPIC.baseURL, model: cfg.aiModel || ANTHROPIC.model }, reason: null }
  if (envKey && envHost) return { creds: null, reason: `The ANTHROPIC_API_KEY in this shell is for ${envHost}. Set NUXT_AI_PROVIDER=${envHost === 'openrouter.ai' ? 'openrouter' : '…'} in .env to use it, or NUXT_ANTHROPIC_API_KEY for an Anthropic key.` }
  return { creds: null, reason: 'No AI key on the server. Set NUXT_ANTHROPIC_API_KEY (Anthropic) or NUXT_AI_PROVIDER=openrouter in .env and restart.' }
}
