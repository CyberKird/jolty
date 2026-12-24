// When a model is at work on the PC: from the first call (or from Enter in Skydive's start bar) until the turn ends or nothing touched
// the PC for half a minute. Exactly that long the Stop button is on screen; while one of the chats is on the Skydive level, Esc twice
// means stop as well. No Electron here.
export interface RunHost {
  /** on: the Stop button shows */
  active(on: boolean): void
  /** Esc twice counts */
  esc?(on: boolean): void
  stop(sid: string): void
}

/** A model may think this long between two actions before the bar goes away; the next action brings it back. */
export const QUIET_MS = 30_000

export class SkydiveRun {
  private chats = new Map<string, NodeJS.Timeout | undefined>()
  private quick = new Set<string>()

  constructor(private readonly host: RunHost, private readonly quietMs = QUIET_MS) {}

  get on(): boolean {
    return this.chats.size > 0
  }

  private level(change: () => void): void {
    const was = this.quick.size > 0
    change()
    if (was !== this.quick.size > 0) this.host.esc?.(!was)
  }

  /** A tool call is running. */
  working(sid: string, skydive = true): void {
    clearTimeout(this.chats.get(sid))
    const was = this.on
    this.chats.set(sid, undefined)
    if (!was) this.host.active(true)
    this.level(() => (skydive ? this.quick.add(sid) : this.quick.delete(sid)))
  }

  /** The call is over, or the task was only just handed over: the model thinks. */
  rested(sid: string): void {
    if (!this.chats.has(sid)) return
    clearTimeout(this.chats.get(sid))
    this.chats.set(sid, setTimeout(() => this.ended(sid), this.quietMs))
  }

  started(sid: string): void {
    this.working(sid)
    this.rested(sid)
  }

  ended(sid: string): void {
    if (!this.chats.has(sid)) return
    clearTimeout(this.chats.get(sid))
    this.chats.delete(sid)
    this.level(() => this.quick.delete(sid))
    if (!this.on) this.host.active(false)
  }

  /** The Stop button, Esc twice or the shortcut. */
  stopAll(): void {
    const sids = [...this.chats.keys()]
    this.clear()
    for (const sid of sids) this.host.stop(sid)
  }

  /** Over, without stopping anybody (the kill key did that already, or Jolty quits). */
  clear(): void {
    for (const t of this.chats.values()) clearTimeout(t)
    const was = this.on
    this.chats.clear()
    this.level(() => this.quick.clear())
    if (was) this.host.active(false)
  }
}
