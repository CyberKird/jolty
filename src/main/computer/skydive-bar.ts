// The small bar over the screen while a model works on the PC, at every pace: what it is doing, Stop, the seconds before it takes the mouse, the approval of a program and the countdown before something is
// sent or deleted. It takes clicks but never the focus (the window the model works in stays in front), is left out of the model's
// pictures, and moves to another edge when the pointer has to land under it. A model's click on it is refused like on any Jolty window.
import { BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent } from 'electron'
import path from 'path'
import type { PermissionDecision } from '@shared/types'
import type { SkydiveAct, SkydiveState } from '@shared/skydive'
import { tr } from '@shared/i18n'
import type { DisplayInfo } from './geometry'
import type { LastCall } from './overlay'
import type { AskInput } from './service'
import { freeSpot, type Pt2 } from './skydive-place'

const ACTS: SkydiveAct[] = ['stop', 'go', 'cancel', 'allow', 'allowSession', 'deny']
/** How long the way to another edge takes, and leaving. A click never waits for it: meanwhile the bar lets every click through. */
const SLIDE_MS = 260
const LEAVE_MS = 200
/** A question that comes up under the pointer, or takes another one's place there, is not answered by a click that was meant for what was there before. */
const READ_MS = 500
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2)
const clampSize = (v: unknown, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.ceil(Number(v) || 0)))

export class SkydiveBar {
  private win?: BrowserWindow
  private on = false
  private state: SkydiveState = { phase: 'run', text: '', hint: '', calm: false }
  private size = { width: 420, height: 68 }
  private spot = 0
  private display?: number
  private confirming?: { said?: boolean }
  private answer?: (d: PermissionDecision) => void
  private askedAt = 0
  /** where the pointer acts (or acted last): the bar stays off it also when it grows meanwhile */
  private points: Pt2[] = []
  private bound = false
  private slide?: { timer: NodeJS.Timeout; to: Electron.Rectangle }
  private leave?: NodeJS.Timeout

  // made while the app's modules load: nothing is read or opened before the first use
  constructor(private readonly o: { stop(): void; calm(): boolean; hint?(): string }) {}

  private bind(): void {
    if (this.bound) return
    this.bound = true
    const mine = (e: IpcMainInvokeEvent): boolean => Boolean(this.win && !this.win.isDestroyed() && e.sender === this.win.webContents)
    ipcMain.handle('skydive:state', (e) => (mine(e) ? this.state : undefined))
    ipcMain.handle('skydive:size', (e, w: unknown, h: unknown) => {
      if (!mine(e)) return
      this.size = { width: clampSize(w, 120, 720), height: clampSize(h, 36, 260) }
      this.place()
    })
    ipcMain.handle('skydive:act', (e, act: unknown) => {
      if (mine(e) && ACTS.includes(act as SkydiveAct)) this.act(act as SkydiveAct)
    })
  }

  private act(a: SkydiveAct): void {
    if (a === 'stop') this.o.stop()
    else if (a === 'go' || a === 'cancel') {
      if (this.confirming) this.confirming.said = a === 'go'
    } else if (a === 'deny' || Date.now() - this.askedAt >= READ_MS) this.answer?.(a)
  }

  private window(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    this.bind()
    const w = new BrowserWindow({
      ...this.size,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      alwaysOnTop: true,
      type: 'toolbar',
      title: 'Skydive',
      backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setContentProtection(true)
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.on('page-title-updated', (e) => e.preventDefault())
    w.on('closed', () => (this.win = undefined))
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#skydive`)
    else void w.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: 'skydive' })
    this.win = w
    return w
  }

  /** Loaded ahead of the first action, so it is there when the work starts. */
  prepare(): void {
    this.window()
  }

