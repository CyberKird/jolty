// A message from the moment Enter is pressed: it is in the conversation at once, under the id it keeps for good, and the line under it
// says where it is. "Sending" until the main process confirms it, then what the engine says about it. Pure, so the rules are testable.
import type { Attachment, ChatItem } from './types'

/** A message this window sent that the main process has not confirmed yet, or that could not be delivered. */
export interface OutMessage {
  /** also the id of the message in the conversation: sending it again can never make two of it */
  id: string
  sessionId: string
  text: string
  atts: Attachment[]
  parallel?: boolean
  at: number
  state: 'sending' | 'failed'
  error?: string
}

/** Where a confirmed message is: Jolty has it; it waits for the running turn to take it; the model has it. */
export type DeliveryState = 'received' | 'queued' | 'read'

/** The line under a message ('starting': the conversation it opens is being made). */
export type DeliveryView = 'failed' | 'offline' | 'sending' | 'starting' | 'received' | 'queued' | 'compacting' | 'read'

export const MESSAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The message as the conversation shows it before the main process has it. */
export function outItem(m: Pick<OutMessage, 'id' | 'text' | 'atts' | 'at'>): Extract<ChatItem, { kind: 'user' }> {
  const images = m.atts.filter((a) => a.mime.startsWith('image/') && a.data)
  const files = m.atts.filter((a) => !images.includes(a))
  return {
    kind: 'user',
    id: m.id,
    text: m.text,
    at: m.at,
    ...(images.length ? { images: images.map((a) => ({ name: a.name, dataUrl: `data:${a.mime};base64,${a.data}` })) } : {}),
    ...(files.length ? { files: files.map((f) => ({ name: f.name, mime: f.mime })) } : {})
  }
}

/** The conversation with the messages still on their way at its end. The same list comes back when there are none. */
export function withOutbox(items: ChatItem[], out: readonly ChatItem[]): ChatItem[] {
  if (!out.length) return items
  const fresh = out.filter((o) => !items.some((i) => i.id === o.id))
  return fresh.length ? [...items, ...fresh] : items
}

/** What the line under one of the user's messages says; undefined when there is nothing to say (it was answered). */
export function deliveryView(m: { out?: OutMessage; state?: DeliveryState; last: boolean; running: boolean; compacting: boolean; online: boolean }): DeliveryView | undefined {
  if (m.out) return m.out.state === 'failed' ? 'failed' : m.online ? 'sending' : 'offline'
  if (!m.running) return undefined
  if (m.state === 'read') return m.last ? 'read' : undefined
  if (m.state === 'queued') return m.compacting ? 'compacting' : 'queued'
  // received, or nothing known (the window was opened again): only the newest message still waits for something
  if (!m.last) return undefined
  return m.compacting ? 'compacting' : 'received'
}

/** What is kept on disk so a message is not lost with the window or the phone's page: pictures and pasted files are too big for it. */
export function keepable(list: readonly OutMessage[]): OutMessage[] {
  return list.filter((m) => m.atts.every((a) => !a.data))
}

/** Read back at the next start: nobody waits for their answer any more, so they say so and can be sent again.
 *  `sessionId`: for the waiting lists of older versions, which had one per chat. */
export function restored(raw: string | null, error: string, sessionId?: string): OutMessage[] {
  try {
    const list = JSON.parse(raw || '[]') as OutMessage[]
    if (!Array.isArray(list)) return []
    return list
      .map((m) => (m && sessionId ? { ...m, sessionId, at: m.at ?? Date.now() } : m))
      .filter((m) => m && MESSAGE_ID.test(m.id) && typeof m.sessionId === 'string' && typeof m.text === 'string' && Array.isArray(m.atts))
      .map((m) => ({ ...m, state: 'failed' as const, error: m.state === 'failed' && m.error ? m.error : error }))
  } catch {
    return []
  }
}
