// "Ask another model": one or two other models of the user's accounts answer the question of an answer again, side by side with
// it, then one of them says where they disagree. The user picks the models, always; the answers live on the message
// (ChatItem.council), so every window and phone sees them, they are saved with the chat and they go when it does. The chat's own
// model never sees them, unless the user chooses to go on from one (carry).
import { randomUUID } from 'crypto'
import type { AppSettings, Attachment, ChatItem, ModelOption, Profile, TurnUsage } from '@shared/types'
import { companyOf, COUNCIL_MAX, COUNCIL_PICKS, LETTERS, pendingPick, readNote, samePick, type Council, type CouncilAnswer, type CouncilDraft, type CouncilPick, type CouncilUsage } from '@shared/council'
import { tr } from '@shared/i18n'
import type { OneShotOpts } from './engines/types'
import { accepts } from './ask-model'
import { comparePrompt, councilContext, pickNote, questionText, type CouncilContext } from './council-context'
import { roughTokens } from './handoff'

type Answer = Extract<ChatItem, { kind: 'assistant' }>

export interface CouncilTarget {
  profile: Profile
  model?: ModelOption
}

export interface CouncilHost {
  items(sessionId: string): ChatItem[]
  cwd(sessionId: string): string
  /** the profile and the model of the pick, when it can answer now; throws with the reason (for the user) */
  resolve(pick: CouncilPick): Promise<CouncilTarget>
  ask(t: CouncilTarget, prompt: string, images: Attachment[], opts: OneShotOpts): Promise<string>
  /** counts it in the usage pages; comes back with the price the profile has */
  record(u: TurnUsage): TurnUsage
  /** the message with its new council: kept, saved and shown everywhere */
  put(sessionId: string, item: Answer): void
  settings(): AppSettings
  save(patch: Partial<AppSettings>): void
}

const TIMEOUT = 10 * 60e3
/** Gemini's message box stops at 32,000 characters; the others take far more than what is ever sent here */
const roomOf = (p: Pick<Profile, 'engine'>): number | undefined => (p.engine === 'gemini' ? 30000 : undefined)

const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function readPicks(v: unknown): CouncilPick[] {
  const picks = (Array.isArray(v) ? v : []).map((p) => ({ profileId: text((p as CouncilPick)?.profileId), model: text((p as CouncilPick)?.model) || undefined }))
  return picks.filter((p, i) => p.profileId && picks.findIndex((x) => samePick(x, p)) === i)
}

export class CouncilDesk {
  /** what runs now: `session|item|answer` (or `|note`) and how to stop it */
  private jobs = new Map<string, AbortController>()

  constructor(private host: CouncilHost) {}

  /** the chats another model is answering in right now */
  running(): string[] {
    return [...new Set([...this.jobs.keys()].map((k) => k.split('|')[0]))]
  }

  private find(sessionId: string, itemId: string): Answer | undefined {
    const it = this.host.items(sessionId).find((i) => i.id === itemId)
    return it?.kind === 'assistant' ? it : undefined
  }

  private change(sessionId: string, itemId: string, next: (c: Council) => Council): boolean {
    const it = this.find(sessionId, itemId)
    // undone, or the chat is gone: what comes back has nowhere to go
    if (!it) return false
    this.host.put(sessionId, { ...it, council: next(it.council ?? { answers: [] }) })
    return true
  }

  private set(sessionId: string, itemId: string, answerId: string, patch: Partial<CouncilAnswer>): boolean {
    return this.change(sessionId, itemId, (c) => ({ ...c, answers: c.answers.map((a) => (a.id === answerId ? { ...a, ...patch } : a)) }))
  }

  private context(sessionId: string, itemId: string): CouncilContext {
    const c = councilContext(this.host.items(sessionId), itemId, this.host.cwd(sessionId))
    if (!c) throw new Error(tr("Nu găsesc întrebarea la care răspunde acest mesaj."))
    return c
  }

  draft(sessionId: string, itemId: string): CouncilDraft {
    const s = this.host.settings()
    return { ...this.context(sessionId, itemId).draft, picks: readPicks(s.councilPicks).slice(0, COUNCIL_PICKS), told: texts(s.councilTold) }
  }

