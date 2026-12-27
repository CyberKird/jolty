// Things there is only one of on a PC (a Unity or Blender project that is open, Roblox Studio, a port, a test device), taken by one
// conversation at a time through the resource_lock tool. Names are free text the conversations agree on. Who comes later stands in line,
// first come, first served, and is told when it is its turn: nobody has to ask again and again. Only in memory: a restart of Jolty ends
// the work of every session, so it frees everything as well.

export interface Lock {
  /** as the holder wrote it */
  name: string
  by: string
  since: number
  /** what for, in the holder's words */
  reason: string
  /** stays taken when the holder's turn ends */
  keep: boolean
  /** given while the session was not in a call that waits for it: it has not heard yet */
  untold?: boolean
}

interface Waiter {
  name: string
  id: string
  reason: string
  keep: boolean
  /** the call that waits for it right now */
  resolve?: (got: boolean) => void
}

export type Take = { got: true; lock: Lock; before?: 'held' } | { got: false; lock: Lock; place: number } | { got: false; lock: Lock; loop: string }

const MAX_NAME = 80
const MAX_REASON = 200
const line = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
export const lockName = (v: unknown): string => line(v, MAX_NAME)
const keyOf = (name: string): string => lockName(name).toLowerCase()

export class ResourceLocks {
  private held = new Map<string, Lock>()
  private lines = new Map<string, Waiter[]>()

  /** `granted`: a session got its turn while no call of it was waiting. False when it cannot be told: the next in line gets it. */
  constructor(
    private granted: (id: string, lock: Lock) => boolean,
    private now: () => number = Date.now
  ) {}

  /** Takes it, or stands in line for it (`join`); asking twice keeps the place. */
  take(id: string, rawName: string, opts: { reason?: string; keep?: boolean; join?: boolean } = {}): Take {
    const name = lockName(rawName)
    const key = keyOf(name)
    const reason = line(opts.reason, MAX_REASON)
    const keep = opts.keep === true
    const lock = this.held.get(key)
    if (!lock) {
      const fresh: Lock = { name, by: id, since: this.now(), reason, keep }
      this.held.set(key, fresh)
      return { got: true, lock: fresh }
    }
    if (lock.by === id) {
      lock.keep = opts.keep ?? lock.keep
      if (reason) lock.reason = reason
      const before = lock.untold ? undefined : ('held' as const)
      delete lock.untold
      return { got: true, lock, before }
    }
    const loop = this.loop(id, key)
    if (loop) return { got: false, lock, loop }
    const all = this.lines.get(key) ?? []
    const mine = all.findIndex((w) => w.id === id)
    if (mine >= 0) {
      all[mine] = { ...all[mine], keep: opts.keep ?? all[mine].keep, reason: reason || all[mine].reason }
      return { got: false, lock, place: mine + 1 }
    }
    if (opts.join !== false) this.lines.set(key, [...all, { name, id, reason, keep }])
    return { got: false, lock, place: all.length + 1 }
  }

  /** Waits for a place already in line. False after `ms` or when `stop` is called: the place stays. */
  wait(id: string, rawName: string, ms: number): { got: Promise<boolean>; stop: () => void } {
    const w = this.lines.get(keyOf(rawName))?.find((x) => x.id === id)
    if (!w) return { got: Promise.resolve(this.held.get(keyOf(rawName))?.by === id), stop: () => undefined }
    let stop = (): void => undefined
    const got = new Promise<boolean>((resolve) => {
      const finish = (yes: boolean): void => {
        clearTimeout(timer)
        if (w.resolve === finish) w.resolve = undefined
        resolve(yes)
      }
      const timer = setTimeout(() => finish(false), ms)
      // a second call for the same place takes over from the first
      w.resolve?.(false)
      w.resolve = finish
      stop = () => finish(false)
    })
    return { got, stop }
  }

  /** What became free, undefined when this session did not have it. Its place in line, if it only had that, is given up too. */
  release(id: string, rawName: string): 'freed' | 'left' | undefined {
    const key = keyOf(rawName)
    if (this.held.get(key)?.by === id) {
      this.pass(key)
      return 'freed'
    }
    return this.leave(id, key) ? 'left' : undefined
  }

  /** The turn of a session ended: what it did not ask to keep is free again. What it was given and has not heard of stays. */
  turnEnded(id: string): void {
    for (const [key, l] of [...this.held]) if (l.by === id && !l.keep && !l.untold) this.pass(key)
  }

  /** The session was stopped, closed, removed or failed: it holds nothing and stands nowhere. */
  drop(id: string): void {
    for (const key of [...this.lines.keys()]) this.leave(id, key)
    for (const [key, l] of [...this.held]) if (l.by === id) this.pass(key)
  }

  at(rawName: string): Lock | undefined {
    return this.held.get(keyOf(rawName))
  }

  /** Given to this session, and it has not heard yet. */
  untold(id: string): Lock[] {
    return this.list().filter((l) => l.by === id && l.untold)
  }

  heard(id: string): void {
    for (const l of this.held.values()) if (l.by === id) delete l.untold
  }

  holds(id: string): Lock[] {
    return this.list().filter((l) => l.by === id && !l.untold)
  }

