// What a person leaves in the message box when they go to another chat: the files and pictures they attached, and where the
// cursor and the scroll were. The text itself lives in localStorage (it survives a restart, see Chat.tsx); the pictures are
// too big for that (base64, megabytes each), so they live here, in memory, keyed by chat, and outlive the box that made them.
// Only references to the attachments are kept: nothing is copied or re-encoded when the box mounts or unmounts.
import type { Attachment } from '@shared/types'

/** All pictures waiting in unsent drafts together; past it the drafts left longest ago give theirs up (at most 8 x 6.4 MB per draft). */
export const DRAFT_CAP_CHARS = 192 * 1024 * 1024

export interface DraftView {
  start: number
  end: number
  scroll: number
}

interface Entry {
  atts: Attachment[]
  view?: DraftView
  /** last time it was written: the oldest goes first when the cap is hit */
  at: number
}

const drafts = new Map<string, Entry>()
let clock = 0

/** follows every change of a chat's files, so they can be kept on disk (draft-store.ts); set by main.tsx on the PC */
let keep: ((key: string, atts: Attachment[]) => void) | undefined

/** Puts back the files kept by the last run, and from here on tells `follow` about every change. */
export function followDrafts(kept: [string, Attachment[]][], follow: (key: string, atts: Attachment[]) => void): void {
  for (const [key, atts] of kept) if (atts.length && !drafts.has(key)) drafts.set(key, { atts, at: ++clock })
  evict('').forEach((key) => follow(key, []))
  keep = follow
}

/** The chats with files waiting: what is left of a chat that is gone (erased by another window, a temporary one) is dropped. */
export function pruneDrafts(chats: ReadonlySet<string>): void {
  for (const key of [...drafts.keys()]) if (key !== draftTextKey() && !chats.has(key)) clearDraft(key)
}

const weight = (atts: Attachment[]): number => atts.reduce((n, a) => n + (a.data ? a.data.length : 0), 0)

/** The key of the text draft in localStorage (sessionStorage for a temporary chat); 'new' is the box of a chat not started yet. */
export const draftTextKey = (sessionId?: string): string => `jolty:draft:${sessionId ?? 'new'}`

/** The files and pictures waiting in a chat's box. Always the same array until it changes, so it is safe as a React state seed. */
export function draftAtts(key: string): Attachment[] {
  return drafts.get(key)?.atts ?? []
}

export function draftView(key: string): DraftView | undefined {
  return drafts.get(key)?.view
}

// one data: URL per picture, built once: a new string on every render would make the <img> decode the picture again
const urls = new Map<string, { len: number; url: string }>()
const URL_CAP = 48

/** The data: URL of a picture attachment, the same string every time for the same attachment. */
export function attachmentUrl(a: Attachment): string {
  const len = a.data ? a.data.length : 0
  const hit = urls.get(a.id)
  if (hit && hit.len === len) return hit.url
  const url = `data:${a.mime};base64,${a.data ?? ''}`
  urls.delete(a.id)
  urls.set(a.id, { len, url })
  if (urls.size > URL_CAP) urls.delete(urls.keys().next().value as string)
  return url
}

function forget(removed: Attachment[]): void {
  for (const a of removed) urls.delete(a.id)
}

function evict(keep: string): string[] {
  const out: string[] = []
  let total = 0
  for (const e of drafts.values()) total += weight(e.atts)
  if (total <= DRAFT_CAP_CHARS) return out
  const oldest = [...drafts.entries()].filter(([k, e]) => k !== keep && e.atts.length).sort((a, b) => a[1].at - b[1].at)
  for (const [k, e] of oldest) {
    if (total <= DRAFT_CAP_CHARS) break
    total -= weight(e.atts)
    forget(e.atts)
    e.atts = []
    out.push(k)
    if (!e.view) drafts.delete(k)
  }
  return out
}

/** Remembers the box's files. An empty list forgets them. Returns the drafts that gave their files up to stay under the cap. */
export function setDraftAtts(key: string, atts: Attachment[]): string[] {
  const cur = drafts.get(key)
  if (cur?.atts === atts) return []
  if (cur) forget(cur.atts.filter((a) => !atts.some((b) => b.id === a.id)))
  if (cur?.atts.length || atts.length) keep?.(key, atts)
  if (!atts.length && !cur?.view) {
    drafts.delete(key)
    return []
  }
  drafts.set(key, { atts, view: cur?.view, at: ++clock })
  const out = evict(key)
  for (const k of out) keep?.(k, [])
  return out
}

export function setDraftView(key: string, view: DraftView | undefined): void {
  const cur = drafts.get(key)
  if (!cur && !view) return
  if (!cur) {
    drafts.set(key, { atts: [], view, at: ++clock })
    return
  }
  cur.view = view
  if (!cur.atts.length && !view) drafts.delete(key)
}

/** The message went out (or was cleared on purpose): files, cursor and scroll are gone; the text key is the caller's. */
export function clearDraft(key: string): void {
  const cur = drafts.get(key)
  if (cur) forget(cur.atts)
  if (cur?.atts.length) keep?.(key, [])
  drafts.delete(key)
}

/** The chat was deleted or archived: nothing of its draft stays, in memory or in the browser storage. */
export function dropDraft(sessionId: string): void {
  clearDraft(draftTextKey(sessionId))
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const s = (globalThis as Record<string, unknown>)[name] as Storage | undefined
      s?.removeItem(draftTextKey(sessionId))
    } catch { /* storage blocked: nothing to remove */ }
  }
}

/** Bytes (as characters of base64) held by all drafts, for tests and the cap. */
export const draftWeight = (): number => [...drafts.values()].reduce((n, e) => n + weight(e.atts), 0)

/** Forgets everything (tests). */
export function resetDrafts(): void {
  drafts.clear()
  keep = undefined
  urls.clear()
  clock = 0
}