  async ask(sessionId: string, itemId: string, raw: unknown): Promise<void> {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const picks = readPicks(input.picks)
    if (!picks.length || picks.length > COUNCIL_PICKS) throw new Error(tr("Alege unul sau două modele."))
    this.context(sessionId, itemId)
    const targets = await Promise.all(picks.map((p) => this.host.resolve(p)))
    const companies = [...new Set(targets.map((t) => companyOf(t.profile, t.model?.id)).filter(Boolean))]
    const told = texts(this.host.settings().councilTold)
    const agreed = [...told, ...texts(input.agreed)]
    const silent = companies.filter((c) => !agreed.includes(c))
    if (silent.length) throw new Error(tr("Textul ar ajunge la {company}. Confirmă întâi că ești de acord.", { company: silent.join(', ') }))
    // read again: finding the models can take seconds, and the chat goes on meanwhile
    const ctx = this.context(sessionId, itemId)
    const old = this.find(sessionId, itemId)!.council?.answers ?? []
    // asking a model again that failed or was stopped takes the place of that try
    const again = (p: CouncilPick): CouncilAnswer | undefined => old.find((a) => samePick(a, p) && (a.status === 'error' || a.status === 'stopped'))
    const kept = old.filter((a) => !picks.some((p) => again(p)?.id === a.id))
    if (kept.length + picks.length > COUNCIL_MAX) throw new Error(tr("Sunt deja {n} răspunsuri sub acest mesaj, mai mult nu încape.", { n: kept.length }))
    this.host.save({
      councilTold: [...new Set([...told, ...companies])],
      // one more try of a model that failed is not a new choice
      ...(picks.every(again) ? {} : { councilPicks: picks })
    })
    const without = texts(input.without)
    const prompts: string[] = []
    const fresh = targets.map((t, i): CouncilAnswer => {
      const blind = ctx.images.length && !accepts(t.profile, t.model, 'image') ? ctx.images.length : undefined
      const p = ctx.prompt(without, Boolean(blind), roomOf(t.profile))
      prompts.push(p.text)
      return {
        id: randomUUID(),
        profileId: t.profile.id,
        model: t.model?.id ?? picks[i].model,
        profile: t.profile.name,
        label: t.model?.label ?? picks[i].model ?? t.profile.name,
        color: t.profile.color,
        company: companyOf(t.profile, t.model?.id),
        status: 'running',
        ...(blind ? { blind } : {}),
        ...(p.left.length ? { left: p.left } : {})
      }
    })
    this.jobs.get(`${sessionId}|${itemId}|note`)?.abort()
    this.change(sessionId, itemId, (c) => ({ ...c, note: undefined, answers: [...c.answers.filter((a) => kept.some((k) => k.id === a.id)), ...fresh] }))
    fresh.forEach((a, i) => void this.answer(sessionId, itemId, a, targets[i], prompts[i], a.blind ? [] : ctx.images))
  }

  private async answer(sessionId: string, itemId: string, a: CouncilAnswer, t: CouncilTarget, prompt: string, images: Attachment[]): Promise<void> {
    const started = Date.now()
    const r = await this.run(`${sessionId}|${itemId}|${a.id}`, () => t, prompt, images)
    const there = this.set(sessionId, itemId, a.id, { ms: Date.now() - started, usage: r.usage, ...(r.text !== undefined ? { status: 'done', text: r.text } : r.stopped ? { status: 'stopped' } : { status: 'error', error: r.error }) })
    if (!there) return
    const c = this.find(sessionId, itemId)!.council!
    if (!c.note && c.answers.every((x) => x.status !== 'running')) await this.compare(sessionId, itemId)
  }

