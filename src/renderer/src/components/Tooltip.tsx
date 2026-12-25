// Every hover explanation of the page, drawn in the theme that is on. Nobody has to ask for it: whatever has a `title` gets it here
// instead of the system's grey box, and an element can show more than a line of text (useTip).
//  - the `title` stays on the element at rest, so names for screen readers and everything that looks for one keep working. It is lent out
//    only while the pointer is on it, with those of the elements around it (the system would show the next one up);
//  - never on touch, never in the way: it takes no clicks, a press or a scroll puts it away until the pointer comes back;
//  - keyboard focus shows it too.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import './tooltip.css'

const WAIT = 450
/** going from one button to the next while a tip was just up: no waiting again */
const WARM = 60
const WARM_FOR = 400

type Rich = () => ReactNode
const rich = new WeakMap<Element, Rich>()

/** Gives an element a tip of its own making (a card) instead of a line of text; undefined takes it away. */
export function useTip(ref: RefObject<HTMLElement | null>, content: Rich | undefined): void {
  const last = useRef(content)
  last.current = content
  const on = Boolean(content)
  useEffect(() => {
    const el = ref.current
    if (!el || !on) return
    rich.set(el, () => last.current?.())
    return () => void rich.delete(el)
  }, [ref, on])
}

// ------------------------------------------------------------------ titles lent out while the pointer is on them
const lent = new Map<Element, { title: string; named?: string }>()

function lend(el: Element): void {
  const title = el.getAttribute('title')
  if (!title) return
  const had = lent.get(el)
  if (had?.named) el.removeAttribute(had.named)
  // the element keeps its name, or its description, while the title is away
  const nameless = !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.hasAttribute('alt') && !el.textContent?.trim()
  const named = nameless ? 'aria-label' : el.hasAttribute('aria-description') ? undefined : 'aria-description'
  if (named) el.setAttribute(named, title)
  el.removeAttribute('title')
  lent.set(el, { title, named })
}

function giveBack(el: Element): void {
  const had = lent.get(el)
  if (!had) return
  lent.delete(el)
  if (had.named) el.removeAttribute(had.named)
  // a title given meanwhile is the newer one
  if (!el.hasAttribute('title')) el.setAttribute('title', had.title)
}

const textOf = (el: Element): string => el.getAttribute('title') || lent.get(el)?.title || ''
const hasTip = (el: Element): boolean => rich.has(el) || Boolean(textOf(el).trim())

/** The nearest element with something to say, and every element with a title from there up. */
function owners(from: Element | null): { tip?: Element; titled: Set<Element> } {
  const titled = new Set<Element>()
  let tip: Element | undefined
  for (let el = from; el; el = el.parentElement) {
    if (textOf(el)) titled.add(el)
    if (!tip && hasTip(el)) tip = el
  }
  return { tip, titled }
}

interface Shown {
  el: Element
  body: ReactNode
  card: boolean
}
interface Place {
  x: number
  y: number
  from: string
}

/** Beside a row of a menu, under everything else; on the other side where there is no room, and always inside the window. */
function place(el: Element, box: { width: number; height: number }): Place {
  const r = el.getBoundingClientRect()
  const gap = 8
  const clamp = (v: number, size: number, room: number): number => Math.max(gap, Math.min(v, room - size - gap))
  if (el.closest('[role="menu"], [role="listbox"]')) {
    const right = r.right + gap + box.width <= innerWidth - gap
    const left = r.left - gap - box.width >= gap
    if (right || left) return { x: right ? r.right + gap : r.left - gap - box.width, y: clamp(r.top, box.height, innerHeight), from: right ? 'left' : 'right' }
  }
  const below = r.bottom + gap + box.height <= innerHeight - gap || r.top - gap - box.height < gap
  return { x: clamp(r.left + r.width / 2 - box.width / 2, box.width, innerWidth), y: below ? Math.min(r.bottom + gap, innerHeight - box.height - gap) : r.top - gap - box.height, from: below ? 'top' : 'bottom' }
}

