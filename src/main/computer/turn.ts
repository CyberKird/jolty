// One mouse and one keyboard: which chat drives them now. A chat takes the turn with its first action and keeps it between
// its calls; it is free again when the chat's turn ends, when it is stopped, or after a short time without a call. Whoever
// asks meanwhile stands in line, so two busy chats alternate instead of one shutting the other out. Nothing here waits
// without an end: a place in line lapses when its chat stops asking, and a call under way ends by itself.

export interface TurnTimes {
  /** the driver made no call for this long: the next one may have it */
  idleMs: number
  /** how long one drives while another waits */
  holdMs: number
  /** how long a call waits for the turn before it says so */
  waitMs: number
  /** a chat that did not ask again for this long is out of the line */
  askedMs: number
}

const TIMES: TurnTimes = { idleMs: 45_000, holdMs: 180_000, waitMs: 15_000, askedMs: 60_000 }
const POLL_MS = 100

export interface Hold {
  sid: string
  since: number
  last: number
  /** calls under way: the turn never changes hands in the middle of one */
  calls: number
  /** the chat is done with it: free as soon as the call under way is over */
  leaving?: boolean
}

export class DriveTurn {
  private hold?: Hold
  private line: { sid: string; first: number; last: number }[] = []
  private t: TurnTimes

  constructor(times: Partial<TurnTimes> = {}) {
    this.t = { ...TIMES, ...times }
  }

  /** Another chat drives now. */
  other(sid: string): boolean {
    return this.hold !== undefined && this.hold.sid !== sid
  }

  /** A call of the chat that already drives (its looks too): keeps the turn while it runs. Undefined for any other chat. */
  join(sid: string): Hold | undefined {
    const h = this.hold
    if (h?.sid !== sid || h.leaving) return undefined
    h.calls++
    h.last = Date.now()
    return h
  }

  /** The turn for one call, right now or not at all. Give it back with leave(). */
  tryTake(sid: string): Hold | undefined {
    const now = Date.now()
    this.line = this.line.filter((w) => w.sid === sid || now - w.last < this.t.askedMs)
    const h = this.hold
    if (h && !h.calls) {
      const due = this.line.some((w) => w.sid !== h.sid && now - Math.max(h.since, w.first) >= this.t.holdMs)
      if (h.sid === sid && !due) return this.join(sid)
      if (due || now - h.last >= this.t.idleMs) this.hold = undefined
    } else if (h?.sid === sid) return this.join(sid)
    const mine = this.line.find((w) => w.sid === sid)
    if (mine) mine.last = now
    else this.line.push({ sid, first: now, last: now })
    if (this.hold || this.line[0].sid !== sid) return undefined
    this.line.shift()
    this.hold = { sid, since: now, last: now, calls: 0 }
    return this.join(sid)
  }

  /** The same, waiting a little. `gone`: the chat was stopped while it waited. */
  async take(sid: string, gone: () => boolean): Promise<Hold | undefined> {
    const end = Date.now() + this.t.waitMs
    while (!gone()) {
      const h = this.tryTake(sid)
      if (h || Date.now() >= end) return h
      await new Promise((r) => setTimeout(r, Math.min(POLL_MS, this.t.waitMs)))
    }
    this.end(sid)
    return undefined
  }

  leave(h: Hold): void {
    h.calls--
    h.last = Date.now()
    if (h.leaving && !h.calls && this.hold === h) this.hold = undefined
  }

  /** The chat's turn ended or it was stopped: it neither drives nor waits any more. */
  end(sid: string): void {
    this.line = this.line.filter((w) => w.sid !== sid)
    if (this.hold?.sid !== sid) return
    if (this.hold.calls) this.hold.leaving = true
    else this.hold = undefined
  }

  /** The kill key. */
  clear(): void {
    this.hold = undefined
    this.line = []
  }
}
