// A big message from the phone (a recording, a photo) goes in pieces the PC confirms one by one. Sent whole, nothing else gets through
// while it climbs a slow line: no answer to a ping either, so the line was taken for dead, cut, and the message started over, for
// ever. In pieces the line shows it works, and after a real cut only what the PC does not have yet is sent again.

/** characters per piece, and how many wait for the PC's word at once */
const PIECE = 48 * 1024
const AHEAD = 3
/** a message up to this size goes whole */
export const WHOLE = 96 * 1024

export class Uploads {
  private open = new Map<string, { id: number; text: string; n: number; next: number; got: Set<number>; flying: number }>()

  constructor(private send: (m: unknown) => void) {}

  /** Starts a message, or takes it up again on a new line. `k` is the action's own id, `id` the number of this call (new on each line, so not in the text). */
  start(k: string, id: number, text: string): void {
    const u = this.open.get(k) ?? { id, text, n: Math.ceil(text.length / PIECE), next: 0, got: new Set<number>(), flying: 0 }
    u.id = id
    u.next = 0
    u.flying = 0
    this.open.set(k, u)
    this.more(k)
  }

  /** The PC has a piece. */
  got(k: string, i: number): void {
    const u = this.open.get(k)
    if (!u || u.got.has(i)) return
    u.got.add(i)
    u.flying--
    if (u.got.size === u.n) this.open.delete(k)
    else this.more(k)
  }

  /** The PC does not have the pieces sent before (it had them all and its answer was lost, or it let go of them): from the start. */
  again(k: string): void {
    const u = this.open.get(k)
    if (!u) return
    u.got.clear()
    this.start(k, u.id, u.text)
  }

  drop(k: string): void {
    this.open.delete(k)
  }

  private more(k: string): void {
    const u = this.open.get(k)
    if (!u) return
    for (; u.flying < AHEAD && u.next < u.n; u.next++) {
      if (u.got.has(u.next)) continue
      u.flying++
      this.send({ t: 'part', k, id: u.id, more: u.got.size > 0, i: u.next, n: u.n, d: u.text.slice(u.next * PIECE, (u.next + 1) * PIECE) })
    }
  }
}
