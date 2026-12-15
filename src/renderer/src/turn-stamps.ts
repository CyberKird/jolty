// The footer of the turn that just ended is the one whose time stamp arrived live a moment ago (main stamps the answer when the turn
// ends). Footers of older turns mount too (the chat opened again, older messages loaded) and must not take the end of a new turn.
const stamped = new WeakMap<object, number>()

/** A turn stamp that came in live, now (the store calls this for each item event that carries one). */
export function noteStamp(turn: object | undefined): void {
  if (turn && !stamped.has(turn)) stamped.set(turn, Date.now())
}

/** Whether this stamp came in live in the last few seconds. */
export function freshStamp(turn: object): boolean {
  const at = stamped.get(turn)
  return at !== undefined && Date.now() - at < 3000
}
