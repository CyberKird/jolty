// What the user sees while a model drives the PC: Jolty's pointer doing what it does (overlay-page.ts draws it) and the bar that says
// what and has Stop (skydive-bar.ts). The rest of the screen stays as it is. The windows here are click-through, never take focus and
// are excluded from screen capture, so the model's screenshots do not show them.
import { BrowserWindow, screen } from 'electron'
import { tr } from '@shared/i18n'
import type { Final } from './final'
import type { ScreenMark } from './skydive'
import type { MarkLook } from './overlay-marks'
import { PAGE } from './overlay-page'
import { sceneOf } from './overlay-scene'
import type { Ev } from './plan'
import type { SkydiveBar } from './skydive-bar'
import type { SkydiveRun } from './skydive-run'
import { overlayBounds, sameRect, type DisplayInfo } from './geometry'

export interface LastCall {
  kind: Final
  app: string
  detail?: string
  seconds: number
}

export interface Aim {
  x: number
  y: number
  w: number
  h: number
}

export interface Overlay {
  /** the model works on this display */
  active(display: DisplayInfo): void
  /** what the model is doing right now (shown in the bar), and the window it works in (outlined for a moment when it is another one) */
  say(text: string, win?: { x: number; y: number; w: number; h: number }): void
  /** these events are played now, for this control or field (physical pixels, x and y its middle) */
  play?(events: Ev[], aim?: Aim): void
  /** the real mouse and keyboard move in so many seconds */
  warn?(seconds: number): void
  /** a series of steps: which one runs now; without arguments it is over */
  steps?(at?: number, of?: number): void
  /** the user took control (or the agent waits for them) */
  paused(on: boolean): void
  /** a tool call of this chat begins, on this level; from here on the bar is there */
  level?(sid: string, skydive: boolean): void
  /** that call is over */
  rested?(sid: string): void
  /** Skydive: a line and a mark for the user, gone by themselves */
  show?(m: ScreenMark): void
  /** the pointer is about to act here (physical pixels), the bar moves out of the way */
  avoid?(points: { x: number; y: number }[]): void
  /** Skydive: the countdown before a step that sends or deletes; `answer` is undefined until the user clicks */
  confirm?(q: LastCall): { answer(): boolean | undefined; close(): void } | undefined
  /** the model stopped: fade out */
  idle(): void
  destroy(): void
}

interface Slot {
  win: BrowserWindow
  ready: Promise<void>
  /** the shell was told this window is not a full screen app; it has to know before the first show */
  marked: Promise<void>
  display: DisplayInfo
  refit?: NodeJS.Timeout
  /** refits since the last show, so a bar that keeps pushing the window cannot start a loop */
  tries: number
}

export class ScreenOverlay implements Overlay {
  private slots = new Map<number, Slot>()
  private timer?: NodeJS.Timeout
  private fade?: NodeJS.Timeout
  private current?: DisplayInfo
  /** the window outlined last, as text */
  private framed = ''
  /** where the pointer was left (display pixels of the desktop) and until when it is on its way: elsewhere means the user moved it */
  private left?: { x: number; y: number }
  private busy = 0

  constructor(private readonly o: { bar: SkydiveBar; run: SkydiveRun; look(): MarkLook; notFullscreen?(hwnd: number): Promise<void> }) {
    // a bar that registers or resizes later (Seelen UI, a moved taskbar) changes the work area, and Chromium then squeezes
    // every plain window into it; also follows resolution and scaling changes
    screen.on('display-metrics-changed', this.onDisplays)
    screen.on('display-added', this.onDisplays)
    screen.on('display-removed', this.onDisplays)
  }

  private onDisplays = (): void => {
    for (const s of this.slots.values()) {
      s.tries = 0
      this.later(s)
    }
  }

  /** Back to the whole display (bounds, not work area). Windows and Chromium push windows below appbars when shown or when the work area changes. */
  private fit(s: Slot): void {
    if (s.win.isDestroyed()) return
    const want = overlayBounds(screen.getAllDisplays(), s.display)
    if (!sameRect(s.win.getBounds(), want)) s.win.setBounds(want)
  }

