// Computer use as the app runs it: the helper process, the screen overlay and the service are built on first use,
// the kill key is registered, and the chat side (permission asks, notices, mode of a chat) comes in through bind().
import { clipboard, globalShortcut, app, systemPreferences } from 'electron'
import path from 'path'
import { computerPace, type PermissionDecision, type PermissionMode } from '@shared/types'
import { tr } from '@shared/i18n'
import { dataDir, loadSettings, saveSettings } from '../store'
import { electronCapturer } from './capture'
import { helperCapturer } from './capture-helper'
import { NativeInput, type InputBackend } from './helper'
import type { Humanness } from './human'
import { ScreenOverlay } from './overlay'
import { MARK_LOOKS } from './overlay-marks'
import { ComputerService, type AskInput } from './service'
import { SkydiveBar } from './skydive-bar'
import { SkydiveRun } from './skydive-run'

/** Ctrl+Alt+Esc: caught by the helper's keyboard hook (works while another program has focus) and, as a second way, by Electron. */
const KILL = { vk: 0x1b, mods: 3, accelerator: 'Control+Alt+Escape', label: 'Ctrl+Alt+Esc' }

export interface ComputerChats {
  mode(sid: string): PermissionMode | undefined
  enabled(sid: string): boolean
  askEach(sid: string): boolean
  /** `also` gets a way to answer the card from elsewhere (the Skydive bar) */
  ask(sid: string, q: AskInput, also?: (answer: (d: PermissionDecision) => void) => void): Promise<PermissionDecision>
  /** the chat was started from the Skydive bar: it works on that level whatever Settings says */
  skydive(sid: string): boolean
  /** ends the turn, as Stop in the chat does */
  stop(sid: string): void
  notice(sid: string, text: string, level: 'info' | 'warn' | 'error'): void
  /** the kill key was pressed: the toggle goes off in every chat that had it on; `using`: the chats that were at the PC */
  killed(using: string[]): void
}

/**
 * What the kill key does. One press arrives twice (the helper's hook and Electron's shortcut): everything stops on each, the chats
 * are told once.
 */
export function killSwitch(others: () => void, svc: Pick<ComputerService, 'recent' | 'killAll'>, tell: (using: string[]) => void): () => void {
  let told = 0
  return () => {
    others()
    const using = svc.recent()
    const done = svc.killAll().catch(() => undefined)
    if (Date.now() - told < 1000) return
    told = Date.now()
    // also when the helper could not be aborted: the chats lose the computer either way
    void done.then(() => tell(using))
  }
}

class NativeComputer {
  private svc?: ComputerService
  private input?: NativeInput
  private chats?: ComputerChats
  private killed: Array<() => void> = []
  private esc = false
  private readonly run = new SkydiveRun({
    active: (on) => {
      this.bar.show(on)
    },
    esc: (on) => {
      this.esc = on
      void this.input?.armEsc(on)
    },
    stop: (sid) => {
      // the hands stop now, the rest of the turn right after
      this.interrupt(sid)
      this.chats?.stop(sid)
    }
  })
  private readonly bar = new SkydiveBar({ stop: () => this.stopSkydive(), calm: () => this.calm(), hint: () => (this.esc ? '' : tr("Jolty folosește PC-ul · {key} oprește", { key: KILL.label })) })

  private level(sid: string): Humanness {
    return this.chats?.skydive(sid) ? 'skydive' : computerPace(loadSettings())
  }

  private calm(): boolean {
    return loadSettings().reduceMotion ?? systemPreferences.getAnimationSettings().prefersReducedMotion
  }

  /** A model works on the PC right now: Skydive's shortcut stops it instead of opening the start bar. */
  get skydiveOn(): boolean {
    return this.run.on
  }

  stopSkydive(): void {
    this.run.stopAll()
  }

  /** The start bar opens: what the work will need is made ready while the user types. */
  prepareSkydive(): void {
    this.bar.prepare()
    void this.service().input.start().catch(() => undefined)
  }

  /** A task was handed over from the start bar: Stop is there before the first action. */
  skydiveStarted(sid: string): void {
    this.run.started(sid)
  }

