// What the reader thread answers about the saved conversations: the search, one conversation's turns, the Library's lists and its pictures.
// Each file is read again only after it changed.
import type { Library } from '@shared/library'
import type { ChatItem, SessionMeta } from '@shared/types'
import { buildLibrary, librarySlice } from './library'
import * as recall from './recall'
import { fat, readFrom, readItems, stamp } from './transcript-read'

export { fat, readFrom }
export const search = recall.search
export const turns = recall.savedTurns

const slices = new Map<string, { key: string; items: ChatItem[] }>()

/**
 * The Library's lists, newest conversations first. Reads what it has not read yet for about `budget` ms and says with `more` that
 * older conversations are still to come, so the page fills from the first moment.
 */
export function library(sessions: Pick<SessionMeta, 'id' | 'title' | 'updatedAt'>[], budget = Infinity): Library {
  const until = Date.now() + budget
  const known: typeof sessions = []
  let more = false
  let read = 0
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = stamp(s.id)
    if (!key) continue
    if (slices.get(s.id)?.key !== key) {
      // at least one each time, so asking again always gets further
      if (read && Date.now() > until) {
        more = true
        break
      }
      read++
      slices.set(s.id, { key, items: librarySlice(readItems(s.id)) })
    }
    known.push(s)
  }
  const lib = buildLibrary(known, (id) => slices.get(id)!.items)
  return more ? { ...lib, more } : lib
}

/** Pictures of the conversations read last: the grid asks for one picture at a time, many of them from the same file. */
const pictures = new Map<string, { key: string; chars: number; of: Map<string, string[]> }>()
const PICTURES_MAX = 60e6

export function image(id: string, itemId: string, index: number): string | undefined {
  const key = stamp(id)
  if (!key) return undefined
  let hit = pictures.get(id)
  pictures.delete(id)
  if (hit?.key !== key) {
    const of = new Map<string, string[]>()
    let chars = 0
    for (const it of readItems(id)) {
      if (it.kind !== 'user' || !it.images?.length) continue
      of.set(it.id, it.images.map((i) => i.dataUrl))
      for (const i of it.images) chars += i.dataUrl?.length ?? 0
    }
    hit = { key, chars, of }
  }
  pictures.set(id, hit)
  // the oldest go first; the one asked for stays whatever its size
  let sum = [...pictures.values()].reduce((n, p) => n + p.chars, 0)
  for (const [old, p] of [...pictures]) {
    if (sum <= PICTURES_MAX || old === id) break
    pictures.delete(old)
    sum -= p.chars
  }
  return hit.of.get(itemId)?.[index]
}

export function forget(id: string): void {
  recall.forget(id)
  slices.delete(id)
  pictures.delete(id)
}
