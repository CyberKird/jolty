import { useSyncExternalStore } from 'react'
import type { ModelChange } from '@shared/model-access'
import { api, errMsg, useStore } from '../store'

// what models changed, read once for all the cards on screen and again when it changes
let list: ModelChange[] | undefined
const seers = new Set<() => void>()
const read = (): void =>
  void api.access.changes().then((v) => {
    list = v
    for (const f of seers) f()
  }, () => undefined)

function subscribe(f: () => void): () => void {
  if (!seers.size) {
    window.addEventListener('jolty:model-changes', read)
    read()
  }
  seers.add(f)
  return () => {
    seers.delete(f)
    if (!seers.size) window.removeEventListener('jolty:model-changes', read)
  }
}

/** Newest first; undefined until read. */
export const useChanges = (): ModelChange[] | undefined => useSyncExternalStore(subscribe, () => list)

export async function undoChange(id: string): Promise<void> {
  try {
    await api.access.undo(id)
  } catch (e) {
    useStore.getState().toast(errMsg(e), true)
  }
}
