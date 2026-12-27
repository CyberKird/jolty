// "Update when it is done": looks at what runs, and once Jolty has been quiet for a while it starts a countdown the
// user can stop, then lets the update go. Anything that starts meanwhile (a turn, a queued message that goes out, a
// lead that hears from its sessions, a scheduled task, the user writing) takes the countdown away and it waits again.
// It polls only while the user asked for it: the things it looks at live in many places and none of them is hot.
import type { UpdateHold, UpdateWait, UpdateWaitMode } from '@shared/update-wait'

/** one turn often starts right after another (a queued message, a lead that hears of its session): that long nothing may run */
export const QUIET_MS = 20_000
export const COUNTDOWN_MS = 15_000
const TICK_MS = 2_500

export interface UpdateWaitHost {
  holds(): UpdateHold[]
  /** the state the windows show has changed */
  changed(): void
  go(mode: UpdateWaitMode): void
}

export class UpdateWaiter {
  private mode?: UpdateWaitMode
  private now: UpdateHold[] = []
  private quietSince?: number
  private at?: number
  private timer?: NodeJS.Timeout
  private shown = ''

  constructor(
    private host: UpdateWaitHost,
    private quiet = QUIET_MS,
    private countdown = COUNTDOWN_MS,
    private tick = TICK_MS
  ) {}

  start(mode: UpdateWaitMode): void {
    this.stop()
    this.mode = mode
    this.timer = setInterval(() => this.look(), this.tick)
    this.look()
  }

  cancel(): void {
    if (!this.mode) return
    this.stop()
    this.tell()
  }

  state(): UpdateWait | undefined {
    return this.mode && { mode: this.mode, holds: this.now, ...(this.at ? { at: this.at } : {}) }
  }

  private stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.mode = undefined
    this.at = this.quietSince = undefined
    this.now = []
  }

  private look(): void {
    if (!this.mode) return
    const t = Date.now()
    this.now = this.host.holds()
    if (this.now.length) this.at = this.quietSince = undefined
    else {
      this.quietSince ??= t
      if (t - this.quietSince >= this.quiet) this.at ??= t + this.countdown
      if (this.at && t >= this.at) {
        const mode = this.mode
        this.stop()
        return this.host.go(mode)
      }
    }
    this.tell()
  }

  private tell(): void {
    const s = JSON.stringify(this.state() ?? null)
    if (s === this.shown) return
    this.shown = s
    this.host.changed()
  }
}
