import { flushSync } from 'react-dom'
import { useStore } from '../store'
import { useScreenUi } from './screen-bus'
import { onFrames } from './motion'

// The finger moves the drawer: a swipe from the left edge (or a rightward swipe on the chat) pulls the sidebar out under it, a swipe
// to the left pushes it back. The drawer follows the finger one to one and, on release, goes where the finger was heading
// (position and speed decide), so it feels like part of the phone and not like a button with an animation.

/** a thumb does not hit the very edge: this wide a strip counts as the edge, where the swipe is certain */
const EDGE = 48
const MIN_MOVE = 10

interface Drag {
  mode: 'open' | 'close'
  x0: number
  y0: number
  width: number
  p: number
  /** the speed of the last moments, px per ms, positive to the right */
  v: number
  lastX: number
  lastT: number
}

/** Whether something under the finger scrolls sideways itself (a code block, a table): the swipe is then its own. */
function scrollsSideways(el: Element | null): boolean {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || (n instanceof HTMLElement && n.isContentEditable)) return true
    if (n instanceof HTMLElement && n.scrollWidth > n.clientWidth + 2) {
      const ox = getComputedStyle(n).overflowX
      if (ox === 'auto' || ox === 'scroll') return true
    }
  }
  return false
}

/** Text is being selected (or was a moment ago): the handles of the selection, and the finger that places them, belong to the text, not to the drawer. */
let selectedAt = 0
const selecting = (): boolean => {
  const s = window.getSelection()
  return Boolean(s && !s.isCollapsed && s.toString().length > 0) || Date.now() - selectedAt < 1500
}

export function setupGestures(): void {
  document.addEventListener('selectionchange', () => {
    const s = window.getSelection()
    if (s && !s.isCollapsed) selectedAt = Date.now()
  })
  const narrow = window.matchMedia('(max-width: 760px), (max-height: 520px) and (orientation: landscape)')
  const root = document.documentElement
  let drag: Drag | null = null
  let pending: { mode: 'open' | 'close'; x0: number; y0: number } | null = null
  /** a finger resting on one spot is about to select text, not to swipe */
  let hold: ReturnType<typeof setTimeout> | undefined

  const parts = (): { app: HTMLElement; side: HTMLElement } | null => {
    const app = document.querySelector<HTMLElement>('.app')
    const side = document.querySelector<HTMLElement>('.sidebar')
    return app && side ? { app, side } : null
  }

  const paint = (d: Drag, el: { app: HTMLElement; side: HTMLElement }): void => {
    el.side.style.transform = `translateX(${(d.p - 1) * (d.width + 10)}px)`
    el.app.style.setProperty('--scrim', String(d.p))
  }

  /** Lets go of a drag that started and puts the drawer back where it was. */
  const abort = (): void => {
    pending = null
    const d = drag
    drag = null
    clearTimeout(hold)
    if (!d) return
    const el = parts()
    root.classList.remove('drawer-drag')
    if (el) {
      el.side.style.removeProperty('transform')
      el.app.style.removeProperty('--scrim')
    }
  }

  const onStart = (e: TouchEvent): void => {
    pending = null
    clearTimeout(hold)
    if (!narrow.matches || e.touches.length !== 1 || useScreenUi.getState().open || selecting()) return
    const t = e.touches[0]
    const target = e.target instanceof Element ? e.target : null
    // the screen of the PC and its sheets keep their own touches
    if (target?.closest('.pcscreen, .sheet, .sheet-scrim, .picker-pop, .ctx, .lightbox')) return
    const open = useStore.getState().sidebarOpen
    if (open) pending = { mode: 'close', x0: t.clientX, y0: t.clientY }
    // from the left strip the swipe is certain; anywhere else it has to be clearly sideways (decided in onMove). A selection, a finger that rests, a code
    // block or a field keep their own touches, so the handles of a selection are never taken for the drawer
    else if (t.clientX <= EDGE || !scrollsSideways(target)) pending = { mode: 'open', x0: t.clientX, y0: t.clientY }
    if (pending) hold = setTimeout(() => (pending = null), 350)
  }

  const begin = (mode: 'open' | 'close', x: number, y: number): void => {
    const el = parts()
    if (!el) return
    const width = el.side.offsetWidth || 320
    drag = { mode, x0: x, y0: y, width, p: mode === 'open' ? 0 : 1, v: 0, lastX: x, lastT: performance.now() }
    root.classList.add('drawer-drag')
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }

  const onMove = (e: TouchEvent): void => {
    const t = e.touches[0]
    if (!t) return
    // text got selected under the finger: whatever this swipe was, it is not the drawer's now
    if (selecting() && (pending || drag)) return abort()
    if (!drag && pending) {
      const dx = t.clientX - pending.x0
      const dy = t.clientY - pending.y0
      const fromEdge = pending.mode === 'open' && pending.x0 <= EDGE
      // a thumb from the edge drifts a little up or down: it gets more room before it is taken for a scroll
      if (Math.abs(dy) > (fromEdge ? 40 : 22) && Math.abs(dy) > Math.abs(dx) * (fromEdge ? 1.6 : 1)) {
        pending = null
        return
      }
      const ok = pending.mode === 'open' ? dx > MIN_MOVE && (fromEdge || (dx > 16 && dx > Math.abs(dy) * 2)) : dx < -MIN_MOVE && -dx > Math.abs(dy) * 1.4
      if (!ok) return
      begin(pending.mode, t.clientX, t.clientY)
      pending = null
    }
    const d = drag
    if (!d) return
    const el = parts()
    if (!el) return
    if (e.cancelable) e.preventDefault()
    const dx = t.clientX - d.x0
    d.p = Math.min(1, Math.max(0, (d.mode === 'open' ? dx : d.width + dx) / d.width))
    const now = performance.now()
    const dt = now - d.lastT
    if (dt > 0) d.v = d.v * 0.6 + ((t.clientX - d.lastX) / dt) * 0.4
    d.lastX = t.clientX
    d.lastT = now
    paint(d, el)
  }

  const onEnd = (): void => {
    clearTimeout(hold)
    pending = null
    const d = drag
    drag = null
    if (!d) return
    const el = parts()
    // speed beats position: a quick flick opens or closes even when it did not get halfway
    const open = Math.abs(d.v) > 0.4 ? d.v > 0 : d.p > 0.5
    const changed = open !== (d.mode === 'close')
    // the drawer leaves the finger at the finger's speed: the curve starts about 4.5 times steeper than its average, so the time that
    // matches the speed is 4.5 x distance / speed, kept between a quick snap and the normal length and rounded to whole frames
    const left = (open ? 1 - d.p : d.p) * d.width
    const ms = onFrames(Math.min(400, Math.max(160, (4.5 * left) / Math.max(Math.abs(d.v), 0.6))))
    if (el) el.app.style.setProperty('--drawer-t', `${Math.round(ms)}ms`)
    flushSync(() => useStore.setState({ sidebarOpen: open }))
    root.classList.remove('drawer-drag')
    if (el) {
      el.side.style.removeProperty('transform')
      el.app.style.removeProperty('--scrim')
      const app = el.app
      setTimeout(() => app.style.removeProperty('--drawer-t'), ms + 50)
    }
    if (changed) navigator.vibrate?.(8)
  }

  document.addEventListener('touchstart', onStart, { passive: true })
  document.addEventListener('touchmove', onMove, { passive: false })
  document.addEventListener('touchend', onEnd)
  document.addEventListener('touchcancel', onEnd)
}