  /** One question, one answer, no tools. Never throws: the message says what went wrong. */
  private async run(key: string, find: () => CouncilTarget | Promise<CouncilTarget>, ask: string | ((t: CouncilTarget) => string), images: Attachment[]): Promise<{ text?: string; error?: string; stopped?: boolean; usage?: CouncilUsage }> {
    const ctl = new AbortController()
    this.jobs.set(key, ctl)
    let usage: CouncilUsage | undefined
    let t: CouncilTarget
    let prompt = ''
    const count = (u: Parameters<NonNullable<OneShotOpts['usage']>>[0], rough?: true): void => {
      const r = this.host.record({ ...u, profileId: t.profile.id, engine: t.profile.engine, model: t.model?.id ?? t.profile.name, ts: Date.now() })
      usage = { in: r.inputTokens + r.cacheWriteTokens, out: r.outputTokens, cached: r.cacheReadTokens, ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}), ...(rough ? { rough } : {}) }
    }
    const aborted = new Promise<never>((_, no) => ctl.signal.addEventListener('abort', () => no(new Error('stopped')), { once: true }))
    aborted.catch(() => undefined)
    try {
      t = await Promise.race([find(), aborted])
      prompt = typeof ask === 'string' ? ask : ask(t)
      const asked = this.host.ask(t, prompt, images, { sealed: true, signal: ctl.signal, timeoutMs: TIMEOUT, usage: (u) => count(u) })
      asked.catch(() => undefined)
      const out = (await Promise.race([asked, aborted])).trim()
      if (!out) throw new Error(tr("Modelul nu a răspuns nimic."))
      if (!usage) count({ inputTokens: roughTokens(prompt), outputTokens: roughTokens(out), cacheReadTokens: 0, cacheWriteTokens: 0 }, true)
      return { text: out, usage }
    } catch (err) {
      if (ctl.signal.aborted) return { stopped: true, usage }
      return { error: (err instanceof Error ? err.message : String(err)).slice(0, 400), usage }
    } finally {
      if (this.jobs.get(key) === ctl) this.jobs.delete(key)
    }
  }

  /** One of the models that answered (the first the user picked) says where the answers disagree. */
  private async compare(sessionId: string, itemId: string): Promise<void> {
    const it = this.find(sessionId, itemId)
    const done = it?.council?.answers.filter((a) => a.status === 'done') ?? []
    if (!it || !done.length) return
    const by = done[0]
    const of = done.map((a) => a.id).slice(0, LETTERS.length - 1)
    this.change(sessionId, itemId, (c) => ({ ...c, note: { status: 'running', by: by.id, of } }))
    const mine = (): boolean => {
      const n = this.find(sessionId, itemId)?.council?.note
      return n?.status === 'running' && n.of.join() === of.join()
    }
    const items = this.host.items(sessionId)
    const question = questionText(items, items.findIndex((i) => i.id === itemId)).text
    const r = await this.run(`${sessionId}|${itemId}|note`, () => this.host.resolve(by), (t) => comparePrompt(question, [it.text, ...done.map((a) => a.text ?? '')], 1, roomOf(t.profile)), [])
    if (!mine()) return
    this.change(sessionId, itemId, (c) => ({
      ...c,
      note: r.text !== undefined ? { status: 'done', by: by.id, of, ...readNote(r.text), usage: r.usage } : { status: 'error', by: by.id, of, error: r.stopped ? tr("Oprit.") : r.error, usage: r.usage }
    }))
  }

  async compareAgain(sessionId: string, itemId: string): Promise<void> {
    const c = this.find(sessionId, itemId)?.council
    if (!c || c.note?.status === 'running' || c.answers.some((a) => a.status === 'running')) return
    void this.compare(sessionId, itemId)
  }

  stop(sessionId: string, itemId: string, answerId?: string): void {
    const start = `${sessionId}|${itemId}|`
    for (const [key, ctl] of [...this.jobs]) if (answerId ? key === start + answerId : key.startsWith(start)) ctl.abort()
  }

  /** The chat was removed: nobody waits for its answers any more. */
  drop(sessionId: string): void {
    for (const [key, ctl] of [...this.jobs]) if (key.startsWith(`${sessionId}|`)) ctl.abort()
  }

  pick(sessionId: string, itemId: string, answerId?: string): void {
    const c = this.find(sessionId, itemId)?.council
    if (!c) return
    if (answerId && c.answers.find((a) => a.id === answerId)?.status !== 'done') throw new Error(tr("Răspunsul nu e gata încă."))
    this.change(sessionId, itemId, (x) => ({ ...x, pick: answerId }))
  }

  /**
   * What the chat's own model has to hear with the user's message `userId` about answers chosen since the last one; '' when nothing.
   * `moved`: it starts from a brief (another account, a branch), which holds only the original answers, so every choice is told again.
   * The choice counts as told once sent() is called.
   */
  carry(sessionId: string, moved: boolean): { note: string; sent(userId: string): void } {
    const items = this.host.items(sessionId)
    const notes: string[] = []
    const ids: string[] = []
    items.forEach((it, at) => {
      if (it.kind !== 'assistant' || !it.council) return
      const c = it.council
      const p = moved ? (c.pick ? { pick: c.answers.find((a) => a.id === c.pick) } : undefined) : pendingPick(c, items)
      if (!p) return
      const question = questionText(items, at).text
      notes.push(pickNote(question, p.pick && { who: `${p.pick.label}, ${p.pick.profile}`, text: p.pick.text ?? '' }, moved))
      ids.push(it.id)
    })
    return {
      note: notes.join('\n\n'),
      sent: (userId) => {
        for (const id of ids) this.change(sessionId, id, (c) => ({ ...c, carried: { by: userId, pick: c.pick } }))
      }
    }
  }

  /** Answers a chat was waiting for when Jolty closed, or that a branch copied while they were being written: nobody writes them any more. */
  settle(sessionId: string, items: ChatItem[]): ChatItem[] {
    items.forEach((it, i) => {
      if (it.kind !== 'assistant' || !it.council) return
      const lost = (id: string): boolean => !this.jobs.has(`${sessionId}|${it.id}|${id}`)
      const c = it.council
      const answers = c.answers.map((a) => (a.status === 'running' && lost(a.id) ? { ...a, status: 'stopped' as const } : a))
      const note = c.note?.status === 'running' && lost('note') && !answers.some((a) => a.status === 'running') ? { ...c.note, status: 'error' as const, error: tr("Oprit.") } : c.note
      if (note !== c.note || answers.some((a, k) => a !== c.answers[k])) items[i] = { ...it, council: { ...c, answers, note } }
    })
    return items
  }
}
