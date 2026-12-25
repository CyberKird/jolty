import { useRef } from 'react'
import { activityOf, type Activity } from '@shared/activity'
import type { ChatItem, PermissionRequest } from '@shared/types'
import type { Draft } from '../store'

/** A transcript that has not changed for this long is quiet: its last message is said, not being written. */
export const QUIET_MS = 3000

/** Whether the transcript has been still for QUIET_MS. Called on every render (the Live panel) or clock tick (the working line). */
export function useQuiet(items: readonly ChatItem[]): boolean {
  // only what comes at the end counts: an agent that works in the background changes its own call further up every second
  const last = items[items.length - 1]
  const seen = useRef({ last, n: items.length, at: Date.now() })
  if (seen.current.last !== last || seen.current.n !== items.length) seen.current = { last, n: items.length, at: Date.now() }
  return Date.now() - seen.current.at > QUIET_MS
}

/** What the turn does now, from what the store holds for the chat: the Live panel and the working line both call this. */
export function activityFor(items: readonly ChatItem[], perms: readonly PermissionRequest[], drafts: readonly Draft[], children: number, quiet: boolean, compacting = false): Activity {
  const req = perms[0]
  const writing = drafts[drafts.length - 1]
  return activityOf({
    items,
    ask: req ? { question: Boolean(req.questions?.length), title: req.title } : undefined,
    compacting,
    draft: writing && !writing.done && Date.now() - writing.at < 5000 ? { name: writing.name, path: writing.path } : undefined,
    children,
    quiet
  })
}

// when each step was first seen running, for "Rulează comanda · 7 min" (a step seen after a restart counts from then)
const since = new Map<string, number>()
export function stepSince(id: string, now: number): number {
  let at = since.get(id)
  if (at === undefined) {
    at = now
    if (since.size > 200) since.clear()
    since.set(id, at)
  }
  return at
}
