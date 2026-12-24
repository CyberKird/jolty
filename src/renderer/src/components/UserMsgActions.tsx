import { ArrowUp, AtSign, GitBranch, Pencil, Undo2 } from 'lucide-react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Attachment, BranchPreview, ChatItem } from '@shared/types'
import { msgTime, needsConfirm } from '@shared/branch'
import { dateLocale, tr } from '@shared/i18n'
import { api, errMsg, useStore } from '../store'
import { CopyButton } from './CopyField'
import { draftTextKey } from '../drafts'
import { registerUserActs, runningHint as hintWhileRunning, type UserActs } from './MsgMenu'
import { mentionActive } from './MsgRefs'
import { quoteActive } from './Quote'
import './user-msg-actions.css'

/** What the open chat lends its own messages: without it (a side chat, a pending bubble) only the time and Copy show. */
export interface BranchCtx {
  sessionId: string
  running: boolean
  /** puts text (and pictures) back in the message box */
  restore(text: string, atts: Attachment[]): void
  send(text: string, atts: Attachment[]): Promise<void>
}
export const BranchContext = createContext<BranchCtx | null>(null)

// one clock for every time label: each label redraws itself, the chat does not
let minute = 0
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  timer ??= setInterval(() => {
    minute++
    for (const l of listeners) l()
  }, 30_000)
  return () => {
    listeners.delete(cb)
    if (!listeners.size && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }
}

/** The text goes in a CSS attribute, not a text node: find (Ctrl+F) and selection read the message only. */
function MsgTime({ at }: { at?: number }) {
  useSyncExternalStore(subscribe, () => minute)
  if (!at) return null
  const full = new Date(at).toLocaleString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return <span className="umsg-time" data-t={msgTime(at, Date.now(), dateLocale())} title={full} aria-label={full} />
}

/** The pictures of a sent message as attachments again (only those still held as data: phones get links). */
function picturesOf(item: Extract<ChatItem, { kind: 'user' }>): Attachment[] {
  return (item.images || []).flatMap((img, i) => {
    const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(img.dataUrl)
    return m ? [{ id: `again-${i}`, name: img.name, mime: m[1], data: m[2] }] : []
  })
}

/**
 * Shows a panel that opened in place, whole, without a jump when it already is: the chat first stops following its end (otherwise
 * the next growth would pull the panel up under the header again), and the scroll waits a frame for the layout to settle.
 */
function bringIntoView(el: Element | null | undefined): () => void {
  if (!el) return () => undefined
  el.dispatchEvent(new Event('jolty:hold', { bubbles: true }))
  const id = requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest' }))
  return () => cancelAnimationFrame(id)
}

type Kind = 'undo' | 'edit'
type Ask = { kind: Kind; preview: BranchPreview; text?: string; files: boolean }

/**
 * A message the user sent, with its action row under the bubble: the time, Fork, Undo, Edit and Copy. Shown on hover and focus,
 * always on touch. `children` is the bubble; while editing an editor takes its place.
 */
