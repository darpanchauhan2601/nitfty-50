import { classifyNews, expectedMove, reactionAround, type NewsImpact } from '../../services/compute/newsImpact'
import { istDay } from '../../services/compute/levels'
import { cached, chart, news as yahooNews, niftyDaily, niftyDay1m, niftyToday1m, type NewsItem } from './market'

/**
 * Indian market + economy headlines from the publishers' own RSS feeds (they update within a minute or two of
 * publishing; Yahoo's search lags more) plus Yahoo, deduplicated, each with an impact label, the likely direction
 * when the words are clear, a rough size from India VIX, and what NIFTY actually did after it (1m candles).
 */
const FEEDS: { url: string; publisher: string }[] = [
  { url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', publisher: 'Economic Times' },
  { url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms', publisher: 'Economic Times' },
  { url: 'https://www.business-standard.com/rss/markets-106.rss', publisher: 'Business Standard' },
  { url: 'https://www.business-standard.com/rss/economy-102.rss', publisher: 'Business Standard' },
  { url: 'https://www.livemint.com/rss/markets', publisher: 'Mint' },
  { url: 'https://www.livemint.com/rss/economy', publisher: 'Mint' },
]

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const clean = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ')
  .trim()
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? ''

/** Minimal RSS 2.0 reader: title, link, pubDate of each <item>. */
export function parseRss(xml: string, publisher: string): NewsItem[] {
  const out: NewsItem[] = []
  for (const m of xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)) {
    const it = m[0]
    const title = clean(tag(it, 'title'))
    const link = clean(tag(it, 'link')) || clean(tag(it, 'guid'))
    const time = Math.floor(Date.parse(clean(tag(it, 'pubDate'))) / 1000)
    if (!title || !/^https?:\/\//i.test(link) || !Number.isFinite(time)) continue
    out.push({ id: link, title, publisher, link, time, tags: [] })
  }
  return out
}

async function feed(url: string, publisher: string): Promise<NewsItem[]> {
  return cached(`rss:${url}`, 60, async () => {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ledger-trading-journal/1.0)', Accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`${publisher} feed: HTTP ${res.status}`)
    return parseRss(await res.text(), publisher)
  })
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').slice(0, 80)

export type MarketNewsItem = NewsItem & NewsImpact & {
  expected: { day: number; lo: number; hi: number } | null
  reaction: ReturnType<typeof reactionAround>
}

export async function marketNews(): Promise<{ items: MarketNewsItem[]; vix: { value: number; prev: number | null } | null; dayMove: number | null; sources: { publisher: string; ok: boolean }[] }> {
  return cached('market-news', 45, async () => {
    const now = Math.floor(Date.now() / 1000)
    const [rss, yh, vixRes, today1] = await Promise.all([
      Promise.allSettled(FEEDS.map(f => feed(f.url, f.publisher))),
      yahooNews().catch(() => [] as NewsItem[]),
      chart('^INDIAVIX', '1d', '5d', 300).catch(() => null),
      niftyToday1m().catch(() => []),
    ])
    const seen = new Set<string>()
    const all: NewsItem[] = []
    for (const n of [...rss.flatMap(r => (r.status === 'fulfilled' ? r.value : [])), ...yh].sort((a, b) => a.time - b.time)) {
      const k = norm(n.title)
      if (seen.has(k) || seen.has(n.link)) continue // keep the earliest copy of a story
      seen.add(k); seen.add(n.link)
      if (n.time > now + 300 || n.time < now - 3 * 86_400) continue
      all.push(n)
    }
    const items = all.sort((a, b) => b.time - a.time).slice(0, 80)

    const vb = vixRes?.bars ?? []
    const vixNow = vixRes?.price ?? vb.at(-1)?.c ?? null
    const spot = today1.at(-1)?.c ?? null
    // 1m candles for the days the headlines fall on (today live, earlier days cached)
    const days = [...new Set(items.map(n => istDay(n.time)))].slice(0, 4)
    const today = istDay(now)
    const byDay = new Map<string, Awaited<ReturnType<typeof niftyToday1m>>>()
    await Promise.all(days.map(async d => byDay.set(d, d === today ? today1.filter(b => istDay(b.t) === d) : await niftyDay1m(d).catch(() => []))))
    const ref = spot ?? (await niftyDaily(today, 1).catch(() => [])).at(-1)?.c ?? null

    return {
      items: items.map((n) => {
        const c = classifyNews(n.title)
        return {
          ...n, ...c,
          tags: c.category ? [c.category] : n.tags,
          expected: ref && vixNow && !c.noise ? expectedMove(ref, vixNow, c.impact) : null,
          reaction: reactionAround(byDay.get(istDay(n.time)) ?? [], n.time),
        }
      }),
      vix: vixNow === null ? null : { value: vixNow, prev: vb.length > 1 ? vb.at(-2)!.c : null },
      dayMove: ref && vixNow ? expectedMove(ref, vixNow, 'HIGH').day : null,
      sources: [...new Set(FEEDS.map(f => f.publisher))].map(p => ({ publisher: p, ok: FEEDS.some((f, i) => f.publisher === p && rss[i]!.status === 'fulfilled') })),
    }
  })
}
