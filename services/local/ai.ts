/**
 * AI coach, browser side. Builds the context Claude reads (exact stats from your records, see services/compute/aiContext.ts)
 * and saves results inside records that already exist, so there is no new record type and no Setu change:
 *   trade.aiReview          the chart/trade review for one trade
 *   dailyNote.aiCoach       the latest coach review (saved on the day it was run)
 *   dailyNote.aiNext[]      next-trade checks run that day (last 10)
 * The call to Claude itself goes through POST /api/ai (server-side key): see composables/useAi.ts.
 */
import type { HandlerMap } from '../keys'
import type { DailyNote } from '~/types/planning'
import { AI_MAX_IMAGES, type AiImage, type SavedAi } from '~/shared/ai'
import { TRADE_IMAGE_COLUMNS, TRADE_IMAGE_LABEL, isImageLink, type BaseRecord, type PreMarketPlan } from '~/shared/records'
import { bad, notFound } from '../errors'
import { useRepo } from '../repo'
import { tradeRecords } from './lookups'
import { inputs } from './analytics'
import { tradeDay, type TradeRecord } from '../derive'
import { istToday } from '~/utils/format'
import { toNum } from '~/utils/finance'
import { EMA_ALIGNMENT_LABEL } from '~/utils/nifty'
import {
  candidateText, historyStats, planText, recentLines, rulesText, similarSetups, statsText, todayState, tradeLine, tradeNumbers, triggerLabel,
  type Candidate, type RiskRules, type StrategyRules,
} from '../compute/aiContext'

type Keys = 'ai.coach.context' | 'ai.trade.context' | 'ai.next.context' | 'ai.trade.get' | 'ai.trade.save' | 'ai.day.get' | 'ai.day.save'
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

async function rules(strategyId?: string | null): Promise<string> {
  const repo = useRepo()
  const [strategies, risk] = await Promise.all([repo.all<BaseRecord & StrategyRules & { isActive?: boolean }>('strategy'), repo.get<BaseRecord & RiskRules>('risk', 'risk')])
  const active = strategies.filter(s => s.isActive !== false)
  const pick = strategyId ? active.filter(s => s.id === strategyId) : active
  return rulesText(pick.length ? pick : active, risk ?? null)
}
async function plan(day: string): Promise<PreMarketPlan | null> {
  const n = await useRepo().get<BaseRecord & DailyNote>('dailyNote', day)
  return n?.preMarket ?? null
}
function similarText(rows: ReturnType<typeof similarSetups>) {
  return rows.map(r => `  ${r.level}: ${r.stat ? `${r.stat.trades} trades, ${r.stat.wins}W/${r.stat.losses}L, win ${r.stat.winRate ?? '—'}%, net ₹${r.stat.netPnl}, avg ₹${r.stat.avgPnl ?? '—'}` : 'no past trades'}`).join('\n')
}
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/
/**
 * Up to AI_MAX_IMAGES images for a trade, in order: chart at entry, chart at exit (own columns), then screenshot
 * attachments (newest first). `labels[i]` says what image i is, for the prompt.
 */
async function tradeImages(rec: TradeRecord, max = AI_MAX_IMAGES) {
  const repo = useRepo()
  const out: AiImage[] = []
  const labels: string[] = []
  const push = (url: unknown, label: string) => {
    if (out.length >= max) return
    const m = typeof url === 'string' ? url.match(DATA_URL) : null
    if (m) out.push({ mediaType: m[1] as 'image/jpeg', data: m[2]! })
    else if (isImageLink(url)) out.push({ url })
    else return
    labels.push(label)
  }
  const full = await repo.fetchOne<BaseRecord & Record<string, unknown>>('trade', rec.id).catch(() => null)
  for (const k of TRADE_IMAGE_COLUMNS) push(full?.[k] ?? (rec as any)[k], `${TRADE_IMAGE_LABEL[k]} (saved by the trader)`)
  for (const a of (rec.attachments ?? []).filter(a => String(a.contentType ?? '').startsWith('image/') && a.fileId)) {
    if (out.length >= max) break
    const f = await repo.fetchOne<BaseRecord & { dataUrl?: string }>('file', String(a.fileId)).catch(() => null)
    push(f?.dataUrl, `Screenshot attachment${a.caption ? `: ${a.caption}` : ''}`)
  }
  return { images: out, labels }
}

