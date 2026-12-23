// The words of a running dictation inside a message box: they are part of its text from the first moment (so the box grows, the user can
// type around them and fix them), and a layer drawn exactly over the box shows them lighter until they are decided.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { followEdit, writeRegion, type Region } from '@shared/live-field'
import type { DictationTarget } from './dictation'
import './live-text.css'

export interface LiveView {
  region: Region
  /** how much of the region's end may still change */
  soft: number
}

export interface LiveText {
  target: DictationTarget
  /** set while there are live words in the box */
  view: LiveView | undefined
  /** "send" was pressed and waits for the final words */
  held: boolean
  /** Called by "send": while a dictation runs it ends it, and sends once the final words are in. False: nothing to wait for. */
  hold(...args: boolean[]): boolean
}

interface Now {
  /** the text the region belongs to */
  text: string
  region?: Region
  taken?: () => void
  finish?: () => void
  /** what "send" was called with while the words were still coming */
  send?: boolean[]
  /** a caret and scroll to put back after the next render */
  sel?: { from: number; to: number; dir: 'forward' | 'backward' | 'none'; bottom: boolean; scroll: number }
  /** an accent or an East Asian word is being composed: the box is left alone until it is done */
  composing: boolean
  later?: () => void
}

export function useLiveText(text: string, setText: (t: string) => void, field: RefObject<HTMLTextAreaElement | null>, send: (...args: boolean[]) => unknown): LiveText {
  const [view, setView] = useState<LiveView>()
  /** grows when a dictation ends */
  const [ends, setEnds] = useState(0)
  const [held, setHeld] = useState(false)
  const now = useRef<Now>({ text, composing: false })
  const latest = useRef({ setText, send })
  latest.current = { setText, send }

  /** the user (or a sent message, an improved one) changed the box: the region moves along, or the words in it are the user's now */
  const follow = useCallback((value: string): void => {
    const n = now.current
    if (value === n.text) return
    if (n.region) {
      const r = followEdit(n.text, value, n.region, field.current?.selectionStart ?? -1)
      n.region = r.region
      n.text = value
      if (r.taken) n.taken?.()
      setView((v) => (r.taken || !v ? undefined : { ...v, region: r.region }))
    }
    n.text = value
  }, [field])

  useLayoutEffect(() => {
    follow(text)
    const n = now.current
    const ta = field.current
    if (!ta || !n.sel || ta.value !== n.text) return
    const s = n.sel
    n.sel = undefined
    ta.setSelectionRange(s.from, s.to, s.dir)
    const scroll = (): void => {
      ta.scrollTop = s.bottom ? ta.scrollHeight : s.scroll
    }
    scroll()
    // the box takes its new height after this
    requestAnimationFrame(scroll)
  }, [text, follow, field])

  // send was pressed while the words were coming: it goes now, with the final ones
  useEffect(() => {
    const args = now.current.send
    if (now.current.region || !args) return
    now.current.send = undefined
    void latest.current.send(...args)
  }, [ends])

  useEffect(() => {
    const ta = field.current
    if (!ta) return
    const start = (): void => void (now.current.composing = true)
    const end = (): void => {
      now.current.composing = false
      // after the input event of the finished word
      setTimeout(() => {
        const l = now.current.later
        now.current.later = undefined
        l?.()
      })
    }
    ta.addEventListener('compositionstart', start)
    ta.addEventListener('compositionend', end)
    return () => {
      ta.removeEventListener('compositionstart', start)
      ta.removeEventListener('compositionend', end)
    }
  }, [field])

  const target = useMemo<DictationTarget>(() => {
    const put = (words: string, soft: number, last: boolean): void => {
      const n = now.current
      const ta = field.current
      if (!ta || !n.region) return
      if (n.composing) return void (n.later = () => put(words, soft, last))
      n.later = undefined
      follow(ta.value)
      const e = writeRegion(n.text, n.region, words)
      if (e.text !== n.text) {
        n.sel = { from: e.move(ta.selectionStart), to: e.move(ta.selectionEnd), dir: ta.selectionDirection, bottom: ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 4, scroll: ta.scrollTop }
        n.text = e.text
        latest.current.setText(e.text)
      }
      n.region = last ? undefined : e.region
      if (last) {
        setHeld(false)
        n.taken = n.finish = undefined
        setEnds((x) => x + 1)
      }
      setView(!last && words ? { region: e.region, soft: soft && soft + e.region.to - e.region.from - e.text.slice(e.region.from, e.region.to).trimEnd().length } : undefined)
    }
    return {
      begin(taken, finish) {
        const ta = field.current
        const n = now.current
        n.text = ta?.value ?? n.text
        const at = ta?.selectionStart ?? n.text.length
        n.region = { from: at, to: at }
        n.taken = taken
        n.finish = finish
        n.send = undefined
      },
      show: (solid, soft) => put([solid, soft].filter(Boolean).join(' '), soft.length, false),
      end(words, ok = true) {
        const n = now.current
        if (words === undefined || !ok) {
          n.send = undefined
          setHeld(false)
        }
        if (!n.region) return
        const r = n.region
        put(words === '' ? n.text.slice(r.from, r.to).trim() : words || '', 0, true)
        if (words) requestAnimationFrame(() => field.current?.focus())
      }
    }
  }, [field, follow])

  const hold = useCallback((...args: boolean[]): boolean => {
    const n = now.current
    // no words on the screen yet: what is typed goes at once, and the dictation goes on in the empty box, as it always did
    if (!n.region || n.region.to === n.region.from || !n.finish) return false
    n.send = args
    setHeld(true)
    n.finish()
    return true
  }, [])

  return { target, view, held, hold }
}

