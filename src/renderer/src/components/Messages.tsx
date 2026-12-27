import { ChevronRight, Paperclip } from 'lucide-react'
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { lockPhase } from './phase'
import { AskedCard } from './AskedCard'
import type { ChatItem, PermissionDecision, PermissionRequest } from '@shared/types'
import { splitQuote } from '@shared/quote'
import { splitRefs } from '@shared/msg-ref'
import { diffText, newContent } from '@shared/copy-values'
import { CopyButton } from './CopyField'
import { FileChips } from './FileChip'
import { changedPaths } from '@shared/file-size'
import { MsgBar } from './MsgBar'
import { TurnFooter } from './TurnFooter'
import { UserMsg } from './UserMsgActions'
import { ChatImage } from './ImageViewer'
import { ToolPics, type ReadImage } from './PathPics'
import { DiffView, Markdown, plainDashes } from './Rich'
import { msgMenuProps } from './MsgMenu'
import { RefChips } from './MsgRefs'
import { tr } from '@shared/i18n'
import { Collapse } from './Collapse'
import { sessionStep } from '@shared/session-steps'
import { useWholeItem, wholeItem } from '../whole-item'
import { useSessionStep } from './SessionStep'
import { toolKind, type ToolKind } from '@shared/steps'
import { asImagePath } from '@shared/image-paths'
import './chat-cards.css'
import { exitMs } from '../usePresence'

// with its QR code maker, only for the chat that asked for it
const ChangeCard = lazy(() => import('./ChangeCards').then((m) => ({ default: m.ChangeCard })))
const ChangeAskCard = lazy(() => import('./ChangeCards').then((m) => ({ default: m.ChangeAskCard })))
const PhoneLinkCard = lazy(() => import('./PhoneLinkCard').then((m) => ({ default: m.PhoneLinkCard })))

type Tool = Extract<ChatItem, { kind: 'tool' }>

export { toolKind, type ToolKind } from '@shared/steps'

const VERB: Record<ToolKind, string> = {
  run: tr("Rulează"),
  read: tr("Citește"),
  edit: tr("Editează"),
  write: tr("Creează"),
  search: tr("Caută"),
  web: 'Web',
  agent: 'Subagent',
  plan: 'Plan',
  other: tr("Unealtă")
}

export function toolVerb(name: string): string {
  return VERB[toolKind(name)]
}

/** The object of the action, without the verb the title starts with. */
export function toolTarget(name: string, title: string, input?: unknown): string {
  const i = (input || {}) as Record<string, unknown>
  const s = (v: unknown): string => (typeof v === 'string' ? v : '')
  const direct = s(i.command) || s(i.file_path) || s(i.notebook_path) || s(i.pattern) || s(i.url) || s(i.query) || s(i.description)
  if (direct) return direct
  const t = title.replace(/^\$ /, '')
  // the verb the engine put before the object, in the interface language
  const verbs = [tr("Citește {str}", { str: '@@' }), tr("Editează {str}", { str: '@@' }), tr("Scrie {str}", { str: '@@' }), tr("Caută fișiere {str}", { str: '@@' }), tr("Caută pe web: {str}", { str: '@@' }), tr("Deschide {str}", { str: '@@' }), tr("Caută \"{str}\"", { str: '@@' }), 'Subagent: ']
  for (const v of verbs) {
    const head = v.split('@@')[0]
    if (head && t.startsWith(head)) return t.slice(head.length).trimStart()
  }
  return t
}

/** The file a tool works on, when it is a full path (the right-click menu can then open it or show it in Explorer). */
function toolFile(t: Tool): string | undefined {
  const i = (t.input || {}) as Record<string, unknown>
  const p = i.file_path || i.notebook_path
  return typeof p === 'string' && /^([a-z]:[\/]|\/)/i.test(p) ? p : undefined
}

/** A finished call that read image files: what its card shows as thumbnails. */
export function readImages(t: ChatItem): ReadImage[] {
  if (t.kind !== 'tool' || t.status !== 'done' || toolKind(t.name) !== 'read') return []
  const i = (t.input || {}) as Record<string, unknown>
  const raw = i.file_path ?? i.path
  const path = typeof raw === 'string' ? asImagePath(raw) : undefined
  return path ? [{ id: t.id, path, src: t.images?.[0] }] : []
}

const FOLD_OUTPUT = 14