export default {
  /** Coach review over a date range (default: everything). */
  async 'ai.coach.context'({ query }) {
    const { trades } = await inputs()
    const from = DATE_RE.test(String(query.from ?? '')) ? String(query.from) : null
    const to = DATE_RE.test(String(query.to ?? '')) ? String(query.to) : null
    const list = trades.filter(t => { const d = tradeDay(t); return (!from || d >= from) && (!to || d <= to) })
    const h = historyStats(list)
    const context = [
      `## Period\n${from ?? 'start'} to ${to ?? 'today'} (today is ${istToday()})`,
      `## The trader's written rules\n${await rules()}`,
      `## Stats computed by the journal app\n${statsText(h)}`,
      `## Most recent trades (newest first)\n${recentLines(list, 40).join('\n') || 'No trades.'}`,
    ].join('\n\n')
    return { context, closedTrades: h.closedTrades }
  },

  /** One trade: details, that day's plan, rules, history for similar setups, screenshots. */
  async 'ai.trade.context'({ body }) {
    const repo = useRepo()
    const rec = await repo.get<TradeRecord>('trade', String(body.tradeId ?? ''))
    if (!rec) throw notFound('Trade')
    const { trades } = await inputs()
    const t = trades.find(x => x.id === rec.id)
    if (!t) throw notFound('Trade')
    const day = tradeDay(t)
    const others = trades.filter(x => x.id !== t.id)
    const n = tradeNumbers(trades).get(t.id) ?? 1
    const before = others.filter(x => tradeDay(x) === day && x.openedAt < t.openedAt)
    const cand: Candidate = {
      direction: t.direction, optionType: (t.optionType ?? 'CE') as 'CE' | 'PE', levelType: null, levelPrice: null,
      ema200Position: t.ema200Position ?? null, entryTrigger: t.entryTrigger ?? null, confluences: t.confluences ?? [], atPreMarkedLevel: t.atPreMarkedLevel ?? null,
    }
    const j = rec.journal as Record<string, any> | null | undefined
    const execs = (rec.executions ?? []).map((e: any) => `${e.side} ${e.quantity} @ ${e.price} at ${e.executedAt}`).join('; ')
    const { images, labels } = await tradeImages(rec)
    const context = [
      `## The trade\n${tradeLine(t, n)}`,
      [
        `Executions: ${execs}`,
        `Avg entry ${t.avgEntryPrice ?? '—'}, avg exit ${t.avgExitPrice ?? '—'}, SL ${t.stopLoss ?? 'none'}, target ${t.target ?? 'none'}, net ₹${Math.round(toNum(t.netPnl))}${t.rMultiple ? `, ${toNum(t.rMultiple).toFixed(2)}R` : ''}`,
        t.spotAtEntry && `NIFTY spot at entry ${t.spotAtEntry}${t.spotAtExit ? `, at exit ${t.spotAtExit}` : ''}${t.spotPoints ? ` (${t.spotPoints} pts in favour)` : ''}`,
        t.moneyness && `Moneyness ${t.moneyness} (${t.moneynessPoints} pts)`,
        t.emaAlignment && `200 EMA: ${EMA_ALIGNMENT_LABEL[t.emaAlignment]}`,
        t.entryTrigger && `Entry trigger: ${triggerLabel(t.entryTrigger)}`,
        t.mfePrice && `Best premium ${t.mfePrice}, worst ${t.maePrice ?? '—'}${t.captureEfficiency ? `, captured ${t.captureEfficiency}% of the move` : ''}`,
        `Trade #${n} of the day; ${before.filter(x => x.status === 'CLOSED' && toNum(x.netPnl) < 0).length} losing trade(s) before it that day`,
      ].filter(Boolean).join('\n'),
      j && `## Their journal for this trade\n${Object.entries(j).filter(([k, v]) => v !== null && v !== '' && !['id', 'tradeId', 'updatedAt', 'notesHtml'].includes(k) && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n')}`,
      `## Pre-market plan for ${day}\n${planText(await plan(day))}`,
      `## The trader's written rules\n${await rules(t.strategyId)}`,
      `## Their past trades with a similar setup (excluding this one)\n${similarText(similarSetups(others, cand))}`,
      `## Overall stats\n${statsText(historyStats(others))}`,
      images.length ? `## Screenshots\n${images.length} image(s) of this trade are attached above, in this order:\n${labels.map((l, i) => `${i + 1}. ${l}`).join('\n')}` : '## Screenshots\nNo screenshot attached.',
    ].filter(Boolean).join('\n\n')
    return { context, images }
  },

  /** A trade you're thinking about: plan, today's state, rules, history for this setup. */
  async 'ai.next.context'({ body }) {
    const c = body.candidate as Candidate
    if (!c || !['BUY', 'SELL'].includes(c.direction) || !['CE', 'PE'].includes(c.optionType)) throw bad({ candidate: 'Choose BUY/SELL and CE/PE' })
    c.confluences = Array.isArray(c.confluences) ? c.confluences.slice(0, 20).map(String) : []
    const day = DATE_RE.test(String(body.day ?? '')) ? String(body.day) : istToday()
    const { trades } = await inputs()
    const similar = similarSetups(trades, c)
    const today = todayState(trades, day)
    const p = await plan(day)
    const context = [
      `## The trade they are thinking of taking (${day})\n${candidateText(c)}`,
      `## Today so far\nTrades today: ${today.tradesToday} (open now: ${today.openNow}), net today ₹${today.netToday}, losing trades today: ${today.lossesToday}, current losing streak: ${today.lossStreakNow}`,
      `## Pre-market plan for ${day}\n${planText(p)}`,
      `## The trader's written rules\n${await rules()}`,
      `## Their past trades with this setup (exact, from the journal)\n${similarText(similar)}`,
      `## Overall stats\n${statsText(historyStats(trades))}`,
      `## Most recent trades (newest first)\n${recentLines(trades, 15).join('\n') || 'No trades yet.'}`,
      body.hasImage ? '## Screenshot\nA chart screenshot of the current setup is attached above.' : '## Screenshot\nNo screenshot attached.',
    ].join('\n\n')
    return { context, similar, today, plan: p }
  },

  async 'ai.trade.get'({ query }) {
    const rec = await useRepo().get<TradeRecord & { aiReview?: SavedAi | null }>('trade', String(query.tradeId ?? ''))
    if (!rec) throw notFound('Trade')
    return rec.aiReview ?? null
  },
  async 'ai.trade.save'({ body }) {
    const repo = useRepo()
    const recs = await tradeRecords()
    const rec = recs.find(r => r.id === body.tradeId)
    if (!rec) throw notFound('Trade')
    const fresh = { ...JSON.parse(JSON.stringify(rec)), aiReview: body.saved ?? null }
    await repo.save('trade', fresh)
    return fresh.aiReview
  },

  async 'ai.day.get'({ query }) {
    const day = DATE_RE.test(String(query.date ?? '')) ? String(query.date) : istToday()
    const all = await useRepo().all<BaseRecord & Record<string, any>>('dailyNote')
    const n = all.find(x => x.id === day)
    // Latest coach review from any day (newest first).
    const latest = all.filter(x => x.aiCoach?.at).sort((a, b) => String(b.aiCoach.at).localeCompare(String(a.aiCoach.at)))[0]
    return { date: day, aiCoach: n?.aiCoach ?? null, aiNext: n?.aiNext ?? [], latestCoach: latest ? { ...latest.aiCoach, date: latest.id } : null }
  },
  /** field 'aiCoach' replaces; field 'aiNext' prepends (keeps the last 10 checks of the day). */
  async 'ai.day.save'({ body }) {
    const day = DATE_RE.test(String(body.date ?? '')) ? String(body.date) : istToday()
    if (!['aiCoach', 'aiNext'].includes(body.field)) throw bad({ field: 'Unknown field' })
    const repo = useRepo()
    const prev = await repo.get<BaseRecord & Record<string, any>>('dailyNote', day)
    const rec: Record<string, any> = { ...(prev ?? {}), id: day, date: day }
    if (body.field === 'aiCoach') rec.aiCoach = body.saved
    else rec.aiNext = [body.saved, ...(Array.isArray(prev?.aiNext) ? prev!.aiNext : [])].slice(0, 10)
    await repo.save('dailyNote', rec as any)
    return { date: day, aiCoach: rec.aiCoach ?? null, aiNext: rec.aiNext ?? [] }
  },
} satisfies HandlerMap<Keys>
