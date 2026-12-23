// The bigger look at a thumbnail while the mouse rests on it: at most 720 px, beside the thumbnail where there is most room, never over it
// and never in the way of the mouse. The small copy is stretched to the final size at once and the whole picture replaces it, so nothing moves.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { onPhone } from '../remote/save-image'
import { usePresence } from '../usePresence'
import { wholeOf, type Pic, type Thumb } from './path-pics'

const MAX = 720
const GAP = 12
/** the room for the name under the picture, and the frame */
const FOOT = 34
/** a tiny icon still gets a frame its name can be read in */
const LEAST = 120
const DELAY = 220

interface Place {
  left: number
  top: number
  width: number
  height: number
}
interface Peek {
  at?: Place
  pic?: Pic
  thumb?: Thumb
}
const usePeek = create<Peek>(() => ({}))
let timer = 0
let anchor: Element | undefined

/** The biggest size that fits on one side of `r`, and where. */
function place(r: DOMRect, t: Thumb): Place {
  const W = window.innerWidth
  const H = window.innerHeight
  const fit = (w: number, h: number): number => Math.max(0, Math.min(1, MAX / Math.max(t.width, t.height), w / t.width, (h - FOOT) / t.height))
  const { side, k } = [
    { side: 'right', k: fit(W - r.right - GAP * 2, H - GAP * 2) },
    { side: 'left', k: fit(r.left - GAP * 2, H - GAP * 2) },
    { side: 'top', k: fit(W - GAP * 2, r.top - GAP * 2) },
    { side: 'bottom', k: fit(W - GAP * 2, H - r.bottom - GAP * 2) }
  ].reduce((a, b) => (b.k > a.k ? b : a))
  const width = Math.max(Math.round(t.width * k), LEAST)
  const height = Math.round(t.height * k)
  const clamp = (v: number, size: number, room: number): number => Math.max(GAP, Math.min(v, room - size - GAP))
  const left = side === 'right' ? r.right + GAP : side === 'left' ? r.left - GAP - width : clamp(r.left + r.width / 2 - width / 2, width, W)
  const top = side === 'top' ? r.top - GAP - height - FOOT : side === 'bottom' ? r.bottom + GAP : clamp(r.top + r.height / 2 - (height + FOOT) / 2, height + FOOT, H)
  return { left, top, width, height }
}

export function peekAt(el: Element, pic: Pic, thumb: Thumb): void {
  if (onPhone()) return
  window.clearTimeout(timer)
  anchor = el
  timer = window.setTimeout(() => el.isConnected && usePeek.setState({ at: place(el.getBoundingClientRect(), thumb), pic, thumb }), DELAY)
}

/** `el`: only if the preview belongs to it. */
export function hidePeek(el?: Element | null): void {
  if (el && el !== anchor) return
  window.clearTimeout(timer)
  anchor = undefined
  if (usePeek.getState().at) usePeek.setState({ at: undefined })
}

/** Once in the app. */
export function PicPeekHost() {
  const { at, pic, thumb } = usePeek()
  const { shown, state } = usePresence(Boolean(at))
  const [last, setLast] = useState(at)
  if (at && at !== last) setLast(at)
  const [whole, setWhole] = useState<{ key: string; url: string }>()
  useEffect(() => {
    if (!at || !pic) return
    let live = true
    void wholeOf(pic).then(
      async (url) => {
        // unpacked before it is shown, or the frame would be empty for a moment
        const img = new Image()
        img.src = url
        await img.decode().catch(() => undefined)
        if (live) setWhole({ key: pic.key, url })
      },
      () => undefined
    )
    // the page moves under a still mouse: the preview would point at nothing
    const hide = (): void => hidePeek()
    window.addEventListener('scroll', hide, true)
    window.addEventListener('keydown', hide)
    window.addEventListener('blur', hide)
    return () => {
      live = false
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('keydown', hide)
      window.removeEventListener('blur', hide)
    }
  }, [at, pic])
  const box = at ?? last
  if (!shown || !box || !pic || !thumb) return null
  return createPortal(
    <div className="pic-peek" data-state={state} role="tooltip" style={{ left: box.left, top: box.top, width: box.width }}>
      <img src={whole?.key === pic.key ? whole.url : thumb.url} alt="" style={{ height: box.height }} />
      <span className="ellipsis">{pic.label}</span>
    </div>,
    document.body
  )
}
