import { useEffect, useState } from 'react'
import type { AgentInfo, AgentsSnapshot } from '@shared/agents'
import { sameSnapshot } from '@shared/agents'
import { api } from '../store'

const POLL_MS = 1500

/**
 * What Claude Code's own files say about the agents of a chat: for a chat saved before Jolty kept notes, and for the agents inside a
 * Workflow, which nothing else reports. Read once, and again every 1.5 s only while `live` (a Workflow runs) and the window is visible.
 * An ordinary agent needs none of this: what it does comes with the chat's events.
 */
function watch(sessionId: string): { get(): AgentsSnapshot | undefined; add(l: () => void, live: boolean): () => void } {
  let snap: AgentsSnapshot | undefined
  let timer = 0
  let asking = false
  const readers = new Map<() => void, boolean>()
  const tick = async (): Promise<void> => {
    clearTimeout(timer)
    timer = 0
    if (asking || !readers.size) return
    if (!document.hidden) {
      asking = true
      try {
        const next = await api.sessions.agents(sessionId)
        if (!sameSnapshot(snap, next)) {
          snap = next
          readers.forEach((_, l) => l())
        }
      } catch {
        // the chat is being removed: nothing to show
      }
      asking = false
    }
    if ([...readers.values()].some(Boolean)) timer = window.setTimeout(() => void tick(), POLL_MS)
  }
  return {
    get: () => snap,
    add(l, live) {
      readers.set(l, live)
      // the cards of one chat mount together: one look for all of them
      if (!timer) timer = window.setTimeout(() => void tick(), 0)
      return () => {
        readers.delete(l)
        if (readers.size) return
        clearTimeout(timer)
        timer = 0
        watchers.delete(sessionId)
      }
    }
  }
}
const watchers = new Map<string, ReturnType<typeof watch>>()

export function useAgentFiles(sessionId: string, want: boolean, live: boolean): AgentsSnapshot | undefined {
  const [snap, setSnap] = useState<AgentsSnapshot>()
  useEffect(() => {
    if (!want) return
    const w = watchers.get(sessionId) ?? watch(sessionId)
    watchers.set(sessionId, w)
    setSnap(w.get())
    return w.add(() => setSnap(w.get()), live)
  }, [sessionId, want, live])
  return snap
}

/** The agent a tool call started, by the call's id. */
export function agentOfCall(snap: AgentsSnapshot | undefined, toolId: string): AgentInfo | undefined {
  for (const r of snap?.runs ?? []) for (const a of r.agents) if (a.toolUseId === toolId) return a
  return undefined
}