/** Long output shows its first lines with a fade; the button opens the rest. Copy always takes all of it. */
function Output({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const lines = useMemo(() => text.split('\n'), [text])
  if (lines.length <= FOLD_OUTPUT + 4) return <pre className="pre">{text}</pre>
  return (
    <div className={`fold ${all ? 'open' : ''}`}>
      <pre className="pre">{all ? text : lines.slice(0, FOLD_OUTPUT).join('\n')}</pre>
      <button type="button" className="fold-btn" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? tr("Restrânge") : tr("Arată tot ({n} linii)", { n: lines.length })}
      </button>
    </div>
  )
}

const ToolRow = memo(function ToolRow({ item }: { item: Tool }) {
  // a message to another conversation: whom it went to and what it said, which is why one opens the steps
  const session = useSessionStep(item)
  const [open, setOpen] = useState(Boolean(session?.prompt))
  const rest = useWholeItem(item, open)
  /** what a copy button gives: from the whole call, also when only a part of it is on this phone yet */
  const copyOf = (pick: (t: Tool) => string | undefined) => (): string | Promise<string> => (item.short ? wholeItem(item).then((t) => pick(t) || '') : pick(item) || '')
  const hasBody = Boolean(item.output || item.diffs?.length || item.images?.length || session?.prompt)
  const state = item.status === 'running' ? tr("rulează") : item.status === 'error' ? tr("eroare") : tr("gata")
  const kind = toolKind(item.name)
  const file = toolFile(item)
  const target = session?.target ?? toolTarget(item.name, item.title, item.input)
  const input = (item.input || {}) as Record<string, unknown>
  const command = kind === 'run' ? (typeof input.command === 'string' && input.command) || target : ''
  const fresh = item.diffs?.length || kind === 'write' || kind === 'edit' ? newContent(item.input, item.diffs) : ''
  const err = item.status === 'error'
  const reads = useMemo(() => readImages(item), [item])
  // the tool's own path is read here, not from `file` (that one only knows forward slashes)
  const changed = useMemo(() => {
    if (kind !== 'write' && kind !== 'edit' && !item.diffs?.length) return []
    const p = input.file_path ?? input.notebook_path
    return changedPaths(typeof p === 'string' ? p : undefined, item.diffs)
  }, [kind, item.input, item.diffs]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`tool ${item.status}`} data-path={file} data-item={item.id}>
      <div className="tool-top">
        <button className="tool-head" onClick={() => hasBody && setOpen(!open)} aria-expanded={open}>
          <span className="tool-verb">{session?.verb ?? toolVerb(item.name)}</span>
          <span className="tool-target">{open && session ? session.names : target}</span>
          <span className="tool-state" style={{ color: item.status === 'running' ? 'var(--volt)' : err ? 'var(--critical)' : 'var(--grey-2)' }}>
            {state}
          </span>
          <span className="tool-state faint">{hasBody ? (open ? '−' : '+') : ''}</span>
        </button>
        <span className="tool-acts">
          {session?.prompt ? <CopyButton label={tr("Copiază mesajul")} said={tr("Mesaj copiat")} get={copyOf((t) => sessionStep(t)?.prompt)} /> : null}
          {command ? <CopyButton label={tr("Copiază comanda")} said={tr("Comandă copiată")} get={copyOf((t) => (t.input as { command?: string } | undefined)?.command || command)} /> : file ? <CopyButton label={tr("Copiază calea")} said={tr("Cale copiată")} get={() => file} /> : null}
          {item.output ? <CopyButton icon="file" label={err ? tr("Copiază eroarea") : tr("Copiază rezultatul")} said={err ? tr("Eroare copiată") : tr("Rezultat copiat")} get={copyOf((t) => t.output)} /> : null}
        </span>
      </div>
      {item.status === 'done' && changed.length ? <FileChips itemId={item.id} paths={changed} /> : null}
      {reads.length ? <ToolPics reads={reads} /> : null}
      <Collapse open={open && hasBody}>
        <div className="tool-body">
          {err && item.output ? (
            <div className="tool-bar">
              <CopyButton text={tr("Copiază eroarea")} done={tr("Copiat")} label={tr("Copiază eroarea")} said={tr("Eroare copiată")} get={copyOf((t) => t.output)} />
            </div>
          ) : null}
          {item.diffs?.length || fresh ? (
            <div className="tool-bar">
              {item.diffs?.length ? <CopyButton text={tr("Copiază diff-ul")} done={tr("Copiat")} label={tr("Copiază diff-ul")} said={tr("Diff copiat")} get={copyOf((t) => diffText(t.diffs || []))} /> : null}
              {fresh ? <CopyButton text={tr("Copiază conținutul nou")} done={tr("Copiat")} label={tr("Copiază conținutul nou al fișierului")} said={tr("Conținut copiat")} get={copyOf((t) => newContent(t.input, t.diffs))} /> : null}
            </div>
          ) : null}
          {item.images?.length ? (
            <div className="images tool-images">
              {item.images.map((src, i) => (
                <ChatImage key={i} src={src} name={target.split(/[\\/]/).pop() || `imagine-${i + 1}`} />
              ))}
            </div>
          ) : null}
          {item.diffs?.length ? <DiffView diffs={item.diffs} /> : null}
          {session?.prompt ? <Output text={session.prompt} /> : null}
          {item.output && !(session?.prompt && !err) ? <Output text={item.output} /> : null}
          {item.short ? (
            <button type="button" className="fold-btn" disabled={!rest.failed} onClick={rest.again}>
              {rest.failed ? tr("Restul nu a ajuns de la PC. Încearcă din nou") : tr("Se încarcă restul de pe PC")}
            </button>
          ) : null}
        </div>
      </Collapse>
    </div>
  )
})