export function TooltipHost() {
  const [shown, setShown] = useState<Shown>()
  const [pos, setPos] = useState<Place>()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let on: Element | undefined
    let timer = 0
    let hiddenAt = 0
    let up = false
    /** pressed or scrolled on: quiet until the pointer has left it */
    let quiet: Element | undefined
    const hide = (): void => {
      window.clearTimeout(timer)
      if (up) hiddenAt = Date.now()
      up = false
      setShown(undefined)
    }
    const show = (): void => {
      if (!on?.isConnected) return hide()
      const make = rich.get(on)
      up = true
      setShown({ el: on, body: make ? make() : textOf(on), card: Boolean(make) })
    }
    const aim = (el: Element | undefined): void => {
      if (el === on) return
      const warm = up || Date.now() - hiddenAt < WARM_FOR
      hide()
      on = el
      if (el !== quiet) quiet = undefined
      if (!el || quiet) return
      timer = window.setTimeout(show, warm ? WARM : WAIT)
    }
    const point = (from: Element | null): void => {
      const { tip, titled } = owners(from)
      for (const el of [...lent.keys()]) if (!titled.has(el)) giveBack(el)
      for (const el of titled) lend(el)
      aim(tip)
    }
    const over = (e: PointerEvent): void => {
      if (e.pointerType !== 'touch') point(e.target as Element)
    }
    const out = (e: PointerEvent): void => {
      // out of the window, or into a frame
      if (!e.relatedTarget) point(null)
    }
    const press = (): void => {
      quiet = on
      hide()
    }
    const key = (e: KeyboardEvent): void => {
      if (up && e.key !== 'Tab' && e.key !== 'Shift') press()
    }
    const focus = (e: FocusEvent): void => {
      const el = e.target as Element
      if (!el.matches(':focus-visible') || el.matches('input, textarea, select, [contenteditable]')) return
      aim(hasTip(el) ? el : undefined)
    }
    const blur = (e: FocusEvent): void => {
      if (e.target === on) aim(undefined)
    }
    // the page changes a title while it is up (a count, "Copied"): the tip follows
    const seen = new MutationObserver((list) => {
      let mine = false
      for (const m of list) {
        const el = m.target as Element
        if (lent.has(el) && el.hasAttribute('title')) lend(el)
        if (el === on) mine = true
      }
      if (up && mine && on && !rich.has(on)) show()
    })
    seen.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['title'] })
    // what it points at was taken off the page: no event says so
    const gone = window.setInterval(() => {
      if (on && !on.isConnected) point(null)
    }, 500)
    const leave = (): void => point(null)
    const passive = { capture: true, passive: true }
    document.addEventListener('pointerover', over, true)
    document.addEventListener('pointerout', out, true)
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('wheel', press, passive)
    document.addEventListener('keydown', key, true)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blur)
    window.addEventListener('blur', leave)
    window.addEventListener('resize', hide)
    return () => {
      leave()
      seen.disconnect()
      window.clearInterval(gone)
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('wheel', press, passive)
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', blur)
      window.removeEventListener('blur', leave)
      window.removeEventListener('resize', hide)
    }
  }, [])

  // placed once it is measured, and again when what is in it grows
  useLayoutEffect(() => {
    const el = box.current
    if (!shown || !el) return setPos(undefined)
    const look = (): void => setPos(place(shown.el, { width: el.offsetWidth, height: el.offsetHeight }))
    look()
    const ro = new ResizeObserver(look)
    ro.observe(el)
    return () => ro.disconnect()
  }, [shown])

  if (!shown) return null
  // aria-hidden: the element says the same words itself, once is enough
  return createPortal(
    <div ref={box} className={`hover-tip ${shown.card ? 'card' : ''}`} data-from={pos?.from} aria-hidden style={{ left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      {shown.body}
    </div>,
    document.body
  )
}
