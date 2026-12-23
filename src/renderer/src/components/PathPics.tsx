// Thumbnails of the image files a chat mentions: under the lines of an answer that name them, and on the cards of tools that read them.
// Hovering one shows it bigger, a click opens the app's one image preview (ImageViewer.tsx). Which files may be shown is decided in the main
// process (main/path-images.ts); everything else stays the text it was. An image embedded with Markdown is not this: Rich.tsx shows it, large.
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { asImagePath, baseName, findImagePaths, hrefImagePath, mentionsImage, pathKey } from '@shared/image-paths'
import { tr } from '@shared/i18n'
import { onPhone } from '../remote/save-image'
import { imageItems, pathItems, showMenu } from './ContextMenu'
import { openViewer } from './ImageViewer'
import { askPics, filePic, picSettings, thumbOf, wholeOf, type Pic, type Thumb } from './path-pics'
import { hidePeek, peekAt } from './PicPeek'
import './path-pics.css'

/** The conversation (its id) whose messages are drawn: relative paths start in its folder. Outside one, paths stay text. */
export const PicScope = createContext<string | undefined>(undefined)

/** how far outside the visible part files are asked about and thumbnails read */
const NEAR = 600

// one observer per scroller: each one on its own is work on every frame
const observers = new WeakMap<Element | Document, { io: IntersectionObserver; on: Map<Element, () => void> }>()
function whenNear(el: Element, then: () => void): () => void {
  const root = el.closest('.messages, .side-list')
  const key = root ?? document
  let w = observers.get(key)
  if (!w) {
    const on = new Map<Element, () => void>()
    const io = new IntersectionObserver(
      (list) => {
        for (const e of list) if (e.isIntersecting) on.get(e.target)?.()
      },
      { root, rootMargin: `${NEAR}px 0px` }
    )
    observers.set(key, (w = { io, on }))
  }
  const { io, on } = w
  const stop = (): void => {
    on.delete(el)
    io.unobserve(el)
  }
  on.set(el, () => (stop(), then()))
  io.observe(el)
  return stop
}

const PicTile = memo(function PicTile({ pic, onBad }: { pic: Pic; onBad: (key: string) => void }) {
  const box = useRef<HTMLButtonElement>(null)
  const [thumb, setThumb] = useState<Thumb>()
  useEffect(() => {
    let live = true
    const el = box.current!
    const stop = whenNear(el, () => {
      thumbOf(pic).then(
        (t) => live && setThumb(t),
        () => live && onBad(pic.key)
      )
    })
    return () => {
      live = false
      stop()
      hidePeek(el)
    }
  }, [pic.key])
  const menu = (e: MouseEvent<HTMLElement>): void => {
    e.stopPropagation()
    if (onPhone()) return
    hidePeek()
    // the file's own entries, without "Open": the picture's list has it
    showMenu(e, [...imageItems(() => wholeOf(pic), pic.label), ...(pic.path ? (['sep', ...pathItems(pic.path).slice(1)] as const) : [])])
  }
  return (
    <button
      ref={box}
      type="button"
      className="pic"
      data-state={thumb ? 'ready' : 'wait'}
      aria-label={tr("Deschide imaginea {name}", { name: pic.label })}
      // no title: the bigger look, with the name under it, is the hover hint
      onPointerEnter={(e) => e.pointerType === 'mouse' && thumb && peekAt(e.currentTarget, pic, thumb)}
      onPointerLeave={(e) => hidePeek(e.currentTarget)}
      onClick={() => {
        hidePeek()
        openViewer(wholeOf(pic), pic.label, pic.path)
      }}
      onContextMenu={menu}
    >
      <span className="pic-box">{thumb && <img src={thumb.url} alt="" draggable={false} onError={() => onBad(pic.key)} />}</span>
      {/* CSS content, like the other controls in a message: never in a selection, a copy or the find */}
      <span className="pic-name" data-t={pic.label} aria-hidden="true" />
    </button>
  )
})