// the thoughts the reader opened stay open, live and after the model is done, for as long as the app is open
const thoughtsOpen = new Set<string>()
const handed = new Set<string>()
/** A thought the reader opened that a card of steps has just taken in: the card opens once, so the thought stays in sight. */
export function takeOpenedThought(id: string): boolean {
  if (!thoughtsOpen.has(id) || handed.has(id)) return false
  handed.add(id)
  return true
}

/**
 * The thinking while it arrives: "Thinking..." with a sheen of the theme accent passing over the letters. A click opens the thought
 * itself, whole and readable, following its newest line unless the user scrolled up to read; it stays open once the model is done.
 */
function LiveThought({ id, text }: { id: string; text: string }) {
  const [open, setOpen] = useState(() => thoughtsOpen.has(id))
  const ref = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [text, open])
  const toggle = (): void => {
    if (open) thoughtsOpen.delete(id)
    else thoughtsOpen.add(id)
    setOpen(!open)
  }
  const has = Boolean(text.trim())
  const shimmer = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => lockPhase(shimmer.current, 'think'), [])
  return (
    <div className={`reasoning reasoning-live ${open ? 'think-open' : ''}`}>
      <button type="button" className="think-head" aria-expanded={has ? open : undefined} disabled={!has} onClick={toggle} title={has ? (open ? tr("Ascunde raționamentul") : tr("Arată raționamentul")) : undefined}>
        <span ref={shimmer} className="think-shimmer" role="status">
          {tr("Se gândește…")}
          <span className="think-sheen" aria-hidden="true">
            <span>{tr("Se gândește…")}</span>
          </span>
        </span>
        {has && <ChevronRight size={14} className="think-chev" aria-hidden="true" />}
      </button>
      {open && has && (
        <div
          className="body"
          ref={ref}
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
        >
          {plainDashes(text)}
        </div>
      )}
    </div>
  )
}

function Reasoning({ id, text, live }: { id: string; text: string; live: boolean }) {
  const [open, setOpen] = useState(() => thoughtsOpen.has(id))
  if (!text.trim() && !live) return null
  if (live) return <LiveThought id={id} text={text} />

  return (
    <details
      className="reasoning"
      open={open}
      onToggle={(e) => {
        const on = (e.target as HTMLDetailsElement).open
        if (on) thoughtsOpen.add(id)
        else thoughtsOpen.delete(id)
        setOpen(on)
      }}
    >
      <summary>{tr("Raționament {v0}", { v0: open ? '−' : '+' })}</summary>
      {text && <div className="body">{plainDashes(text)}</div>}
    </details>
  )
}

