// The menu of a message in the chat, the user's own and the agent's: right click, the Menu key or Shift+F10 on a focused
// message, or a long press on a touch screen. It keeps what the spot under the pointer offers by itself (a link, a path, a code
// block, the selected text: ContextMenu.tsx itemsAt), then adds what can be done with the message: reply, mention, ask in the
// side chat, copy, and on the user's own messages fork, undo and edit (off while the agent runs, with the same hint as the row).
import { AtSign, FileCode, FileText, GitBranch, MessagesSquare, Pencil, Reply, Scale, TextSelect, Undo2 } from 'lucide-react'
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react'
import { tr } from '@shared/i18n'
import { lastCodeBlock, shownText } from '../copy'
import { useStore } from '../store'
import { copyItem, itemsAt, ownImageMenu, showMenu, type Entry } from './ContextMenu'
import { councilHint, openCouncil } from './Council'
import { mentionActive } from './MsgRefs'
import { quoteActive } from './Quote'
import { plainDashes } from './Rich'
import { askInSide } from './SideChat'

/** what the action row of one of the user's messages lends its menu (UserMsgActions.tsx registers it) */
export interface UserActs {
  fork(): void
  undo(): void
  edit(): void
  /** the agent runs: undo and edit wait */
  locked: boolean
}
const userActs = new Map<string, () => UserActs | undefined>()
export function registerUserActs(id: string, get: () => UserActs | undefined): () => void {
  userActs.set(id, get)
  return () => {
    if (userActs.get(id) === get) userActs.delete(id)
  }
}

export const runningHint = (): string => tr("Disponibil după ce se termină răspunsul (sau după Stop).")

type Kind = 'user' | 'agent'

/** the selected text, when the selection lies inside `row` */
function selectionIn(row: Element): string {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return ''
  const r = sel.getRangeAt(0)
  return row.contains(r.commonAncestorContainer) ? sel.toString().trim() : ''
}

const bodyOf = (row: Element, kind: Kind): HTMLElement | null => row.querySelector<HTMLElement>(kind === 'user' ? '.message-text' : '.md')

/** The entries for message `id`: `text` is what the message says (the user's own words, or the agent's Markdown). */
export function messageEntries(row: HTMLElement, target: Element, kind: Kind, id: string, text: string): Entry[] {
  const selected = selectionIn(row)
  // an agent's own conversation is read-only and has no message box: nothing to reply or mention from
  const agent = Boolean(row.closest('.agent-view'))
  const main = !row.closest('.side-chat')
  const activeId = useStore.getState().activeId
  const quoted = selected || text
  const shown = kind === 'agent' ? plainDashes(text) : ''
  const code = shown ? lastCodeBlock(shown) : ''
  const plain = shownText(bodyOf(row, kind)) || text.trim()
  const acts = kind === 'user' && main ? userActs.get(id)?.() : undefined
  const locked = acts?.locked ?? true
  const out: Entry[] = [
    ...itemsAt(target),
    'sep'
  ]
  if (!agent) out.push({ label: selected ? tr("Răspunde la selecție") : tr("Răspunde la acest mesaj"), icon: Reply, run: () => quoteActive(quoted) })
  if (main) {
    if (!agent) out.push({ label: tr("Menționează mesajul"), title: tr("Menționează mesajul: următorul tău mesaj se va referi la acesta"), icon: AtSign, run: () => mentionActive(id) })
    if (activeId) out.push({ label: tr("Întreabă în conversația laterală"), icon: MessagesSquare, run: () => askInSide(activeId, quoted) })
    if (activeId && kind === 'agent' && !agent) out.push({ label: tr("Întreabă alt model"), title: councilHint(), icon: Scale, run: () => openCouncil(id) })
  }
  out.push('sep')
  if (plain) out.push(copyItem(tr("Copiază mesajul"), plain))
  if (shown) out.push(copyItem(tr("Copiază ca Markdown"), shown, FileText))
  if (code) out.push(copyItem(tr("Copiază ultimul bloc de cod"), code, FileCode))
  const body = bodyOf(row, kind)
  if (body) {
    out.push({
      label: tr("Selectează tot"),
      icon: TextSelect,
      run: () => {
        const range = document.createRange()
        range.selectNodeContents(body)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(range)
      }
    })
  }
  if (acts) {
    out.push(
      'sep',
      { label: tr("Ramură nouă de aici"), icon: GitBranch, run: acts.fork },
      { label: tr("Revino la acest mesaj"), icon: Undo2, disabled: locked, title: locked ? runningHint() : undefined, run: acts.undo },
      { label: tr("Editează și retrimite"), icon: Pencil, disabled: locked, title: locked ? runningHint() : undefined, run: acts.edit }
    )
  }
  return out
}

// the Menu key also fires a contextmenu of its own after the keydown: one menu, not two
let kbdAt = 0
// a long press opened the menu: the contextmenu and click that follow it belong to the press
let pressAt = 0
let press: { timer: number; x: number; y: number } | undefined
const cancelPress = (): void => {
  if (press) window.clearTimeout(press.timer)
  press = undefined
}

/** text fields keep their own menu (the editor of a message lives inside its row); so do images on the phone and the big preview, whose events reach the row */
const ownMenu = (el: Element): boolean => ownImageMenu(el) || Boolean(el.closest('textarea, input, select, .umsg-confirm, .lightbox'))

/** The handlers a message row needs for its menu. */
export function msgMenuProps(kind: Kind, id: string, text: string) {
  const open = (row: HTMLElement, target: Element, at: { clientX: number; clientY: number }, kbd = false): void =>
    void showMenu({ ...at, preventDefault: () => undefined }, messageEntries(row, target, kind, id, text), kbd)
  return {
    tabIndex: 0,
    'aria-keyshortcuts': 'Shift+F10',
    onContextMenu: (e: MouseEvent<HTMLElement>): void => {
      cancelPress()
      if (ownMenu(e.target as Element)) return
      e.preventDefault()
      if (Date.now() - kbdAt < 600 || Date.now() - pressAt < 800) return
      open(e.currentTarget, e.target as Element, e)
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>): void => {
      if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return
      const target = e.target as Element
      if (ownMenu(target)) return
      e.preventDefault()
      e.stopPropagation()
      kbdAt = Date.now()
      const row = e.currentTarget
      const box = (target instanceof HTMLElement && target !== row ? target : bodyOf(row, kind) || row).getBoundingClientRect()
      open(row, target, { clientX: box.left + Math.min(24, box.width / 2), clientY: Math.min(box.bottom, box.top + 28) }, true)
    },
    onPointerDown: (e: PointerEvent<HTMLElement>): void => {
      if (e.pointerType !== 'touch' || ownMenu(e.target as Element)) return
      cancelPress()
      const row = e.currentTarget
      const target = e.target as Element
      const at = { clientX: e.clientX, clientY: e.clientY }
      press = {
        x: e.clientX,
        y: e.clientY,
        timer: window.setTimeout(() => {
          press = undefined
          // a long press that started a text selection is the phone's own: its handles and menu stay
          if (selectionIn(row)) return
          pressAt = Date.now()
          open(row, target, at)
        }, 550)
      }
    },
    onPointerMove: (e: PointerEvent<HTMLElement>): void => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress()
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onClickCapture: (e: MouseEvent<HTMLElement>): void => {
      if (Date.now() - pressAt < 800) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
  }
}