export function PicGrid({ pics }: { pics: Pic[] }) {
  // a file that only claims to be an image stays the text it was
  const [bad, setBad] = useState<readonly string[]>([])
  const onBad = useCallback((key: string) => setBad((b) => [...b, key]), [])
  const good = bad.length ? pics.filter((p) => !bad.includes(p.key)) : pics
  if (!good.length) return null
  return (
    <div className="pics" role="group" aria-label={tr("Imagini")}>
      {good.map((p) => (
        <PicTile key={p.key} pic={p} onBad={onBad} />
      ))}
    </div>
  )
}

// ---- the paths of an answer

interface Mention {
  path: string
  /** embedded with Markdown: it is on the screen already, a mention of the same file adds nothing */
  embedded?: boolean
}

/** The image paths of one block of a rendered answer, in text order: plain text, inline code and links, never code blocks. */
function mentionsIn(block: Element): Mention[] {
  const out: Mention[] = []
  if (block.classList.contains('cb')) return out
  if (!mentionsImage(block.textContent || '') && ![...block.querySelectorAll('a[href], .md-img[data-src]')].some((a) => mentionsImage(a.getAttribute('href') || a.getAttribute('data-src')!))) return out
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      for (const path of findImagePaths(node.nodeValue || '')) out.push({ path })
      return
    }
    if (!(node instanceof HTMLElement) || node.matches('.cb, pre, button, .cv-size')) return
    if (node.matches('.md-img')) {
      const path = hrefImagePath(node.dataset.src || '')
      if (path) out.push({ path, embedded: true })
      return
    }
    if (node.matches('a[href]')) {
      const path = hrefImagePath(node.getAttribute('href')!)
      if (path) out.push({ path })
      return
    }
    if (node.nodeName === 'CODE') {
      const text = node.textContent || ''
      const whole = asImagePath(text)
      for (const path of whole ? [whole] : findImagePaths(text)) out.push({ path })
      return
    }
    node.childNodes.forEach(walk)
  }
  walk(block)
  return out
}

/** The block still being written could turn out to name an image: the thumbnails above it wait, so they are not moved under it later. */
const mayName = (el: Element): boolean => {
  const text = el.textContent || ''
  return !el.classList.contains('cb') && (text.length < 24 || /[a-z]:[\\/]/i.test(text) || mentionsImage(text))
}

const NONE: Pic[][] = []
const sign = (list: Pic[][]): string => list.map((g) => g.map((p) => `${p.key}|${p.label}`).join('\n')).join('\n\n')

/**
 * Puts the thumbnails under the blocks that name image files: blocks that follow each other share one grid, a file named twice is shown once.
 * The message's HTML is replaced on every streamed flush, so the grids live in boxes of their own that are put back in the same frame, their
 * pictures still loaded. `named`: the text has an image's name in it at all (mentionsImage). While an answer streams, its last block (still being written) shows nothing yet.
 */
