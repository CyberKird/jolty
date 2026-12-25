// Whether a section of the sidebar is folded, remembered on this device and shared by everything that asks for it.
import { useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()
const known = new Map<string, boolean>()
const read = (key: string): boolean => {
  if (!known.has(key)) {
    try { known.set(key, localStorage.getItem(key) === '1') } catch { known.set(key, false) }
  }
  return known.get(key)!
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useSavedFold(key: string): [boolean, (on: boolean) => void] {
  return [
    useSyncExternalStore(subscribe, () => read(key)),
    (on) => {
      known.set(key, on)
      try { localStorage.setItem(key, on ? '1' : '0') } catch { /* remembering is a convenience only */ }
      listeners.forEach((l) => l())
    }
  ]
}
