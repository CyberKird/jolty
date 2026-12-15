import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { clockNow, lockPhase, setAnchor } from './phase'
import './orbit-dots.css'

// One listener for the whole app: a hidden window holds every loader still (Chromium draws no frames then either; this also stops
// the animations from being sampled when the window comes back).
if (typeof document !== 'undefined') {
  const mark = (): void => void document.documentElement.classList.toggle('doc-hidden', document.hidden)
  document.addEventListener('visibilitychange', mark)
  mark()
}

export interface Effort {
  position: number
  tier: number
}

/** How a turn ended: its answer is done, the user stopped it, or it failed. Each has its own mark. */
export type EndKind = 'done' | 'stopped' | 'error'

/** Nothing moves: Reduce motion (Settings), low power, or the system setting. */
export function calmMotion(): boolean {
  const html = document.documentElement
  return html.classList.contains('reduce-motion') || html.classList.contains('low-power') || matchMedia('(prefers-reduced-motion: reduce)').matches
}

// ------------------------------------------------------------------------------------------------ the hand-over at the end of a turn
// The working mark and the footer of the turn are two elements in two places. When the turn ends, the footer's mark starts where the
// working mark was, in the pose it had (each dot where it was in its loop, the colour it had), and moves and changes from there: to
// the reader it is one mark that turns into the end mark. Either side may come first in the same commit (or the footer a moment
// later, when a stop is stamped by the main process), so both wait for the other a little while.

interface Pose {
  transform: string
  translate: string
  opacity: string
  background: string
}
/** Where a mark is and how each of its parts looks right now. */
export interface MarkState {
  rect: DOMRect
  parts: Record<string, Pose>
  effort?: Effort
  kind: EndKind
}
interface Offer {
  at: number
  read: () => MarkState | null
  release?: () => void
}
let offer: Offer | null = null
let waiting: { at: number; take: (s: MarkState) => void } | null = null
const FRESH_MS = 1800

const PARTS = ['d1', 'd2', 'd3', 'b1', 'b2']
/** The pose of every part of a mark (computed styles, so a running animation is read where it is now). */
export function readMark(el: Element | null | undefined, kind: EndKind, effort?: Effort): MarkState | null {
  if (!el || !el.isConnected) return null
  const parts: Record<string, Pose> = {}
  for (const p of PARTS) {
    const part = el.querySelector(`:scope > .${p}`)
    if (!part) continue
    const cs = getComputedStyle(part)
    parts[p] = { transform: cs.transform, translate: cs.translate, opacity: cs.opacity, background: cs.backgroundColor }
  }
  return { rect: el.getBoundingClientRect(), parts, effort, kind }
}

/** The working mark of a turn that just ended offers itself to the footer that will show the end. True when a footer took it now. */
export function offerEnd(read: () => MarkState | null, release?: () => void): boolean {
  const w = waiting
  waiting = null
  if (w && Date.now() - w.at < FRESH_MS) {
    const s = read()
    if (s) {
      w.take(s)
      release?.()
      return true
    }
  }
  offer = { at: Date.now(), read, release }
  return false
}
/** A footer born now takes the working mark of the turn that just ended, if there is one (else it waits a moment for it). */
export function claimEnd(take: (s: MarkState) => void): () => void {
  const o = offer
  offer = null
  if (o && Date.now() - o.at < FRESH_MS) {
    const s = o.read()
    o.release?.()
    if (s) {
      take(s)
      return () => undefined
    }
  }
  const mine = { at: Date.now(), take }
  waiting = mine
  return () => {
    if (waiting === mine) waiting = null
  }
}
/** The working mark leaves without anyone to take it (the chat was closed): drop its offer. */
export function withdrawEnd(): void {
  offer = null
}

// the user pressed Stop in this chat a moment ago: the turn that ends now was stopped, not finished
const stops = new Map<string, number>()
export function markStopped(sessionId: string): void {
  stops.set(sessionId, Date.now())
}
export function endKindNow(sessionId: string, status: string | undefined): EndKind {
  if (status === 'error') return 'error'
  const at = stops.get(sessionId)
  return at !== undefined && Date.now() - at < 5000 ? 'stopped' : 'done'
}

