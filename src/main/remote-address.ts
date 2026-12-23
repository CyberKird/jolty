import type { RemoteProblem } from '@shared/remote'
import * as tailscale from './remote-tailscale'

// Keeps the address the phone opens alive while Jolty Remote is on. Tailscale can lose it (its settings reset, a sign-out, another
// program), and then the phone cannot reach the PC and pairing has no link and no QR code. Here it is looked at when Jolty
// starts, when the Phone panel or pairing asks, and now and then in between, and put back when it is only missing. Anything
// out of the ordinary (something else on the port, open to the internet, Serve switched off in the account) is left as
// it is and told to the user, with a repair they click.

/** how long an answer from the command line is good for: every connect and disconnect of a phone asks for the status, in two places */
const FRESH_MS = 3000
/** after a try that failed, the next one nobody clicked for waits at least this long */
const REST_MS = 60_000
/** checks after the start (Tailscale often connects later than Jolty opens), then a slow one for as long as Remote is on */
export const WATCH_MS = [10_000, 20_000, 30_000, 60_000, 120_000, 300_000, 600_000]

export interface AddressOptions {
  port: () => number
  /** Remote is on and its server runs: without both, nothing is shared */
  wanted: () => boolean
  /** the address, the problem or the state changed: the panel reads it again */
  changed: () => void
  /** a phone is connected right now, which proves the address works */
  inUse: () => boolean
  watchMs?: number[]
}

export class Address {
  url?: string
  problem?: RemoteProblem
  state: tailscale.TailscaleInfo['state'] = 'off'
  private seen?: { at: number; s: Promise<tailscale.ServeState> }
  private fixing?: Promise<void>
  /** the panel was shown "being repaired": it has to hear the end of it */
  private told = false
  private restUntil = 0
  /** commands that change Tailscale run one after the other: a repair never lands after the switch-off that followed it */
  private line: Promise<unknown> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  /** which watch is the current one: a look still under way when it was stopped or started again does not plan another */
  private round = 0
  private step = 0

  constructor(private o: AddressOptions) {}

  get repairing(): boolean {
    return Boolean(this.fixing)
  }

  private queue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.line.then(job, job)
    this.line = next.catch(() => undefined)
    return next
  }

  private look(fresh: boolean): Promise<tailscale.ServeState> {
    if (!fresh && this.seen && Date.now() - this.seen.at < FRESH_MS) return this.seen.s
    const s = tailscale.look(this.o.port())
    this.seen = { at: Date.now(), s }
    return s
  }

  private take(s: tailscale.ServeState): void {
    this.state = s.state
    this.url = s.url
    if (s.state !== 'ready') this.problem = { kind: s.state }
    else if (s.problem) this.problem = { kind: s.problem }
    else if (s.url) this.problem = undefined
    // gone: a reason already known from a failed try (Serve switched off in the account) says more than "missing"
    else if (this.problem?.kind !== 'consent' && this.problem?.kind !== 'failed') this.problem = { kind: 'gone' }
  }

  /** What is known now, and a repair started when the address is only missing. Waits for that repair a moment, not for as long as it takes. */
  async check(waitMs = 2500): Promise<void> {
    // tests, and a PC behind its own HTTPS address, say where the phone opens the page
    if (process.env.JOLTY_REMOTE_URL) {
      this.url = process.env.JOLTY_REMOTE_URL
      this.problem = undefined
      this.state = (await tailscale.info()).state
      return
    }
    if (!this.o.wanted()) {
      this.state = (await tailscale.info()).state
      this.url = undefined
      this.problem = undefined
      return
    }
    if (!this.fixing) {
      this.take(await this.look(false))
      if (this.problem && ['gone', 'consent', 'failed'].includes(this.problem.kind) && Date.now() >= this.restUntil) void this.repair(true)
    }
    if (!this.fixing) return
    let t: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.fixing, new Promise((r) => (t = setTimeout(r, waitMs)))])
    clearTimeout(t)
    if (this.repairing) this.told = true
  }

  /** Puts the address back. `auto`: nobody clicked. Never throws: what went wrong is in `problem`. */
  repair(auto = false): Promise<void> {
    if (this.fixing) return auto ? this.fixing : this.fixing.then(() => this.repair())
    const before = `${this.url}|${this.problem?.kind}`
    const job = this.queue(async () => {
      // switched off while this waited its turn
      if (!this.o.wanted()) return
      try {
        this.url = await tailscale.serve(this.o.port(), auto)
        this.problem = undefined
        this.state = 'ready'
      } catch (e) {
        this.url = undefined
        const kind = e instanceof tailscale.ServeRefused ? e.kind : 'failed'
        const detail = e instanceof Error ? e.message : String(e)
        this.problem = { kind, detail, link: /https:\/\/login\.tailscale\.com\/\S+/.exec(detail)?.[0] }
        if (kind === 'missing' || kind === 'off') this.state = kind
        this.restUntil = Date.now() + REST_MS
      }
      this.seen = undefined
    }).finally(() => {
      this.fixing = undefined
      if (this.told || `${this.url}|${this.problem?.kind}` !== before) this.o.changed()
      this.told = false
    })
    return (this.fixing = job)
  }

  /** The user switched Remote on: shares the page, or throws the reason it cannot. */
  async on(): Promise<void> {
    if (process.env.JOLTY_REMOTE_URL) return void (this.url = process.env.JOLTY_REMOTE_URL)
    this.url = await this.queue(() => tailscale.serve(this.o.port()))
    this.state = 'ready'
    this.problem = undefined
    this.seen = undefined
  }

  /** The user switched Remote off: what Jolty shared goes, and nothing here puts it back. */
  async off(): Promise<void> {
    this.unwatch()
    await this.queue(() => tailscale.unserve(this.o.port()))
    this.url = undefined
    this.problem = undefined
    this.seen = undefined
  }

  /** Looks at the address from time to time: often after the start or after a problem, rarely once it is in place. */
  watch(before: () => Promise<unknown> = async () => undefined): void {
    this.unwatch()
    const round = ++this.round
    this.step = 0
    const delays = this.o.watchMs ?? WATCH_MS
    const next = (): void => {
      this.timer = setTimeout(() => void tick(), delays[this.url && !this.problem ? delays.length - 1 : Math.min(this.step++, delays.length - 1)])
      this.timer.unref?.()
    }
    const mine = (): boolean => this.round === round
    const tick = async (): Promise<void> => {
      try {
        await before()
        if (mine() && !this.o.inUse()) {
          const was = `${this.url}|${this.problem?.kind}|${this.state}`
          await this.check(30_000)
          if (`${this.url}|${this.problem?.kind}|${this.state}` !== was) this.o.changed()
          // it was there and is gone, and could not be put back: looked at often again
          if (this.problem && was.endsWith('|undefined|ready')) this.step = 0
        }
      } catch {
        // the next look says more
      }
      if (mine()) next()
    }
    next()
  }

  unwatch(): void {
    clearTimeout(this.timer)
    this.round++
  }
}
