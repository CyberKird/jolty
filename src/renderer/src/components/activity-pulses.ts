// The light on the activity board's fibres, painted on one small canvas. Two things move, and only while they mean something:
//  - a packet: every time a place is used (its count goes up) one short bright pulse runs from the core to that tile (from the tile to the
//    core for "you": the message travels to the model); the tile's count ticks when it lands (ActivityGraph delays the tick by travelMs);
//  - a train: while the model works somewhere, pulses run steadily along that route.
// Their speed follows the throughput (how many calls in the last seconds). Nothing is drawn when nothing moves: idle costs nothing, the
// loop is capped at 30 frames a second, stops when the window is hidden or the board is off screen, and is off with low-power mode or
// reduced motion (the lit route and the tiles still show the same state).
import { useEffect, useRef, type RefObject } from 'react'
import { NODES, ROUTES, W, sample, type Node, type P } from './activity-geometry'

const FRAME_MS = 1000 / 30
const BASE_SPEED = 120 // board units a second
const TRAIN_GAP = 52
const TAIL = 26

interface Route {
  pts: P[]
  len: number
}
interface Packet {
  node: Node
  at: number
  back: boolean
}

let routes: Record<Node, Route> | null = null
const routeOf = (n: Node): Route => {
  if (!routes) routes = Object.fromEntries(NODES.map((d) => [d.id, sample(ROUTES[d.id])])) as Record<Node, Route>
  return routes[n]
}

const still = (): boolean => {
  const c = document.documentElement.classList
  return c.contains('low-power') || c.contains('reduce-motion')
}

/** How long a packet takes to reach `node` at `speed` (a multiple of the base speed), in ms. */
export const travelMs = (node: Node, speed: number): number => (routeOf(node).len / (BASE_SPEED * speed)) * 1000

function at(r: Route, s: number): P {
  const i = Math.max(0, Math.min(r.pts.length - 1, Math.round((s / r.len) * (r.pts.length - 1))))
  return r.pts[i]
}

