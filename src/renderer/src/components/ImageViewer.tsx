// The big preview of an image, one for the PC window and the phone. On the PC: the wheel zooms, a drag moves, a double click toggles
// 3x. With fingers (any touch screen): a pinch zooms around the fingers, one finger moves a zoomed image, a double tap zooms where it
// lands. On the phone it also has a bar with Save and Close, and Back closes it. Images of a Markdown reply, which are plain HTML,
// open it through openViewer().
import { Check, Copy, Download, FolderOpen, X } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { tr } from '@shared/i18n'
import { fullImage, imageFile, onPhone, saveOnPhone } from '../remote/save-image'
import { copyText } from '../copy'
import { useStore } from '../store'
import { usePresence } from '../usePresence'
import { imageMenu } from './ContextMenu'
import { showInFolder } from './path-pics'

const MAX_ZOOM = 16
/** a double tap: two taps this close in time (ms) and place (px) */
const TAP_MS = 300
const TAP_PX = 30

interface View { s: number; x: number; y: number }
interface Point { x: number; y: number }
const REST: View = { s: 1, x: 0, y: 0 }

function ZoomImage({ src, name }: { src: string; name: string }) {
  const [view, setView] = useState(REST)
  const box = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const grab = useRef<{ px: number; py: number; x: number; y: number } | undefined>(undefined)
  const now = useRef(view)
  now.current = view

  /** the image's edges stay at the window's edges, or it sits in the middle while it is smaller than the window */
  const held = (v: View): View => {
    const back = box.current?.closest<HTMLElement>('.lightbox')
    if (!back || v.s <= 1) return v
    const x = Math.max(0, ((img.current?.offsetWidth ?? 0) * v.s - back.clientWidth) / 2)
    const y = Math.max(0, ((img.current?.offsetHeight ?? 0) * v.s - back.clientHeight) / 2)
    return { s: v.s, x: Math.max(-x, Math.min(x, v.x)), y: Math.max(-y, Math.min(y, v.y)) }
  }

  // cx, cy: the point to keep still, from the middle of the window
  const zoom = (next: (s: number) => number, cx = 0, cy = 0): void =>
    setView((v) => {
      const s = Math.min(MAX_ZOOM, Math.max(1, next(v.s)))
      if (s === 1) return REST
      const k = s / v.s
      return held({ s, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k })
    })
  const from = (e: { clientX: number; clientY: number }): [number, number] => [e.clientX - window.innerWidth / 2, e.clientY - window.innerHeight / 2]

  useEffect(() => {
    // native listeners on the whole preview: React's wheel handler cannot stop the page from scrolling, and a finger may land beside the image
    const back = box.current?.closest<HTMLElement>('.lightbox')
    if (!back) return
    const onWheel = (e: Event): void => {
      e.preventDefault()
      const w = e as WheelEvent
      zoom((s) => s * Math.exp(-w.deltaY * 0.001), ...from(w))
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === '+' || e.key === '=') zoom((s) => s * 1.5)
      else if (e.key === '-') zoom((s) => s / 1.5)
      else if (e.key === '0') zoom(() => 1)
    }

    const fingers = new Map<number, Point>()
    /** where the gesture stood when the last finger came or went: every move is counted from here, so nothing drifts */
    let start: { view: View; mid: Point; gap: number } | undefined
    let tap: { x: number; y: number; t: number } | undefined
    let down: { x: number; y: number; t: number } | undefined
    const middle = (): Point => {
      const r = back.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
    const put = (v: View): void => {
      now.current = v
      setView(v)
    }
    const read = (): { mid: Point; gap: number } => {
      const [a, b] = [...fingers.values()]
      const c = middle()
      return b ? { mid: { x: (a.x + b.x) / 2 - c.x, y: (a.y + b.y) / 2 - c.y }, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : { mid: { x: a.x - c.x, y: a.y - c.y }, gap: 0 }
    }
    const restart = (): void => {
      start = fingers.size ? { view: now.current, ...read() } : undefined
      back.toggleAttribute('data-moving', fingers.size > 0)
    }
    const onDown = (e: globalThis.PointerEvent): void => {
      if (e.pointerType !== 'touch' || (e.target as Element).closest('.lightbox-bar') || fingers.size >= 2) return
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      down = fingers.size === 1 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : undefined
      restart()
    }
    const onMove = (e: globalThis.PointerEvent): void => {
      if (!fingers.has(e.pointerId) || !start) return
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) down = undefined
      const { mid, gap } = read()
      const s = start.gap && gap ? Math.min(MAX_ZOOM, Math.max(1, (start.view.s * gap) / start.gap)) : start.view.s
      if (s === 1) return put(REST)
      const k = s / start.view.s
      put(held({ s, x: mid.x - (start.mid.x - start.view.x) * k, y: mid.y - (start.mid.y - start.view.y) * k }))
    }
    const onUp = (e: globalThis.PointerEvent): void => {
      if (!fingers.delete(e.pointerId)) return
      restart()
      // a tap: short, one finger, on the image, not moved
      if (e.type !== 'pointerup' || !down || e.timeStamp - down.t > TAP_MS || e.target !== img.current) return void (tap = undefined)
      if (tap && e.timeStamp - tap.t < TAP_MS + 50 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < TAP_PX) {
        tap = undefined
        const v = now.current
        const c = middle()
        const [x, y] = [e.clientX - c.x, e.clientY - c.y]
        put(v.s > 1 ? REST : held({ s: 3, x: x - (x - v.x) * 3, y: y - (y - v.y) * 3 }))
      } else tap = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    }

    back.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    // the window or the picture itself got another size (a resize, the full picture in place of a small copy)
    const sized = new ResizeObserver(() => {
      grab.current = undefined
      setView(held)
    })
    sized.observe(back)
    if (img.current) sized.observe(img.current)
    back.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      back.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      sized.disconnect()
      back.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  /** the mouse only: fingers are read above, for the whole preview */
  const mouse = (fn: (e: PointerEvent<HTMLImageElement>) => void) => (e: PointerEvent<HTMLImageElement>) => void (e.pointerType !== 'touch' && fn(e))
  const phone = onPhone()
  return (
    <div ref={box} className="lightbox-zoom" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}>
      <img
        ref={img}
        src={src}
        alt={name}
        draggable={phone ? undefined : false}
        data-zoomed={view.s > 1 || undefined}
        onClick={(e) => e.stopPropagation()}
        // a double tap also arrives here as a double click: the fingers' own already did it
        onDoubleClick={(e) => (e.nativeEvent as globalThis.PointerEvent).pointerType !== 'touch' && !phone && zoom((s) => (s > 1 ? 1 : 3), ...from(e))}
        onContextMenu={(e) => imageMenu(e, src, name)}
        onPointerDown={mouse((e) => {
          if (e.button !== 0 || view.s === 1) return
          e.currentTarget.setPointerCapture(e.pointerId)
          grab.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y }
        })}
        onPointerMove={mouse((e) => {
          const g = grab.current
          if (g) setView((v) => held({ ...v, x: g.x + e.clientX - g.px, y: g.y + e.clientY - g.py }))
        })}
        onPointerUp={() => (grab.current = undefined)}
        onPointerCancel={() => (grab.current = undefined)}
      />
    </div>
  )
}