export function UserMsg({ item, text, children }: { item: Extract<ChatItem, { kind: 'user' }>; text: string; children: ReactNode }) {
  const ctx = useContext(BranchContext)
  const toast = useStore((s) => s.toast)
  const [editing, setEditing] = useState(false)
  const [ask, setAsk] = useState<Ask>()
  const [busy, setBusy] = useState(false)
  const files = item.files?.length || 0
  const pics = (): Attachment[] => picturesOf(item)
  const runningHint = hintWhileRunning()

  const run = async (kind: Kind, withFiles: boolean, edited?: string): Promise<void> => {
    if (!ctx) return
    const r = await api.sessions.undoTo(ctx.sessionId, item.id, withFiles)
    setAsk(undefined)
    setEditing(false)
    const note = r.exact ? '' : ` ${tr("Modelul pornește din nou, cu un rezumat al conversației de până aici.")}`
    if (kind === 'edit') {
      if (note.trim()) toast(note.trim())
      await ctx.send(edited ?? r.text, pics())
      return
    }
    ctx.restore(r.text, pics())
    toast(`${r.files ? tr("Conversația a revenit la acest mesaj, fișierele puse la loc: {n}.", { n: r.files }) : tr("Conversația a revenit la acest mesaj.")}${note}`)
  }

  // the preview says what goes; a small confirm only when files change or much of the chat goes
  const start = async (kind: Kind, edited?: string): Promise<void> => {
    if (!ctx || busy || ctx.running) return
    setBusy(true)
    try {
      const preview = await api.sessions.branchPreview(ctx.sessionId, item.id)
      const restorable = preview.restorable ?? 0
      if (needsConfirm({ messages: preview.messages, files: preview.edited }, restorable) || !preview.exact) setAsk({ kind, preview, text: edited, files: restorable > 0 })
      else await run(kind, false, edited)
    } catch (e) {
      toast(errMsg(e), true)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (): Promise<void> => {
    if (!ask || busy) return
    setBusy(true)
    try {
      await run(ask.kind, ask.files, ask.text)
    } catch (e) {
      toast(errMsg(e), true)
    } finally {
      setBusy(false)
    }
  }

  const fork = async (): Promise<void> => {
    if (!ctx || busy) return
    setBusy(true)
    try {
      const r = await api.sessions.forkAt(ctx.sessionId, item.id)
      // the new chat opens with this message in its box, ready to send as it is or changed
      try { localStorage.setItem(draftTextKey(r.meta.id), r.text) } catch { /* the draft is only a convenience */ }
      const st = useStore.getState()
      await st.loadSessions()
      await st.openSession(r.meta.id)
      toast(r.exact ? tr("Ramură nouă, de dinainte de acest mesaj.") : `${tr("Ramură nouă, de dinainte de acest mesaj.")} ${tr("Modelul pornește din nou, cu un rezumat al conversației de până aici.")}`)
    } catch (e) {
      toast(errMsg(e), true)
    } finally {
      setBusy(false)
    }
  }

  const locked = !ctx || ctx.running
  // the message's menu (MsgMenu.tsx) offers the same fork, undo and edit as this row
  const acts = useRef<UserActs | undefined>(undefined)
  acts.current = ctx ? { fork: () => void fork(), undo: () => void start('undo'), edit: () => { if (!locked) setEditing(true) }, locked } : undefined
  useEffect(() => registerUserActs(item.id, () => acts.current), [item.id])
  return (
    <>
      {editing && ctx ? (
        <Editor
          initial={text}
          files={files}
          busy={busy}
          running={ctx.running}
          onCancel={() => { setEditing(false); setAsk(undefined) }}
          onSubmit={(t) => void start('edit', t)}
        />
      ) : (
        children
      )}
      <div className="umsg-acts" role="toolbar" aria-label={tr("Acțiuni pentru mesaj")} aria-busy={busy || undefined}>
        <MsgTime at={item.at} />
        <span className="umsg-btns">
          <button type="button" className="cp cp-reply" title={tr("Răspunde la acest mesaj")} aria-label={tr("Răspunde la acest mesaj")} onClick={() => quoteActive(text)}>
            <i className="ic ic-reply" aria-hidden />
          </button>
          <button type="button" className="cp cp-mention" title={tr("Menționează mesajul: următorul tău mesaj se va referi la acesta")} aria-label={tr("Menționează mesajul")} onClick={() => mentionActive(item.id)}>
            <AtSign size={13} aria-hidden />
          </button>
          {ctx && (
            <>
              <button type="button" className="cp" title={tr("Ramură nouă de aici: o conversație nouă cu tot ce a fost înainte de acest mesaj")} aria-label={tr("Ramură nouă de aici")} onClick={() => void fork()}>
                <GitBranch size={13} aria-hidden />
              </button>
              <button
                type="button"
                className="cp"
                aria-disabled={locked || undefined}
                title={locked ? `${tr("Revino la acest mesaj")}. ${runningHint}` : tr("Revino la acest mesaj: tot ce a urmat se scoate, iar textul se întoarce în căsuță")}
                aria-label={tr("Revino la acest mesaj")}
                onClick={() => void start('undo')}
              >
                <Undo2 size={13} aria-hidden />
              </button>
              <button
                type="button"
                className="cp"
                aria-disabled={locked || undefined}
                aria-pressed={editing}
                title={locked ? `${tr("Editează și retrimite")}. ${runningHint}` : tr("Editează și retrimite: conversația continuă de aici cu textul nou")}
                aria-label={tr("Editează și retrimite")}
                onClick={() => { if (!locked) setEditing((v) => !v) }}
              >
                <Pencil size={13} aria-hidden />
              </button>
            </>
          )}
          <CopyButton label={tr("Copiază mesajul")} said={tr("Mesaj copiat")} get={() => text} />
        </span>
      </div>
      {ask && <Confirm ask={ask} busy={busy} onFiles={(on) => setAsk({ ...ask, files: on })} onCancel={() => setAsk(undefined)} onConfirm={() => void confirm()} />}
    </>
  )
}

function Editor({ initial, files, busy, running, onCancel, onSubmit }: { initial: string; files: number; busy: boolean; running: boolean; onCancel: () => void; onSubmit: (text: string) => void }) {
  const [value, setValue] = useState(initial)
  const ta = useRef<HTMLTextAreaElement>(null)
  // grows with the text up to a limit, then scrolls
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`
  }, [value])
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
    return bringIntoView(el.closest('.umsg-edit'))
  }, [])
  const can = Boolean(value.trim()) && !busy && !running
  return (
    <div className="msg-user umsg-edit">
      <textarea
        ref={ta}
        value={value}
        aria-label={tr("Editează mesajul")}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (can) onSubmit(value) }
        }}
      />
      {files > 0 && <div className="umsg-note">{tr("Fișierele atașate nu se trimit din nou; atașează-le în căsuță dacă e nevoie.")}</div>}
      <div className="umsg-edit-bar">
        <span className="umsg-keys">{tr("Esc renunță · Ctrl+Enter trimite")}</span>
        <button type="button" className="btn ghost small" onClick={onCancel}>{tr("Renunță")}</button>
        <button type="button" className="btn primary small" disabled={!can} title={running ? tr("Disponibil după ce se termină răspunsul (sau după Stop).") : tr("Trimite (Ctrl+Enter)")} onClick={() => onSubmit(value)}>
          <ArrowUp size={13} aria-hidden /> {tr("Trimite")}
        </button>
      </div>
    </div>
  )
}

function Confirm({ ask, busy, onFiles, onCancel, onConfirm }: { ask: Ask; busy: boolean; onFiles: (on: boolean) => void; onCancel: () => void; onConfirm: () => void }) {
  const p = ask.preview
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('.btn.primary')?.focus({ preventScroll: true })
    return bringIntoView(box.current)
  }, [])
  const n = p.messages
  const what =
    n <= 1 ? tr("Se scoate doar acest mesaj.")
      : n % 100 >= 20 || n % 100 === 0 ? tr("Se scot {n} de mesaje, de la acesta încolo.", { n })
        : tr("Se scot {n} mesaje, de la acesta încolo.", { n })
  return (
    <div
      ref={box}
      className="umsg-confirm"
      role="alertdialog"
      aria-label={ask.kind === 'edit' ? tr("Retrimiți mesajul modificat?") : tr("Revii la acest mesaj?")}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() } }}
    >
      <div className="umsg-confirm-title">{ask.kind === 'edit' ? tr("Retrimiți mesajul modificat?") : tr("Revii la acest mesaj?")}</div>
      <div>{what}</div>
      {(p.restorable ?? 0) > 0 ? (
        <label className="umsg-files">
          <input type="checkbox" checked={ask.files} onChange={(e) => onFiles(e.target.checked)} />
          {tr("Pune la loc și fișierele schimbate de atunci ({n})", { n: p.restorable ?? 0 })}
        </label>
      ) : p.edited.length > 0 ? (
        <div className="umsg-note">{tr("Fișierele schimbate de atunci ({n}) rămân cum sunt: nu există o copie a lor pentru acest mesaj.", { n: p.edited.length })}</div>
      ) : null}
      {!p.exact && <div className="umsg-note">{tr("Acest model nu poate fi întors exact: continuă într-o sesiune nouă, cu un rezumat a ce rămâne.")}</div>}
      <div className="umsg-confirm-bar">
        <button type="button" className="btn ghost small" onClick={onCancel}>{tr("Renunță")}</button>
        <button type="button" className="btn primary small" disabled={busy} onClick={onConfirm}>{ask.kind === 'edit' ? tr("Retrimite") : tr("Revino aici")}</button>
      </div>
    </div>
  )
}
