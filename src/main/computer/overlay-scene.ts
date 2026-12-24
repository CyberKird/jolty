// What the overlay draws for a plan of input events (plan.ts): the same way, presses and times the helper plays, in the pixels of the
// display the overlay lies on. Pure.
import type { Scene } from './overlay-page'
import { planEnd, type Ev } from './plan'

interface P {
  x: number
  y: number
}
/** no more points than an eye can tell apart: they become the steps of one animation */
const POINTS = 40

/** `local` turns physical pixels of the desktop into the overlay's own; `from` is where the pointer is, `aim` the middle and size of what it is for. */
export function sceneOf(events: Ev[], from: P, aim: (P & { w: number; h: number }) | undefined, local: (p: P) => P): Scene {
  const path: Scene['path'] = []
  const press: Scene['press'] = []
  let at = from
  let down: (P & { t: number }) | undefined
  let drag: Scene['drag']
  let wheel: Scene['wheel']
  const moves = events.filter((e) => e[0] === 'm').length
  const every = Math.max(1, Math.ceil(moves / POINTS))
  let i = 0
  for (const e of events) {
    if (e[0] === 'm') {
      at = { x: e[2], y: e[3] }
      if (i++ % every && i !== moves) continue
      const p = local(at)
      path.push([e[1], p.x, p.y])
    } else if (e[0] === 'b') {
      const p = local(at)
      if (e[3]) {
        down = { ...at, t: e[1] }
        press.push([e[1], p.x, p.y])
      } else if (down) {
        if (Math.hypot(at.x - down.x, at.y - down.y) > 8) {
          const a = local(down)
          drag = { t0: down.t, t1: e[1], x0: a.x, y0: a.y, x1: p.x, y1: p.y }
        }
        down = undefined
      }
    } else if (e[0] === 'w' && !wheel) {
      const p = local(at)
      const s = e[2] > 0 ? 1 : -1
      wheel = { t: e[1], x: p.x, y: p.y, dx: e[3] ? s : 0, dy: e[3] ? 0 : -s }
    }
  }
  if (!path.length && (press.length || wheel)) {
    const p = local(from)
    path.push([0, p.x, p.y])
  }
  let box: Scene['aim']
  if (aim && aim.w > 0 && aim.h > 0) {
    const a = local({ x: aim.x - aim.w / 2, y: aim.y - aim.h / 2 })
    const b = local({ x: aim.x + aim.w / 2, y: aim.y + aim.h / 2 })
    box = { x: a.x - 3, y: a.y - 3, w: b.x - a.x + 6, h: b.y - a.y + 6 }
  }
  return { path, press, drag, wheel, aim: box, end: planEnd(events) }
}
