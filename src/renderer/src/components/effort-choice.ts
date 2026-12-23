// The thinking level the user chose for each model, as the window knows it (shared/effort-choice.ts has the rules).
import { useSyncExternalStore } from 'react'
import { effortKey } from '@shared/effort-choice'
import type { AppSettings, EngineKind } from '@shared/types'
import { api } from '../store'

type Choices = Pick<AppSettings, 'askEffort' | 'modelEfforts' | 'autoProject' | 'newChatFolder' | 'costlyChats' | 'costlyChatTokens'>
let now: Choices | undefined
const waiting = new Set<() => void>()
const set = (next: Choices): void => {
  now = next
  for (const w of waiting) w()
}
const read = (): void => void api.app.settings().then((s) => set({ askEffort: s.askEffort, modelEfforts: s.modelEfforts, autoProject: s.autoProject, newChatFolder: s.newChatFolder, costlyChats: s.costlyChats, costlyChatTokens: s.costlyChatTokens })).catch(() => undefined)

function subscribe(cb: () => void): () => void {
  // the first box on screen reads the settings; a change made anywhere (Settings, a phone) comes with the event
  if (!waiting.size) {
    window.addEventListener('jolty:settings', read)
    read()
  }
  waiting.add(cb)
  return () => {
    waiting.delete(cb)
    if (!waiting.size) window.removeEventListener('jolty:settings', read)
  }
}

/** undefined until the settings are read: nothing is asked before that. */
export const useEffortChoices = (): Choices | undefined => useSyncExternalStore(subscribe, () => now)

/** The same outside a component. */
export const choicesNow = (): Choices | undefined => now

let saving: Promise<unknown> = Promise.resolve()
/** Remembers the level for this model: here at once, on disk one after the other so two quick picks do not lose one. */
export function rememberEffort(engine: EngineKind, modelId: string, effort: string): void {
  const key = effortKey(engine, modelId)
  if (now?.modelEfforts?.[key] === effort) return
  set({ ...now, modelEfforts: { ...now?.modelEfforts, [key]: effort } })
  saving = saving
    .then(() => api.app.settings())
    .then((s) => api.app.saveSettings({ modelEfforts: { ...s.modelEfforts, [key]: effort } }))
    .catch(() => undefined)
}
