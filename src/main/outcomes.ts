// How each conversation's last turn ended, kept until somebody looks at it (shared/inbox.ts): a small file of its own, so a night of
// work is still there after Jolty restarts. It also marks the turns under way: one found marked at the next start was cut off.
import type { ChatEvent, ChatItem, SessionMeta } from '@shared/types'
import { outcomeOf, seenWith, type TurnOutcome } from '@shared/inbox'

export interface OutcomeFile {
  outcomes: Record<string, TurnOutcome>
  /** turns under way, with when they started */
  running: Record<string, number>
}

export interface OutcomeHost {
  load(): OutcomeFile
  save(f: OutcomeFile): void
  send(e: ChatEvent): void
  sessions(): Pick<SessionMeta, 'id' | 'parentId'>[]
  /** a temporary chat: remembered while Jolty runs, never written to disk */
  temporary(id: string): boolean
}

const plain = (v: unknown): v is Record<string, never> => typeof v === 'object' && v !== null && !Array.isArray(v)

export class Outcomes {
  private outcomes: Record<string, TurnOutcome> = {}
  private running: Record<string, number> = {}
  private timer?: NodeJS.Timeout
  private closed = false

  constructor(
    private host: OutcomeHost,
    private delay = 400
  ) {
    const file = host.load()
    const had = plain(file?.outcomes) ? file.outcomes : {}
    const cut = plain(file?.running) ? file.running : {}
    if (!Object.keys(had).length && !Object.keys(cut).length) return
    const ids = new Set(host.sessions().map((s) => s.id))
    for (const [id, o] of Object.entries(had) as [string, TurnOutcome][]) if (ids.has(id) && typeof o?.at === 'number') this.outcomes[id] = o
    for (const [id, at] of Object.entries(cut) as [string, number][]) if (ids.has(id)) this.outcomes[id] = { ...this.outcomes[id], asks: undefined, why: undefined, at: Number(at) || Date.now(), end: 'cut' }
    if (Object.keys(cut).length) this.save()
  }

  list(): Record<string, TurnOutcome> {
    return { ...this.outcomes }
  }

  started(id: string): void {
    if (this.running[id]) return
    this.running[id] = Date.now()
    this.save()
  }

  /** `stopped`: the user pressed Stop, so there is nothing to tell them. */
  ended(meta: Pick<SessionMeta, 'id' | 'cwd' | 'sideOf'>, items: ChatItem[], how: { stopped?: boolean; error?: string; limit?: boolean } = {}): void {
    delete this.running[meta.id]
    if (meta.sideOf) return
    if (how.stopped) return this.patch({ [meta.id]: null })
    this.patch({ [meta.id]: outcomeOf(items, meta.cwd, Date.now(), this.outcomes[meta.id], how) })
  }

  /** Somebody looked at it (or it is gone): a lead takes the finished sessions it started with it. */
  seen(ids: string[]): void {
    const all = this.host.sessions()
    this.patch(Object.fromEntries(ids.flatMap((id) => seenWith(id, all, this.outcomes)).map((id) => [id, null])))
  }

  forget(id: string): void {
    delete this.running[id]
    this.patch({ [id]: null })
    this.save()
  }

  /** Jolty is closing: turns that end from here on were cut off, their marks stay for the next start. */
  close(): void {
    this.closed = true
    if (!this.timer) return
    clearTimeout(this.timer)
    this.write()
  }

  private patch(p: Record<string, TurnOutcome | null>): void {
    if (this.closed) return
    let changed = false
    for (const [id, o] of Object.entries(p)) {
      if (o) this.outcomes[id] = o
      else if (this.outcomes[id]) delete this.outcomes[id]
      else continue
      changed = true
    }
    // the mark of a turn that ended has to go even when there was nothing to tell
    this.save()
    if (changed) this.host.send({ type: 'outcomes', set: p })
  }

  private save(): void {
    if (this.closed || this.timer) return
    this.timer = setTimeout(() => this.write(), this.delay)
    this.timer.unref?.()
  }

  private write(): void {
    this.timer = undefined
    const keep = <T>(r: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(r).filter(([id]) => !this.host.temporary(id)))
    this.host.save({ outcomes: keep(this.outcomes), running: keep(this.running) })
  }
}
