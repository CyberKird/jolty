import { nextAttention } from '@shared/live'
import { api, liveRows, useStore } from './store'

/** Focus is in a field where Ctrl+D means something to the user (typing). */
function typing(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
}

/**
 * Ctrl+J (Cmd+J) opens the next conversation that needs the user, from anywhere. Ctrl+D (Cmd+D) hides the open
 * conversation from Live once it is finished, unless focus is in a text field. True when the key was used.
 */
export function liveKey(e: KeyboardEvent): boolean {
  const k = e.key.toLowerCase()
  const s = useStore.getState()
  if (k === 'j') {
    const next = nextAttention(liveRows(s), s.page === 'chat' ? s.activeId : undefined)
    if (!next) return false
    void s.openSession(next.session.id)
    return true
  }
  if (k === 'd' && !typing(e.target) && s.activeId && liveRows(s).some((r) => r.session.id === s.activeId && r.state === 'done')) {
    s.dismissUnseen(s.activeId)
    void api.sessions.seen(s.activeId).catch(() => undefined)
    return true
  }
  return false
}
