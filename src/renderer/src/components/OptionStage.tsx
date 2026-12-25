// The options of a question, large: one, or several side by side that zoom and move together, so the same corner of each is compared. Fit to
// the window or at 100 %, one pixel of the picture on one of the screen, as it will really look.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { tr } from '@shared/i18n'
import type { AskOption } from '@shared/types'
import { useChatImage } from './Rich'

interface View { s: number; x: number; y: number }
const REST: View = { s: 1, x: 0, y: 0 }
const MAX = 16

export function OptionStage({ options, real, light, read, caption }: { options: AskOption[]; /** 100 % instead of fit to the window */ real: boolean; light: boolean; read: (o: AskOption) => ReactNode; /** what stands under each when there are several */ caption?: (o: AskOption) => ReactNode }) {
  const [view, setView] = useState(REST)
  const root = useRef<HTMLDivElement>(null)
  // another way to look at them starts from the middle
  useEffect(() => setView(REST), [real, options.length])
  /** no pane is moved further than the picture with the most to show needs */
  const held = useCallback((v: View): View => {
    let [mx, my] = [0, 0]
    for (const p of root.current?.querySelectorAll<HTMLElement>('.stage-pane') ?? []) {
      const img = p.querySelector('img')
      if (!img) continue
      mx = Math.max(mx, (img.offsetWidth * v.s - p.clientWidth) / 2)
      my = Math.max(my, (img.offsetHeight * v.s - p.clientHeight) / 2)
    }
    return { s: v.s, x: Math.max(-mx, Math.min(mx, v.x)), y: Math.max(-my, Math.min(my, v.y)) }
  }, [])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const zoom = (k: number, x = 0, y = 0): void =>
      setView((v) => {
        const s = Math.min(MAX, Math.max(1, v.s * k))
        const r = s / v.s
        return held({ s, x: x - (x - v.x) * r, y: y - (y - v.y) * r })
      })
    /** a place in the pane it falls in, from that pane's middle: the same place in every pane */
    const inPane = (e: { target: EventTarget | null; clientX: number; clientY: number }): [number, number] => {
      const r = ((e.target as Element | null)?.closest?.('.stage-pane') ?? el).getBoundingClientRect()
      return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]
    }
    const onWheel = (e: WheelEvent): void => {
      if ((e.target as Element).closest('.question-read')) return
      e.preventDefault()
      zoom(Math.exp(-e.deltaY * 0.001), ...inPane(e))
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey) return
      if (e.key === '+' || e.key === '=') zoom(1.5)
      else if (e.key === '-') zoom(1 / 1.5)
      else if (e.key === '0') setView(REST)
    }
    const down = new Map<number, { x: number; y: number }>()
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || (e.target as Element).closest('button, a, .question-read')) return
      e.preventDefault()
      down.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const onMove = (e: PointerEvent): void => {
      const was = down.get(e.pointerId)
      if (!was) return
      const now = { x: e.clientX, y: e.clientY }
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1]
      down.set(e.pointerId, now)
      if (other) {
        // two fingers: closer or apart, round the place between them
        const gap = (a: { x: number; y: number }): number => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y))
        zoom(gap(now) / gap(was), ...inPane({ target: e.target, clientX: (now.x + other.x) / 2, clientY: (now.y + other.y) / 2 }))
      } else setView((v) => held({ ...v, x: v.x + now.x - was.x, y: v.y + now.y - was.y }))
    }
    const onUp = (e: PointerEvent): void => void down.delete(e.pointerId)
    const onTwice = (e: MouseEvent): void => {
      if ((e.target as Element).closest('button, a, .question-read')) return
      const at = inPane(e)
      setView((v) => (v.s > 1 ? REST : held({ s: 3, x: at[0] * -2, y: at[1] * -2 })))
    }
    const sized = new ResizeObserver(() => setView(held))
    sized.observe(el)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('dblclick', onTwice)
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      sized.disconnect()
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('dblclick', onTwice)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [held])
  return (
    <div ref={root} className="stage" data-n={options.length} data-light={light || undefined} data-real={real || undefined} style={{ '--n': options.length } as React.CSSProperties} onClick={(e) => e.stopPropagation()}>
      {options.map((o) => (
        <div key={o.label} className="stage-one">
          <Pane option={o} view={view} real={real} read={read} />
          {caption && <div className="stage-under">{caption(o)}</div>}
        </div>
      ))}
    </div>
  )
}

function Pane({ option, view, real, read }: { option: AskOption; view: View; real: boolean; read: (o: AskOption) => ReactNode }) {
  const pic = useChatImage(option.image)
  const [w, setW] = useState(0)
  if (!option.image || pic.failed) return <div className="stage-pane"><div className="question-read">{read(option)}</div></div>
  return (
    <div className="stage-pane">
      {pic.url ? (
        <img
          src={pic.url}
          alt={option.label}
          draggable={false}
          onLoad={(e) => setW(e.currentTarget.naturalWidth)}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, ...(real && w ? { width: w / window.devicePixelRatio, maxWidth: 'none', maxHeight: 'none' } : {}) }}
        />
      ) : pic.ask ? (
        <button type="button" className="lightbox-btn" onClick={pic.allow}>{tr("Arată imaginea de pe {host}", { host: pic.ask })}</button>
      ) : (
        <span className="lightbox-wait">{tr("Se încarcă…")}</span>
      )}
    </div>
  )
}
