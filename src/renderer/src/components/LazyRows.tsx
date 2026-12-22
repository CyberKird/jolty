import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** how far outside the visible part of the list rows are kept drawn: a wheel step or a fast flick never reaches an empty place */
const MARGIN = 900
/** one piece of the list: drawn or left out as a whole */
export const CHUNK = 20

// one observer per list: each one on its own is work on every frame
const watchers = new WeakMap<Element, { io: IntersectionObserver; on: Map<Element, (e: IntersectionObserverEntry) => void> }>()
function watch(el: Element, root: Element, on: (e: IntersectionObserverEntry) => void): () => void {
  let w = watchers.get(root)
  if (!w) {
    const map = new Map<Element, (e: IntersectionObserverEntry) => void>()
    w = { on: map, io: new IntersectionObserver((entries) => entries.forEach((e) => map.get(e.target)?.(e)), { root, rootMargin: `${MARGIN}px 0px` }) }
    watchers.set(root, w)
  }
  const { io, on: map } = w
  map.set(el, on)
  io.observe(el)
  return () => {
    map.delete(el)
    io.unobserve(el)
  }
}

/**
 * A piece of a long list that is in the page only while it is near the visible part; elsewhere an empty box of the same height stands
 * for it. Hundreds of conversation rows that nobody sees still cost on every frame (the browser walks them) and on every store update
 * (each row's selectors run): with 750 rows the list was half the price of each frame.
 *
 * `guess`: its height before it was ever drawn; `first`: drawn from the start (the pieces at the top of the list).
 */
export function LazyRows({ guess, first, children }: { guess: number; first: boolean; children: () => ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(first)
  const height = useRef(guess)
  useLayoutEffect(() => {
    const el = box.current
    const list = el?.closest('.session-list')
    if (!el || !list) return
    return watch(el, list, (e) => {
      // a hidden list (the sidebar is closed) has no size: nothing to decide
      if (!e.rootBounds?.height) return
      if (e.isIntersecting) return setNear(true)
      // the row with the keyboard focus (or being renamed) stays
      if (el.contains(document.activeElement)) return
      if (el.childElementCount) height.current = el.offsetHeight || height.current
      setNear(false)
    })
  }, [])
  return (
    <div ref={box} className="session-chunk" style={near ? undefined : { height: height.current }}>
      {near && children()}
    </div>
  )
}
