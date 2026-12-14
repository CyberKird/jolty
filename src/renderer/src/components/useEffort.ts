import { useMemo } from 'react'
import { effortPosition, effortTier } from '@shared/effort-level'
import type { Profile, SessionMeta } from '@shared/types'
import { useStore } from '../store'
import { useAllModels } from './ModelPicker'

// The session list as a map, rebuilt only when the list itself changes (streamed text never touches it), so the selectors below
// stay O(1) on every store update.
let mapFor: SessionMeta[] | null = null
let byId = new Map<string, SessionMeta>()
function sessionOf(sessions: SessionMeta[], id: string): SessionMeta | undefined {
  if (mapFor !== sessions) {
    byId = new Map(sessions.map((s) => [s.id, s]))
    mapFor = sessions
  }
  return byId.get(id)
}

const NO_PROFILES: Profile[] = []

/**
 * Where the chat's effort sits on its model's own levels (0 light to 1 heavy) and its tier (0 to 4), on the scale the effort slider
 * uses (shared/effort-level.ts). The model's levels come from the same cached list the model picker reads.
 */
export function useEffort(sessionId: string): { position: number; tier: number } {
  const effort = useStore((s) => sessionOf(s.sessions, sessionId)?.effort)
  const model = useStore((s) => sessionOf(s.sessions, sessionId)?.model)
  const profileId = useStore((s) => sessionOf(s.sessions, sessionId)?.profileId)
  const profile = useStore((s) => s.profiles.find((p) => p.id === profileId))
  const one = useMemo(() => (profile ? [profile] : NO_PROFILES), [profile])
  const groups = useAllModels(one)
  const models = groups[0]?.models
  return useMemo(() => {
    const current = models?.find((m) => m.id === model || m.alias === model) || models?.find((m) => m.isDefault)
    const position = effortPosition(effort, current?.efforts || [], current?.defaultEffort)
    return { position, tier: effortTier(position) }
  }, [models, model, effort])
}
