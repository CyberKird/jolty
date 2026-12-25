import { useSyncExternalStore } from 'react'

let version = 0
const listeners = new Set<() => void>()
let watching = false

function watch(): void {
  if (watching || typeof MutationObserver === 'undefined') return
  watching = true
  new MutationObserver(() => {
    version++
    listeners.forEach((l) => l())
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}

/** Re-renders a component when the theme changes (what it draws itself depends on the theme's colours). */
export function useThemeVersion(): number {
  watch()
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version
  )
}

/** Whether the Legacy theme is on: it keeps parts that every other theme has replaced (the activity board, the context sphere, the squares). */
export function useLegacy(): boolean {
  useThemeVersion()
  return document.documentElement.dataset.ui === 'legacy'
}
