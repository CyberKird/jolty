// A chat never just dies at a usage limit: when a turn stops because its account ran out, the chat can go on at once on another
// account or model, by itself when the user allowed that, or when the limit resets. The chat stays the same one (same id, folder,
// worktree, lead, schedule), so there is never a second copy of the work. What Jolty itself does (accounts, engines, files) comes
// through the host, so the rules can be tested without an engine.
import fs from 'fs'
import { dateLocale, tr } from '@shared/i18n'
import {
  actionsDone,
  continuePrompt,
  isLimitAnswer,
  limitDetails,
  MAX_TRIES,
  RESET_MARGIN_MS,
  type LimitAsk,
  type LimitHint,
  type LimitTarget
} from '@shared/limit-stop'
import type { Attachment, ChatEvent, ChatItem, Profile, RateLimitSnapshot, SessionMeta } from '@shared/types'

export type TurnEnd = Extract<ChatEvent, { type: 'status' }>

export interface LimitHost {
  /** the live copy of the chat's record */
  meta(id: string): SessionMeta | undefined
  /** writes the record and tells every window */
  save(meta: SessionMeta): void
  items(id: string): ChatItem[]
  profile(id: string): Profile | undefined
  limits(profileId: string): RateLimitSnapshot | undefined
  refresh(profileId: string): Promise<RateLimitSnapshot | undefined>
  /** where the chat can go on now, best first */
  targets(id: string): Promise<LimitTarget[]>
  /** points the chat at the target; says whether the engine kept the whole conversation there */
  move(id: string, to: LimitTarget): Promise<'full' | 'brief'>
  send(id: string, prompt: string, attachments: Attachment[], display: string): Promise<void>
  notice(id: string, text: string, level: 'info' | 'warn' | 'error'): void
  /** the end of a turn that was held back while Jolty looked for a place to go on: nothing was found, so it ends now */
  turnEnded(e: TurnEnd): void
  /** the automatic mode is on */
  auto(): boolean
  working(id: string): boolean
  /** how often Stop was pressed in the chat */
  stops(id: string): number
  schedule(id: string, at: number): void
  unschedule(id: string): void
}

/** an account whose engine did not say when it resets is left alone for this long */
const UNKNOWN_RESET_MS = 30 * 60_000
const OLD_NOTICE = /limita abonamentului/i

