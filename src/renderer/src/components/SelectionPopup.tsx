// The pill over text selected in the conversation (like the Codex app): ask about it in the side chat, quote it into the
// composer, or say a comment about it with the microphone, which goes to the side chat as the question. Copy and Copy as
// Markdown stay too. It shows once the selection settles, sits above it (below when there is no room, and on a touch screen,
// where the phone's own handles and menu are above), stays inside the conversation and follows it while it scrolls.
// Nothing here takes the focus or clears the selection: the pill holds back mousedown.
import { Copy, FileText, Loader2, Mic, MessagesSquare, Quote as QuoteIcon, Square } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import { copyText, fragmentMarkdown, isFormatted } from '../copy'
import { useDictation } from '../dictation'
import { quoteActive } from './Quote'
import { askInSide } from './SideChat'
import './sel-popup.css'

/** how long the selection has to stay still before the pill shows (keyboard and touch selection) */
const SETTLE_MS = 120
/** gap between the selection and the pill */
const GAP = 8
/** extra room under a touch selection for the phone's drag handles */
const HANDLES = 26
/** the pill keeps this far from the edges of the conversation */
const EDGE = 6

interface Picked {
  text: string
  md?: string
  range: Range
  touch: boolean
}

/** the selection, when it is text inside a message of this conversation (not in an input, a button or the composer) */
function read(root: HTMLElement, touch: boolean): Picked | undefined {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return undefined
  const text = sel.toString().trim()
  if (!text) return undefined
  const inside = (n: Node | null): boolean => {
    const el = n && (n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement)
    return Boolean(el && root.contains(el) && !el.closest('input, textarea, select, button, [contenteditable="true"]'))
  }
  if (!inside(sel.anchorNode) || !inside(sel.focusNode)) return undefined
  const range = sel.getRangeAt(0).cloneRange()
  const frag = range.cloneContents()
  return { text, md: isFormatted(frag) ? fragmentMarkdown(frag) : undefined, range, touch }
}

