import { prettyModelName } from './model-names'

/** What the routes of a NanoGPT model promise about the data they receive, as NanoGPT reports it. */

export interface PrivacySummary {
  /** at least one route keeps no prompts */
  zdr: boolean
  /** every available route is zero retention */
  allZdr: boolean
  /** a provider inside the EU or EEA can serve it */
  eu: boolean
  /** region code of the route the summary comes from */
  region?: string
  /** the provider's own wording about retention, shortened by the page that shows it */
  note?: string
}

export const isNanoGptProfile = (profile?: { baseUrl?: string }): boolean => {
  try {
    return /(^|\.)nano-gpt\.com$/i.test(new URL(profile?.baseUrl || '').hostname)
  } catch {
    return false
  }
}

interface ProviderRoute {
  provider?: string
  available?: boolean
  privacy?: { classification?: string; retainsPrompts?: boolean; note?: string }
  region?: { code?: string; label?: string }
}

/** Reads the providers answer of a NanoGPT model page. Undefined when it says nothing useful. */
export function summarizePrivacy(providers: ProviderRoute[] | undefined): PrivacySummary | undefined {
  const list = (providers || []).filter((p) => p.available !== false && p.privacy)
  if (!list.length) return undefined
  const zero = (p: ProviderRoute): boolean => p.privacy?.classification === 'zdr' || p.privacy?.retainsPrompts === false
  const zeroRoutes = list.filter(zero)
  // the EU route is the one worth naming: it is both zero retention and inside the EEA
  const euRoute = zeroRoutes.find((p) => /^(EU|EEA)$/i.test(p.region?.code || ''))
  const pick = euRoute || zeroRoutes[0]
  return {
    zdr: zeroRoutes.length > 0,
    allZdr: zeroRoutes.length === list.length,
    eu: Boolean(euRoute),
    region: pick?.region?.code,
    note: pick?.privacy?.note
  }
}

/** What NanoGPT's detailed catalog says about one model: the name people read, what it can do and what it costs. */
export interface NanoModel {
  id: string
  name: string
  /** reads images; undefined when the catalog does not say */
  vision?: boolean
  reasoning?: boolean
  /** thinking levels the model declares, in NanoGPT's own names */
  efforts?: string[]
  context?: number
  /** $ per 1M tokens */
  price?: { input: number; output: number; cacheRead?: number }
  /** counted in the NanoGPT subscription */
  included?: boolean
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const round = (n: number): number => Math.round(n * 1e6) / 1e6

/** Reads `GET /v1/models?detailed=true`. Entries that are not a model with an id are dropped; a bad shape gives an empty list. */
export function parseNanoCatalog(raw: unknown): NanoModel[] {
  const data = (raw as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const out: NanoModel[] = []
  for (const m of data.slice(0, 2000)) {
    const o = (m && typeof m === 'object' ? m : {}) as Record<string, any>
    if (typeof o.id !== 'string' || !o.id || o.id.length > 200) continue
    const input = num(o.pricing?.prompt)
    const output = num(o.pricing?.completion)
    const cache = num(o.pricing?.cacheReadInputPer1kTokens)
    const efforts = Array.isArray(o.reasoning_efforts) ? o.reasoning_efforts.filter((e: unknown): e is string => typeof e === 'string') : undefined
    out.push({
      id: o.id,
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : nanoName(o.id),
      vision: typeof o.capabilities?.vision === 'boolean' ? o.capabilities.vision : undefined,
      reasoning: typeof o.capabilities?.reasoning === 'boolean' ? o.capabilities.reasoning : undefined,
      efforts,
      context: num(o.context_length),
      price: input !== undefined && output !== undefined ? { input: round(input), output: round(output), cacheRead: cache === undefined ? undefined : round(cache * 1000) } : undefined,
      included: typeof o.subscription?.included === 'boolean' ? o.subscription.included : undefined
    })
  }
  return out
}

/** A readable name for an id the catalog does not list. */
export const nanoName = prettyModelName

/** "1M", "512K": the context window in the short form people say it. */
export function shortContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round((tokens / 1_048_576) * 10) / 10}M`.replace('.0M', 'M')
  return `${Math.round(tokens / 1000)}K`
}

const dollars = (n: number): string => `$${n >= 10 ? n.toFixed(0) : String(Number(n.toFixed(3)))}`

/** One line under the name in the picker: context and the price per 1M tokens. No words, so it needs no translation. */
export function nanoSummary(m: NanoModel): string {
  const bits: string[] = []
  if (m.context) bits.push(shortContext(m.context))
  if (m.price) bits.push(`${dollars(m.price.input)} / ${dollars(m.price.output)}`)
  return bits.join(' · ')
}

/** The levels of `declared` that Claude Code can send to NanoGPT, in the order the picker shows them. "none" is the picker's own "off". */
export function nanoEfforts(declared: string[] | undefined, reasoning?: boolean): string[] | undefined {
  if (reasoning === false) return []
  if (!declared?.length) return undefined
  const known = ['low', 'medium', 'high', 'xhigh', 'max']
  const levels = known.filter((l) => declared.includes(l))
  if (!levels.length) return declared.includes('none') ? [] : undefined
  return declared.includes('none') ? ['off', ...levels] : levels
}
