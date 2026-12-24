// The model a Claude chat with nothing picked runs on, per profile, when the account has a newer model of the default line than
// Claude Code's own default. Kept on disk too: a chat or a scheduled task that starts before this run has read the model list
// must not fall back to the older default.
import fs from 'node:fs'

export function defaultModels(file: () => string): { get: (profileId: string) => string | undefined; set: (profileId: string, id: string | undefined) => void } {
  const known = new Map<string, string | undefined>()
  const kept = (): Record<string, string> => {
    try {
      const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, unknown>
      return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && /^claude-[a-z]+-[\w-]+$/.test(e[1])))
    } catch {
      return {}
    }
  }
  const get = (profileId: string): string | undefined => {
    if (!known.has(profileId)) known.set(profileId, kept()[profileId])
    return known.get(profileId)
  }
  const set = (profileId: string, id: string | undefined): void => {
    if (get(profileId) === id) return
    known.set(profileId, id)
    try {
      const all = kept()
      if (id) all[profileId] = id
      else delete all[profileId]
      fs.writeFileSync(file(), JSON.stringify(all))
    } catch {
      // a read-only data folder only loses the early start
    }
  }
  return { get, set }
}