function grown(p: Pose | undefined): Pose | undefined {
  const m = p?.transform.match(/^matrix\(([^,]+),\s*([^,]+)/)
  if (!p || !m) return undefined
  return Math.hypot(Number(m[1]), Number(m[2])) > 0.35 ? p : undefined
}

// the pace each loop last ran at (by its clock name)
const paces = new Map<string, Effort>()

/**
 * Plays the turn from `from` (another element's pose, or this one's own a moment ago) into the end mark `el` now shows.
 * When the mark comes from another place (the working line under the chat, the footer up in the scrolling list), a copy of the end
 * mark flies over the page from there to the footer (the list clips what lies outside it, so the footer's own mark could not leave it)
 * and hands over to the footer's mark when it lands: the same pixels in the same place, so the hand-over does not show.
 */
function morph(el: HTMLElement, from: MarkState): void {
  if (calmMotion()) return
  const effort = from.effort?.position ?? 0.5
  const d = 720 - effort * 220
  const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
  const here = el.getBoundingClientRect()
  const dx = from.rect.left - here.left
  const dy = from.rect.top - here.top
  // a far one (or one off screen) just turns in place
  const fly = (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) && Math.hypot(dx, dy) < 600
  const mark = fly ? (el.cloneNode(true) as HTMLElement) : el
  const runs: Animation[] = []
  if (fly) {
    mark.classList.add('orbit-fly')
    Object.assign(mark.style, { position: 'fixed', left: `${here.left}px`, top: `${here.top}px`, margin: '0', zIndex: '2147483000', pointerEvents: 'none' })
    document.body.appendChild(mark)
    el.style.opacity = '0'
    const move = mark.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: d, easing: ease })
    runs.push(move)
    // the chat may still scroll the new footer into place (sticking to the bottom): the copy lands where the footer is now, its start
    // stays where the working mark was, checked once a frame until it lands
    let at = { x: here.left, y: here.top }
    const follow = (): void => {
      if (move.playState === 'finished' || move.playState === 'idle' || !mark.isConnected) return
      if (el.isConnected) {
        const r = el.getBoundingClientRect()
        if (Math.abs(r.left - at.x) > 0.5 || Math.abs(r.top - at.y) > 0.5) {
          at = { x: r.left, y: r.top }
          mark.style.left = `${r.left}px`
          mark.style.top = `${r.top}px`
          ;(move.effect as KeyframeEffect).setKeyframes([{ translate: `${from.rect.left - r.left}px ${from.rect.top - r.top}px` }, { translate: '0px 0px' }])
        }
      }
      requestAnimationFrame(follow)
    }
    requestAnimationFrame(follow)
  }
  for (const p of ['d1', 'd2', 'd3']) {
    const part = mark.querySelector<HTMLElement>(`:scope > .${p}`)
    const was = from.parts[p]
    if (!part || !was) continue
    const cs = getComputedStyle(part)
    runs.push(
      part.animate(
        [
          { transform: was.transform === 'none' ? 'rotate(0deg) scale(1)' : was.transform, translate: was.translate === 'none' ? '0px 0px' : was.translate, opacity: was.opacity, backgroundColor: was.background },
          { transform: cs.transform, translate: cs.translate === 'none' ? '0px 0px' : cs.translate, opacity: cs.opacity, backgroundColor: cs.backgroundColor }
        ],
        { duration: d, easing: ease }
      )
    )
  }
  // the strokes grow between the dots once these are nearly there (or carry on from where another mark had them)
  for (const [k, p] of ['b1', 'b2'].entries()) {
    const part = mark.querySelector<HTMLElement>(`:scope > .${p}`)
    if (!part) continue
    const cs = getComputedStyle(part)
    if (cs.display === 'none') continue
    // a stroke that had barely begun to grow over there starts from nothing here (a near-zero scale has no angle to turn from)
    const was = grown(from.parts[p])
    const grow = cs.getPropertyValue('--grow').trim() || 'scaleX(0)'
    const start = was && was.transform !== 'none' ? was.transform : `${cs.transform === 'none' ? '' : cs.transform} ${grow}`
    runs.push(
      part.animate(
        [
          { transform: start, opacity: was ? was.opacity : '1', backgroundColor: was ? was.background : cs.backgroundColor },
          { transform: cs.transform === 'none' ? 'none' : cs.transform, opacity: cs.opacity, backgroundColor: cs.backgroundColor }
        ],
        { duration: d * 0.55, delay: was ? 0 : d * (0.38 + k * 0.14), easing: 'cubic-bezier(0.3, 0, 0.2, 1)', fill: 'backwards' }
      )
    )
  }
  if (fly)
    void Promise.allSettled(runs.map((a) => a.finished)).then(() => {
      mark.remove()
      el.style.opacity = ''
    })
}

