// Sizes of files the chat shows, asked of the main process (stat only). One answer per path and item is kept, so a message that
// renders again, or scrolls out of the windowed list and back, does not ask again; asks made in the same moment go as one batch.
import type { FileInfo } from '@shared/types'
import { api } from '../store'

const MAX_KEPT = 600
const MAX_BATCH = 50
/** a mentioned path can change while the chat is open: after this it is asked again */
const MENTION_TTL = 60_000

const kept = new Map<string, { info: FileInfo; at: number }>()
let queue: { path: string; done: (i: FileInfo) => void }[] = []
let timer: ReturnType<typeof setTimeout> | undefined

function flush(): void {
  timer = undefined
  const batch = queue
  queue = []
  for (let i = 0; i < batch.length; i += MAX_BATCH) {
    const part = batch.slice(i, i + MAX_BATCH)
    const paths = [...new Set(part.map((q) => q.path))]
    const fail = (): void => part.forEach((q) => q.done({ path: q.path, size: 0, exists: false }))
    api.app
      .fileInfo(paths)
      .then((infos) => {
        const by = new Map(infos.map((x) => [x.path, x]))
        part.forEach((q) => q.done(by.get(q.path) ?? { path: q.path, size: 0, exists: false }))
      })
      .catch(fail)
  }
}

/**
 * The size of one file. `key` ties the answer to what asked (a tool item's id: stat once, when it is done); without it the
 * answer is kept for a minute, for paths an answer only mentions.
 */
export function fileSize(path: string, key?: string): Promise<FileInfo> {
  const id = `${key ?? ''}|${path}`
  const hit = kept.get(id)
  if (hit && (key || Date.now() - hit.at < MENTION_TTL)) return Promise.resolve(hit.info)
  return new Promise((resolve) => {
    queue.push({
      path,
      done: (info) => {
        kept.delete(id)
        kept.set(id, { info, at: Date.now() })
        if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!)
        resolve(info)
      }
    })
    timer ??= setTimeout(flush, 30)
  })
}

/** What is already known, without asking. */
export const knownSize = (path: string, key?: string): FileInfo | undefined => kept.get(`${key ?? ''}|${path}`)?.info