const clock = (t: number): string => new Date(t).toLocaleString(dateLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Settles with undefined when `p` fails or takes longer than `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms)
    p.then(resolve, () => resolve(undefined)).finally(() => clearTimeout(t))
  })
}

export class LimitContinue {
  /** the running turn of these chats hit the limit, as their engine said */
  private hits = new Map<string, LimitHint>()
  /** the messages the running turn works on */
  private asks = new Map<string, LimitAsk[]>()
  /** messages the model has not confirmed: they are in no history */
  private unread = new Map<string, Set<string>>()
  /** chats being moved right now */
  private moves = new Map<string, Promise<void>>()
  /** the user wanted this chat to go on at the reset, and it has been put off this many times */
  private waits = new Map<string, number>()
  /** accounts that ran out, until when */
  private empty = new Map<string, number>()
  /** turns that only compact the conversation: there is nothing to go on with */
  private compacting = new Set<string>()
  /** items the brief leaves out, because the prompt itself carries them */
  private skip = new Map<string, Set<string>>()
  /** the chat whose continuation is being handed over in this very call */
  private own?: string
  /** the end that was held back is being passed on */
  private passing = new Set<string>()

  constructor(private host: LimitHost) {}

  // --- what the engines and the chat report -------------------------------------------------------------------------------------

  hit(id: string, hint: LimitHint = {}): void {
    this.hits.set(id, { ...this.hits.get(id), ...hint })
  }

  /** The model answers again, so the limit was not the end of it (a message that waited started a new turn). */
  progress(id: string): void {
    this.hits.delete(id)
  }

  compactOnly(id: string): void {
    this.compacting.add(id)
  }

  /** A message is on its way to the engine: what was open about the limit is settled by it. */
  sent(meta: SessionMeta, ask: LimitAsk): void {
    const id = meta.id
    const own = this.own === id
    this.compacting.delete(id)
    this.hits.delete(id)
    const stop = meta.limit
    if (stop) {
      if (stop.asks) this.asks.set(id, stop.asks)
      if (stop.resumeAt) {
        this.waits.set(id, stop.tries ?? 0)
        this.host.unschedule(id)
      }
      meta.limit = undefined
      this.host.save(meta)
    }
    if (own) return
    this.asks.set(id, [...(this.asks.get(id) ?? []), ask])
    this.unread.set(id, (this.unread.get(id) ?? new Set()).add(ask.id))
  }

  read(id: string, itemId: string): void {
    this.unread.get(id)?.delete(itemId)
  }

  /**
   * A turn is over. True: it ended on a limit and Jolty goes on by itself, so for everyone else (the lead, the scheduler, the
   * notification, the power plan) the chat is still working; the end is passed on later if no place is found.
   */
  ended(e: TurnEnd, byUser: boolean): boolean {
    const id = e.sessionId
    // the old engine says the same end twice while the chat is being moved: that stop is already taken care of
    if (this.moves.has(id) && !byUser && !this.passing.has(id)) return this.hits.delete(id) || true
    const hint = this.hits.get(id)
    this.hits.delete(id)
    const onlyCompact = this.compacting.delete(id)
    const meta = this.host.meta(id)
    if (!hint || byUser || onlyCompact || !meta || meta.sideOf) {
      if (!this.moves.has(id)) {
        this.asks.delete(id)
        this.unread.delete(id)
        this.waits.delete(id)
      }
      return false
    }
    const now = Date.now()
    const asks = this.asks.get(id)
    meta.limit = { at: now, profileId: meta.profileId, ...limitDetails(hint, this.host.limits(meta.profileId), meta.model ?? '', now), ...(asks?.length ? { asks } : {}) }
    if (!meta.limit.scope) this.empty.set(meta.profileId, meta.limit.resetsAt ?? now + UNKNOWN_RESET_MS)
    const again = this.waits.get(id)
    this.waits.delete(id)
    this.host.save(meta)
    if (this.host.auto() && !meta.temporary) {
      this.start(id, () => this.takeOver(id, e))
      return true
    }
    void this.findReset(id).then(() => {
      if (again !== undefined) this.putOff(id, again + 1)
    })
    return false
  }

  // --- what others ask ----------------------------------------------------------------------------------------------------------

  /** The account ran out a moment ago, even when its meter does not show it yet. */
  isEmpty(profileId: string, now = Date.now()): boolean {
    return (this.empty.get(profileId) ?? 0) > now
  }

  /** Settles when the chat is not being moved any more; undefined when it is not. */
  settled(id: string): Promise<void> | undefined {
    return this.moves.get(id)
  }

  /** The work of this chat is not over: it is being moved, or goes on at the reset. */
  goesOn(id: string): boolean {
    return this.moves.has(id) || Boolean(this.host.meta(id)?.limit?.resumeAt)
  }

  /** How long a message Jolty itself would send to this chat should wait for its account; 0: not at all. */
  blockedFor(id: string, now = Date.now()): number {
    const until = this.host.meta(id)?.limit?.resetsAt
    return until && until > now ? until - now + RESET_MARGIN_MS : 0
  }

  /** The items the brief of this chat leaves out; forgotten once read. */
  leftOut(id: string): Set<string> {
    const s = this.skip.get(id) ?? new Set<string>()
    this.skip.delete(id)
    return s
  }

  // --- going on -----------------------------------------------------------------------------------------------------------------

  /** One click: on the target, or on the same account when none is given. A second click, or the same one on the phone, changes nothing. */
  async continueNow(id: string, to?: LimitTarget): Promise<void> {
    const under = this.moves.get(id)
    if (under) return under
    if (this.host.working(id) || !this.open(id)) return
    await this.start(id, () => this.go(id, to))
  }

  /** The chat goes on by itself when the limit resets, or no longer does. */
  resumeAtReset(id: string, on: boolean): void {
    const meta = this.host.meta(id)
    if (!meta?.limit) return
    if (!on) return this.host.unschedule(id)
    if (meta.temporary) throw new Error(tr("O conversație temporară nu poate fi reluată mai târziu: nu se salvează nimic din ea."))
    if (!meta.limit.resetsAt) throw new Error(tr("Contul nu spune când se resetează limita."))
    this.plan(meta, meta.limit.resetsAt, 0)
  }

  /** The scheduled continuation was removed, here or on the Scheduled page. */
  unscheduled(id: string): void {
    const meta = this.host.meta(id)
    if (!meta?.limit?.resumeAt) return
    meta.limit = { ...meta.limit, resumeAt: undefined }
    this.host.save(meta)
  }

  /** The user closed the card, or took the chat somewhere else by hand. */
  leave(id: string): void {
    this.host.unschedule(id)
    this.asks.delete(id)
    this.unread.delete(id)
    this.waits.delete(id)
    const meta = this.host.meta(id)
    if (!meta?.limit) return
    meta.limit = undefined
    this.host.save(meta)
  }

  /** The reset time has come (the scheduler calls it). */
  async resume(id: string): Promise<void> {
    const meta = this.host.meta(id)
    if (!meta) throw new Error(tr("Conversație inexistentă"))
    if (!meta.limit || this.moves.has(id) || this.host.working(id)) return
    await this.start(id, async () => {
      const stop = meta.limit!
      const tries = stop.tries ?? 0
      if (meta.profileId === stop.profileId) {
        // another window may be full too, or the reset moved: asked first, so a message is not spent on finding out
        const snap = await within(this.host.refresh(meta.profileId), 15_000)
        if (!meta.limit) return
        const still = limitDetails({}, snap, meta.model ?? '', Date.now())
        if (still.resetsAt) {
          meta.limit = { ...stop, ...still, resumeAt: undefined }
          this.host.save(meta)
          return this.putOff(id, tries + 1)
        }
        this.empty.delete(meta.profileId)
      }
      this.waits.set(id, tries)
      await this.go(id)
    })
  }

  // --- inside -------------------------------------------------------------------------------------------------------------------

  private open(id: string): boolean {
    if (this.host.meta(id)?.limit) return true
    // a chat an older Jolty left at its limit has only the notice
    const items = this.host.items(id)
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]
      if (it.kind === 'user') return false
      if (it.kind === 'notice' && OLD_NOTICE.test(it.text)) return true
    }
    return false
  }

  /** One move at a time in a chat. */
  private start(id: string, job: () => Promise<void>): Promise<void> {
    const p = job().finally(() => {
      if (this.moves.get(id) === p) this.moves.delete(id)
    })
    this.moves.set(id, p)
    return p
  }

  private async takeOver(id: string, e: TurnEnd): Promise<void> {
    // let the event that brought us here finish first
    await Promise.resolve()
    const stops = this.host.stops(id)
    // Stop, or the chat removed meanwhile: it stays where it is, with its card
    const over = (): boolean => this.host.stops(id) !== stops || !this.host.meta(id)?.limit
    const from = this.host.profile(this.host.meta(id)?.profileId ?? '')?.name ?? ''
    const list = (await this.host.targets(id).catch(() => [])).filter((t) => t.auto)
    for (const t of list.slice(0, 3)) {
      if (over()) return
      try {
        await this.go(id, t, {
          over,
          moved: (history) =>
            this.host.notice(
              id,
              history === 'full'
                ? tr("Contul {from} a ajuns la limită. Jolty continuă singur pe {to}, cu toată conversația.", { from, to: place(t) })
                : tr("Contul {from} a ajuns la limită. Jolty continuă singur pe {to}, care primește un rezumat al conversației și lista a ce s-a făcut.", { from, to: place(t) }),
              'info'
            )
        })
        return
      } catch (err) {
        console.warn('[limit] could not go on with', t.profileId, err instanceof Error ? err.message : err)
      }
    }
    if (over()) return
    await this.findReset(id)
    if (over()) return
    const meta = this.host.meta(id)!
    if (meta.limit?.resetsAt) {
      this.plan(meta, meta.limit.resetsAt, meta.limit.tries ?? 0)
      this.host.notice(id, tr("Contul {from} a ajuns la limită și niciun alt cont permis nu e liber. Jolty continuă singur la resetare, {when}.", { from, when: clock(meta.limit.resetsAt) }), 'info')
    }
    this.passing.add(id)
    try {
      this.host.turnEnded(e)
    } finally {
      this.passing.delete(id)
    }
  }

  private async go(id: string, to?: LimitTarget, auto?: { over: () => boolean; moved: (history: 'full' | 'brief') => void }): Promise<void> {
    const meta = this.host.meta(id)
    if (!meta) throw new Error(tr("Conversație inexistentă"))
    const items = this.host.items(id)
    const asks = meta.limit?.asks ?? this.lastAsk(items)
    const history = to ? await this.host.move(id, to) : meta.handoffPending ? 'brief' : 'full'
    if (auto?.over()) return
    auto?.moved(history)
    const unread = this.unread.get(id)
    // a model with the whole conversation has every message it confirmed
    const open = history === 'brief' ? asks : asks.filter((a) => unread?.has(a.id))
    const shown = new Map(items.map((i) => [i.id, i]))
    const texts = open.map((a) => a.text ?? textOf(shown.get(a.id))).filter(Boolean)
    const attachments = open.flatMap((a) => attached(a, shown.get(a.id))).slice(-8)
    if (history === 'brief') this.skip.set(id, new Set([...open.map((a) => a.id), ...items.filter(isLimitAnswer).map((i) => i.id)]))
    const prompt = continuePrompt({ why: to ? 'moved' : 'reset', history, asks: texts, actions: history === 'brief' ? actionsDone(items, asks[0]?.id) : [] })
    this.own = id
    try {
      // not waited for: some engines answer only when the whole turn is over
      this.host.send(id, prompt, attachments, tr("Continuă de unde ai rămas.")).catch((err) => this.host.notice(id, err instanceof Error ? err.message : String(err), 'error'))
    } finally {
      this.unread.delete(id)
      this.own = undefined
    }
  }

  private lastAsk(items: ChatItem[]): LimitAsk[] {
    const last = [...items].reverse().find((i) => i.kind === 'user' && !i.auto)
    return last ? [{ id: last.id }] : []
  }

  /** The engine did not say when the limit resets: the account's own reading may. */
  private async findReset(id: string): Promise<void> {
    const stop = this.host.meta(id)?.limit
    if (!stop || stop.resetsAt) return
    const snap = await within(this.host.refresh(stop.profileId), 15_000)
    const meta = this.host.meta(id)
    if (!snap || meta?.limit?.at !== stop.at) return
    const more = limitDetails(stop, snap, meta.model ?? '', Date.now())
    if (!more.resetsAt) return
    meta.limit = { ...meta.limit, ...more }
    if (!more.scope) this.empty.set(stop.profileId, more.resetsAt)
    this.host.save(meta)
  }

  private plan(meta: SessionMeta, resetsAt: number, tries: number): void {
    const at = resetsAt + RESET_MARGIN_MS
    meta.limit = { ...meta.limit!, resumeAt: at, tries }
    this.host.schedule(meta.id, at)
    this.host.save(meta)
  }

  private putOff(id: string, tries: number): void {
    const meta = this.host.meta(id)
    const at = meta?.limit?.resetsAt
    if (!meta || !at || at <= Date.now()) return
    if (tries > MAX_TRIES) return this.host.notice(id, tr("Limita e încă atinsă după mai multe încercări. Continuă tu când vrei."), 'warn')
    this.plan(meta, at, tries)
    this.host.notice(id, tr("Limita contului e încă atinsă. Continui la următoarea resetare, {when}.", { when: clock(at) }), 'info')
  }
}

const place = (t: LimitTarget): string => (t.modelLabel ? `${t.profileName} · ${t.modelLabel}` : t.profileName)
const textOf = (it: ChatItem | undefined): string => (it?.kind === 'user' ? it.text : '')

/** The pictures and files of a message, for a model that never saw it. A file that is gone is left out: the message still names it. */
function attached(a: LimitAsk, it: ChatItem | undefined): Attachment[] {
  const pics = (it?.kind === 'user' ? (it.images ?? []) : []).flatMap((p, i): Attachment[] => {
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(p.dataUrl)
    return m ? [{ id: `${a.id}-${i}`, name: p.name, mime: m[1], data: m[2] }] : []
  })
  return [...pics, ...(a.files ?? []).filter((f) => fs.existsSync(f.path)).map((f, i): Attachment => ({ id: `${a.id}-f${i}`, ...f }))]
}
