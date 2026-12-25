import type { PermissionRequest, SessionMeta } from './types'

/** Pinned ones first, archived ones apart; every list keeps the order it came in. */
export function splitSessions<S extends Pick<SessionMeta, 'pinned' | 'archived'>>(list: S[]): { pinned: S[]; rest: S[]; archived: S[] } {
  return { pinned: list.filter((s) => s.pinned && !s.archived), rest: list.filter((s) => !s.pinned && !s.archived), archived: list.filter((s) => s.archived) }
}

/** Runs nobody types in anymore: scheduled-task runs and sessions a lead started, once they stopped and wait for nothing. */
export function finishedToArchive<S extends Pick<SessionMeta, 'id' | 'pinned' | 'archived' | 'scheduled' | 'parentId' | 'temporary'>>(
  list: S[],
  status: Record<string, 'idle' | 'running' | 'error'>,
  permissions: Record<string, PermissionRequest[] | undefined>
): S[] {
  return list.filter((s) => (s.scheduled || s.parentId) && !s.pinned && !s.archived && !s.temporary && status[s.id] !== 'running' && !permissions[s.id]?.length)
}

/**
 * The sessions a chat started stand under it in the conversation list, not in a project group of their own (each works in a folder of its
 * own, a git worktree). `kids` by the id of the chat; `rest` is everybody else, with the ones whose chat is gone, archived, or that the
 * user pinned.
 */
export function underLeads<S extends Pick<SessionMeta, 'id' | 'parentId' | 'pinned' | 'archived'>>(list: S[]): { rest: S[]; kids: Map<string, S[]> } {
  const leads = new Set(list.filter((s) => !s.archived && !s.parentId).map((s) => s.id))
  const kids = new Map<string, S[]>()
  const rest = list.filter((s) => {
    if (!s.parentId || s.pinned || s.archived || !leads.has(s.parentId)) return true
    kids.set(s.parentId, [...(kids.get(s.parentId) ?? []), s])
    return false
  })
  return { rest, kids }
}
