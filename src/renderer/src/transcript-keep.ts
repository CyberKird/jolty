/** conversations opened before the current one that stay loaded, so going back to one is instant */
const RECENT = 5

/** the ones loaded in full; the window also gathers pieces of conversations it never opened, from the events of their turns */
const whole = new Set<string>()
let recent: string[] = []

export const isWhole = (id: string): boolean => whole.has(id)
export const markWhole = (id: string): void => void whole.add(id)
/** Events were missed (the phone was away): nothing held in the window counts as complete any more. */
export const forgetWhole = (): void => whole.clear()

/** `id` was opened: the newest of the recent ones. */
export function noteOpened(id: string): void {
  recent = [id, ...recent.filter((x) => x !== id)].slice(0, RECENT + 1)
}

/**
 * The transcripts worth keeping in the window: the open one, the last few opened and those with a turn running. The rest are read from
 * the main process again when opened (they used to stay for as long as the window lived: 40 opened chats held 690 MB). The same object
 * comes back when there is nothing to drop.
 */
export function keepTranscripts<T>(all: Record<string, T>, busy: (id: string) => boolean): Record<string, T> {
  const drop = Object.keys(all).filter((id) => !recent.includes(id) && !busy(id))
  if (!drop.length) return all
  const next = { ...all }
  for (const id of drop) {
    delete next[id]
    whole.delete(id)
  }
  return next
}
