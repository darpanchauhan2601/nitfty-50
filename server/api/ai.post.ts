import Anthropic from '@anthropic-ai/sdk'
import { AI_MAX_IMAGES, AI_TASKS, type AiRequest, type AiResponse } from '../../shared/ai'
import { AI_PRICE, SCHEMAS, SYSTEM, TASK_INTRO, extractJson, normalize, schemaHint } from '../utils/ai'
import { aiKeyState, type AiCreds } from '../utils/aiKey'

/**
 * Browser → POST /api/ai → Claude (Anthropic API, or OpenRouter's Anthropic-compatible endpoint).
 * The browser sends the context it built from the journal (+ up to 3 chart screenshots); this route adds the prompt,
 * the output schema and the key (server-only) and returns parsed JSON. Nothing is stored here.
 */
const MAX_BYTES = 12 * 1024 * 1024
const MEDIA = ['image/jpeg', 'image/png', 'image/webp']
const fail = (statusCode: number, code: string, message: string) => createError({ statusCode, statusMessage: code, data: { error: { code, message } } })

type Content = Anthropic.Messages.ContentBlockParam[]
type Media = 'image/jpeg' | 'image/png' | 'image/webp'

/**
 * Downloads an image link (S3 has no CORS, so the browser can't read it) and returns base64.
 * Only https, only hosts in NUXT_AI_IMAGE_HOSTS (default: amazonaws.com), no redirects, ≤ 5 MB, real image bytes.
 */
async function fetchImage(url: string, hosts: string[]): Promise<{ mediaType: Media; data: string } | null> {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== 'https:' || !hosts.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null
  try {
    const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!r.ok || Number(r.headers.get('content-length') ?? 0) > 5 * 1024 * 1024) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > 5 * 1024 * 1024) return null
    const mediaType: Media | null = buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg'
      : buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null
    return mediaType ? { mediaType, data: buf.toString('base64') } : null
  } catch { return null }
}

/** Anthropic: structured output + refusal fallbacks (beta). */
async function callAnthropic(client: Anthropic, c: AiCreds, task: AiRequest['task'], content: Content) {
  return client.beta.messages.create({
    model: c.model, max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMAS[task] } },
    system: SYSTEM,
    messages: [{ role: 'user', content: content as Anthropic.Beta.BetaContentBlockParam[] }],
  }) as Promise<Anthropic.Messages.Message>
}

/**
 * OpenRouter: tries the full request, then without enforced schema (schema in the prompt), then without thinking.
 * Only a 400 (feature not accepted) moves to the next step; a rejected request isn't billed.
 */
async function callOpenRouter(client: Anthropic, c: AiCreds, task: AiRequest['task'], content: Content) {
  const withHint = (): Content => content.map((b, i) => (i === content.length - 1 && b.type === 'text' ? { ...b, text: b.text + schemaHint(task) } : b))
  const attempts: (() => Promise<Anthropic.Messages.Message>)[] = [
    () => client.messages.create({ model: c.model, max_tokens: 16000, thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMAS[task] } }, system: SYSTEM, messages: [{ role: 'user', content }] }),
    () => client.messages.create({ model: c.model, max_tokens: 16000, thinking: { type: 'adaptive' }, system: SYSTEM, messages: [{ role: 'user', content: withHint() }] }),
    () => client.messages.create({ model: c.model, max_tokens: 16000, system: SYSTEM, messages: [{ role: 'user', content: withHint() }] }),
  ]
  let last: unknown
  for (const a of attempts) {
    try { return await a() } catch (e) { last = e; if (!(e instanceof Anthropic.BadRequestError)) throw e }
  }
  throw last
}

export default defineEventHandler(async (event): Promise<AiResponse> => {
  const { creds, reason } = aiKeyState(event)
  if (!creds) throw fail(503, 'AI_OFF', `AI is off. ${reason}`)
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_BYTES) throw createError({ statusCode: 413, statusMessage: 'Payload too large' })

  const body = await readBody<AiRequest>(event)
  if (!body || !(AI_TASKS as readonly string[]).includes(body.task)) throw createError({ statusCode: 400, statusMessage: 'Unknown task' })
  if (typeof body.context !== 'string' || !body.context.trim() || body.context.length > 200_000) throw createError({ statusCode: 400, statusMessage: 'Missing context' })
  const hosts = String(useRuntimeConfig(event).aiImageHosts || 'amazonaws.com').split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
  const images = (await Promise.all((body.images ?? []).slice(0, AI_MAX_IMAGES).map(async (i) => {
    if (i?.url) return fetchImage(i.url, hosts)
    return i && MEDIA.includes(i.mediaType as string) && typeof i.data === 'string' && i.data.length > 100 ? { mediaType: i.mediaType as Media, data: i.data } : null
  }))).filter((i): i is { mediaType: Media; data: string } => !!i)
  const missing = Math.min(AI_MAX_IMAGES, (body.images ?? []).length) - images.length
  const content: Content = [
    ...images.map(i => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.mediaType, data: i.data } })),
    { type: 'text' as const, text: `${TASK_INTRO[body.task]}\n\n${body.context}${missing ? `\n\nNote: ${missing} of the listed images could not be loaded and are NOT attached; don't describe them.` : ''}` },
  ]

  const client = new Anthropic({ apiKey: creds.apiKey, baseURL: creds.baseURL })
  let msg: Anthropic.Messages.Message
  try {
    msg = creds.provider === 'openrouter' ? await callOpenRouter(client, creds, body.task, content) : await callAnthropic(client, creds, body.task, content)
  } catch (e) {
    const who = creds.provider === 'openrouter' ? 'OpenRouter' : 'Anthropic'
    if (e instanceof Anthropic.AuthenticationError) throw fail(401, 'AI_ERROR', `The ${who} API key was rejected.`)
    if (e instanceof Anthropic.PermissionDeniedError) throw fail(403, 'AI_ERROR', `${who} refused the request (permission / credits): ${e.message}`)
    if (e instanceof Anthropic.RateLimitError) throw fail(429, 'AI_ERROR', 'Too many AI requests right now. Try again in a minute.')
    if (e instanceof Anthropic.APIConnectionError) throw fail(502, 'AI_ERROR', `Could not reach ${who}.`)
    if (e instanceof Anthropic.APIError) throw fail(e.status && e.status >= 400 ? e.status : 502, 'AI_ERROR', `${who} error: ${e.message}`)
    throw fail(502, 'AI_ERROR', `AI request failed: ${(e as Error).message}`)
  }

  if (msg.stop_reason === 'refusal') throw fail(422, 'AI_REFUSED', 'Claude declined this request.')
  if (msg.stop_reason === 'max_tokens') throw fail(502, 'AI_TRUNCATED', 'The AI answer was cut off. Try again.')
  const text = msg.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  let result: Record<string, unknown>
  try { result = normalize(body.task, extractJson(text)) } catch { throw fail(502, 'AI_BAD_JSON', 'The AI answer could not be read. Try again.') }

  const u = msg.usage
  const inputTokens = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  const outputTokens = u.output_tokens
  return {
    task: body.task, model: msg.model || creds.model, result: result as any, at: new Date().toISOString(),
    usage: { inputTokens, outputTokens, costUsd: Math.round(((inputTokens * AI_PRICE.input + outputTokens * AI_PRICE.output) / 1e6) * 10000) / 10000 },
  }
})