export const MessageItem = memo(function MessageItem({ item, live, streaming = false }: { item: ChatItem; live: boolean; streaming?: boolean }) {
  switch (item.kind) {
    case 'user': {
      // Jolty woke this chat because a session it started ended: a quiet note, not a message the user wrote
      if (item.auto) return <div className="msg-notice info msg-wake" data-item={item.id}>{plainDashes(item.text)}</div>
      const { refs, body: rest } = splitRefs(item.text)
      const { quote, body } = splitQuote(rest)
      return (
        <div className="msg-row umsg" data-item={item.id} {...msgMenuProps('user', item.id, body)}>
          <UserMsg item={item} text={body}>
          <div className="msg-user">
          <RefChips refs={refs} />
          {quote && (
            <div className="msg-quote" title={tr("Clic pentru tot citatul")} onClick={(e) => getSelection()?.isCollapsed !== false && e.currentTarget.toggleAttribute('data-open')}>
              {quote}
            </div>
          )}
          {body && <div className="message-text">{body}</div>}
          {(item.images?.length || item.files?.length) ? (
            <div className="message-attachments">
              {item.images?.length ? (
                <div className="images">
                  {item.images.map((img, i) => (
                    <ChatImage key={i} src={img.dataUrl} name={img.name} />
                  ))}
                </div>
              ) : null}
              {item.files?.length ? <div className="message-files">{item.files.map((file, i) => <span key={`${file.name}-${i}`} title={file.mime}><Paperclip size={11} />{file.name}</span>)}</div> : null}
            </div>
          ) : null}
          </div>
          </UserMsg>
        </div>
      )
    }
    case 'assistant':
      return item.text.trim() ? (
        <div className="msg-assistant" data-item={item.id} {...msgMenuProps('agent', item.id, item.text)}>
          <Markdown text={item.text} streaming={streaming} />
          {!streaming && <MsgBar id={item.id} text={item.text} markdown={item.text} />}
          {!streaming && item.turn && <TurnFooter turn={item.turn} />}
        </div>
      ) : null
    case 'reasoning':
      return <Reasoning id={item.id} text={item.text} live={live} />
    case 'tool':
      return <ToolRow item={item} />
    case 'notice':
      if (item.card === 'phone')
        return (
          <Suspense fallback={<div className={`msg-notice ${item.level}`}>{item.text}</div>}>
            <PhoneLinkCard id={item.id} />
          </Suspense>
        )
      if (item.card === 'asked' && item.asked) return <AskedCard id={item.id} asked={item.asked} />
      if (item.card === 'change' && item.change)
        return (
          <Suspense fallback={<div className="msg-notice info">{item.text}</div>}>
            <ChangeCard change={item.change} text={item.text} />
          </Suspense>
        )
      return <div className={`msg-notice ${item.level}`}>{plainDashes(item.text)}</div>
  }
})

export function PermissionCard({ req, onDecide: decideNow }: { req: PermissionRequest; onDecide: (d: PermissionDecision) => void }) {
  const isPlan = Boolean(req.plan)
  // the card plays its exit, then the answer goes out (a double click answers once)
  const [leaving, setLeaving] = useState(false)
  const onDecide = (d: PermissionDecision): void => {
    if (leaving) return
    setLeaving(true)
    window.setTimeout(() => decideNow(d), exitMs() + 20)
  }
  if (req.change)
    return (
      <Suspense fallback={null}>
        <ChangeAskCard ask={req.change} leaving={leaving} onDecide={onDecide} />
      </Suspense>
    )
  return (
    <div className="permission" data-state={leaving ? 'closed' : 'open'} role="alertdialog" aria-label={tr("Cerere de aprobare")}>
      <div className="row" style={{ alignItems: 'baseline', marginBottom: 6 }}>
        <div className="permission-title">{isPlan ? tr("Aprobi planul?") : tr("Permiți?")}</div>
        <span className="tag volt">{toolVerb(req.toolName)}</span>
      </div>
      <div className="target">{req.title.replace(/^\$ /, '$ ')}</div>
      {(req.plan || req.diffs?.length || req.detail) && (
        <div className="body">
          {req.plan ? (
            <div style={{ padding: '14px 16px' }}>
              <Markdown text={req.plan} />
            </div>
          ) : req.diffs?.length ? (
            <DiffView diffs={req.diffs} />
          ) : (
            <pre className="pre">{req.detail}</pre>
          )}
        </div>
      )}
      <div className="row">
        <button className="btn primary" onClick={() => onDecide('allow')}>
          {isPlan ? tr("Aprobă planul") : tr("Permite")}
        </button>
        {req.canAllowForSession && (
          <button className="btn" onClick={() => onDecide('allowSession')}>
            {req.sessionLabel || tr("Mereu în sesiune")}
          </button>
        )}
        <div className="spacer" />
        <button className="btn ghost danger" onClick={() => onDecide('deny')}>
         {tr("Refuză")}
        </button>
      </div>
    </div>
  )
}
