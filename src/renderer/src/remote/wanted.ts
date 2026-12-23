// The chat a tapped notification asks for, read from the link before the app exists. Apart from open-chat.ts on purpose: that one
// needs the store, and the store cannot be loaded before the phone is connected (boot.ts).

/** a chat the PC does not list (deleted meanwhile) is not waited for longer than this */
const WAIT_MS = 30_000

export const wish: { chat?: { id: string; until: number }; changed: () => void } = { changed: () => undefined }

/** Takes the chat out of a link's hash; false when it names none. */
export function wantChat(hash: string): boolean {
  const id = /[#&]chat=([\w%.-]{1,200})/.exec(hash)?.[1]
  if (!id) return false
  try {
    wish.chat = { id: decodeURIComponent(id), until: Date.now() + WAIT_MS }
  } catch {
    return false
  }
  wish.changed()
  return true
}