  /** Something else that drives the PC (the phone's screen) stops with the kill key too. */
  onKill(cb: () => void): void {
    this.killed.push(cb)
  }

  /** The input helper, started: for what drives the PC without a chat (the phone's screen). */
  async inputBackend(): Promise<InputBackend> {
    const input = this.service().input
    await input.start()
    return input
  }

  bind(chats: ComputerChats): void {
    this.chats = chats
  }

  private service(): ComputerService {
    if (this.svc) return this.svc
    const chats = (): ComputerChats => {
      if (!this.chats) throw new Error('computer use is not bound to the chats')
      return this.chats
    }
    const input = new NativeInput(() => path.join(dataDir(), 'computer'))
    this.input = input
    const svc = new ComputerService({
      input,
      capturer: helperCapturer(input, electronCapturer),
      overlay: new ScreenOverlay({
        bar: this.bar,
        run: this.run,
        look: () => ({ ...MARK_LOOKS[loadSettings().theme ?? 'volt'], calm: this.calm() }),
        notFullscreen: (hwnd) => input.notFullscreen(hwnd)
      }),
      host: {
        settings: (sid) => {
          const s = loadSettings()
          return { human: this.level(sid), paste: s.computerPaste === true, trusted: s.computerTrusted ?? [] }
        },
        trust: (key) => {
          const have = loadSettings().computerTrusted ?? []
          if (!have.includes(key)) saveSettings({ computerTrusted: [...have, key] })
        },
        mode: (sid) => chats().mode(sid),
        enabled: (sid) => chats().enabled(sid),
        askEach: (sid) => chats().askEach(sid),
        ask: (sid, q) => chats().ask(sid, q, (answer) => this.bar.ask(q, answer)).finally(() => this.bar.asked()),
        notice: (sid, text, level) => chats().notice(sid, text, level),
        clipboard: { readText: () => clipboard.readText(), writeText: (t) => clipboard.writeText(t), hasImage: () => clipboard.has('image/png') },
        self: { pid: process.pid, exe: process.execPath }
      }
    })
    this.svc = svc
    const stop = killSwitch(
      () => {
        this.run.clear()
        this.killed.forEach((cb) => cb())
      },
      svc,
      (using) => this.chats?.killed(using)
    )
    input.onKill(stop)
    input.onStop(() => this.stopSkydive())
    if (this.esc) void input.armEsc(true)
    void input.setKillKey(KILL.vk, KILL.mods)
    if (app.isReady()) globalShortcut.register(KILL.accelerator, stop)
    return svc
  }

  /** The MCP endpoint of the hub, for every chat. */
  handle(sid: string, msg: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    return this.service().handle(sid, msg)
  }

  /** The chat turned the toggle on or off. Turning it on starts the helper, so a missing compiler shows up right away. */
  async setEnabled(sid: string, on: boolean): Promise<void> {
    if (on) await this.service().input.start()
    this.svc?.setEnabled(sid, on)
  }

  /** A new message of the user: the action budget starts over. */
  newTurn(sid: string): void {
    this.svc?.newTurn(sid)
  }

  /** The turn of the chat ended: the Skydive bar is done with it, and the mouse and keyboard are free for another chat. */
  turnEnded(sid: string): void {
    this.run.ended(sid)
    this.svc?.turnEnded(sid)
  }

  /** The chat is gone or the toggle is off: forget what it saw. */
  release(sid: string): void {
    this.run.ended(sid)
    this.svc?.release(sid)
  }

  /** The user pressed Stop in this chat: its tools refuse from now on and the typing or mouse path under way ends at once. */
  interrupt(sid: string): void {
    if (!this.svc) return
    // what moves now may be the work of another chat
    const other = this.svc.otherDrives(sid)
    this.svc.release(sid)
    if (!other) void this.svc.input.abort().catch(() => undefined)
  }

  async stop(): Promise<void> {
    this.run.clear()
    this.bar.destroy()
    if (!this.svc) return
    globalShortcut.unregister(KILL.accelerator)
    this.svc.overlay.destroy()
    await this.input?.stop()
    this.svc = undefined
    this.input = undefined
  }
}

export const nativeComputer = new NativeComputer()
