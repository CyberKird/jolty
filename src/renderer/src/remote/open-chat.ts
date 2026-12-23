// A tapped notification opens the chat it was about: the app may be closed (the link carries the chat's id after the #), open on
// another chat, or still waiting for the list of conversations.
import { useStore } from '../store'
import { wantChat, wish } from './wanted'

let started = false

function tryOpen(): void {
  const w = wish.chat
  if (!w || !started) return
  if (Date.now() > w.until) return void (wish.chat = undefined)
  const s = useStore.getState()
  if (!s.sessions.some((x) => x.id === w.id)) return
  wish.chat = undefined
  void s.openSession(w.id)
}

/** The notifications of a chat that is on the screen are old news. */
async function clearSeen(): Promise<void> {
  const { activeId, page } = useStore.getState()
  if (document.hidden || !activeId || page !== 'chat') return
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
  for (const n of (await reg?.getNotifications?.({ tag: activeId }).catch(() => [])) ?? []) n.close()
}

export function setupOpenChat(): void {
  // the page draws itself first: a chat opened before the app is up would be replaced by its start screen
  window.setTimeout(() => {
    started = true
    tryOpen()
  }, 0)
  wish.changed = tryOpen
  let last = ''
  useStore.subscribe((s) => {
    tryOpen()
    const now = `${s.activeId}|${s.page}`
    if (now !== last) void clearSeen()
    last = now
  })
  document.addEventListener('visibilitychange', () => void clearSeen())
  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ type?: string; hash?: string }>) => {
    if (e.data?.type === 'jolty-open') wantChat(String(e.data.hash ?? ''))
  })
}
