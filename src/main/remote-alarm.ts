import type { RemoteProblem } from '@shared/remote'

// Remote is on, a phone is paired, and the address it opens is gone in a way Jolty cannot repair by itself: the user is told
// once, at the PC, instead of finding out from the phone when they are away. A trouble that passes in a few minutes (Tailscale
// connects after Windows starts) is not told, and one already told is not told again after a restart, until it was solved.

export interface AlarmOptions {
  /** what is wrong now; undefined when phones can reach the PC, when Remote is off or when no phone is paired */
  trouble(): RemoteProblem | undefined
  /** the kind told last, kept over restarts */
  warned(): string | undefined
  remember(kind: string | undefined): void
  /** undefined: it is solved */
  tell(p: RemoteProblem | undefined, first: boolean): void
  waitMs?: number
}

export class Alarm {
  private timer?: ReturnType<typeof setTimeout>
  private shown?: string

  constructor(private o: AlarmOptions) {}

  /** Called whenever something about the address may have changed. */
  look(): void {
    const p = this.o.trouble()
    if (!p) {
      clearTimeout(this.timer)
      this.timer = undefined
      if (this.shown) this.o.tell(undefined, false)
      this.shown = undefined
      if (this.o.warned()) this.o.remember(undefined)
      return
    }
    if (this.timer || this.shown === p.kind) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const now = this.o.trouble()
      if (!now) return this.look()
      // the mark in the window is there in every run; the message only the first time
      const first = this.o.warned() !== now.kind
      this.shown = now.kind
      if (first) this.o.remember(now.kind)
      this.o.tell(now, first)
    }, this.o.waitMs ?? 180_000)
    this.timer.unref?.()
  }

  stop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}
