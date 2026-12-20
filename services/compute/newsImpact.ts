/**
 * How much a headline is likely to matter for NIFTY, from its words (pure, no I/O). Rule-based on purpose: every
 * label comes with the words that triggered it, so you can see why. It is a first filter for alerts, not a forecast:
 * what NIFTY actually did after the headline (measured from 1m candles) is the real answer.
 */

export type Impact = 'HIGH' | 'MEDIUM' | 'LOW'
export type NewsDirection = 'UP' | 'DOWN' | null

export interface NewsImpact {
  impact: Impact
  /** e.g. 'RBI policy', 'Fed', 'Heavyweight results' */
  category: string | null
  /** likely first reaction for NIFTY, only when the words are clear; null = unclear */
  direction: NewsDirection
  /** the words that decided it */
  why: string[]
  /** tips, listicles, crypto, IPO GMP...: never alert */
  noise: boolean
}

interface Rule { cat: string; impact: Impact; re: RegExp; dir?: (t: string) => NewsDirection }

const has = (t: string, re: RegExp) => re.test(t)
const rateDir = (t: string): NewsDirection => (has(t, /\b(cuts?|cutting|slash\w*|lowers?|eases?)\b/) ? 'UP' : has(t, /\b(hikes?|hiking|raises?|tighten\w*)\b/) ? 'DOWN' : null)

/** NIFTY's biggest weights: their results move the index */
const HEAVY = /\b(reliance|ril|hdfc bank|icici bank|infosys|infy|tcs|tata consultancy|bharti airtel|airtel|larsen|l&t|itc|kotak|axis bank|sbi|state bank|bajaj finance|hindustan unilever|hul|m&m|mahindra & mahindra|maruti|sun pharma|hcl tech|ntpc)\b/