/**
 * The one status mark of a turn. While it runs: three dots in the theme accent that juggle round each other (two hop over to the
 * next place, the third swings under them back to the start, so after each loop the row looks the same). When it ends: the same three
 * dots turn into the end mark: a check (done, in the theme's good colour), a square (stopped by the user, muted), or an exclamation
 * mark (failed, in the critical colour). Motion is transform and opacity (the colour of a 3 px dot changes once, at the end).
 *
 * Seamless by design:
 * - the loop reads the shared clock (phase.ts, `clock` names it), so a mark drawn again (the chat opened again, the line handing over
 *   to the task strip) carries on where it would be instead of starting over;
 * - a new effort is taken at the end of a loop, where every dot is back in its place, so the pace changes without a jump;
 * - `end` set on a moving mark plays the morph from the pose it has now; `from` plays it from another mark (the working line handing
 *   over to the footer of the turn).
 *
 * `effort` is where the chat's effort sits on its model's levels (0 to 1, shared/effort-level.ts): a light level juggles slowly with
 * small faint dots, a heavy one fast, with a wider swing, a short trail and more glow.
 */
export function OrbitDots({ effort, clock = 'work', end, from }: { effort?: Effort; clock?: string; end?: EndKind; from?: MarkState }) {
  const ref = useRef<HTMLSpanElement>(null)
  // the effort the loop runs at: a new one waits for the end of the current loop. A mark drawn again starts at the pace it had (the
  // chat's models load a moment later, and a default pace meanwhile would put the loop out of phase)
  const [applied, setApplied] = useState(() => paces.get(clock) ?? effort)
  if (applied && !end) paces.set(clock, applied)
  const want = effort && (!applied || applied.position !== effort.position || applied.tier !== effort.tier) ? effort : undefined
  useLayoutEffect(() => {
    const el = ref.current
    if (!want || end) return
    if (!el || calmMotion() || !el.querySelector(':scope > .d3')?.getAnimations().length) return setApplied(want)
    const dot = el.querySelector(':scope > .d3')!
    const at = (): void => {
      const a = dot.getAnimations()[0]
      const len = Number(a?.effect?.getComputedTiming().duration) || 0
      // the loop began at the boundary just passed: the new pace starts from there
      if (a && len) setAnchor(clock, clockNow() - (Number(a.currentTime) % len))
      setApplied(want)
    }
    dot.addEventListener('animationiteration', at, { once: true })
    // a hidden window holds the loop: nothing to see, take it at once
    const late = setTimeout(at, 4000)
    return () => {
      dot.removeEventListener('animationiteration', at)
      clearTimeout(late)
    }
  }, [want, end, clock])
  // the loop on the shared clock (mount, and a new pace taken at a boundary)
  useLayoutEffect(() => {
    if (!end) lockPhase(ref.current, clock)
  }, [end, clock, applied])

  // a mark that ends here: the pose it has now, read before React draws the end (the commit removes the loop)
  const ending = useRef<{ end?: EndKind; pose?: MarkState | null }>({ end })
  if (end && !ending.current.end && !from) ending.current = { end, pose: readMark(ref.current, end, applied) }
  else if (!end) ending.current = { end }
  else ending.current.end = end
  useLayoutEffect(() => {
    const el = ref.current
    const start = from ?? ending.current.pose
    if (!el || !end || !start) return
    ending.current.pose = null
    morph(el, start)
  }, [end, from])

  const e = applied ?? effort
  const style = e ? ({ '--effort': e.position.toFixed(3) } as CSSProperties) : undefined
  const trail = !end && (e?.tier ?? 0) >= 3
  return (
    <span ref={ref} className={`orbit-dots ${end ? `end end-${end}` : 'moving'}`} data-tier={e?.tier} style={style} aria-hidden="true">
      {trail && (
        <>
          <i className="g g1" />
          <i className="g g2" />
          <i className="g g3" />
        </>
      )}
      <i className="d d1" />
      <i className="d d2" />
      <i className="d d3" />
      {end && (
        <>
          <b className="b1" />
          <b className="b2" />
        </>
      )}
    </span>
  )
}
