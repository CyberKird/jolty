import type { PermissionRequest, SessionMeta } from './types'

export type LiveState = 'waiting' | 'leading' | 'running' | 'done'
export interface LiveRow {
  session: SessionMeta
  state: LiveState
  /** 1 for a session started by a lead that is in the list too */
  depth: number
  /** sessions this chat started are working now: the row is named LEAD_NAME, with its own title under it */
  lead: boolean
}

/** The name of a chat while the sessions it split its work into are running; a term of its own, the same in every language. */
export const LEAD_NAME = 'Lead agent'

interface LiveInput {
  sessions: Pick<SessionMeta, 'id' | 'parentId' | 'leadClosed' | 'createdAt'>[]
  status: Record<string, 'idle' | 'running' | 'error'>
  permissions: Record<string, PermissionRequest[]>
  /** finished and not looked at yet: only the ids count */
  unseen: Record<string, unknown>
}

/**
 * The conversations to keep in sight: waiting for the user's answer first, then leads (a chat that ended its turn while the
 * sessions it started still work: it must stay in sight, the user may ask it for progress or give it a prompt), then working,
 * then finished and not yet looked at. Order inside a group is by start, so rows do not jump while they work; sessions a lead started follow it.
 */
export function liveRows<S extends LiveInput['sessions'][number]>(s: Omit<LiveInput, 'sessions'> & { sessions: S[] }): { session: S; state: LiveState; depth: number; lead: boolean }[] {
  const rank = { waiting: 0, leading: 1, running: 2, done: 3 }
  type Row = { session: S; state: LiveState; depth: number; lead: boolean }
  const rows: Row[] = []
  const leads = new Set(s.sessions.filter((k) => k.parentId && !k.leadClosed && s.status[k.id] === 'running').map((k) => k.parentId))
  for (const session of s.sessions) {
    const state: LiveState | undefined = s.permissions[session.id]?.length
      ? 'waiting'
      : s.status[session.id] === 'running'
        ? 'running'
        : leads.has(session.id)
          ? 'leading'
          : s.unseen[session.id]
            ? 'done'
            : undefined
    if (state) rows.push({ session, state, depth: 0, lead: leads.has(session.id) })
  }
  const ids = new Set(rows.map((r) => r.session.id))
  const byStart = (a: Row, b: Row): number => rank[a.state] - rank[b.state] || a.session.createdAt - b.session.createdAt
  const roots = rows.filter((r) => !r.session.parentId || !ids.has(r.session.parentId)).sort(byStart)
  return roots.flatMap((r) => [r, ...rows.filter((k) => k.session.parentId === r.session.id).sort(byStart).map((k) => ({ ...k, depth: 1 }))])
}

/** How many Live rows need the user: waiting for an answer or finished and not looked at yet (a lead waiting for its sessions does not). */
export function attentionCount(rows: { state: LiveState }[]): number {
  return rows.filter((r) => r.state === 'waiting' || r.state === 'done').length
}

/**
 * The next conversation that needs the user, other than the one open: waiting for an answer first, then finished
 * and not looked at, in list order. Undefined when nothing else needs them.
 */
export function nextAttention<R extends { session: { id: string }; state: LiveState }>(rows: R[], activeId?: string): R | undefined {
  const others = rows.filter((r) => r.session.id !== activeId)
  return others.find((r) => r.state === 'waiting') ?? others.find((r) => r.state === 'done')
}

/** The Live rows shown before, for a moment more: only what the user has just looked at or hidden goes. */
export function stillLive<R extends { session: { id: string }; state: LiveState }>(shown: R[], now: R[]): R[] {
  if (shown.every((r) => r.state !== 'done')) return shown
  const ids = new Set(now.map((r) => r.session.id))
  const rest = shown.filter((r) => r.state !== 'done' || ids.has(r.session.id))
  return rest.length === shown.length ? shown : rest
}

/** The conversations in the order shown before, without the ones that were removed or archived since. */
export function stillListed<S extends { id: string; archived?: unknown; pinned?: unknown }>(shown: S[], now: S[]): S[] {
  const by = new Map(now.map((s) => [s.id, s]))
  const moved = (s: S): boolean => {
    const n = by.get(s.id)
    return !n || Boolean(n.archived) !== Boolean(s.archived) || Boolean(n.pinned) !== Boolean(s.pinned)
  }
  return shown.some(moved) ? shown.filter((s) => by.has(s.id)).map((s) => (moved(s) ? by.get(s.id)! : s)) : shown
}