export function usePathPics(ref: RefObject<HTMLDivElement | null>, html: string, named: boolean, streaming: boolean): ReactNode {
  const scope = useContext(PicScope)
  const round = useSyncExternalStore(picSettings.subscribe, picSettings.round)
  const may = Boolean(scope) && picSettings.on() && named
  const [near, setNear] = useState(false)
  const [asked, setAsked] = useState(0)
  const [groups, setGroups] = useState(NONE)
  const boxes = useRef<HTMLElement[]>([])
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  useEffect(() => (may && !near && ref.current ? whenNear(ref.current, () => setNear(true)) : undefined), [may, near])

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    if (!may || !scope || !near) {
      boxes.current.forEach((b) => b.remove())
      if (groups.length) setGroups(NONE)
      return
    }
    const blocks = [...root.children].filter((el) => !el.classList.contains('md-pics'))
    const last = streaming ? blocks[blocks.length - 1] : undefined
    const found = blocks.map((el) => (el === last ? [] : mentionsIn(el)))
    const paths = found.flat().flatMap((m) => (m.embedded ? [] : [m.path]))
    if (paths.length) void askPics(scope, paths).then((fresh) => fresh && alive.current && setAsked((n) => n + 1))

    const seen = new Set<string>()
    const next: { pics: Pic[]; after: Element }[] = []
    let open: { pics: Pic[]; after: Element } | undefined
    blocks.forEach((el, i) => {
      const shown = found[i].flatMap((m) => {
        if (m.embedded) {
          seen.add(pathKey(m.path))
          return []
        }
        return filePic(scope, m.path) ?? []
      })
      if (!shown.length) {
        // held back until the block after it is known, unless it is on the screen already
        if (open && el === last && next.length > groups.length && mayName(el)) next.pop()
        open = undefined
        return
      }
      const pics = shown.filter((p) => {
        const k = pathKey(p.path!)
        return !seen.has(k) && Boolean(seen.add(k))
      })
      if (open) {
        open.pics.push(...pics)
        open.after = el
      } else if (pics.length) next.push((open = { pics, after: el }))
    })
    next.forEach((g, i) => {
      let box = boxes.current[i]
      if (!box) {
        box = boxes.current[i] = document.createElement('div')
        box.className = 'md-pics'
      }
      if (box.previousElementSibling !== g.after) g.after.after(box)
    })
    boxes.current.slice(next.length).forEach((b) => b.remove())
    const now = next.map((g) => g.pics)
    if (sign(now) !== sign(groups)) setGroups(now.length ? now : NONE)
  }, [html, streaming, may, near, scope, asked, round])

  if (!may || !groups.length) return null
  return groups.map((g, i) => createPortal(<PicGrid pics={g} />, boxes.current[i], `pics-${i}`))
}

// ---- the images tools read

/** What a card shows of one finished call that read an image: the picture the tool gave back, or the file itself. */
export interface ReadImage {
  id: string
  path: string
  src?: string
}

const sameReads = (a: ReadImage[], b: ReadImage[]): boolean => a.length === b.length && a.every((r, i) => r.id === b[i].id && r.src === b[i].src && r.path === b[i].path)

/** Thumbnails for the images a tool card read (at most `max`; the opened card shows every one of its steps). */
export const ToolPics = memo(
  function ToolPics({ reads, max = 8 }: { reads: ReadImage[]; max?: number }) {
    const scope = useContext(PicScope)
    const round = useSyncExternalStore(picSettings.subscribe, picSettings.round)
    const [asked, setAsked] = useState(0)
    const spot = useRef<HTMLSpanElement>(null)
    const list = useMemo(() => [...new Map(reads.map((r) => [pathKey(r.path), r])).values()].slice(0, max), [reads, max])
    const files = list.filter((r) => !r.src).map((r) => r.path)
    useEffect(() => {
      if (!scope || !files.length || !spot.current) return
      let live = true
      const stop = whenNear(spot.current, () => void askPics(scope, files).then((fresh) => live && fresh && setAsked((n) => n + 1)))
      return () => {
        live = false
        stop()
      }
    }, [scope, files.join('|'), round])
    const pics = useMemo(() => {
      if (!picSettings.on()) return []
      return list.flatMap((r): Pic[] => {
        // the picture is already part of the chat: nothing is read from the disk for it
        if (r.src) return [{ key: `${r.id}|${r.src.length}`, label: baseName(r.path), src: r.src, path: /^[a-z]:[\\/]/i.test(r.path) ? r.path : undefined }]
        const pic = scope && filePic(scope, r.path)
        return pic ? [pic] : []
      })
    }, [list, scope, asked, round])
    return (
      <>
        {files.length > 0 && <span ref={spot} className="pics-spot" aria-hidden="true" />}
        {pics.length > 0 && <PicGrid pics={pics} />}
      </>
    )
  },
  (a, b) => a.max === b.max && sameReads(a.reads, b.reads)
)