/** The core's light breathes and the working orbs glow: a sine of 2.4 s in 30 steps a second, on the compositor (no page work at all). */
function breathe(els: HTMLElement[], g: number): Animation[] {
  return els.map((el, i) => {
    const frames: Keyframe[] = i === 0 ? [{ opacity: 0.55, transform: `scale(${g * 0.9})` }, { opacity: 1, transform: `scale(${g * 1.06})` }] : [{ opacity: 0.35 }, { opacity: 1 }]
    const a = el.animate(frames.map((k) => ({ ...k, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' })), { duration: 1200, direction: 'alternate', iterations: Infinity, easing: 'steps(36, end)' })
    // one clock for all of them, so they breathe together and carry on where they were when the work moves to another place
    a.startTime = 0
    return a
  })
}

export function usePulses(o: { target: Node | null; /** the places at work now, as one string */ on: string; counts: Record<Node, number>; speed: number }): {
  box: RefObject<HTMLDivElement | null>
  cv: RefObject<HTMLCanvasElement | null>
} {
  const box = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const st = useRef({ raf: 0, timer: 0, last: 0, k: 1, packets: [] as Packet[], target: o.target, speed: o.speed, t0: performance.now(), seen: false, ink: '', head: '', glow: [] as Animation[], g: 1 })
  st.current.target = o.target
  st.current.speed = o.speed

  const paint = (now: number): boolean => {
    const s = st.current
    const c = cv.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return false
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.setTransform(s.k, 0, 0, s.k, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const v = BASE_SPEED * s.speed
    s.packets = s.packets.filter((p) => (now - p.at) / 1000 * v < routeOf(p.node).len + TAIL)
    const pulse = (r: Route, d: number, back: boolean, alpha: number): void => {
      // a streak of light along the fibre: a bright short head and a tail that thins and fades behind it, no dot and no halo
      const dir = back ? -1 : 1
      const head = back ? r.len - d : d
      const steps = 8
      for (let i = 0; i < steps; i++) {
        const a0 = head - (dir * (TAIL * (i + 1))) / steps
        const a1 = head - (dir * (TAIL * i)) / steps
        if ((a0 < 0 && a1 < 0) || (a0 > r.len && a1 > r.len)) continue
        const p0 = at(r, Math.max(0, Math.min(r.len, a0)))
        const p1 = at(r, Math.max(0, Math.min(r.len, a1)))
        const f = 1 - i / steps
        ctx.globalAlpha = alpha * f * f
        ctx.lineWidth = 0.8 + 0.9 * f
        ctx.strokeStyle = i === 0 ? s.head : s.ink
        ctx.beginPath()
        ctx.moveTo(p0.x, p0.y)
        ctx.lineTo(p1.x, p1.y)
        ctx.stroke()
      }
    }
    for (const p of s.packets) pulse(routeOf(p.node), ((now - p.at) / 1000) * v, p.back, 1)
    if (s.target) {
      const r = routeOf(s.target)
      const back = s.target === 'you'
      const off = (((now - s.t0) / 1000) * v * 0.55) % TRAIN_GAP
      for (let d = off; d < r.len + TAIL; d += TRAIN_GAP) {
        // softer than a packet, fading in off the core and out into the tile
        const edge = Math.min(1, d / 24, (r.len + TAIL - d) / 30)
        pulse(r, d, back, 0.55 * Math.max(0, edge))
      }
    }
    ctx.globalAlpha = 1
    return s.packets.length > 0 || !!s.target
  }
  const rest = (): void => {
    for (const a of st.current.glow) a.cancel()
    st.current.glow = []
  }

  const run = (): void => {
    const s = st.current
    cancelAnimationFrame(s.raf)
    clearTimeout(s.timer)
    s.raf = 0
    s.timer = 0
    rest()
    const c = cv.current
    if (!c || !s.seen || document.hidden) return
    if (still()) {
      s.packets = []
      c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
      return
    }
    // nothing moves: the canvas is cleared, and the page is not asked for its styles (that made it lay out twice on every chat switch)
    if (!s.target && !s.packets.length) {
      c.getContext('2d')?.clearRect(0, 0, c.width, c.height)
      return
    }
    // the theme's light, read once per run (a theme change restarts it through the class change on <html>)
    const cs = getComputedStyle(c)
    s.ink = cs.getPropertyValue('--ag-pulse').trim() || '#ffffff'
    s.head = cs.getPropertyValue('--ag-pulse-head').trim() || '#ffffff'
    s.g = Number(cs.getPropertyValue('--ag-g')) || 1
    // the layers that breathe: the core's halo first, then the glow inside the working orbs
    const box0 = box.current
    if (box0 && s.target) s.glow = breathe([box0.querySelector<HTMLElement>('.ag-core-halo'), ...box0.querySelectorAll<HTMLElement>('.ag-node.on .ag-orb-glow, .ag-core > .ag-orb-glow')].filter((e): e is HTMLElement => !!e), s.g)
    // a frame is asked for only when it is due: asking on every frame of the screen makes the browser prepare the whole page each
    // time (144 times a second on a fast monitor) even when nothing is painted
    const tick = (now: number): void => {
      s.raf = 0
      if (still()) return run()
      // the frame that comes is a little late: the next one is planned from when this one was due, so the rate stays 30
      const due = s.last + FRAME_MS
      s.last = now - due > FRAME_MS ? now : due
      if (!paint(now)) return rest()
      s.timer = window.setTimeout(() => {
        s.timer = 0
        s.raf = requestAnimationFrame(tick)
      }, Math.max(0, s.last + FRAME_MS - performance.now() - 4))
    }
    s.raf = requestAnimationFrame(tick)
  }

  const busy = (): boolean => !!(st.current.raf || st.current.timer)

  // new calls: one packet each to the place that was used
  const prev = useRef<Record<Node, number> | null>(null)
  useEffect(() => {
    const before = prev.current
    prev.current = { ...o.counts }
    if (!before) return
    const now = performance.now()
    let added = false
    for (const n of NODES) {
      const more = Math.min(3, o.counts[n.id] - (before[n.id] ?? 0))
      // several at once leave one after the other
      for (let i = 0; i < more; i++) {
        st.current.packets.push({ node: n.id, at: now + i * 120, back: n.id === 'you' })
        added = true
      }
    }
    if (added && !busy()) run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.counts])

  useEffect(() => {
    // always from the start: the orbs that glow are looked up there. A loop kept from the last place went on pulsing the orb that was
    // done, whose fade then began again on every step and held the whole window at the screen's full rate
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.target, o.on])

  // size, visibility on screen, window hidden, low-power or theme switched
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const s = st.current
      s.k = (r.width * dpr) / W
      const c = cv.current
      if (c) {
        c.width = Math.max(1, Math.round(r.width * dpr))
        c.height = Math.max(1, Math.round(r.height * dpr))
      }
      run()
    })
    ro.observe(el)
    const io = new IntersectionObserver(([e]) => {
      st.current.seen = e.isIntersecting
      run()
    })
    io.observe(el)
    const vis = (): void => run()
    document.addEventListener('visibilitychange', vis)
    const mo = new MutationObserver(() => run())
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => {
      ro.disconnect()
      io.disconnect()
      mo.disconnect()
      document.removeEventListener('visibilitychange', vis)
      cancelAnimationFrame(st.current.raf)
      clearTimeout(st.current.timer)
      st.current.raf = 0
      st.current.timer = 0
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { box, cv }
}