  private area(): Electron.Rectangle {
    const all = screen.getAllDisplays()
    // the display the model works on; before its first look, the one the user is on
    return (all.find((d) => d.id === this.display) ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea
  }

  private place(): void {
    const w = this.win
    if (!w || w.isDestroyed()) return
    const r = freeSpot(this.area(), this.size, this.points, this.spot)
    const moved = r.spot !== this.spot
    this.spot = r.spot
    const low = r.spot === 1 || r.spot > 3
    if (low !== Boolean(this.state.low)) this.push({ low })
    const to = { x: r.x, y: r.y, width: r.width, height: r.height }
    const same = (a: Electron.Rectangle): boolean => a.x === to.x && a.y === to.y && a.width === to.width && a.height === to.height
    if (this.slide ? same(this.slide.to) : same(w.getBounds())) return
    if ((moved || this.slide) && w.isVisible() && !this.o.calm()) this.glide(w, to)
    else {
      this.settle()
      w.setBounds(to)
    }
  }

  /** To another edge in one smooth move. From its first moment on clicks go through it, so what it lies over can be clicked at once. */
  private glide(w: BrowserWindow, to: Electron.Rectangle): void {
    this.settle(false)
    w.setIgnoreMouseEvents(true)
    const from = w.getBounds()
    const t0 = Date.now()
    const step = (): void => {
      if (w.isDestroyed()) return this.settle(false)
      const t = Math.min(1, (Date.now() - t0) / SLIDE_MS)
      const k = ease(t)
      w.setBounds({ x: Math.round(from.x + (to.x - from.x) * k), y: Math.round(from.y + (to.y - from.y) * k), width: to.width, height: to.height })
      if (t === 1) this.settle()
    }
    this.slide = { timer: setInterval(step, 8), to }
  }

  /** The move is over; the bar takes clicks again. */
  private settle(clicks = true): void {
    if (this.slide) clearInterval(this.slide.timer)
    this.slide = undefined
    if (clicks && this.on && this.win && !this.win.isDestroyed()) this.win.setIgnoreMouseEvents(false)
  }

  private push(patch: Partial<SkydiveState>): void {
    this.state = { ...this.state, ...patch, calm: this.o.calm(), hint: this.o.hint?.() ?? '' }
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send('skydive:changed', this.state)
  }

  show(on: boolean): void {
    this.on = on
    if (!on) {
      this.confirming = this.answer = undefined
      this.points = []
      this.settle(false)
      const over = (): void => {
        this.state = { phase: 'run', text: '', hint: '', calm: this.o.calm() }
        if (this.win && !this.win.isDestroyed()) this.win.hide()
      }
      if (!this.win || this.win.isDestroyed() || !this.win.isVisible() || this.o.calm()) return over()
      // it fades out; from now on it is only a picture
      this.win.setIgnoreMouseEvents(true)
      this.push({ leaving: true })
      clearTimeout(this.leave)
      this.leave = setTimeout(over, LEAVE_MS)
      return
    }
    clearTimeout(this.leave)
    const w = this.window()
    w.setIgnoreMouseEvents(false)
    if (!w.isVisible()) this.spot = 0
    this.push({ phase: 'run', text: this.state.text || tr("Pornește…"), leaving: false, detail: undefined, app: undefined, confirm: undefined, warn: undefined, steps: undefined })
    const up = (): void => {
      if (!this.on || w.isDestroyed()) return
      this.place()
      w.showInactive()
      w.setAlwaysOnTop(true, 'screen-saver')
      w.moveTop()
    }
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', up)
    else up()
  }

  work(d: DisplayInfo): void {
    if (this.display === d.id) return
    this.display = d.id
    this.place()
  }

  say(text: string): void {
    if (this.on && text && !this.confirming && !this.answer) this.push({ phase: 'run', text, warn: undefined })
  }

  /** The seconds before the real mouse and keyboard move; what is said next ends it. */
  warn(seconds: number): void {
    if (this.on && !this.confirming && !this.answer) this.push({ phase: 'warn', warn: { seconds, until: Date.now() + seconds * 1000 } })
  }

  steps(at?: number, of?: number): void {
    if (this.on) this.push({ steps: at && of && of > 1 ? { at, of } : undefined })
  }

  paused(on: boolean): void {
    if (!this.on || this.confirming || this.answer) return
    this.push(on ? { phase: 'paused', text: tr("Ai preluat controlul. Jolty așteaptă.") } : { phase: 'run', warn: undefined })
  }

  /** Physical points where the pointer is about to act. */
  avoid(points: Pt2[]): void {
    if (!this.on) return
    this.points = points.map((p) => screen.screenToDipPoint(p))
    this.place()
  }

  /** The approval of a program, answered here so Jolty's own window does not have to come to the front; the card in the chat is the same question. */
  ask(q: AskInput, answer: (d: PermissionDecision) => void): void {
    if (!this.on) return
    this.answer = answer
    this.askedAt = Date.now()
    this.push({ phase: 'ask', text: q.title, detail: q.detail, app: q.app })
  }

  asked(): void {
    if (!this.answer) return
    this.answer = undefined
    this.push({ phase: 'run', detail: undefined, app: undefined })
  }

  confirm(q: LastCall): { answer(): boolean | undefined; close(): void } | undefined {
    if (!this.on || !this.win || this.win.isDestroyed() || this.win.webContents.isLoading()) return undefined
    const c: { said?: boolean } = {}
    this.confirming = c
    const { kind, app, seconds } = q
    const text = kind === 'send' ? (app ? tr("Trimit mesajul din {app}", { app }) : tr("Trimit mesajul")) : app ? tr("Șterg definitiv în {app}", { app }) : tr("Șterg definitiv")
    this.push({ phase: 'confirm', text, detail: q.detail, confirm: { kind, seconds, until: Date.now() + seconds * 1000 } })
    return {
      answer: () => c.said,
      close: () => {
        if (this.confirming !== c) return
        this.confirming = undefined
        if (this.on) this.push({ phase: 'run', detail: undefined, confirm: undefined })
      }
    }
  }

  destroy(): void {
    this.on = false
    this.settle(false)
    clearTimeout(this.leave)
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    if (!this.bound) return
    for (const c of ['skydive:state', 'skydive:size', 'skydive:act']) ipcMain.removeHandler(c)
    this.bound = false
  }
}
