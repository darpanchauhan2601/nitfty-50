/**
 * Prompts and output schemas for the AI coach. Server-only, so the API key never reaches the browser.
 * Model: Claude Opus 5.5 (reads chart screenshots), adaptive thinking, structured JSON output.
 */
import type { AiTask } from '../../shared/ai'

/** $ per 1M tokens (input, output) for the cost line shown under each review. */
export const AI_PRICE = { input: 4, output: 20 }

export const SYSTEM = `You are a trading coach reviewing the personal journal of one intraday NIFTY options trader in India. Amounts are in ₹ and times are IST.

Their usual style: they enter as price reaches a support or resistance they marked before the open, without waiting for a breakout or a confirmation candle. Judge them against their own plan, rules and track record, not against a different style.

Every statistic in the input was computed exactly by the journal app from their records. Quote those numbers as given; never invent, estimate or recompute stats. When a group has fewer than 5 trades, say the evidence is thin instead of drawing a firm conclusion. Nobody can know where NIFTY will go next: never forecast price. Talk about whether a setup fits their rules and how similar setups have worked for them.

When a chart screenshot is attached, describe only what you can actually see: drawn levels, where price was at entry relative to them and to the 200 EMA, and how the candles behaved. If the price axis or a level isn't readable, say so rather than guessing exact prices.

Write in plain, simple English for a non-native speaker: short sentences, the trader's own terms (CE/PE, S/R, PDH/PDL/PDC, 200 EMA, SL, R), no other jargon. Be direct about mistakes and kind in tone. Keep each item to one or two sentences.`

export const TASK_INTRO: Record<AiTask, string> = {
  coach: 'Review this trader\'s history. Find what makes them money (keep doing), what loses money (stop doing), behaviour patterns (time of day, trade number, after losses, chasing vs waiting at the level, against the 200 EMA, no SL), and 2–4 concrete rules to add. Give one focus for the next week.',
  trade: 'Review this one trade: was it right or wrong according to the trader\'s plan for that day, their strategy rules and the chart screenshot (if any)? Check each relevant rule. Use their history for similar setups to say whether this is usually a winning or losing setup for them.',
  next: 'The trader is thinking about taking this trade now. Say whether it fits their plan, rules and track record (FITS / RISKY / DOES_NOT_FIT), what has to be true before entering, what to avoid, and which setups from today\'s plan suit their history best. Do not predict price.',
}

const str = { type: 'string' }
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const arr = (items: unknown) => ({ type: 'array', items })

export const SCHEMAS: Record<AiTask, Record<string, unknown>> = {
  coach: obj({
    headline: str,
    keepDoing: arr(obj({ pattern: str, evidence: str })),
    stopDoing: arr(obj({ pattern: str, evidence: str })),
    patterns: arr(str),
    rulesToAdd: arr(str),
    nextFocus: str,
    dataWarning: { type: 'string', description: 'Empty string if there is enough data.' },
  }),
  trade: obj({
    verdict: { type: 'string', enum: ['RIGHT', 'MIXED', 'WRONG'] },
    summary: str,
    checks: arr(obj({ rule: str, result: { type: 'string', enum: ['PASS', 'FAIL', 'UNCLEAR'] }, why: str })),
    chartReading: { type: 'string', description: 'What the screenshot shows; empty string if no screenshot.' },
    biggestMistake: { type: 'string', description: 'Empty string if none.' },
    lesson: str,
    historyNote: str,
  }),
  next: obj({
    fit: { type: 'string', enum: ['FITS', 'RISKY', 'DOES_NOT_FIT'] },
    summary: str,
    reasons: arr(obj({ point: str, good: { type: 'boolean' } })),
    conditions: arr(str),
    avoid: arr(str),
    todaysBestSetups: arr(obj({ setup: str, why: str })),
    chartReading: { type: 'string', description: 'What the screenshot shows; empty string if no screenshot.' },
  }),
}

/** Used when the provider can't enforce the schema (OpenRouter fallback): the shape goes in the prompt instead. */
export const schemaHint = (task: AiTask) => `\n\nReply with ONLY a JSON object (no markdown, no text around it) matching this JSON schema:\n${JSON.stringify(SCHEMAS[task])}`

/** Pulls the JSON object out of a reply (tolerates ```json fences or stray text). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  try { return JSON.parse(t) } catch { /* fall through */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1))
  throw new Error('no JSON object')
}

/** Coerces a parsed reply to the task's shape, so the UI never breaks on a missing field. Throws if it isn't an object. */
export function normalize(task: AiTask, v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object')
  const o = v as Record<string, any>
  const s = (x: unknown) => (typeof x === 'string' ? x : x == null ? '' : String(x))
  const list = <T>(x: unknown, f: (i: any) => T | null): T[] => (Array.isArray(x) ? x.map(f).filter((i): i is T => i !== null) : [])
  const strs = (x: unknown) => list(x, i => (typeof i === 'string' && i.trim() ? i : null))
  const oneOf = <T extends string>(x: unknown, ok: readonly T[], d: T): T => (ok.includes(x as T) ? (x as T) : d)
  if (task === 'coach') {
    const pe = (x: unknown) => list(x, i => (i && (i.pattern || i.evidence) ? { pattern: s(i.pattern), evidence: s(i.evidence) } : null))
    return { headline: s(o.headline), keepDoing: pe(o.keepDoing), stopDoing: pe(o.stopDoing), patterns: strs(o.patterns), rulesToAdd: strs(o.rulesToAdd), nextFocus: s(o.nextFocus), dataWarning: s(o.dataWarning) }
  }
  if (task === 'trade') {
    return {
      verdict: oneOf(o.verdict, ['RIGHT', 'MIXED', 'WRONG'] as const, 'MIXED'), summary: s(o.summary),
      checks: list(o.checks, i => (i && i.rule ? { rule: s(i.rule), result: oneOf(i.result, ['PASS', 'FAIL', 'UNCLEAR'] as const, 'UNCLEAR'), why: s(i.why) } : null)),
      chartReading: s(o.chartReading), biggestMistake: s(o.biggestMistake), lesson: s(o.lesson), historyNote: s(o.historyNote),
    }
  }
  return {
    fit: oneOf(o.fit, ['FITS', 'RISKY', 'DOES_NOT_FIT'] as const, 'RISKY'), summary: s(o.summary),
    reasons: list(o.reasons, i => (i && i.point ? { point: s(i.point), good: i.good === true } : null)),
    conditions: strs(o.conditions), avoid: strs(o.avoid),
    todaysBestSetups: list(o.todaysBestSetups, i => (i && i.setup ? { setup: s(i.setup), why: s(i.why) } : null)),
    chartReading: s(o.chartReading),
  }
}