const RULES: Rule[] = [
  // ---- HIGH: scheduled big events and shocks
  { cat: 'RBI policy', impact: 'HIGH', re: /\b(rbi|mpc|monetary policy)\b.*\b(repo|rate|policy|decision|cut|hike|holds?|unchanged|crr)\b|\brepo rate\b/, dir: rateDir },
  { cat: 'Fed', impact: 'HIGH', re: /\b(fed|federal reserve|fomc|powell)\b.*\b(rates?|cut|hike|holds?|decision|policy)\b/, dir: rateDir },
  { cat: 'Budget', impact: 'HIGH', re: /\b(union budget|budget 20\d\d|interim budget|ltcg|stt)\b/ },
  { cat: 'Economic data', impact: 'HIGH', re: /\b(cpi|retail inflation|wpi|gdp|us jobs|nonfarm|payrolls|us inflation)\b.*\b(data|print|rises?|falls?|eases?|accelerat\w*|slows?|at|grew|grows?|contract\w*)\b/,
    dir: t => (has(t, /\binflation\b/) ? (has(t, /\b(eases?|falls?|slows?|cools?|lower)\b/) ? 'UP' : has(t, /\b(rises?|accelerat\w*|jumps?|hotter|higher)\b/) ? 'DOWN' : null) : has(t, /\bgdp\b/) ? (has(t, /\b(beats?|grew|grows?|accelerat\w*|faster|higher)\b/) ? 'UP' : has(t, /\b(slows?|contract\w*|misses?|lower)\b/) ? 'DOWN' : null) : null) },
  { cat: 'War / attack', impact: 'HIGH', re: /\b(war|missile|air ?strikes?|military strike|terror\w*|attack|invasion|border clash|nuclear)\b/,
    dir: t => (has(t, /\b(ceasefire|truce|peace (deal|talks)|de-?escalat\w*)\b/) ? 'UP' : 'DOWN') },
  { cat: 'Election', impact: 'HIGH', re: /\b(election results?|exit polls?|lok sabha (results?|polls?)|counting day)\b/ },
  { cat: 'SEBI F&O rules', impact: 'HIGH', re: /\bsebi\b.*\b(f&o|derivatives?|options?|futures|expiry|lot size|margin)\b/ },
  { cat: 'Crash / circuit', impact: 'HIGH', re: /\b(market crash|circuit breaker|black monday|bloodbath|sensex crashes|nifty crashes|biggest (single-day )?fall)\b/, dir: () => 'DOWN' },
  { cat: 'Tariffs', impact: 'HIGH', re: /\b(tariffs?|trade war)\b.*\b(india|indian|us|trump|china|imposes?|announces?|hikes?|slaps?)\b/,
    dir: t => (has(t, /\b(deal|pause|cuts?|exempt\w*|relief|rolls? back|lifts?)\b/) ? 'UP' : 'DOWN') },

  // ---- MEDIUM: things that move NIFTY on the day, usually less
  { cat: 'Heavyweight results', impact: 'MEDIUM', re: new RegExp(`${HEAVY.source}.*\\b(results?|q[1-4]|profit|earnings|revenue|guidance)\\b`),
    dir: t => (has(t, /\b(beats?|jumps?|surges?|rises?|soars?|record|above estimates)\b/) ? 'UP' : has(t, /\b(miss(es)?|falls?|drops?|declines?|slumps?|below estimates|weak)\b/) ? 'DOWN' : null) },
  { cat: 'Sanctions', impact: 'MEDIUM', re: /\bsanctions?\b/, dir: () => 'DOWN' },
  { cat: 'FII flows', impact: 'MEDIUM', re: /\b(fiis?|fpis?|foreign (portfolio )?investors?)\b/,
    dir: t => (has(t, /\b(sell\w*|outflows?|pull(ed)? out|dump\w*|exodus)\b/) ? 'DOWN' : has(t, /\b(buy\w*|inflows?|pour\w*|return)\b/) ? 'UP' : null) },
  { cat: 'Crude oil', impact: 'MEDIUM', re: /\b(crude|brent|oil prices?|opec)\b/,
    dir: t => (has(t, /\b(surges?|jumps?|spikes?|soars?|rises?|climbs?|cuts? output)\b/) ? 'DOWN' : has(t, /\b(falls?|slumps?|drops?|eases?|tumbles?)\b/) ? 'UP' : null) },
  { cat: 'Rupee', impact: 'MEDIUM', re: /\b(rupee|inr)\b/,
    dir: t => (has(t, /\b(record low|all-time low|falls?|weakens?|slumps?|breaches)\b/) ? 'DOWN' : has(t, /\b(gains?|strengthens?|rises?|recovers?)\b/) ? 'UP' : null) },
  { cat: 'Global markets', impact: 'MEDIUM', re: /\b(wall street|dow|nasdaq|s&p 500|us stocks|asian markets|global (sell-?off|markets)|gift nifty|nikkei|hang seng)\b/,
    dir: t => (has(t, /\b(sell-?off|tumbles?|slumps?|falls?|drops?|plunges?|tanks?|lower|red)\b/) ? 'DOWN' : has(t, /\b(rall(y|ies)|surges?|jumps?|gains?|rises?|record high|higher|green)\b/) ? 'UP' : null) },
  // a report of a move that already happened: context, not a new cause
  { cat: 'Market move', impact: 'LOW', re: /\b(nifty|sensex|bank nifty|dalal street)\b/,
    dir: t => (has(t, /\b(falls?|drops?|slumps?|tumbles?|plunges?|tanks?|sheds?|sinks?|lower|red|bears?)\b/) ? 'DOWN' : has(t, /\b(rises?|jumps?|surges?|rall(y|ies)|gains?|climbs?|soars?|higher|green|record high|bulls?)\b/) ? 'UP' : null) },
  { cat: 'Volatility', impact: 'MEDIUM', re: /\b(india vix|vix (jumps|spikes|surges))\b/, dir: () => 'DOWN' },
]

