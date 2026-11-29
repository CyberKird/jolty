import { isNanoGptProfile, parseNanoCatalog, type NanoModel } from '@shared/nanogpt'

// NanoGPT publishes its detailed catalog without a key: names, vision, thinking levels, context and the price of every model.
// One copy per address is kept for ten minutes, so the picker, the image check and the cost of a turn read the same answer.
const TTL = 10 * 60 * 1000
const RETRY = 60 * 1000
const MAX_BYTES = 8_000_000

interface Entry {
  at: number
  ok: boolean
  models: Map<string, NanoModel>
  pending?: Promise<Map<string, NanoModel>>
}

const cache = new Map<string, Entry>()

const keyOf = (profile: { baseUrl?: string }): string => (profile.baseUrl || '').replace(/\/+$/, '')

/** The catalog of a NanoGPT profile, from memory when fresh. Never throws: offline, the last copy (or an empty one) answers. */
export async function nanoCatalog(profile: { baseUrl?: string }): Promise<Map<string, NanoModel>> {
  if (!isNanoGptProfile(profile)) return new Map()
  const key = keyOf(profile)
  const have = cache.get(key)
  if (have?.pending) return have.pending
  if (have && Date.now() - have.at < (have.ok ? TTL : RETRY)) return have.models
  const pending = (async (): Promise<Map<string, NanoModel>> => {
    try {
      const res = await fetch(`${key}/v1/models?detailed=true`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12000), redirect: 'error' })
      if (!res.ok) throw new Error(String(res.status))
      const text = await res.text()
      if (text.length > MAX_BYTES) throw new Error('too large')
      const models = new Map(parseNanoCatalog(JSON.parse(text)).map((m) => [m.id, m]))
      if (!models.size) throw new Error('empty')
      cache.set(key, { at: Date.now(), ok: true, models })
      return models
    } catch {
      const stale = have?.models ?? new Map<string, NanoModel>()
      cache.set(key, { at: Date.now(), ok: false, models: stale })
      return stale
    }
  })()
  cache.set(key, { at: have?.at ?? 0, ok: have?.ok ?? false, models: have?.models ?? new Map(), pending })
  return pending
}

/** What the catalog already knows, without waiting: the cost of a turn and the image check use it after the picker has loaded the list. */
export function nanoModelNow(profile: { baseUrl?: string }, id: string): NanoModel | undefined {
  return cache.get(keyOf(profile))?.models.get(id)
}
