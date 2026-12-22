import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** how far outside the visible part of the list rows are kept drawn: a wheel step or a fast flick never reaches an empty place */
const MARGIN = 900
/** one piece of the list: drawn or left out as a whole */
export const CHUNK = 20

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
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1]
        // a hidden list (the sidebar is closed) has no size: nothing to decide
        if (!e.rootBounds?.height) return
        if (e.isIntersecting) return setNear(true)
        // the row with the keyboard focus (or being renamed) stays
        if (el.contains(document.activeElement)) return
        if (el.childElementCount) height.current = el.offsetHeight || height.current
        setNear(false)
      },
      { root: el.closest('.session-list'), rootMargin: `${MARGIN}px 0px` }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={box} className="session-chunk" style={near ? undefined : { height: height.current }}>
      {near && children()}
    </div>
  )
}
