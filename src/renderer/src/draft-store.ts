// The files attached to unsent messages, on disk (IndexedDB), so that a restart for an update gives them back like it gives
// back the text. drafts.ts holds them while Jolty runs; this only follows it, a moment later, and is read once before the
// first chat is drawn. PC only: a phone's page is reloaded with its own rules (remote/boot.ts).
import type { Attachment } from '@shared/types'

const DB = 'jolty-drafts'
const STORE = 'atts'
const LATER_MS = 400

function open(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = req.onblocked = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

let db: Promise<IDBDatabase | undefined> | undefined
const waiting = new Map<string, Attachment[]>()
let timer: number | undefined

async function flush(): Promise<void> {
  timer = undefined
  const d = await (db ??= open())
  const now = [...waiting]
  waiting.clear()
  if (!d || !now.length) return
  try {
    const s = d.transaction(STORE, 'readwrite').objectStore(STORE)
    for (const [key, atts] of now) atts.length ? s.put(atts, key) : s.delete(key)
  } catch {
    // no room or no storage: the drafts still live in memory, as before
  }
}

/** Remembers what a chat's box holds now; an empty list forgets it. Written once for a burst of changes. */
export function keepAtts(key: string, atts: Attachment[]): void {
  waiting.set(key, atts)
  timer ??= window.setTimeout(() => void flush(), LATER_MS)
}

/** Everything kept, or nothing when the storage does not answer in time: a chat must not wait for it. */
export async function readAtts(): Promise<[string, Attachment[]][]> {
  const read = (async (): Promise<[string, Attachment[]][]> => {
    const d = await (db ??= open())
    if (!d) return []
    return new Promise((resolve) => {
      const out: [string, Attachment[]][] = []
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).openCursor()
      req.onsuccess = () => {
        const c = req.result
        if (!c) return resolve(out)
        if (Array.isArray(c.value)) out.push([String(c.key), c.value as Attachment[]])
        c.continue()
      }
      req.onerror = () => resolve([])
    })
  })().catch(() => [])
  return Promise.race([read, new Promise<[]>((r) => setTimeout(() => r([]), 2000))])
}