const COPIED = ['font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'padding', 'borderWidth', 'textAlign', 'textIndent', 'tabSize', 'direction', 'fontFeatureSettings', 'fontVariationSettings', 'fontKerning', 'textRendering'] as const

/** The box's text drawn over the box, whose own letters are transparent meanwhile: same font, same width, same line breaks. */
export const LiveWords = memo(function LiveWords({ text, view, field }: { text: string; view: LiveView; field: RefObject<HTMLTextAreaElement | null> }) {
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const ta = field.current
    const el = layer.current
    if (!ta || !el) return
    const inner = el.firstElementChild as HTMLElement
    const roll = (): void => void (inner.style.transform = `translateY(${-ta.scrollTop}px)`)
    const fit = (): void => {
      const s = getComputedStyle(ta)
      for (const k of COPIED) inner.style[k] = s[k]
      Object.assign(el.style, { left: `${ta.offsetLeft}px`, top: `${ta.offsetTop}px`, width: `${ta.offsetWidth}px`, height: `${ta.offsetHeight}px` })
      // without the scrollbar, so the lines break in the same places
      inner.style.width = `${ta.clientWidth + parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth)}px`
      roll()
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(ta)
    ta.addEventListener('scroll', roll)
    return () => {
      ro.disconnect()
      ta.removeEventListener('scroll', roll)
    }
  }, [field, text])

  const { from, to } = view.region
  const softFrom = Math.max(from, to - view.soft)
  // every word keeps its element, so one that is decided fades to full instead of being drawn again
  const words = text.slice(from, to).match(/\s+|\S+/g) || []
  let at = from
  return (
    <div className="live-words" ref={layer} aria-hidden="true">
      <div>
        {text.slice(0, from)}
        {words.map((w, i) => {
          const soft = at >= softFrom && view.soft > 0
          at += w.length
          return /\s/.test(w) ? w : (
            <span key={i} className={soft ? 'soft' : undefined}>
              {w}
            </span>
          )
        })}
        {text.slice(to)}
        {/* a last empty line counts in the box and would not here */}
        {'\u200b'}
      </div>
    </div>
  )
})
