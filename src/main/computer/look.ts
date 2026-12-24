// What an action answers with: the screen as it is once it stopped moving, in the same call, so the model does not have
// to come back for a screenshot. Manual mode keeps asking about every look, so there an action answers in words only.
import { displayOfRect, toPicture, type DisplayInfo, type View } from './geometry'
import type { HelperState, Rect, SettleTimes, UiNode, WinInfo } from './helper'
import { blockedReason } from './policy'
import { image, text, type ToolResult } from './result'
import { brisk } from './human'
import type { ComputerService, Session } from './service'
import { REUSE_MS, SKY } from './skydive'

/** After one action: a program gets 0.2 s at least, 0.7 s to show any reaction, 1.5 s to come to rest. */
const ACT: SettleTimes = { minMs: 200, quietMs: 100, hopeMs: 700, maxMs: 1500 }
/** Between the steps of one call nobody looks: just long enough for the program to have taken the step in. */
const STEP: SettleTimes = { minMs: 120, quietMs: 70, hopeMs: 300, maxMs: 1000 }
/** A window that was opened or brought forward. */
export const OPENED: SettleTimes = { minMs: 250, quietMs: 200, hopeMs: 900, maxMs: 3000 }

/** The quick levels have their own times for the same three moments. */
const times = (svc: ComputerService, s: Session, t: SettleTimes): SettleTimes => (!brisk(svc.human(s)) ? t : t === STEP ? SKY.step : t === OPENED ? SKY.opened : SKY.act)

export const LOOK = { look: { type: 'boolean', description: 'Default true: the answer comes with a picture of the screen once it is still, so no computer_screenshot is needed. false: words only.' } }

export const CONTROLS = { type: 'boolean', description: 'true: also list the controls of the window in front with their numbers, as computer_ui_tree does. Saves that call when you will click by ref or name next.' }

export interface AnswerOptions {
  /** the controls of the window in front come with the picture */
  controls?: boolean
  /** the `look` argument of the call */
  look?: unknown
  times?: SettleTimes
  /** the plain pause where the screen cannot be watched */
  pauseMs?: number
  /** a tool that only looks around (hover, scroll): without a picture it answers at once with this added, and the window in front is not taken as seen */
  plain?: string
}

/** The part of a window that is on a display. */
export function windowRegion(w: WinInfo, displays: DisplayInfo[]): { display: DisplayInfo; region: Rect } | undefined {
  const d = w.minimized ? undefined : displayOfRect(displays, w)
  if (!d) return undefined
  const x = Math.max(d.x, w.x)
  const y = Math.max(d.y, w.y)
  return { display: d, region: { x, y, w: Math.min(d.x + d.w, w.x + w.w) - x, h: Math.min(d.y + d.h, w.y + w.h) - y } }
}

const sameFrame = (a: View, b: View): boolean => a.display.id === b.display.id && a.scale === b.scale && a.region.x === b.region.x && a.region.y === b.region.y && a.region.w === b.region.w && a.region.h === b.region.h

/** What to show next: what the model was looking at, or the display where a window just came up. */
function frame(s: Session, was: View, st: HelperState, displays: DisplayInfo[]): { display: DisplayInfo; region?: Rect; window?: number } {
  const fg = st.foreground
  const display = displays.find((d) => d.id === was.display.id) ?? displays.find((d) => d.primary) ?? displays[0]
  if (!fg) return { display }
  const at = windowRegion(fg, displays)
  if (at && was.window === fg.hwnd) return { ...at, window: fg.hwnd }
  return { display: at && fg.hwnd !== s.seenFg ? at.display : display }
}

