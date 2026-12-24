// The computer-use service behind the MCP endpoint: per chat it remembers what the model last saw (the screenshot
// that its coordinates refer to, the window in front), and every action goes through the same gate here:
// switched on, not stopped, user idle, same window as when it looked, not a forbidden window, approved.
import { noQuestions, type PermissionDecision, type PermissionMode } from '@shared/types'
import { tr } from '@shared/i18n'
import { stillThere, toPhysical, viewOf, type DisplayInfo, type View } from './geometry'
import type { HelperState, InputBackend, PlayResult, Settled, SettleTimes, WinInfo } from './helper'
import { FINAL_SECONDS, type Final } from './final'
import { makeRng, readingPauseMs, type Humanness, type Rng } from './human'
import type { Capturer } from './capture'
import type { Aim, Overlay } from './overlay'
import { driftPlan, planEnd, type Ev } from './plan'
import { appKey, appLabel, classify, type WinFacts } from './policy'
import { fail, TakenOver, UserError, type ToolDef, type ToolResult } from './result'
import { QUICK_HINT, REUSE_MS, SKYDIVE_HINT } from './skydive'
import { SKY_TOOLS, TOOLS } from './tools'
import { COMPUTER_ACT_TOOLS } from './names'
import { DriveTurn, type Hold, type TurnTimes } from './turn'

export { fail, text, UserError, type ToolResult } from './result'

export interface ComputerSettings {
  human: Humanness
  /** long text may go in through the clipboard */
  paste: boolean
  /** programs the user said yes to for good (exe names, lower case) */
  trusted: string[]
}

export interface AskInput {
  title: string
  detail?: string
  /** when set, "always" is offered and means this application */
  app?: string
}

export interface ComputerHost {
  /** as they are for this chat: one started from the Skydive bar works that way whatever the level in Settings is */
  settings(sid: string): ComputerSettings
  trust(key: string): void
  mode(sid: string): PermissionMode | undefined
  enabled(sid: string): boolean
  /** every call of this chat is asked about here (a session whose lead is in Manual mode, while its own engine asks nothing) */
  askEach?(sid: string): boolean
  ask(sid: string, q: AskInput): Promise<PermissionDecision>
  notice(sid: string, text: string, level: 'info' | 'warn' | 'error'): void
  clipboard: { readText(): Promise<string>; writeText(t: string): Promise<void>; hasImage(): Promise<boolean> }
  /** the program that is Jolty itself, whose windows are never operated */
  self: { pid: number; exe: string }
}

export interface ServiceDeps {
  input: InputBackend
  capturer: Capturer
  overlay: Overlay
  host: ComputerHost
  rng?: Rng
  sleep?: (ms: number) => Promise<void>
  /** acting tools per turn */
  turnCap?: number
  /** how the chats share the mouse and keyboard (turn.ts) */
  turn?: Partial<TurnTimes>
}

export interface Session {
  sid: string
  view?: View
  /** the window that was in front when the model last looked, or that the last action left in front */
  seenFg?: number
  lastShotAt: number
  lookedSinceAct: boolean
  acts: number
  trusted: Set<string>
  lock: Promise<unknown>
  capNoticed: boolean
  lastActEnd: number
  /** this turn's first move of the real mouse was announced */
  warned?: boolean
  /** a computer_do call is running: its steps answer in words and the window in front must stay the one the model saw */
  batch?: boolean
  /** the model has read controls: the programs already serve them, so asking what is under the pointer costs nothing new */
  tree?: boolean
  /** `drives` of the service when the model last saw the screen */
  lookedAt?: number
  /** this turn's first answer carried the hint on how to need fewer calls */
  told?: boolean
  /** the last step of a computer_do runs: the call itself waits for the screen and shows it */
  last?: boolean
  /** what Jolty typed into a terminal since the last Enter there */
  typed?: { hwnd: number; text: string }
}

