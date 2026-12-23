// Sending a message: it is in the conversation the moment it is sent, before the main process (or, on a phone, the PC at the other end of
// the line) has said anything, and it stays there with its reason and "send again" when it could not be delivered. The rules are in
// shared/outbox.ts; the line under each message is components/DeliveryLine.tsx.
import { useMemo } from 'react'
import type { Attachment, ChatItem } from '@shared/types'
import { keepable, outItem, restored, withOutbox, type OutMessage } from '@shared/outbox'
import { tr } from '@shared/i18n'
import { api, errMsg, useStore } from './store'

const KEY = 'jolty.outbox'
const OLD = 'jolty:queue:'

const put = (list: OutMessage[]): void => useStore.setState({ outbox: list })
const others = (id: string): OutMessage[] => useStore.getState().outbox.filter((m) => m.id !== id)

/** Shows messages as on their way, before anything is asked of the main process. */
export function announce(list: OutMessage[]): void {
  put([...useStore.getState().outbox, ...list])
}

export function outMessage(sessionId: string, text: string, atts: Attachment[], parallel?: boolean, id: string = crypto.randomUUID()): OutMessage {
  return { id, sessionId, text, atts, parallel, at: Date.now(), state: 'sending' }
}

/** Sends one message to a conversation. False when it did not get there: it is then in the conversation, marked, with a way to send it again. */
export async function sendChat(sessionId: string, text: string, atts: Attachment[] = [], parallel?: boolean): Promise<boolean> {
  const m = outMessage(sessionId, text, atts, parallel)
  announce([m])
  return deliver(m)
}

/** Asks the main process to take a message that is already shown (new, or sent again under the same id, so it can never arrive twice). */
export async function deliver(m: OutMessage, opens = false): Promise<boolean> {
  const st = useStore.getState()
  if (m.state === 'failed') put(st.outbox.map((x) => (x.id === m.id ? { ...x, state: 'sending', error: undefined } : x)))
  // a message sent into a running turn does not change what the turn is doing, and one that fails does not end it; with no line to the PC
  // nothing runs yet
  const starts = opens || (st.status[m.sessionId] !== 'running' && st.online)
  if (starts && !opens) st.onEvent({ type: 'status', sessionId: m.sessionId, status: 'running' })
  try {
    await api.sessions.send(m.sessionId, m.text, m.atts, m.parallel, m.id)
    put(others(m.id))
    return true
  } catch (err) {
    const now = useStore.getState()
    const why = errMsg(err)
    const lost = now.outbox.some((x) => x.id === m.id)
    if (lost) put(now.outbox.map((x) => (x.id === m.id ? { ...x, state: 'failed', error: why } : x)))
    if (starts) now.onEvent({ type: 'status', sessionId: m.sessionId, status: 'error', error: why })
    // the message itself says it was not sent; a toast only when it cannot be seen, or when Jolty had it and the engine then failed
    if (!lost || now.activeId !== m.sessionId || now.page !== 'chat') now.toast(why, true)
    return !lost
  }
}

export function discard(id: string): void {
  put(others(id))
}

const NONE: ChatItem[] = []

/** The conversation as the user should see it: what is saved, then what is still on its way. */
export function useWithOutbox(items: ChatItem[], sessionId: string | undefined): ChatItem[] {
  const outbox = useStore((s) => s.outbox)
  const mine = useMemo(() => {
    const list = outbox.filter((m) => m.sessionId === sessionId)
    return list.length ? list.map(outItem) : NONE
  }, [outbox, sessionId])
  return useMemo(() => withOutbox(items, mine), [items, mine])
}

/** Messages that were on their way when the window closed come back marked as not confirmed; from here on the list is kept on disk. */
export function setupOutbox(): void {
  try {
    const list = restored(localStorage.getItem(KEY), tr("Jolty s-a închis înainte să confirme mesajul."))
    // messages a much older version left waiting (one list per chat): shown like any other that did not go. A list with pictures stays
    // where it is until they are sent or deleted, because the outbox on disk holds no pictures
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(OLD))) {
      const old = restored(localStorage.getItem(key), tr("Jolty s-a închis înainte să confirme mesajul."), key.slice(OLD.length))
      list.push(...old.filter((m) => !list.some((x) => x.id === m.id)))
      if (keepable(old).length === old.length) localStorage.removeItem(key)
    }
    if (list.length) put([...list, ...useStore.getState().outbox])
  } catch {
    // no storage: messages last as long as the window
  }
  /** A message that is sent or deleted leaves the old list it came from too. */
  const forget = (gone: OutMessage[]): void => {
    for (const m of gone) {
      const raw = localStorage.getItem(OLD + m.sessionId)
      if (!raw) continue
      const left = restored(raw, '', m.sessionId).filter((x) => x.id !== m.id)
      if (left.length) localStorage.setItem(OLD + m.sessionId, JSON.stringify(left))
      else localStorage.removeItem(OLD + m.sessionId)
    }
  }
  let last = useStore.getState().outbox
  useStore.subscribe((s) => {
    if (s.outbox === last) return
    const gone = last.filter((m) => !s.outbox.some((x) => x.id === m.id))
    last = s.outbox
    try {
      forget(gone)
      // a temporary chat and a side chat (not in the list) leave nothing on disk
      const list = keepable(s.outbox.filter((m) => s.sessions.some((x) => x.id === m.sessionId && !x.temporary)))
      if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
      else localStorage.removeItem(KEY)
    } catch {
      // full or blocked storage: the same
    }
  })
}
