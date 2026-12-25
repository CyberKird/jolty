// The right-click menu, drawn in Jolty's theme (not the Windows one). Every place that wants a menu builds a list of
// entries; whatever nobody claimed falls to the document-level listener, which reads links, paths, code and selections.
import { Circle, CircleDot, ClipboardPaste, Copy, Download, ExternalLink, FileCode, FolderOpen, Image as ImageIcon, Link, Redo2, Scissors, Square, SquareCheck, Table2, TextSelect, Undo2, type LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { quotePath, resolvePath, shellCommand, tableText } from '@shared/copy-values'
import type { EditAction } from '@shared/types'
import { chipText } from '../copy'
import { api, errMsg, useStore } from '../store'
import { tr } from '@shared/i18n'
import { usePresence } from '../usePresence'
import { onPhone } from '../remote/save-image'
import { approveItem } from './path-pics'

export interface MenuItem {
  label: string
  icon?: LucideIcon
  /** shortcut shown on the right */
  hint?: string
  disabled?: boolean
  /** hover hint (also on a disabled item: why it is off) */
  title?: string
  /** a row that is on or off, and one of several of which one is on */
  check?: boolean
  radio?: boolean
  /** the menu stays open after a click (its builder brings the new state with refreshMenu) */
  keep?: boolean
  run: () => void
}
export type Entry = MenuItem | 'sep'
/** Space ticks a box, as it does everywhere; the other rows leave it to the text field behind the menu. */
const ticks = (it: Entry | undefined): boolean => it !== undefined && it !== 'sep' && (it.check !== undefined || it.radio !== undefined)

interface MenuState {
  at?: { x: number; y: number }
  items: Entry[]
  /** opened from the keyboard (Menu key, Shift+F10): the first item starts highlighted */
  kbd?: boolean
  show: (at: { x: number; y: number }, items: Entry[], kbd?: boolean) => void
  hide: () => void
  refresh: (token: object | undefined, items: Entry[]) => void
}

const useMenu = create<MenuState>((set) => ({
  items: [],
  show: (at, items, kbd) => set({ at, items, kbd }),
  hide: () => set({ at: undefined, items: [], kbd: false }),
  // only the menu it was built for, and only while that is still open
  refresh: (token, items) => set((s) => (token && s.at === token ? { items } : s))
}))

/** No separator first, last or twice in a row. */
function tidy(entries: Entry[]): Entry[] {
  const out: Entry[] = []
  for (const e of entries) if (e !== 'sep' || (out.length && out[out.length - 1] !== 'sep')) out.push(e)
  while (out[out.length - 1] === 'sep') out.pop()
  return out
}

/** Opens it; what it returns names this menu for refreshMenu. */
export function showMenu(e: { clientX: number; clientY: number; preventDefault(): void }, entries: Entry[], kbd = false): object | undefined {
  e.preventDefault()
  const items = tidy(entries)
  if (!items.length) return undefined
  const at = { x: e.clientX, y: e.clientY }
  useMenu.getState().show(at, items, kbd)
  return at
}

/** New rows for a menu that is open (`token`: what showMenu gave for it); nothing when it was closed meanwhile. */
export const refreshMenu = (token: object | undefined, entries: Entry[]): void => useMenu.getState().refresh(token, tidy(entries))

export const copyItem = (label: string, text: string, icon: LucideIcon = Copy): MenuItem => ({ label, icon, run: () => void api.app.copyText(text) })

const editItem = (label: string, action: EditAction, icon: LucideIcon, hint: string, disabled = false): MenuItem => ({ label, icon, hint, disabled, run: () => void api.app.edit(action) })

/** Items for a file or folder on disk. */
export function pathItems(p: string): Entry[] {
  return [
    { label: tr("Deschide"), icon: FileCode, run: () => void api.app.openLocal(p).catch((err) => useStore.getState().toast(errMsg(err), true)) },
    { label: tr("Arată în Explorer"), icon: FolderOpen, run: () => void api.app.revealPath(p) },
    copyItem(tr("Copiază calea"), p, Link),
    ...[approveItem(p)].flatMap((x) => (x ? [{ ...x, icon: ImageIcon }] : []))
  ]
}

/** The PC's side takes a picture as a data: URL; one read from a file is held here as a blob: until it is needed. */
async function asData(image: string): Promise<string> {
  if (!image.startsWith('blob:')) return image
  const blob = await (await fetch(image)).blob()
  return new Promise((done, fail) => {
    const r = new FileReader()
    r.onload = () => done(String(r.result))
    r.onerror = () => fail(r.error)
    r.readAsDataURL(blob)
  })
}

/** `image`: the picture, or how to get it (a thumbnail reads the whole file only when an item is picked). */
export function imageItems(image: string | (() => Promise<string>), name: string): Entry[] {
  const act = (kind: 'copy' | 'save' | 'open') => () =>
    void Promise.resolve(typeof image === 'string' ? image : image())
      .then(asData)
      .then((data) => api.app.image(kind, data, name))
      .catch((err) => useStore.getState().toast(errMsg(err), true))
  return [
    { label: tr("Copiază imaginea"), icon: Copy, run: act('copy') },
    { label: tr("Salvează imaginea..."), icon: Download, run: act('save') },
    { label: tr("Deschide imaginea"), icon: ImageIcon, run: act('open') }
  ]
}

/** An image on the phone keeps the system's own menu under a held finger (Save to Photos, Copy, Share): Jolty's items act on the PC. */
export const ownImageMenu = (el: Element | null): boolean => onPhone() && Boolean(el?.matches('img'))

export function imageMenu(e: ReactMouseEvent<HTMLElement>, image: string, imageName: string): void {
  e.stopPropagation()
  if (!onPhone()) showMenu(e, imageItems(image, imageName))
}

/** A copy chip: its value, and for a path or a link what can be done with it. */
function chipItems(chip: HTMLElement): Entry[] {
  const text = chipText(chip)
  const kind = chip.dataset.k
  const out: Entry[] = [copyItem(tr("Copiază"), text)]
  if (kind === 'url') out.push({ label: tr("Deschide linkul"), icon: ExternalLink, run: () => void api.app.openLink(text) })
  if (kind === 'path') {
    const { sessions, activeId } = useStore.getState()
    const full = resolvePath(text, sessions.find((x) => x.id === activeId)?.cwd)
    if (full) out.push(copyItem(tr("Copiază ca cale"), quotePath(full), Link), ...pathItems(full).filter((_, i) => i !== 2))
  }
  return out
}

/** A table or a terminal block: the copies the buttons on it offer, also on right-click. */
function blockItems(el: Element): Entry[] {
  const tbl = el.closest('.tbl')?.querySelector('table')
  if (tbl) {
    const rows = [...tbl.rows].map((r) => [...r.cells].map((c) => c.textContent || ''))
    return (['md', 'tsv', 'csv'] as const).map((f) => copyItem(f === 'md' ? tr("Copiază tabelul ca Markdown") : f === 'tsv' ? tr("Copiază tabelul ca TSV (Excel, Sheets)") : tr("Copiază tabelul ca CSV"), tableText(rows, f), Table2))
  }
  const cb = el.closest('.cb')
  const code = cb?.querySelector('pre')?.textContent || ''
  const shell = cb && /^(sh|bash|zsh|shell|console|shell-session|powershell|ps1|pwsh|cmd|bat)$/i.test(cb.querySelector('.cb-lang')?.getAttribute('data-t') || '')
  return shell && code ? [copyItem(tr("Copiază comanda"), shellCommand(code), FileCode)] : []
}

/** What a right-click on `el` offers by itself: text fields, links, files, code and the selected text. */
export function itemsAt(el: Element | null): Entry[] {
  const out: Entry[] = []
  const group = (...g: Entry[]): void => {
    if (out.length && g.length) out.push('sep')
    out.push(...g)
  }
  const field = el?.closest<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"], input[type="search"], input[type="password"], input:not([type])')
  if (field && !field.disabled) {
    const picked = field.selectionStart !== field.selectionEnd
    if (field.readOnly) return picked ? [editItem(tr("Copiază"), 'copy', Copy, 'Ctrl+C'), editItem(tr("Selectează tot"), 'selectAll', TextSelect, 'Ctrl+A')] : [editItem(tr("Selectează tot"), 'selectAll', TextSelect, 'Ctrl+A')]
    return [
      editItem(tr("Anulează"), 'undo', Undo2, 'Ctrl+Z'),
      editItem('Reface', 'redo', Redo2, 'Ctrl+Y'),
      'sep',
      editItem('Taie', 'cut', Scissors, 'Ctrl+X', !picked),
      editItem(tr("Copiază"), 'copy', Copy, 'Ctrl+C', !picked),
      editItem(tr("Lipește"), 'paste', ClipboardPaste, 'Ctrl+V'),
      editItem(tr("Selectează tot"), 'selectAll', TextSelect, 'Ctrl+A')
    ]
  }
  const href = el?.closest('a[href]')?.getAttribute('href') || ''
  if (/^https?:\/\//i.test(href)) {
    group({ label: tr("Deschide linkul"), icon: ExternalLink, run: () => void api.app.openLink(href) }, copyItem(tr("Copiază linkul"), href, Link))
  } else if (href && !href.startsWith('#')) {
    let p = href.replace(/^\/(?=[a-z]:[\\/])/i, '')
    try { p = decodeURIComponent(p) } catch { /* Keep literal percent signs. */ }
    group(...pathItems(p))
  }
  const shown = el?.closest<HTMLElement>('.md-img')?.querySelector<HTMLImageElement>('img[src^="data:image/"]')
  if (shown) group(...imageItems(shown.src, shown.alt || 'imagine'))
  const chip = el?.closest<HTMLElement>('code.cv')
  if (chip) group(...chipItems(chip))
  const path = el?.closest<HTMLElement>('[data-path]')?.dataset.path
  if (path) group(...pathItems(path))
  const selected = window.getSelection()?.toString().trim()
  if (selected) group(copyItem(tr("Copiază"), selected))
  const code = el?.closest('pre')
  if (code && !selected) group(copyItem(tr("Copiază codul"), code.innerText.trim(), FileCode))
  if (el) group(...blockItems(el))
  return out
}

export function ContextMenu() {
  const { at, items, kbd, hide } = useMenu()
  const { shown, state } = usePresence(Boolean(at))
  // what to draw while the menu fades out
  const last = useRef({ at, items })
  if (at) last.current = { at, items }
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number }>()
  const [active, setActive] = useState(-1)
  const placedAt = useRef<object>(undefined)

  // anything nobody built a menu for: what the click landed on decides
  useEffect(() => {
    const onMenu = (e: MouseEvent): void => {
      if (e.defaultPrevented || ownImageMenu(e.target as Element)) return
      showMenu(e, itemsAt(e.target as Element))
    }
    document.addEventListener('contextmenu', onMenu)
    return () => document.removeEventListener('contextmenu', onMenu)
  }, [])

  // placed after it is measured, so it never hangs off the window
  useLayoutEffect(() => {
    // new rows for the same menu: the marked one stays marked
    if (at !== placedAt.current) setActive(kbd ? items.findIndex((it) => it !== 'sep' && !it.disabled) : -1)
    placedAt.current = at
    if (!at) return
    if (!ref.current) return setPos(undefined)
    // the layout size: the opening animation scales the menu (to 20% of its height on Glass), and a scaled rect let it hang off the window
    const { offsetWidth: width, offsetHeight: height } = ref.current
    setPos({ x: Math.max(8, Math.min(at.x, window.innerWidth - width - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - height - 8)) })
  }, [at, items, kbd])

  useEffect(() => {
    if (!at) return
    const usable = (): number[] => items.flatMap((it, i) => (it !== 'sep' && !it.disabled ? [i] : []))
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) hide()
    }
    // the keys go to the menu, not to the text field behind it, whose focus stays where it was
    const onKey = (e: KeyboardEvent): void => {
      const list = usable()
      if (e.key === 'Escape') hide()
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const from = list.indexOf(active)
        setActive(list[(from + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length] ?? -1)
      } else if (active >= 0 && (e.key === 'Enter' || (e.key === ' ' && ticks(items[active])))) {
        const it = items[active]
        if (it === 'sep' || !it.keep) hide()
        if (it !== 'sep' && !it.disabled) it.run()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', hide)
    window.addEventListener('resize', hide)
    window.addEventListener('wheel', hide, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('resize', hide)
      window.removeEventListener('wheel', hide, true)
    }
  }, [at, items, active, hide])

  if (!shown) return null
  const shownAt = last.current.at!
  // in the body, like the image preview: inside #root the menu would sit under anything that opens above it
  return createPortal(
    <div
      className="ctx"
      data-state={state}
      ref={ref}
      role="menu"
      style={{ left: pos?.x ?? shownAt.x, top: pos?.y ?? shownAt.y, visibility: pos ? 'visible' : 'hidden' }}
      // a click on the menu must not take focus or the selection from the page: Cut, Copy and Paste act on it
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {last.current.items.map((it, i) =>
        it === 'sep' ? (
          <div className="ctx-sep" role="separator" key={i} />
        ) : (
          <button
            key={i}
            role={it.check !== undefined ? 'menuitemcheckbox' : it.radio !== undefined ? 'menuitemradio' : 'menuitem'}
            aria-checked={it.check ?? it.radio}
            className={`ctx-item ${active === i ? 'on' : ''}`}
            // aria-disabled, not disabled: a disabled button shows no hover hint, and the hint says why it is off
            aria-disabled={it.disabled || undefined}
            title={it.title}
            onMouseEnter={() => setActive(it.disabled ? -1 : i)}
            onClick={() => {
              if (it.disabled) return
              if (!it.keep) hide()
              it.run()
            }}
          >
            {it.icon && <it.icon size={14} strokeWidth={1.6} />}
            {it.check !== undefined && (it.check ? <SquareCheck size={14} strokeWidth={1.8} /> : <Square size={14} strokeWidth={1.6} />)}
            {it.radio !== undefined && (it.radio ? <CircleDot size={14} strokeWidth={1.8} /> : <Circle size={14} strokeWidth={1.6} />)}
            <span className="ctx-label">{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        )
      )}
    </div>,
    document.body
  )
}