  /** The locks others have that this session stands in line for. */
  waitsFor(id: string): Lock[] {
    return [...this.lines].filter(([, all]) => all.some((w) => w.id === id)).flatMap(([key]) => this.held.get(key) ?? [])
  }

  /** The sessions in line for something, in order. */
  inLine(name: string): string[] {
    return (this.lines.get(keyOf(name)) ?? []).map((w) => w.id)
  }

  waiting(): string[] {
    return [...new Set([...this.lines.values()].flat().map((w) => w.id))]
  }

  list(): Lock[] {
    return [...this.held.values()]
  }

  private leave(id: string, key: string): boolean {
    const all = this.lines.get(key)
    const w = all?.find((x) => x.id === id)
    if (!all || !w) return false
    const rest = all.filter((x) => x !== w)
    if (rest.length) this.lines.set(key, rest)
    else this.lines.delete(key)
    w.resolve?.(false)
    return true
  }

  private pass(key: string): void {
    this.held.delete(key)
    for (;;) {
      const w = this.lines.get(key)?.[0]
      if (!w) return
      const resolve = w.resolve
      w.resolve = undefined
      this.leave(w.id, key)
      const lock: Lock = { name: w.name, by: w.id, since: this.now(), reason: w.reason, keep: w.keep, ...(resolve ? {} : { untold: true }) }
      this.held.set(key, lock)
      if (resolve) return resolve(true)
      if (this.granted(w.id, lock)) return
      if (this.held.get(key) !== lock) return
      this.held.delete(key)
    }
  }

  /** Two that wait for what the other one holds would wait for ever: what `id` has to let go of first, when standing in line for `key` closes such a circle. */
  private loop(id: string, key: string): string {
    const seen = new Set<string>()
    const next = [key]
    while (next.length) {
      const k = next.pop()!
      if (seen.has(k)) continue
      seen.add(k)
      const by = this.held.get(k)?.by
      if (!by) continue
      for (const [other, all] of this.lines) {
        if (!all.some((w) => w.id === by)) continue
        const l = this.held.get(other)
        if (l?.by === id) return l.name
        next.push(other)
      }
    }
    return ''
  }
}

const TOOL = 'resource_lock'
export const LOCK_TOOL = {
  name: TOOL,
  description:
    'Takes and releases a thing only one session can use at a time (an open Unity, Blender or Roblox Studio project, a port, a test device), so the sessions on this PC do not get in each other\'s way. take: gives it to you, or, when another session has it, says who, since when and what for, puts you in line and waits up to 4 minutes for it; still not free, you keep your place: end your turn and Jolty writes to you when it is yours, which costs nothing meanwhile (do not ask again in a loop). release: gives it back; do it as soon as you are done. list: who has what and who waits. It is given back by itself when your turn ends (unless keep is true), and always when your session is stopped, closed or fails. It only works among sessions that ask: use the plain name of the program or thing ("Unity", "Blender", "Roblox Studio", "port 3000"), with the project when several can be open at once, and look at list first when you are not sure of the name.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['take', 'release', 'list'] },
      name: { type: 'string', description: 'take, release: the name of the thing; capitals and spaces do not matter' },
      reason: { type: 'string', description: 'take: what you need it for and roughly how long, in one line, for the ones who wait' },
      keep: { type: 'boolean', description: 'take: true keeps it after your turn ends, for work that goes on in the background. Then you must release it yourself. Default false' },
      wait: { type: 'boolean', description: 'take: false only asks: no waiting and no place in line. Default true' }
    },
    required: ['action']
  }
}

export interface LockCall {
  action: 'take' | 'release' | 'list'
  name: string
  reason: string
  keep?: boolean
  wait: boolean
}

export function parseLockArgs(a: Record<string, unknown>): LockCall {
  const action = String(a.action ?? '').toLowerCase()
  if (action !== 'take' && action !== 'release' && action !== 'list') throw new Error('action must be take, release or list')
  const name = lockName(a.name)
  if (action !== 'list' && !name) throw new Error(`${action} needs the name of the thing`)
  for (const k of ['keep', 'wait']) if (a[k] !== undefined && a[k] !== null && typeof a[k] !== 'boolean') throw new Error(`${k} must be true or false`)
  return { action, name, reason: String(a.reason ?? ''), keep: typeof a.keep === 'boolean' ? a.keep : undefined, wait: a.wait !== false }
}

const sinceText = (ms: number): string => {
  const min = Math.floor(ms / 60000)
  return min < 1 ? 'since just now' : min < 120 ? `for ${min} min` : `for ${Math.floor(min / 60)} h`
}

/** Who has it, for the one that asks. `who` names a session. */
export function heldBy(l: Lock, who: (id: string) => string, now = Date.now()): string {
  return `"${l.name}" is held by ${who(l.by)} ${sinceText(now - l.since)}${l.reason ? ` ("${l.reason}")` : ''}`
}

export function formatLocks(locks: ResourceLocks, who: (id: string) => string, now = Date.now()): string {
  const all = locks.list()
  if (!all.length) return 'Nothing is taken.'
  return all
    .map((l) => {
      const next = locks.inLine(l.name)
      return `- ${heldBy(l, who, now)}${l.keep ? ', kept between turns' : ''}${next.length ? `. In line: ${next.map(who).join(', ')}` : ''}`
    })
    .join('\n')
}