/** listicles, tips, crypto, IPO grey market, mutual-fund advice: not market-moving */
const NOISE = /\b(stocks? to (buy|sell|watch)|top \d+ stocks|penny stocks?|multibagger|crypto\w*|bitcoin|ipo|gmp|grey market|mutual funds?|sip|personal finance|stock picks?|buy or sell|target price|brokerage(s)? (recommend|suggest)|should you|how to|explained|quiz|horoscope|winners|losers|top gainers|top losers|returns of up to|stocks? in focus|shares in focus|forecast 20\d\d)\b/

/** previews, outlooks and opinions: the event hasn't happened yet (or someone is talking about it) → one level lower */
const TALK = /\b(likely|outlook|week ahead|expect\w*|factors|may|might|could|says|said|urges?|experts?|analysts?|what does|what to|why|should|decodes?|preview|ahead of|wishlist|hopes?|seen|view|opinion|explainer)\b/

/** Decided on the headline only (descriptions are often generic boilerplate). */
export function classifyNews(title: string): NewsImpact {
  const t = ` ${title} `.toLowerCase()
  const noise = NOISE.test(t)
  for (const r of RULES) {
    const m = t.match(r.re)
    if (!m) continue
    if (noise && r.impact !== 'HIGH') return { impact: 'LOW', category: r.cat, direction: null, why: [m[0].trim()], noise: true }
    const direction = r.dir ? r.dir(t) : null
    const talk = t.match(TALK)
    const impact: Impact = talk ? (r.impact === 'HIGH' ? 'MEDIUM' : 'LOW') : r.impact
    const why = [m[0].trim().slice(0, 60), ...(talk ? [`"${talk[0]}": preview/opinion, one level lower`] : [])]
    return { impact, category: r.cat, direction: talk ? null : direction, why, noise }
  }
  return { impact: 'LOW', category: null, direction: null, why: [], noise }
}

/**
 * Rough size from India VIX: VIX is the market's expected yearly move in %, so one day's normal move is about
 * price × VIX / 100 / √252 (one standard deviation). HIGH news can push NIFTY around half to one day's move
 * within the hour, MEDIUM a fifth to a half, LOW less. A rough guide to size your stop, not a forecast.
 */
export function expectedMove(price: number, vix: number, impact: Impact): { day: number; lo: number; hi: number } {
  const day = (price * vix) / 100 / Math.sqrt(252)
  const [a, b] = impact === 'HIGH' ? [0.5, 1] : impact === 'MEDIUM' ? [0.2, 0.5] : [0, 0.2]
  return { day: Math.round(day), lo: Math.round(day * a), hi: Math.round(day * b) }
}

/** What NIFTY actually did around a headline, from 1-minute candles: points in the 15 min before and after it. */
export function reactionAround(bars: { t: number; o: number; h: number; l: number; c: number }[], t: number) {
  const at = (x: number) => { let hit: (typeof bars)[number] | null = null; for (const b of bars) { if (b.t > x) break; hit = b } return hit }
  const ref = at(t)
  if (!ref || t - ref.t > 120) return null // published outside market hours (or a gap in candles)
  const last = bars.at(-1)!
  const pts = (mins: number) => {
    const end = t + mins * 60
    if (last.t + 60 < end) return null
    const b = at(end)
    return b ? Math.round((b.c - ref.c) * 100) / 100 : null
  }
  const before = at(t - 15 * 60)
  const after = bars.filter(b => b.t >= ref.t && b.t <= t + 30 * 60)
  return {
    at: ref.c,
    before15: before && t - 15 * 60 - before.t <= 120 ? Math.round((ref.c - before.c) * 100) / 100 : null,
    after5: pts(5),
    after15: pts(15),
    after30: pts(30),
    /** biggest swing either way within 30 minutes */
    high30: after.length ? Math.round((Math.max(...after.map(b => b.h)) - ref.c) * 100) / 100 : null,
    low30: after.length ? Math.round((Math.min(...after.map(b => b.l)) - ref.c) * 100) / 100 : null,
  }
}
