import { useEffect, useReducer, useRef } from 'react'

/** how long after the pointer's last move the hand may still be about to press */
const AIMING = 2500

/**
 * Whether the user is about to click in the sidebar: the pointer moved over it a moment ago, or a button is down on it. A list that
 * sorts itself again at that moment puts another row under the pointer, and the click opens the wrong conversation or, when the row
 * changes between press and release, nothing at all.
 */
export class Aim {
  private until = 0
  private down = false
  private timer?: ReturnType<typeof setTimeout>
  private listeners = new Set<() => void>()

  held(): boolean {
    return this.down || Date.now() < this.until
  }
  moved(): void {
    this.until = Date.now() + AIMING
    // one timer for a whole gesture: it looks again when it runs out, a move costs only the line above
    this.timer ??= setTimeout(() => this.look(), AIMING)
  }
  press(): void {
    this.down = true
  }
  /** the button came up: the click that belongs to it arrives right after */
  lift(): void {
    if (!this.down) return
    this.down = false
    this.moved()
  }
  /** clicked, typed or gone elsewhere: what changed meanwhile may show */
  release(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.until = 0
    this.down = false
    for (const l of [...this.listeners]) l()
  }
  onRelease(l: () => void): () => void {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }
  private look(): void {
    this.timer = undefined
    const left = this.until - Date.now()
    if (left > 0) this.timer = setTimeout(() => this.look(), left)
    // a button still down: its release starts a new wait
    else if (!this.down) this.release()
  }
}

const aim = new Aim()

if (typeof window !== 'undefined') {
  const inside = (e: Event): boolean => e.target instanceof Element && e.target.closest('.sidebar') !== null
  const o = { capture: true, passive: true }
  window.addEventListener('pointermove', (e) => {
    // a finger has no hover: only its press counts
    if (e.pointerType === 'touch') return
    if (inside(e)) aim.moved()
    else if (aim.held() && !e.buttons) aim.release()
  }, o)
  window.addEventListener('pointerdown', (e) => inside(e) && aim.press(), o)
  window.addEventListener('pointerup', () => aim.lift(), o)
  window.addEventListener('pointercancel', () => aim.release(), o)
  window.addEventListener('keydown', () => aim.held() && aim.release(), o)
  window.addEventListener('blur', () => aim.held() && aim.release())
  // after the page's own handlers: the click has found its row, and what it asks for shows at once
  window.addEventListener('click', () => aim.held() && aim.release())
}

/**
 * `next`, or while the user aims at the sidebar what was shown before. `drop` takes out of the old value what must not stay (something
 * the user just removed); it returns the same value when there is nothing to take out.
 */
export function useSteady<T>(next: T, drop: (shown: T, next: T) => T): T {
  const [, again] = useReducer((n: number) => n + 1, 0)
  const shown = useRef(next)
  const seen = useRef(next)
  const late = useRef(false)
  if (!aim.held()) {
    shown.current = next
    late.current = false
  } else if (seen.current !== next) {
    shown.current = drop(shown.current, next)
    late.current = true
  }
  seen.current = next
  useEffect(() => aim.onRelease(() => late.current && again()), [])
  return shown.current
}