/** What moves the pointer, types, or changes what is in front or on the clipboard: one chat at a time. */
const DRIVING = new Set([...COMPUTER_ACT_TOOLS, 'computer_mouse_move', 'computer_scroll'])
/** The ones aimed at what the model saw. */
const AIMED = new Set(['computer_click', 'computer_drag', 'computer_type', 'computer_key', 'computer_do', 'computer_mouse_move', 'computer_scroll'])
const TAKEN = 'Another session is using the PC (there is one mouse and keyboard), so nothing was done. Wait a little (computer_wait) and try again, or go on with other work; looking (computer_screenshot, computer_ui_tree) still works.'

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export class ComputerService {
  private sessions = new Map<string, Session>()
  readonly input: InputBackend
  readonly capturer: Capturer
  readonly overlay: Overlay
  readonly host: ComputerHost
  readonly rng: Rng
  readonly sleep: (ms: number) => Promise<void>
  private turnCap: number
  /** set by the kill switch: every call fails until the chat turns the toggle on again */
  private killed = new Set<string>()
  private readonly turn: DriveTurn
  /** what the screen says now */
  private said: { label: string; win?: WinInfo | null } = { label: '' }
  /** counts the calls that drove the PC; `drove`: the last one, and the last one of a different chat before it */
  private drives = 0
  private drove: { sid: string; at: number }[] = []

  constructor(d: ServiceDeps) {
    this.input = d.input
    this.capturer = d.capturer
    this.overlay = d.overlay
    this.host = d.host
    this.rng = d.rng ?? makeRng(Date.now() & 0xffffffff)
    this.sleep = d.sleep ?? defaultSleep
    this.turnCap = d.turnCap ?? 150
    this.turn = new DriveTurn(d.turn)
  }

  session(sid: string): Session {
    let s = this.sessions.get(sid)
    if (!s) this.sessions.set(sid, (s = { sid, lastShotAt: 0, lookedSinceAct: false, acts: 0, trusted: new Set(), lock: Promise.resolve(), capNoticed: false, lastActEnd: 0 }))
    return s
  }

  /** A new message from the user: the action budget starts over. */
  newTurn(sid: string): void {
    const s = this.sessions.get(sid)
    if (s) {
      s.acts = 0
      s.capNoticed = false
      s.warned = false
      s.told = false
    }
  }

  /** The chat's turn is over: another one may drive. */
  turnEnded(sid: string): void {
    this.turn.end(sid)
  }

  /** Another chat has the mouse and keyboard now. */
  otherDrives(sid: string): boolean {
    return this.turn.other(sid)
  }

  /** The model sees the screen as it is now. */
  looked(s: Session): void {
    s.lookedAt = this.drives
  }

  /** Another chat drove the PC after this one last looked: its picture and the window it had in front are history. */
  private outdated(s: Session): boolean {
    return (this.drove.find((d) => d.sid !== s.sid)?.at ?? 0) > (s.lookedAt ?? 0)
  }

  human(s: Session): Humanness {
    return this.host.settings(s.sid).human
  }

  skydive(s: Session): boolean {
    return this.human(s) === 'skydive'
  }

  /** The chat turned the toggle on or off. */
  setEnabled(sid: string, on: boolean): void {
    if (on) this.killed.delete(sid)
    else this.release(sid)
  }

  release(sid: string): void {
    this.sessions.delete(sid)
    this.killed.add(sid)
    this.turn.end(sid)
    void this.input.forget?.(sid)
  }

  /** Chats whose tools looked or acted in the last moments: the ones that are using the PC, not only allowed to. */
  recent(ms = 30_000): string[] {
    const since = Date.now() - ms
    return [...this.sessions.values()].filter((s) => Math.max(s.lastActEnd, s.lastShotAt) > since).map((s) => s.sid)
  }

  /** Kill switch: stop everything now. Returns the chats that had it on. */
  async killAll(): Promise<string[]> {
    const sids = [...this.sessions.keys()]
    for (const s of sids) this.killed.add(s)
    this.sessions.clear()
    this.turn.clear()
    await this.input.abort()
    this.overlay.idle()
    return sids
  }

  /** The chat was switched off or stopped. Its session is dropped then, so a call still under way stays stopped even when the next message turns the tools on again. */
  stopped(s: Session): boolean {
    return this.killed.has(s.sid) || this.sessions.get(s.sid) !== s
  }

  /** Stops what is under way in a chat that was switched off or stopped meanwhile. */
  alive(s: Session): void {
    if (this.stopped(s)) throw new UserError('Stopped by the user. Do not continue; tell the user.')
  }

  /** Manual mode, or a session whose lead is in it: every single call is approved by the user, looks included. */
  manual(s: Session): boolean {
    return this.host.mode(s.sid) === 'ask' || this.host.askEach?.(s.sid) === true
  }

  /** Whether actions answer with a picture: only for a model that looks at pictures, and never past an approval. */
  sees(s: Session): boolean {
    return s.view !== undefined && !this.manual(s)
  }

  // ------------------------------------------------------------------ the gate
  /** Checks that every tool call starts with. Returns the machine state for the checks that follow. */
  async begin(s: Session, kind: 'read' | 'act'): Promise<HelperState> {
    if (this.stopped(s) || !this.host.enabled(s.sid)) throw new UserError('Computer control is off for this chat (the user switched it off or pressed the kill key). Do not try again; tell the user.')
    const mode = this.host.mode(s.sid)
    if (kind === 'act') {
      if (mode === 'plan') throw new UserError('Plan mode: you can look (screenshot, windows, ui_tree) but not act. Describe the steps you would take.')
      if (s.acts >= this.turnCap) {
        if (!s.capNoticed) {
          s.capNoticed = true
          this.host.notice(s.sid, `Computer control stopped after ${this.turnCap} actions in one turn. Send a message to let it continue.`, 'warn')
        }
        throw new UserError(`Action limit reached (${this.turnCap} in one turn). Stop and tell the user what you did and what is left; they can send a message to continue.`)
      }
    }
    const st = await this.input.state()
    return st
  }

  /** The picture the model's coordinates refer to; a click needs one. */
  needView(s: Session): View {
    if (!s.view) throw new UserError('Take a screenshot first (computer_screenshot): coordinates refer to the latest screenshot.')
    if (!stillThere(this.capturer.displays(), s.view.display)) throw new UserError('The monitor layout changed since your last screenshot (a display was unplugged, moved or resized). Take a new screenshot; list the displays with computer_displays.')
    return s.view
  }

  /** Keys and clicks go to the window the model saw. If another one came to the front since, it has to look again. */
  checkFront(s: Session, st: HelperState): void {
    const fg = st.foreground
    if (s.seenFg === undefined) throw new UserError('Take a screenshot first (computer_screenshot) so you know which window is in front.')
    if ((fg?.hwnd ?? 0) !== s.seenFg) {
      throw new UserError(`The window in front changed since you last looked: now ${fg ? `"${fg.title}" (${fg.exe})` : 'nothing/another desktop'}. Take a new screenshot before acting.`)
    }
  }

  /** Forbidden windows are refused; the rest asks as the policy says. `what` is shown to the user. */
  async authorize(s: Session, win: WinInfo | null, st: HelperState, what: { title: string; detail?: string; always?: boolean }): Promise<void> {
    if (!win) throw new UserError('There is no window there to act on.')
    if (win.pid === this.host.self.pid || (win.path && win.path.toLowerCase() === this.host.self.exe.toLowerCase())) {
      throw new UserError('That is a Jolty window. The model never operates Jolty itself (it could approve its own requests). Work in another application.')
    }
    const facts: WinFacts = { exe: win.exe, title: win.title, cls: win.cls, path: win.path }
    const v = classify(facts, st.secure)
    if (v.kind === 'blocked') throw new UserError(v.reason)
    const mode = this.host.mode(s.sid)
    // Manual mode: the engine already asked for this very call
    if (mode === 'ask') return
    const settings = this.host.settings(s.sid)
    const key = appKey(facts)
    const always = what.always || v.kind === 'always'
    // "No questions": nothing is asked; what stays off limits is refused by classify() above, not asked about
    if (noQuestions(mode)) return
    if (!always && (s.trusted.has(key) || settings.trusted.includes(key))) return
    this.overlay.paused(true)
    const answer = await this.host.ask(s.sid, { title: what.title, detail: what.detail, app: always ? undefined : appLabel(facts) })
    this.overlay.paused(false)
    if (answer === 'deny') throw new UserError('The user declined this action. Do not retry it; ask what they want instead.')
    if (answer === 'allowSession' && !always) {
      s.trusted.add(key)
      this.host.trust(key)
    }
    this.stillMine(s)
  }

  /** For what belongs to no single application (starting a program, the clipboard): approved one by one. "No questions" skips it. */
  async confirmEach(s: Session, q: AskInput & { always?: boolean }): Promise<void> {
    const mode = this.host.mode(s.sid)
    if (mode === 'ask' || noQuestions(mode)) return
    this.overlay.paused(true)
    const answer = await this.host.ask(s.sid, { title: q.title, detail: q.detail })
    this.overlay.paused(false)
    if (answer === 'deny') throw new UserError('The user declined this action. Do not retry it; ask what they want instead.')
    this.stillMine(s)
  }

  /** A yes that came after the call was given up on: another chat may drive by now. */
  private stillMine(s: Session): void {
    if (this.turn.other(s.sid)) throw new UserError(TAKEN)
  }

  /**
   * Skydive, before a step that sends or deletes for good: a countdown on screen, in every permission mode. Cancel, Stop and the kill
   * key end it; left alone, the step goes on. Where it cannot be shown the user is asked with a card instead.
   */
  async lastCall(s: Session, kind: Final | undefined, win: WinInfo | null, detail?: string): Promise<void> {
    if (!kind || !this.skydive(s)) return
    const app = win ? appLabel(win) : ''
    const card = this.overlay.confirm?.({ kind, app, detail: detail?.slice(0, 200), seconds: FINAL_SECONDS[kind] })
    const no = 'The user cancelled this step. Do not retry it; ask what they want instead.'
    if (!card) {
      if ((await this.host.ask(s.sid, { title: `${kind === 'send' ? 'Send' : 'Delete for good'} in ${app || 'a window'}`, detail })) === 'deny') throw new UserError(no)
      return this.alive(s)
    }
    try {
      for (let left = FINAL_SECONDS[kind] * 1000; left > 0; left -= 100) {
        this.alive(s)
        const said = card.answer()
        if (said === false) throw new UserError(no)
        if (said) return
        await this.sleep(100)
      }
      // a click in the very last moment still counts
      if (card.answer() === false) throw new UserError(no)
      this.alive(s)
    } finally {
      card.close()
    }
  }

  /** Tells the user on screen what is happening now, and outlines the window it happens in. */
  announce(label: string, win?: WinInfo | null): void {
    this.said = { label, win }
    this.overlay.say(label, win && !win.minimized ? { x: win.x, y: win.y, w: win.w, h: win.h } : undefined)
  }

  /** Waits until the user's hands are off the mouse and keyboard. */
  async yieldToUser(s: Session): Promise<void> {
    let idle = await this.input.idleMs()
    if (idle >= 1500) return
    this.overlay.paused(true)
    const end = Date.now() + 15000
    while (idle < 1500 && Date.now() < end) {
      await this.sleep(300)
      idle = await this.input.idleMs()
    }
    this.overlay.paused(false)
    if (idle < 1500) throw new TakenOver('The user is using the mouse or keyboard right now, so Jolty paused. Wait a little (computer_wait), then take a screenshot and continue only if the screen is as expected.')
  }

  /** The look-before-you-act pause of a person, once per screenshot, with the hand resting. */
  async readingPause(s: Session, at: { x: number; y: number }): Promise<void> {
    if (!s.lookedSinceAct) return
    s.lookedSinceAct = false
    const mode = this.human(s)
    const ms = readingPauseMs(mode, this.rng)
    if (ms < 120) return
    if (mode === 'max' && ms >= 350) {
      const drift = driftPlan(at, ms, this.rng)
      if (drift.length) {
        await this.input.play(drift, {}).catch(() => undefined)
        const rest = ms - planEnd(drift)
        if (rest > 20) await this.sleep(rest)
        return
      }
    }
    await this.sleep(ms)
  }

  /** Plays events; turns the helper's stop reasons into messages the model can act on. */
  async perform(s: Session, events: Ev[], opts: { guard?: number; aim?: Aim } = {}): Promise<PlayResult> {
    this.alive(s)
    const hold = this.turn.tryTake(s.sid)
    if (!hold) throw new UserError(TAKEN)
    try {
      return await this.play(s, events, opts)
    } finally {
      this.turn.leave(hold)
    }
  }

  private async play(s: Session, events: Ev[], { aim, ...opts }: { guard?: number; aim?: Aim }): Promise<PlayResult> {
    await Promise.all([this.yieldToUser(s), this.mark(s)])
    // the real mouse and keyboard are about to move: say so on screen and give the user a moment to let go
    if (!s.warned) {
      s.warned = true
      this.overlay.active(this.displayOf(s))
      // Skydive starts at once; the user's own mouse still stops it at any moment
      if (!this.skydive(s)) {
        const next = this.said
        this.announce(tr("Jolty preia mouse-ul și tastatura în 3 secunde"))
        this.overlay.warn?.(3)
        await this.sleep(3000)
        await this.yieldToUser(s)
        if (next.label) this.announce(next.label, next.win)
      }
    }
    // the kill key or Stop may have come during one of the waits above, when there was no plan to abort yet
    this.alive(s)
    this.overlay.active(this.displayOf(s))
    this.overlay.play?.(events, aim)
    this.said = { label: '' }
    const res = await this.input.play(events, opts)
    s.lastActEnd = Date.now()
    if (res.reason === 'user') {
      this.overlay.paused(true)
      throw new TakenOver(`The user moved the mouse or pressed a key, so Jolty stopped after ${res.done} of ${res.total} steps and gave control back. Wait a few seconds, take a screenshot, and continue only if the screen is as expected.`)
    }
    if (res.reason === 'abort') throw new UserError('Stopped by the user (kill key). Do not continue; tell the user.')
    if (res.reason === 'foreground') throw new UserError(`The window in front changed while typing (${res.done} of ${res.total} key steps done). Take a screenshot to see what happened.`)
    return res
  }

  private displayOf(s: Session): DisplayInfo {
    return s.view?.display ?? this.capturer.displays().find((d) => d.primary) ?? this.capturer.displays()[0]
  }

  /** Counts an action and remembers that the model has not looked since. */
  acted(s: Session): void {
    s.acts++
    s.lookedSinceAct = false
  }

  /** Remembers the screen as it is, so settle() can tell whether something happened. */
  async mark(s: Session): Promise<void> {
    if (s.view) await this.capturer.mark?.(s.sid, s.view.region, REUSE_MS).catch(() => undefined)
  }

  /** Waits until the screen came to rest after an action; a plain pause where it cannot be watched. */
  async settle(s: Session, t: SettleTimes, pauseMs = 140): Promise<Settled | undefined> {
    const seen = s.view && (await this.capturer.settle?.(s.sid, s.view.region, t).catch(() => undefined))
    if (!seen) await this.sleep(pauseMs)
    return seen || undefined
  }

  /** What is in front now, for the end of an action's answer; the window becomes the one the model "saw". */
  async afterAction(s: Session, settleMs = 140): Promise<string> {
    await this.sleep(settleMs)
    const st = await this.input.state()
    s.seenFg = st.foreground?.hwnd ?? 0
    return st.foreground ? `Window in front: "${st.foreground.title}" (${st.foreground.exe}). Take a screenshot to see the result.` : 'No window is in front. Take a screenshot to see the result.'
  }

  /** A picture coordinate to the desktop, for the latest screenshot. */
  physical(s: Session, x: number, y: number): { x: number; y: number } {
    const v = this.needView(s)
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) throw new UserError('"x" and "y" are required numbers (pixels of the latest screenshot).')
    if (x < 0 || y < 0 || x >= v.width || y >= v.height) throw new UserError(`(${x}, ${y}) is outside the latest screenshot (${v.width}x${v.height}). Coordinates are pixels of that image.`)
    return toPhysical(v, x, y)
  }

  setView(s: Session, v: View): void {
    s.view = v
    this.looked(s)
    s.lastShotAt = Date.now()
    s.lookedSinceAct = true
  }

  ensureView(s: Session): View {
    if (s.view) return s.view
    const d = this.capturer.displays().find((x) => x.primary) ?? this.capturer.displays()[0]
    return viewOf(d)
  }

  private tools(sid: string): ToolDef[] {
    return this.host.settings(sid).human === 'skydive' ? SKY_TOOLS : TOOLS
  }

  // ------------------------------------------------------------------ MCP
  async handle(sid: string, msg: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    const id = msg.id
    const method = String(msg.method || '')
    const reply = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id, result })
    if (id === undefined || id === null) return undefined
    if (method === 'initialize') {
      const params = (msg.params || {}) as { protocolVersion?: string }
      return reply({ protocolVersion: params.protocolVersion || '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'jolty-computer', version: '1.0.0' } })
    }
    if (method === 'ping') return reply({})
    if (method === 'tools/list') {
      return reply({ tools: this.tools(sid).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}) })) })
    }
    if (method === 'tools/call') {
      const params = (msg.params || {}) as { name?: string; arguments?: Record<string, unknown> }
      return reply(await this.call(sid, String(params.name || ''), params.arguments || {}))
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }

  /** One tool call at a time per chat. */
  call(sid: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const s = this.session(sid)
    const run = s.lock.then(() => this.run(s, name, args))
    s.lock = run.catch(() => undefined)
    return run
  }

  private async run(s: Session, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    // a chat that got its tools while Skydive was on may still ask for the drawing one
    const def = this.tools(s.sid).find((t) => t.name === name) ?? SKY_TOOLS.find((t) => t.name === name)
    if (!def) return fail(`Unknown tool ${name}`)
    if (!this.host.enabled(s.sid) || this.stopped(s)) return fail('Computer control is off for this chat. Do not try again; tell the user.')
    let timer: NodeJS.Timeout | undefined
    let hold: Hold | undefined
    // Plan mode refuses the acting ones anyway
    const drives = DRIVING.has(name) && !(this.host.mode(s.sid) === 'plan' && COMPUTER_ACT_TOOLS.includes(name))
    const sky = this.skydive(s)
    this.overlay.level?.(s.sid, sky)
    try {
      if (this.host.askEach?.(s.sid)) {
        // no question about something that cannot be done now
        if (drives) this.turn.leave(await this.drive(s))
        const detail = Object.keys(args).length ? JSON.stringify(args, null, 2).slice(0, 4000) : undefined
        if ((await this.host.ask(s.sid, { title: name, detail })) === 'deny') throw new UserError('The user declined this action. Do not retry it; ask what they want instead.')
      }
      hold = drives ? await this.drive(s) : this.turn.join(s.sid)
      if (AIMED.has(name) && drives && this.outdated(s)) throw new UserError('Another session used the PC since you last looked, so nothing was done. Take a new screenshot (or call computer_ui_tree), then act on what it shows.')
      const r = await Promise.race([
        def.run(this, s, args),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new UserError(`${name} took more than 110 seconds`)), 110000)
        })
      ])
      // Manual mode approves call by call, so there is nothing to put together
      if (s.told || r.isError || this.manual(s)) return r
      s.told = true
      return { ...r, content: [...r.content, { type: 'text', text: sky ? SKYDIVE_HINT : QUICK_HINT }] }
    } catch (e) {
      if (e instanceof UserError) return fail(e.message)
      return fail(`${name} failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      clearTimeout(timer)
      if (hold) {
        if (drives) this.drove = [{ sid: s.sid, at: ++this.drives }, ...this.drove.filter((d) => d.sid !== s.sid)].slice(0, 2)
        this.turn.leave(hold)
      }
      this.overlay.rested?.(s.sid)
    }
  }

  /** The mouse and keyboard for one call of this chat; waits a little when another one has them. */
  private async drive(s: Session): Promise<Hold> {
    const hold = await this.turn.take(s.sid, () => this.stopped(s))
    if (hold) return hold
    this.alive(s)
    throw new UserError(TAKEN)
  }
}