export function SelectionPopup({ root, sessionId }: { root: React.RefObject<HTMLElement | null>; sessionId: string }) {
  const [at, setAt] = useState<Picked>()
  const pill = useRef<HTMLDivElement>(null)
  const atRef = useRef(at)
  atRef.current = at
  const dict = useDictation((said) => {
    const p = atRef.current
    if (p) askInSide(sessionId, p.text, said)
    setAt(undefined)
    window.getSelection()?.removeAllRanges()
  })
  const recording = dict.state !== 'idle'
  const holdRef = useRef(recording)
  holdRef.current = recording

  // where the pill goes: above the selection, or below it when there is no room (always below on touch), inside the conversation
  const place = useCallback((): void => {
    const el = pill.current
    const box = root.current
    const p = atRef.current
    if (!el || !box || !p) return
    const bounds = box.getBoundingClientRect()
    const rects = [...p.range.getClientRects()].filter((r) => r.width || r.height)
    const first = rects[0] || p.range.getBoundingClientRect()
    const last = rects[rects.length - 1] || first
    const all = p.range.getBoundingClientRect()
    // the selection scrolled out of sight: the pill waits hidden until it comes back
    const gone = all.bottom < bounds.top || all.top > bounds.bottom
    el.style.visibility = gone ? 'hidden' : ''
    if (gone) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const top = Math.max(bounds.top, first.top) - GAP - h
    const below = Math.min(bounds.bottom, last.bottom) + GAP + (p.touch ? HANDLES : 0)
    const up = !p.touch && top >= bounds.top + EDGE
    let y = up ? top : below
    if (!up && y + h > bounds.bottom - EDGE) y = p.touch && top >= bounds.top + EDGE ? top : bounds.bottom - EDGE - h
    const anchor = up ? first : last
    const cx = anchor.left + anchor.width / 2
    const x = Math.min(Math.max(cx - w / 2, bounds.left + EDGE), Math.max(bounds.left + EDGE, bounds.right - EDGE - w))
    el.style.left = `${Math.round(x)}px`
    el.style.top = `${Math.round(Math.max(bounds.top + EDGE, y))}px`
  }, [root])

  useLayoutEffect(place, [at, place, dict.state])

  useEffect(() => {
    const el = root.current
    if (!el) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let dragging = false
    let touch = false
    /** a finger or the mouse is on the pill: a tap can clear the selection before the button's click comes */
    let pressing = false
    let frame = 0
    const settle = (ms: number): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (dragging || holdRef.current) return
        setAt(read(el, touch))
      }, ms)
    }
    const down = (e: PointerEvent): void => {
      if (pill.current?.contains(e.target as Node)) {
        pressing = true
        return
      }
      touch = e.pointerType === 'touch' || e.pointerType === 'pen'
      dragging = e.pointerType === 'mouse'
      if (!holdRef.current) setAt(undefined)
    }
    const up = (): void => {
      if (pressing) setTimeout(() => (pressing = false), 0)
      if (!dragging) return
      dragging = false
      settle(0)
    }
    const change = (): void => {
      if (holdRef.current || pressing) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed) {
        clearTimeout(timer)
        setAt(undefined)
        return
      }
      if (!dragging) settle(SETTLE_MS)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !atRef.current || holdRef.current) return
      setAt(undefined)
    }
    const follow = (): void => {
      if (!atRef.current || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        place()
      })
    }
    const menu = (): void => {
      if (!holdRef.current) setAt(undefined)
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    document.addEventListener('selectionchange', change)
    window.addEventListener('keydown', key)
    el.addEventListener('scroll', follow, { passive: true })
    window.addEventListener('resize', follow)
    el.addEventListener('contextmenu', menu)
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      document.removeEventListener('selectionchange', change)
      window.removeEventListener('keydown', key)
      el.removeEventListener('scroll', follow)
      window.removeEventListener('resize', follow)
      el.removeEventListener('contextmenu', menu)
    }
  }, [root, place])

  // another conversation: the pill belonged to the old one (a recording is dropped by the dictation itself)
  useEffect(() => () => setAt(undefined), [sessionId])

  if (!at) return null
  const done = (): void => {
    window.getSelection()?.removeAllRanges()
    setAt(undefined)
  }
  const mic = dict.state === 'rec' ? tr("Oprește și trimite comentariul în conversația laterală (Esc renunță)") : tr("Dictează un comentariu despre selecție; merge ca întrebare în conversația laterală")
  return (
    <div
      ref={pill}
      className={`sel-popup${at.touch ? ' touch' : ''}`}
      role="toolbar"
      aria-label={tr("Text selectat")}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        onClick={() => {
          askInSide(sessionId, at.text)
          done()
        }}
        title={tr("Întreabă despre selecție în conversația laterală")}
        aria-label={tr("Întreabă în conversația laterală")}
        disabled={recording}
      >
        <MessagesSquare size={13} aria-hidden /> <span className="sel-label">{tr("Întreabă")}</span>
      </button>
      <button
        onClick={() => {
          quoteActive(at.text)
          done()
        }}
        title={tr("Pune selecția ca citat în mesajul tău")}
        aria-label={tr("Citează")}
        disabled={recording}
      >
        <QuoteIcon size={13} aria-hidden /> <span className="sel-label">{tr("Citează")}</span>
      </button>
      <button ref={dict.level} className={`sel-mic ${dict.state}`} onClick={() => (dict.state === 'rec' ? dict.stop(true) : void dict.start())} disabled={dict.state === 'busy'} title={mic} aria-label={mic}>
        {dict.state === 'busy' ? <Loader2 size={13} className="spin" aria-hidden /> : dict.state === 'rec' ? <Square size={11} aria-hidden /> : <Mic size={13} aria-hidden />}
        {dict.state === 'rec' && <span className="sel-time">{`${Math.floor(dict.secs / 60)}:${String(dict.secs % 60).padStart(2, '0')}`}</span>}
      </button>
      {!recording && (
        <>
          <span className="sel-sep" aria-hidden />
          <button
            onClick={(e) => {
              copyText(at.text, e.currentTarget)
              done()
            }}
            title={tr("Copiază")}
            aria-label={tr("Copiază")}
          >
            <Copy size={13} aria-hidden />
          </button>
          {at.md && (
            <button
              onClick={() => {
                copyText(at.md || '', null, tr("Markdown copiat"))
                done()
              }}
              title={tr("Copiază ca Markdown")}
              aria-label={tr("Copiază ca Markdown")}
            >
              <FileText size={13} aria-hidden />
            </button>
          )}
        </>
      )}
    </div>
  )
}