/** A fresh picture for the model; its coordinates refer to it from now on. */
export async function picture(svc: ComputerService, s: Session): Promise<ToolResult['content']> {
  const was = s.view as View
  const st = await svc.input.state()
  const displays = svc.capturer.displays()
  const f = frame(s, was, st, displays)
  const shot = await svc.capturer.grab(f.display, f.region, { x: st.x, y: st.y }, { key: s.sid, skipSame: true, reuseMs: REUSE_MS })
  svc.alive(s)
  svc.looked(s)
  s.seenFg = st.foreground?.hwnd ?? 0
  const front = st.foreground ? `Window in front: "${st.foreground.title}" (${st.foreground.exe}).` : 'No window is in front.'
  if (shot.same) return [{ type: 'text', text: `${front} Nothing on the screen changed: the latest picture still shows it as it is.` }]
  const v: View = { ...shot.view, window: f.window }
  svc.setView(s, v)
  const c = shot.changed
  const a = c && toPicture(v, c.x, c.y)
  const which = `${f.window ? 'the window in front' : `display ${v.display.index}`}, ${v.width}x${v.height} px`
  const note = `${front} The picture shows ${which}; ${sameFrame(was, v) ? 'coordinates as before' : 'coordinates are pixels of THIS picture from now on'}.${a && c ? ` Changed since the last one: around (${a.x}, ${a.y}) ${Math.ceil(c.w * v.scale)}x${Math.ceil(c.h * v.scale)}.` : ''}`
  return [{ type: 'text', text: note }, image(shot.jpeg)]
}

/** The controls of the window in front, for an answer that already shows it; nothing where the program does not say or must not be looked into. */
export async function controlsOf(svc: ComputerService, s: Session, max = 150): Promise<ToolResult['content']> {
  const st = await svc.input.state()
  const fg = st.foreground
  if (!fg || fg.hwnd !== s.seenFg || blockedReason({ exe: fg.exe, title: fg.title, cls: fg.cls }, st.secure)) return []
  const r = await svc.input.uiTree(fg.hwnd, max, 14, s.sid).catch(() => undefined)
  s.tree = true
  return r?.nodes.length ? [{ type: 'text', text: `Controls of "${fg.title}"; @(x, y) is the center in the picture:\n${controlLines(svc.ensureView(s), r.nodes)}${r.truncated ? `\n(cut after ${r.nodes.length})` : ''}` }] : []
}

/** One line per control: number, type, name, id, middle and size in picture pixels, state. */
export const controlLines = (v: View, nodes: UiNode[]): string =>
  nodes
    .map((n, i) => {
      const c = toPicture(v, n.x + n.w / 2, n.y + n.h / 2)
      const bits = [n.password ? 'PASSWORD FIELD' : '', n.enabled ? '' : 'disabled', n.focus ? 'focused' : ''].filter(Boolean)
      return `${'  '.repeat(Math.min(n.d, 6))}[${i}] ${n.type}${n.name ? ` "${n.name.slice(0, 80)}"` : ''}${n.id ? ` id=${n.id}` : ''} @(${c.x}, ${c.y}) ${Math.round(n.w * v.scale)}x${Math.round(n.h * v.scale)}${bits.length ? ` [${bits.join(', ')}]` : ''}${n.value && !n.password ? ` value="${n.value.replace(/\s+/g, ' ')}"` : ''}`
    })
    .join('\n')

/** The answer of an acting tool. Inside a computer_do call it is only words: the call looks once, at its end. */
export async function answer(svc: ComputerService, s: Session, msg: string, o: AnswerOptions = {}): Promise<ToolResult> {
  if (s.batch) {
    if (!s.last) await svc.settle(s, times(svc, s, STEP), o.pauseMs)
    return text(msg)
  }
  const bare = o.plain === undefined ? undefined : text(`${msg}${o.plain}`)
  if (o.look === false || !svc.sees(s)) return bare ?? text(msg, await svc.afterAction(s, o.pauseMs))
  await svc.settle(s, times(svc, s, o.times ?? ACT), o.pauseMs)
  svc.alive(s)
  // the action is done: a picture that fails must not make it look undone
  const shown = await picture(svc, s).catch(() => undefined)
  svc.alive(s)
  if (!shown) return bare ?? text(msg, await svc.afterAction(s, 0))
  const list = o.controls ? await controlsOf(svc, s) : []
  return { content: [{ type: 'text', text: `${msg}\n\n${(shown[0] as { text: string }).text}` }, ...shown.slice(1), ...list] }
}