  private later(s: Slot): void {
    if (s.win.isDestroyed() || s.tries >= 8) return
    clearTimeout(s.refit)
    s.refit = setTimeout(() => {
      s.tries++
      this.fit(s)
    }, 60)
  }

  private slot(d: DisplayInfo): Slot {
    let s = this.slots.get(d.id)
    if (s && !s.win.isDestroyed()) return s
    const bounds = overlayBounds(screen.getAllDisplays(), d)
    const win = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      alwaysOnTop: true,
      // a tool window: tiling managers and appbar shells (Seelen UI) leave it alone, and it never shows in Alt+Tab
      type: 'toolbar',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    // measured here: a frameless window comes out 48 px shorter than asked on both displays until the bounds are set again
    win.setBounds(bounds)
    win.setAlwaysOnTop(true, 'screen-saver')
    // pushed or squeezed by someone else (a bar showing up, Windows on show): put it back
    win.on('move', () => this.later(s!))
    win.on('resize', () => this.later(s!))
    win.setIgnoreMouseEvents(true)
    // out of desktopCapturer pictures: the model sees the screen, not our decoration
    win.setContentProtection(true)
    const ready = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE))
    // a handle fits in 32 bits; a failed mark costs the taskbar, not the overlay
    const marked = Promise.resolve(this.o.notFullscreen?.(win.getNativeWindowHandle().readUInt32LE(0))).catch(() => undefined)
    s = { win, ready, marked, display: d, tries: 0 }
    this.slots.set(d.id, s)
    return s
  }

  private run(d: DisplayInfo, js: string): void {
    const s = this.slot(d)
    void s.ready.then(() => (s.win.isDestroyed() ? undefined : s.win.webContents.executeJavaScript(js).catch(() => undefined)))
  }

  active(d: DisplayInfo): void {
    clearTimeout(this.fade)
    if (this.current && this.current.id !== d.id) this.leave(this.current)
    this.current = d
    this.o.bar.work(d)
    const s = this.slot(d)
    s.display = d
    void s.marked.then(() => {
      if (this.current?.id !== d.id || s.win.isDestroyed()) return
      if (!s.win.isVisible()) {
        s.win.showInactive()
        s.tries = 0
        // above bars that are topmost too (Seelen UI, the taskbar): the last window raised in the topmost band wins
        s.win.setAlwaysOnTop(true, 'screen-saver')
        s.win.moveTop()
      }
      this.fit(s)
    })
    this.run(d, `__look(${JSON.stringify(this.o.look())})`)
    this.track()
    // quiet again a few seconds after the last action
    this.fade = setTimeout(() => this.idle(), 6000)
  }

  private bounds(d: DisplayInfo): Electron.Rectangle | undefined {
    return screen.getAllDisplays().find((x) => x.id === d.id)?.bounds
  }

  /** The outline of the window it goes to work in; none for a maximized one, there is nothing to tell it from. */
  private frame(d: DisplayInfo, w: { x: number; y: number; w: number; h: number }): void {
    const b = this.bounds(d)
    const key = `${d.id} ${w.x} ${w.y} ${w.w} ${w.h}`
    if (!b || key === this.framed) return
    this.framed = key
    const p = screen.screenToDipPoint({ x: w.x, y: w.y })
    const q = screen.screenToDipPoint({ x: w.x + w.w, y: w.y + w.h })
    const fw = q.x - p.x
    const fh = q.y - p.y
    if (fw < b.width * 0.97 || fh < b.height * 0.9) this.run(d, `__frame(${p.x - b.x},${p.y - b.y},${fw},${fh})`)
  }

  say(text: string, win?: { x: number; y: number; w: number; h: number }): void {
    this.o.bar.say(text)
    if (this.current && win) this.frame(this.current, win)
  }

  warn(seconds: number): void {
    this.o.bar.warn(seconds)
  }

  steps(at?: number, of?: number): void {
    this.o.bar.steps(at, of)
  }

  play(events: Ev[], aim?: Aim): void {
    const d = this.current
    const b = d && this.bounds(d)
    if (!d || !b) return
    const local = (p: { x: number; y: number }): { x: number; y: number } => {
      const q = screen.screenToDipPoint({ x: Math.round(p.x), y: Math.round(p.y) })
      return { x: q.x - b.x, y: q.y - b.y }
    }
    const from = screen.dipToScreenPoint(screen.getCursorScreenPoint())
    const scene = sceneOf(events, from, aim, local)
    if (!scene.path.length && !scene.aim) return
    const last = scene.path.at(-1)
    if (last) this.left = { x: last[1] + b.x, y: last[2] + b.y }
    this.busy = Date.now() + scene.end + 400
    // a long text is typed for longer than that
    if (scene.end > 4000) {
      clearTimeout(this.fade)
      this.fade = setTimeout(() => this.idle(), scene.end + 3000)
    }
    this.run(d, `__play(${JSON.stringify(scene)})`)
  }

  /** The pointer is Jolty's only while Jolty moves it: once the user does, theirs is the only one. */
  private track(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      if (!this.current || !this.left || Date.now() < this.busy) return
      const p = screen.getCursorScreenPoint()
      if (Math.hypot(p.x - this.left.x, p.y - this.left.y) > 5) this.hand()
    }, 150)
  }

  private hand(): void {
    this.left = undefined
    if (this.current) this.run(this.current, '__off()')
  }

  level(sid: string, skydive: boolean): void {
    this.o.run.working(sid, skydive)
  }

  rested(sid: string): void {
    this.o.run.rested(sid)
  }

  avoid(points: { x: number; y: number }[]): void {
    this.o.bar.avoid(points)
  }

  confirm(q: LastCall): { answer(): boolean | undefined; close(): void } | undefined {
    return this.o.bar.confirm(q)
  }

  show(m: ScreenMark): void {
    const d = this.current
    const b = d && screen.getAllDisplays().find((x) => x.id === d.id)?.bounds
    if (!d || !b) return
    const p = m.at && screen.screenToDipPoint({ x: m.at.x, y: m.at.y })
    const k = d.scaleFactor || 1
    this.run(d, `__mark(${JSON.stringify({ ...this.o.look(), text: m.text, kind: m.kind, ms: m.seconds * 1000, ...(p ? { x: p.x - b.x, y: p.y - b.y, w: (m.at?.w ?? 0) / k, h: (m.at?.h ?? 0) / k } : {}) })})`)
    // it stays up for as long as the mark does
    clearTimeout(this.fade)
    this.fade = setTimeout(() => this.idle(), Math.max(6000, m.seconds * 1000 + 400))
  }

  paused(on: boolean): void {
    this.o.bar.paused(on)
    if (!this.current) return
    clearTimeout(this.fade)
    if (on) this.hand()
    else this.fade = setTimeout(() => this.idle(), 6000)
  }

  idle(): void {
    clearTimeout(this.fade)
    clearInterval(this.timer)
    this.timer = undefined
    const d = this.current
    this.current = undefined
    this.framed = ''
    this.left = undefined
    if (d) this.leave(d)
  }

  /** Fades the overlay of a display out and hides its window, unless the work came back to it meanwhile. */
  private leave(d: DisplayInfo): void {
    this.run(d, '__off()')
    const s = this.slots.get(d.id)
    setTimeout(() => {
      if (this.current?.id !== d.id && s && !s.win.isDestroyed()) s.win.hide()
    }, 900)
  }

  destroy(): void {
    clearTimeout(this.fade)
    clearInterval(this.timer)
    this.timer = undefined
    this.current = undefined
    screen.off('display-metrics-changed', this.onDisplays)
    screen.off('display-added', this.onDisplays)
    screen.off('display-removed', this.onDisplays)
    for (const s of this.slots.values()) {
      clearTimeout(s.refit)
      if (!s.win.isDestroyed()) s.win.destroy()
    }
    this.slots.clear()
  }
}
