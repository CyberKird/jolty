// Where an action goes: a point of the latest picture, or a control itself (its number in the last computer_ui_tree, or
// its name). A control is looked up again at that moment, in physical pixels, so it is hit exactly at any scaling and even
// if it moved since; one that is gone, disabled, scrolled away or covered is refused instead of clicked past.
import type { Pt } from './human'
import type { UiNode, WinInfo } from './helper'
import { blockedReason } from './policy'
import { num, UserError } from './result'
import type { ComputerService, Session } from './service'

export const XY = { x: { type: 'number', description: 'Screenshot pixel, from the left' }, y: { type: 'number', description: 'Screenshot pixel, from the top' } }
export const CONTROL = {
  ref: { type: 'number', description: 'Instead of x and y: the number of a control in the latest computer_ui_tree. Exact at any size, and found again if it moved.' },
  name: { type: 'string', description: 'Instead of x and y: the exact name of a control in the window in front, or in a menu it has open (like "Save as").' }
}
export const SIZE = {
  w: { type: 'number', description: 'Width of the thing you click, in screenshot pixels (from computer_ui_tree). Optional: lets the click land naturally inside it and sets how carefully the pointer approaches.' },
  h: { type: 'number', description: 'Height of the thing you click. Optional.' }
}

export interface Target {
  /** physical pixels of the desktop */
  at: Pt
  w?: number
  h?: number
  /** how the answer and the approval name it */
  label: string
  control?: { node: UiNode; hwnd: number }
}

/** What a click on something acts on, as opposed to the text or picture inside it. */
const CLICKABLE = new Set(['Button', 'SplitButton', 'MenuItem', 'ListItem', 'TabItem', 'TreeItem', 'Hyperlink', 'CheckBox', 'RadioButton', 'Edit', 'ComboBox', 'DataItem'])

const title = (n: UiNode): string => `${n.type} "${n.name.slice(0, 80)}"`

function usable(n: UiNode, hwnd: number, label: string): Target {
  if (n.offscreen || n.w <= 0 || n.h <= 0) throw new UserError(`${label} is not visible now (scrolled away or closed). Scroll to it or list the controls again.`)
  if (!n.enabled) throw new UserError(`${label} is disabled right now, a click would do nothing.`)
  return { at: { x: Math.round(n.x + n.w / 2), y: Math.round(n.y + n.h / 2) }, w: n.w, h: n.h, label, control: { node: n, hwnd } }
}

async function byRef(svc: ComputerService, s: Session, ref: number): Promise<Target> {
  const r = await svc.input.element(s.sid, ref)
  if (r.element) return usable(r.element, r.hwnd ?? 0, `[${ref}] ${title(r.element)}`)
  if (r.timeout) throw new UserError('The program did not answer about that control in time. Click by coordinates.')
  if (!r.listed) throw new UserError('Call computer_ui_tree first: "ref" is the number of a control in its latest list.')
  if (ref >= r.listed) throw new UserError(`There is no control ${ref}: the latest list has 0 to ${r.listed - 1}.`)
  throw new UserError(`Control ${ref} is gone. List the controls again with computer_ui_tree.`)
}

async function byName(svc: ComputerService, s: Session, name: string): Promise<Target> {
  const st = await svc.input.state()
  svc.checkFront(s, st)
  const fg = st.foreground
  if (!fg) throw new UserError('No window is in front to look for that control in.')
  const blocked = blockedReason({ exe: fg.exe, title: fg.title, cls: fg.cls, path: fg.path }, st.secure)
  if (blocked) throw new UserError(blocked)
  let r = await svc.input.find(fg.hwnd, name)
  // Chromium and Electron programs build their list of controls only once somebody asks: the first question can come back empty
  for (const wait of [150, 400]) {
    if (r.nodes.length || r.timeout) break
    await svc.sleep(wait)
    svc.alive(s)
    r = await svc.input.find(fg.hwnd, name)
  }
  s.tree = true
  if (!r.nodes.length) throw new UserError(r.timeout ? `"${fg.title}" did not answer about its controls in time. Click by coordinates.` : `No visible control named "${name}" in "${fg.title}". Look at the names with computer_ui_tree, or click by coordinates.`)
  const active = r.nodes.filter((n) => CLICKABLE.has(n.type))
  const pick = active.length ? active : r.nodes
  // a program often lists one thing twice (a list item in a list item): the same place is the same thing
  const places = pick.filter((n, i) => !pick.slice(0, i).some((m) => Math.abs(m.x + m.w / 2 - n.x - n.w / 2) <= 3 && Math.abs(m.y + m.h / 2 - n.y - n.h / 2) <= 3))
  if (places.length > 1) throw new UserError(`${places.length} controls are named "${name}" (${places.slice(0, 6).map((n) => n.type).join(', ')}). Use the ref of the right one from computer_ui_tree.`)
  return usable(places[0], fg.hwnd, title(places[0]))
}

export async function target(svc: ComputerService, s: Session, a: Record<string, unknown>): Promise<Target> {
  const t = await find(svc, s, a)
  if (svc.skydive(s)) svc.overlay.avoid?.([t.at])
  return t
}

async function find(svc: ComputerService, s: Session, a: Record<string, unknown>): Promise<Target> {
  if (a.ref !== undefined && a.ref !== null) return byRef(svc, s, Math.round(num(a.ref, 'ref', { min: 0 })))
  if (typeof a.name === 'string' && a.name.trim()) return byName(svc, s, a.name.trim())
  if (a.x === undefined && a.y === undefined) throw new UserError('Say where: "x" and "y" (pixels of the latest screenshot), or "ref" (from computer_ui_tree), or "name".')
  const v = svc.needView(s)
  const size = (k: 'w' | 'h'): number | undefined => (Number.isFinite(num(a[k], k, { optional: true })) ? num(a[k], k) / v.scale : undefined)
  return { at: svc.physical(s, num(a.x, 'x'), num(a.y, 'y')), w: size('w'), h: size('h'), label: `(${a.x}, ${a.y})` }
}

/** A control must be what the pointer reaches, not something that lies over it. */
export function checkCovered(t: Target, under: WinInfo | null): void {
  if (!t.control || !under || under.hwnd === t.control.hwnd || under.pid === t.control.node.pid) return
  throw new UserError(`${t.label} is covered by "${under.title}" (${under.exe}) at that place. Bring its window to the front first.`)
}