/**
 * Back (Android's button, the swipe from the edge) closes the preview instead of leaving the app: the preview is a step of the page's
 * history. Closed another way, that step is taken back; `leaving` tells the pop this causes from the user's own.
 */
let leaving = false
function useBackCloses(open: boolean, close: () => void): void {
  const last = useRef(close)
  last.current = close
  useEffect(() => {
    if (!open || !onPhone()) return
    history.pushState({ viewer: true }, '')
    let popped = false
    const onPop = (): void => {
      if (leaving) return
      popped = true
      last.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (popped || !(history.state as { viewer?: boolean } | null)?.viewer) return
      leaving = true
      window.addEventListener('popstate', () => window.setTimeout(() => (leaving = false)), { once: true })
      history.back()
    }
  }, [open])
}

/** `src` empty: still being read (the Library fetches the full picture when it opens). `extra`: more buttons for the bar. `body`: something
 *  else to look at in place of a picture. `foot`: controls under it. */
export function ImageViewer({ open, src, name, onClose, extra, body, foot }: { open: boolean; src: string; name: string; onClose: () => void; extra?: ReactNode; body?: ReactNode; foot?: ReactNode }) {
  const { shown, state } = usePresence(open)
  const [hint, setHint] = useState('')
  const phone = onPhone()
  useBackCloses(open, onClose)
  // the phone's chat has smaller copies: the picture itself comes while the copy is already shown, for the zoom and for Save
  const [full, setFull] = useState('')
  const file = useRef<File | Promise<File> | undefined>(undefined)
  useEffect(() => {
    if (!open || !src || !phone) return
    let gone = false
    const url = fullImage(src)
    file.current = undefined
    const got = Promise.resolve().then(() => imageFile(url, name)).catch(() => imageFile(src, name))
    file.current = got
    got.then(
      (f) => {
        if (gone) return
        file.current = f
        if (url !== src) setFull(url)
      },
      () => undefined
    )
    return () => {
      gone = true
      setFull('')
    }
  }, [open, src])
  useEffect(() => {
    if (!open) return
    setHint('')
    // the keyboard would stay up over the image
    if (phone) (document.activeElement as HTMLElement | null)?.blur?.()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!shown) return null
  // on the phone a held finger brings up the system's own menu (Save to Photos, Copy, Share), so nothing is stopped there
  const noMenu = (e: MouseEvent): void => {
    e.stopPropagation()
    if (!phone) e.preventDefault()
  }
  const save = (): void => {
    if (!file.current) return
    void saveOnPhone(file.current).then((r) => setHint(r === 'hold' ? tr("Ține apăsat pe imagine, apoi alege salvarea în Poze.") : r === 'downloaded' ? tr("Imaginea s-a descărcat pe telefon.") : ''))
  }
  return createPortal(
    <div className="lightbox" data-state={state} data-bar={phone || extra || foot ? '' : undefined} data-foot={foot ? '' : undefined} role="dialog" aria-label={tr("Previzualizare imagine")} onClick={(e) => (e.stopPropagation(), onClose())} onContextMenu={noMenu}>
      {body ?? (src ? <ZoomImage key={src} src={full || src} name={name} /> : <div className="lightbox-wait">{tr("Se încarcă…")}</div>)}
      {foot && <div className="lightbox-foot" onClick={(e) => e.stopPropagation()}>{foot}</div>}
      {(phone || extra || foot) && (
        <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
          <span className="ellipsis">{name}</span>
          {extra}
          {phone && src && (
            <button className="lightbox-btn" onClick={save}>
              <Download size={18} strokeWidth={1.8} />
              {tr("Salvează")}
            </button>
          )}
          <button className="lightbox-btn lightbox-close" onClick={onClose} aria-label={tr("Închide")} title={tr("Închide")}>
            <X size={20} strokeWidth={1.8} />
          </button>
        </div>
      )}
      {hint && <div className="lightbox-hint" role="status">{hint}</div>}
    </div>,
    document.body
  )
}

interface Shown { src: string; name: string; path?: string; open: boolean }
const useViewer = create<Shown>(() => ({ src: '', name: '', open: false }))
/** Opens the preview. `src` may still be on its way: the window opens at once and the picture comes in. `path`: the file, for the buttons. */
export function openViewer(src: string | Promise<string>, name: string, path?: string): void {
  const now: Shown = { src: typeof src === 'string' ? src : '', name, path, open: true }
  useViewer.setState(now, true)
  if (typeof src === 'string') return
  src.then(
    (url) => useViewer.getState() === now && useViewer.setState({ src: url }),
    () => {
      if (useViewer.getState() !== now) return
      useViewer.setState({ open: false })
      useStore.getState().toast(tr("Imaginea nu mai poate fi citită."), true)
    }
  )
}

/** The file behind the picture, at the PC: its path, and its place in Explorer. */
function FileButtons({ path }: { path: string }) {
  return (
    <>
      <button className="lightbox-btn" title={path} onClick={(e) => copyText(path, e.currentTarget, tr("Cale copiată"))}>
        <span className="lightbox-swap" aria-hidden="true">
          <Copy size={16} strokeWidth={1.8} />
          <Check size={16} strokeWidth={2.2} />
        </span>
        {tr("Copiază calea")}
      </button>
      <button className="lightbox-btn" title={tr("Arată în Explorer")} onClick={() => showInFolder(path)}>
        <FolderOpen size={16} strokeWidth={1.8} />
        {tr("Arată în folder")}
      </button>
    </>
  )
}

/** Once in the app: the preview for images that are not components (a Markdown reply). */
export function ViewerHost() {
  const { src, name, path, open } = useViewer()
  return <ImageViewer open={open} src={src} name={name} onClose={() => useViewer.setState({ open: false })} extra={path && !onPhone() ? <FileButtons path={path} /> : undefined} />
}

/** A chat image: click opens a large preview, right-click offers copy, save and open. */
export function ChatImage({ src, name, className = 'chat-image' }: { src: string; name: string; className?: string }) {
  const [big, setBig] = useState(false)
  return (
    <>
      <img className={className || undefined} src={src} alt={name} title={name} onClick={() => setBig(true)} onContextMenu={(e) => imageMenu(e, src, name)} />
      <ImageViewer open={big} src={src} name={name} onClose={() => setBig(false)} />
    </>
  )
}
