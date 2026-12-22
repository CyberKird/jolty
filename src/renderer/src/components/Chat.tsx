import { ArrowRight, ArrowUp, ClipboardList, FolderOpen, GitFork, Globe, Loader2, MessageSquareDashed, Monitor, RotateCcw, Paperclip, PanelRightClose, PanelRightOpen, Power, Sparkles, Square, Undo2, X } from 'lucide-react'
import { Fragment, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { assess, recommend } from '@shared/complexity'
import { secretHint } from '@shared/secrets'
import { personalHint } from '@shared/personal'
import { usageRisk } from '@shared/usage-risk'
import type { AppSettings, Attachment, ChatItem, ModelOption, PermissionMode, Profile, SessionMeta } from '@shared/types'
import { hasJoltyBrowser, hasJoltyComputer, hasJoltyTools, isAcp } from '@shared/types'
import { sameProvider } from '@shared/provider'
import { api, basename, compactBefore, compactFirst, ENGINE_LABEL, errMsg, levelColor, resetIn, setCompactFirst, timeAgo, useStore } from '../store'
import { ChatImage, MessageItem, PermissionCard, QuestionCard } from './Messages'
import { CopyButton } from './CopyField'
import { useWindowedItems } from './useWindowedItems'
import { useStickToBottom } from './useStickToBottom'
import { FindBar } from './FindBar'
import { BrowserMenu, DEFAULT_MODE, modesFor, ModelPicker, ModePicker, OPEN_MODES, useAllModels, type ModelGroup } from './ModelPicker'
import { MentionMenu, useMentions } from './Mentions'
import { ToolsMenu } from './ToolsMenu'
import { ConnectorsMenu } from './ConnectorsMenu'
import { GithubMenu } from './GithubMenu'
import { PowerMenu } from './PowerMenu'
import { withQuote } from '@shared/quote'
import { splitRefs, withRefs } from '@shared/msg-ref'
import { ChatTools } from './ChatTools'
import { QuoteBar } from './Quote'
import { MentionBar, RefChips } from './MsgRefs'
import { SelectionPopup } from './SelectionPopup'
import { CompactStrip, LimitStrip, TaskStrip, UpdateStrip, VerificationStrip } from './Tasks'
import { PingStrip } from './PingStrip'
import { getLang, tr } from '@shared/i18n'
import { Liquid } from './Liquid'
import { VoiceButton } from './VoiceButton'
import { AwaitingStatus, useAwaiting, WorkStatus } from './WorkStatus'
import { endKindNow, markStopped, type EndKind } from './OrbitDots'
import { StepsGroup } from './Steps'
import { AgentsDock } from './AgentsDock'
import { PlanInline, usePlanSpots } from './PlanInline'
import { isPlanTool } from '@shared/plan-marks'
import { cardLive, stepRuns } from '@shared/steps'
import { usePttSetting } from '../dictation'
import './composer-status.css'
import { Trans } from './Trans'
import { OwnKeyStrip } from './Welcome'
import { usePresence, useSettled } from '../usePresence'
import { useShallow } from 'zustand/shallow'
import { SideChat, SideChatButton } from './SideChat'
import { MachineChip } from './MachineChip'
import { BranchContext, type BranchCtx } from './UserMsgActions'
import { attachmentUrl, clearDraft, draftAtts, draftTextKey, draftView, setDraftAtts, setDraftView } from '../drafts'

const EMPTY: ChatItem[] = []

type QueuedMessage = { id: string; text: string; atts: Attachment[]; parallel?: boolean }

// ---------------------------------------------------------------------------
// Images: pasted, dropped or picked, downscaled so they stay light
// ---------------------------------------------------------------------------
/** Re-encodes a picture as PNG or JPEG (the only kinds every engine takes), at most 1600 px and under the 5 MB the Claude API accepts.
 *  Returns undefined when Chromium cannot draw it (HEIC, TIFF, a broken file, an SVG without a size): it then goes as a plain file. */
async function toAttachment(file: File): Promise<Attachment | undefined> {
  // decode via a data: URL, not blob: + <img>: CSP img-src is 'self' data: only
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(tr("fișierul nu a putut fi citit")))
    reader.readAsDataURL(file)
  })
  const img = await new Promise<HTMLImageElement | undefined>((resolve) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => resolve(undefined)
    i.src = src
  })
  if (!img || !img.naturalWidth || !img.naturalHeight) return undefined
  const encode = (max: number, mime: string, quality: number): string => {
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')!
    // JPEG has no transparency: a see-through screenshot gets white behind it, not black
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL(mime, quality).split(',')[1] || ''
  }
  let mime = file.type === 'image/png' && file.size < 1.5e6 ? 'image/png' : 'image/jpeg'
  let data = encode(1600, mime, 0.9)
  // base64 is 4/3 of the bytes: keep the picture well under 5 MB
  const LIMIT = 6.4e6
  if (data.length > LIMIT) {
    mime = 'image/jpeg'
    data = encode(1600, mime, 0.85)
  }
  for (const max of [1280, 1024] as const) if (data.length > LIMIT) data = encode(max, mime, 0.82)
  if (!data) return undefined
  const base = (file.name || tr("imagine")).replace(/\.[^.]+$/, '')
  return { id: crypto.randomUUID(), name: `${base}.${mime === 'image/png' ? 'png' : 'jpg'}`, mime, data }
}

export function ProfileDot({ profile, size = 7 }: { profile?: Profile; size?: number }) {
  return <span className="dot" style={{ width: size, height: size, background: profile?.color || 'var(--grey-2)' }} />
}

// ---------------------------------------------------------------------------
// Suggestion strip: task complexity -> model and effort
// ---------------------------------------------------------------------------
function Advice({ text, images, groups, profileId, model, effort, onApply }: {
  text: string
  images: number
  groups: ModelGroup[]
  profileId?: string
  model?: string
  effort?: string
  onApply: (profileId: string, model: string, effort: string | undefined) => void
}) {
  const deferred = useDeferredValue(text)
  const limits = useStore((s) => s.limits)
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    void api.app.settings().then((s) => setEnabled(s.modelAdvice === true))
  }, [])
  const a = useMemo(() => (enabled ? assess(deferred, images) : undefined), [enabled, deferred, images])
  const r = useMemo(
    () => (a && profileId ? recommend(a, groups, { profileId, modelId: model, effort }, limits) : undefined),
    [a, groups, profileId, model, effort, limits]
  )
  // silent while the current choice fits: the strip only appears when something is clearly off
  if (!a || !r || r.kind === 'none') return null
  const t = r.target
  const other = t && t.profileId !== profileId
  return (
    <div className={`advice ${r.kind}`} aria-live="polite">
      <span className="advice-why" title={a.reasons.join(' · ')}>
        {r.text}
      </span>
      <span className="spacer" />
      {t && (
        <button
          className="advice-apply"
          title={other ? tr("Conversația continuă în {profileName}, cu istoricul ei", { profileName: t.profileName }) : undefined}
          onClick={() => onApply(t.profileId, t.model.id, t.effort)}
        >
          {other ? `${t.profileName} · ` : ''}
          {t.model.label}
          {t.effort ? ` · ${t.effort}` : ''}
          <ArrowRight size={12} />
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------
const NO_PROFILES: Profile[] = []

interface ComposerProps {
  sessionId?: string
  running: boolean
  /** false: nothing was sent (no project folder yet, the chat did not start), so the message goes back into the box */
  onSend: (text: string, attachments: Attachment[], parallel?: boolean) => Promise<void | boolean> | void | boolean
  /** while the model works: the message waits in the conversation, like the pending turn it becomes */
  onQueue?: (text: string, attachments: Attachment[], parallel?: boolean) => void
  /** a queued message taken back for editing: the box gets its text and files again */
  restore?: { text: string; atts: Attachment[]; nonce: number }
  onStop?: () => void
  profiles: Profile[]
  /** models already loaded by the parent; loaded here when not given */
  groups?: ModelGroup[]
  profileId?: string
  model?: string
  /** a model from any profile; the parent decides what switching profile means */
  onPick: (profileId: string, model: string, effort?: string) => void
  otherProfileHint?: string
  effort?: string
  onEffort: (e: string) => void
  mode: PermissionMode
  onMode: (m: PermissionMode) => void
  browser?: boolean
  onBrowser: (on: boolean) => void
  computer?: boolean
  onComputer: (on: boolean) => void
  /** connectors (MCP servers) switched off for this chat; only an existing Claude chat can switch them */
  mcpOff?: string[]
  onMcpOff?: (names: string[]) => void
  /** temporary chat: chosen before the first message, shown as locked once the chat exists */
  temporary?: boolean
  onTemporary?: (on: boolean) => void
  cwd?: string
  onCwd?: () => void
  seed?: string
  /** strips that sit on the box: inside its wrap, so a floating (glass) box carries them and its height counts them */
  above?: ReactNode
}

function Composer(p: ComposerProps) {
  const engine = p.profiles.find((profile) => profile.id === p.profileId)?.engine
  const awaiting = useAwaiting(p.sessionId ?? '')
  // the task strip above shows the turn's clock itself (Tasks.tsx)
  const hasPlan = useStore((s) => Boolean(p.sessionId && s.plans[p.sessionId]?.length))
  // the working line, and a moment after its turn ends (the end beat): only the line that was drawn when the turn ended stays for it
  const showWork = Boolean(p.sessionId && p.running && !hasPlan)
  const [beat, setBeat] = useState<{ id?: string; was: boolean; ending?: EndKind }>({ id: p.sessionId, was: showWork })
  if (beat.id !== p.sessionId || beat.was !== showWork) {
    const ended = beat.id === p.sessionId && beat.was && !p.running && p.sessionId
    setBeat({ id: p.sessionId, was: showWork, ending: ended ? endKindNow(ended, useStore.getState().status[ended]) : undefined })
  }
  const endBeat = useCallback(() => setBeat((b) => (b.ending ? { ...b, ending: undefined } : b)), [])
  const [connectors, setConnectors] = useState<string[]>([])
  const canMcp = engine === 'claude' && Boolean(p.onMcpOff)
  useEffect(() => {
    if (canMcp) void api.sessions.connectors().then(setConnectors).catch(() => setConnectors([]))
  }, [canMcp, p.sessionId])
  // what is typed stays through a switch of chat, a new chat and a restart; a temporary chat keeps it in memory only
  const draftStore = p.temporary ? sessionStorage : localStorage
  const draftKey = draftTextKey(p.sessionId)
  const [text, setText] = useState(() => {
    try {
      return draftStore.getItem(draftKey) || ''
    } catch { return '' }
  })
  // the files and pictures stay in memory (drafts.ts) while the box is gone: another chat, the settings, and back
  const [atts, setAtts] = useState<Attachment[]>(() => draftAtts(draftKey))
  const [dragging, setDragging] = useState(false)
  const [improving, setImproving] = useState(false)
  // one slot above the box for what "improve" has to say: a newer message replaces the old one, it stays until closed or the next send
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const powerArmed = useStore((s) => s.power.armed)
  const [powerOpen, setPowerOpen] = useState(false)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const ptt = usePttSetting()
  const fileRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  // the glass themes let the chat scroll under the box (theme-glass.css): the messages keep this much room at the bottom
  useEffect(() => {
    const el = wrapRef.current
    const main = el?.parentElement
    if (!el || !main) return
    const set = (): void => main.style.setProperty('--composer-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => {
      ro.disconnect()
      main.style.removeProperty('--composer-h')
    }
  }, [])
  const loaded = useAllModels(p.groups ? NO_PROFILES : p.profiles)
  const groups = p.groups || loaded
  const toast = useStore((s) => s.toast)
  const [caret, setCaret] = useState(0)
  const mentions = useMentions(text, caret, p.cwd, p.sessionId)
  // a hint, not a block: what is typed here goes to the provider of the chosen profile, unless that profile is local
  const sendProfile = p.profiles.find((x) => x.id === p.profileId)
  const secret = sendProfile && !sendProfile.local ? secretHint(text) : undefined
  // someone else's personal data going to a route that may keep it: one line, only when it is true
  const sendGroup = groups.find((g) => g.profile.id === p.profileId)
  const sendModel = sendGroup?.models.find((m) => m.id === p.model || m.alias === p.model) || sendGroup?.models.find((m) => m.isDefault)
  const sendPrivacy = sendGroup?.privacy?.[sendModel?.id || '']
  const personal = sendPrivacy && !sendPrivacy.allZdr ? personalHint(text) : undefined
  const costNote = usageRisk(text, atts.filter((a) => a.mime.startsWith('image/')).length, atts.filter((a) => a.mime.startsWith('video/')).length)
  // the box no longer keeps the waiting list: the conversation shows it, so what waits reads like a message
  const stop = (): void => {
    p.onStop?.()
  }

  useEffect(() => {
    try {
      if (text) draftStore.setItem(draftKey, text)
      else draftStore.removeItem(draftKey)
      // the temporary switch moves the draft: it must not stay on disk
      if (p.temporary) localStorage.removeItem(draftKey)
    } catch { /* a full or blocked storage only loses the draft */ }
  }, [text, draftKey, draftStore, p.temporary])

  useEffect(() => {
    setDraftAtts(draftKey, atts)
  }, [atts, draftKey])

  // the cursor and the scroll of a long draft come back too; only when the box is left, not on every key
  useLayoutEffect(() => {
    const ta = taRef.current
    const v = draftView(draftKey)
    if (ta && v && ta.value) {
      ta.setSelectionRange(v.start, v.end)
      ta.scrollTop = v.scroll
    }
    return () => {
      if (!ta) return
      setDraftView(draftKey, ta.value ? { start: ta.selectionStart, end: ta.selectionEnd, scroll: ta.scrollTop } : undefined)
    }
  }, [draftKey])

  useEffect(() => {
    if (p.seed) {
      setText(p.seed)
      taRef.current?.focus()
    }
  }, [p.seed])

  useEffect(() => {
    if (!p.restore) return
    setText(p.restore.text)
    setAtts(p.restore.atts)
    setNotice(null)
    requestAnimationFrame(() => taRef.current?.focus())
  }, [p.restore])

  useEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 260) + 'px'
  }, [text])

  const addFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return
      const room = Math.max(0, 8 - atts.length)
      if (files.length > room) toast(tr("Maximum 8 fișiere per mesaj."), true)
      const converted: Attachment[] = []
      for (const file of files.slice(0, room)) {
        try {
          if (file.type.startsWith('image/')) {
            const image = await toAttachment(file)
            if (image) {
              converted.push(image)
              continue
            }
            // a picture Chromium cannot draw (HEIC, TIFF...) still goes, as a file the model opens with its tools
          }
          const localPath = api.files.path(file)
          if (localPath) {
            converted.push({ id: crypto.randomUUID(), name: file.name, mime: file.type || 'application/octet-stream', path: localPath, size: file.size })
          } else if (file.size <= 16 * 1024 * 1024) {
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
              reader.onerror = () => reject(reader.error)
              reader.readAsDataURL(file)
            })
            converted.push({ id: crypto.randomUUID(), name: file.name, mime: file.type || 'application/octet-stream', data, size: file.size })
          } else {
            toast(tr("{name}: lipește un fișier sub 16 MB sau alege-l de pe disc.", { name: file.name }), true)
          }
        } catch (err) { toast(`${file.name}: ${errMsg(err)}`, true) }
      }
      setAtts((a) => [...a, ...converted].slice(0, 8))
    },
    [toast, atts.length]
  )

  // parallel: the same message, plus an instruction for the model to split the job into sessions (hidden from the chat)
  const submit = async (parallel = false): Promise<void> => {
    const own = text.trim()
    if (improving || (!own && !atts.length)) return
    if (parallel && (!own || !hasJoltyTools(engine))) return
    setNotice(null)
    const store = useStore.getState()
    const quote = p.sessionId ? store.quotes[p.sessionId] : undefined
    const refs = p.sessionId ? store.mentions[p.sessionId] : undefined
    const t = own ? withRefs(refs, withQuote(quote, own), getLang() === 'ro' ? 'ro' : 'en') : own
    if (quote && own && p.sessionId) store.setQuote(p.sessionId, undefined)
    if (refs?.length && own && p.sessionId) store.dropMention(p.sessionId)
    setText('')
    // at once, not on the next render: a new chat unmounts this box before the effect would run
    try { draftStore.removeItem(draftKey) } catch { /* nothing to remove */ }
    const a = atts
    setAtts([])
    clearDraft(draftKey)
    // Claude Code takes a message in the middle of a turn and reads it at once (steer); the other engines refuse it, so it waits
    if (p.running && p.onQueue && engine !== 'claude') {
      p.onQueue(t, a, parallel || undefined)
      return
    }
    if ((await p.onSend(t, a, parallel || undefined)) === false) {
      setText((cur) => cur || own)
      setAtts((cur) => (cur.length ? cur : a))
    }
  }

  // the box is read-only while the model rewrites it; the result goes in as a paste over the old text, so Ctrl+Z brings the old one back
  const improve = async (): Promise<void> => {
    const ta = taRef.current
    const original = text
    if (!ta || improving || !original.trim()) return
    setImproving(true)
    setNotice(null)
    try {
      const { text: better, question } = await api.sessions.improvePrompt(original, p.profileId, p.model, p.cwd, p.sessionId)
      if (!ta.isConnected || ta.value !== original) return
      if (question || !better) {
        setNotice({ text: tr("Ca să îmbunătățesc mesajul, spune-mi: {question} Adaugă răspunsul în mesaj și apasă din nou.", { question: question || '' }) })
        return
      }
      ta.readOnly = false
      ta.focus()
      ta.select()
      if (!document.execCommand('insertText', false, better)) setText(better)
    } catch (err) { setNotice({ text: errMsg(err), error: true }) }
    finally { setImproving(false) }
  }

  const pickMention = (i: Parameters<typeof mentions.apply>[0]): void => {
    const r = mentions.apply(i)
    setText(r.text)
    setCaret(r.caret)
    requestAnimationFrame(() => {
      taRef.current?.focus()
      taRef.current?.setSelectionRange(r.caret, r.caret)
    })
  }

  return (
    <div className="composer-wrap" ref={wrapRef}>
      {p.above}
      {notice && (
        <div className={`composer-notice ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} aria-label={tr("Închide")} title={tr("Închide")}>
            <X size={13} />
          </button>
        </div>
      )}
      {/* with a task list the clock sits in its strip (StripClock), so no separate line here unless the chat waits for its sessions */}
      {p.sessionId && (beat.ending || !(hasPlan && awaiting === 0)) && (
        <div className="work-status-row">
          {/* one WorkStatus in one place: the line of a turn that just ended is the same element, so its dots turn into the end mark */}
          {showWork || beat.ending ? (
            <WorkStatus sessionId={p.sessionId} ending={showWork ? undefined : beat.ending} onEnded={endBeat} />
          ) : (
            awaiting > 0 && <AwaitingStatus count={awaiting} />
          )}
        </div>
      )}
      <div
        className={`composer ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void addFiles([...e.dataTransfer.files])
        }}
        onPaste={(e) => {
          // some apps put the same picture twice on the clipboard (one per format): one of each name, size and kind is enough
          const seen = new Set<string>()
          const files = [...e.clipboardData.items]
            .filter((item) => item.kind === 'file')
            .map((item) => item.getAsFile())
            .filter((file): file is File => Boolean(file) && file!.size > 0)
            .filter((file) => {
              const key = `${file.name}|${file.size}|${file.type}`
              if (seen.has(key)) return false
              seen.add(key)
              return true
            })
          if (files.length) { e.preventDefault(); void addFiles(files) }
        }}
      >
        {atts.length > 0 && (
          <div className="attachments">
            {atts.map((a) => (
              <div className={`attachment ${a.mime.startsWith('image/') ? 'attachment-image' : 'attachment-file'}`} key={a.id} title={a.name}>
                {a.mime.startsWith('image/') && a.data ? <ChatImage className="" src={attachmentUrl(a)} name={a.name} /> : <Paperclip size={15} />}
                {!a.mime.startsWith('image/') && <span className="attachment-name">{a.name}</span>}
                <button onClick={() => setAtts((x) => x.filter((y) => y.id !== a.id))} aria-label={tr("Scoate {name}", { name: a.name })}>
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
        {atts.some((a) => a.mime.startsWith('image/')) && engine === 'claude' && p.profiles.find((profile) => profile.id === p.profileId)?.vision === false && <div className="attachment-note">{tr("Modelul ales nu vede imagini. Jolty va folosi încă un profil ca să le descrie, cu consum suplimentar.")}</div>}
        {mentions.open && <MentionMenu items={mentions.items} index={mentions.index} onPick={pickMention} onHover={(i) => mentions.move(i - mentions.index)} />}
        <QuoteBar sessionId={p.sessionId} />
        <MentionBar sessionId={p.sessionId} />
        <textarea
          ref={taRef}
          value={text}
          readOnly={improving}
          style={improving ? { opacity: 0.55 } : undefined}
          placeholder={p.running ? (engine === 'claude' ? tr("Scrie un mesaj: intră direct în răspunsul curent.") : tr("Scrie următorul mesaj: pleacă imediat ce termină.")) : tr("Descrie ce vrei să facă. / pentru skill-uri, @ pentru fișiere.")}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
          }}
          onSelect={(e) => { if (document.activeElement === e.currentTarget) setCaret(e.currentTarget.selectionStart) }}
          onKeyDown={(e) => {
            if (mentions.open) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                mentions.move(e.key === 'ArrowDown' ? 1 : -1)
                return
              }
              if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                e.preventDefault()
                pickMention(mentions.items[mentions.index])
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                mentions.close()
                return
              }
            }
            if (e.key === 'Escape' && p.running && p.onStop) {
              e.preventDefault()
              stop()
              return
            }
            // Shift+Tab cycles the permission mode, like Claude Code
            if (e.key === 'Tab' && e.shiftKey) {
              e.preventDefault()
              const modes = modesFor(engine).map((m) => m.id).filter((id) => isAcp(engine) || !OPEN_MODES.includes(id))
              const i = modes.findIndex((mode) => mode === p.mode)
              p.onMode(modes[(i + 1) % modes.length])
              return
            }
            if (e.key === 'Enter' && e.ctrlKey && e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit(true)
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
          rows={1}
        />
        <Advice
          text={text}
          images={atts.length}
          groups={groups}
          profileId={p.profileId}
          model={p.model}
          effort={p.effort}
          onApply={(pid, m, e) => {
            if (pid !== p.profileId || m !== p.model) p.onPick(pid, m, e)
            else if (e) p.onEffort(e)
          }}
        />
        {costNote && <div className="attachment-note" role="status">{costNote}</div>}
        {secret && (
          <div className="attachment-note" role="status">
           {tr("Mesajul pare să conțină {secret}. Nu l-am blocat, dar se trimite către {profile}. Pentru ceva sensibil, un model local nu trimite nimic în afara PC-ului.", { secret, profile: sendProfile?.name })}
          </div>
        )}
        {personal && (
          <div className="attachment-note" role="status">
            {tr("Mesajul pare să conțină {what}. Modelul ales nu garantează că nu păstrează prompturile, deci pentru date de client pune un model ZDR sau înlocuiește-le cu nume fictive.", { what: personal })}
          </div>
        )}
        <div className="composer-bar">
          <button className="btn ghost small icon" title={tr("Atașează imagini, videouri sau fișiere")} onClick={() => fileRef.current?.click()}>
            <Paperclip size={15} />
          </button>
          <VoiceButton
            field={taRef}
            ptt={ptt}
            onText={(said) => {
              // at the cursor, with a space if it lands right after a word
              const ta = taRef.current
              const at = ta?.selectionStart ?? text.length
              const before = text.slice(0, at) + (at && !/\s$/.test(text.slice(0, at)) ? ' ' : '') + said
              setText(before + text.slice(at))
              requestAnimationFrame(() => {
                ta?.focus()
                ta?.setSelectionRange(before.length, before.length)
              })
            }}
          />
          <button
            className="btn ghost small icon"
            onClick={() => void improve()}
            disabled={!text.trim() || improving}
            aria-label={tr("Îmbunătățește mesajul")}
            title={improving ? tr("Îmbunătățesc mesajul...") : tr("Îmbunătățește mesajul: un model îl rescrie mai clar, în aceeași limbă. Ctrl+Z aduce textul vechi înapoi.")}
          >
            {improving ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
          </button>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void addFiles([...(e.target.files || [])]); e.target.value = '' }} />
          {p.onCwd && (
            <button className="picker-btn cwd-btn" onClick={p.onCwd} title={p.cwd}>
              <FolderOpen size={14} strokeWidth={1.8} /> <span className="ellipsis">{p.cwd ? basename(p.cwd) : tr("Alege proiectul")}</span>
            </button>
          )}
          <ModelPicker
            groups={groups}
            profileId={p.profileId}
            model={p.model}
            effort={p.effort}
            onPick={(pid, m) => {
              p.onPick(pid, m)
              // effort levels belong to the model: drop one the new model does not accept
              const next = groups.find((g) => g.profile.id === pid)?.models.find((x) => x.id === m)
              if (pid === p.profileId && p.effort && !next?.efforts?.includes(p.effort)) p.onEffort('')
            }}
            onEffort={p.onEffort}
            otherProfileHint={p.otherProfileHint}
          />
          <ModePicker mode={p.mode} onMode={p.onMode} engine={engine} />
          <ToolsMenu
            tools={[
              ...(!isAcp(engine) ? [{
                id: 'plan', icon: <ClipboardList size={14} strokeWidth={1.8} />, label: 'Plan', on: p.mode === 'plan',
                title: p.mode === 'plan' ? tr("Plan activ: clic ca să revii la Build, unde editează fișiere") : tr("Comută în Plan: modelul doar cercetează și propune un plan, fără să modifice nimic"),
                onToggle: () => p.onMode(p.mode === 'plan' ? DEFAULT_MODE : 'plan')
              }] : []),
              {
                id: 'browser', icon: <Globe size={14} strokeWidth={1.8} />, label: tr("Browser"), on: Boolean(p.browser), disabled: !hasJoltyBrowser(engine),
                title: !hasJoltyBrowser(engine) ? tr("Hermes folosește uneltele proprii de browser. Conectarea la browserul Jolty nu este disponibilă.") : p.browser
                  ? tr("Jolty în browser e pornit: modelul poate folosi browserul tău (Chrome, Vivaldi, Edge, Brave), cu login-urile tale. Clic ca să-l oprești.")
                  : tr("Jolty în browser: modelul deschide pagini, dă clic, completează și citește în browserul tău. Merge cu orice model. Cere extensia Playwright (Setări)."),
                onToggle: () => p.onBrowser(!p.browser)
              },
              {
                id: 'computer', icon: <Monitor size={14} strokeWidth={1.8} />, label: tr("Computer"), on: Boolean(p.computer), disabled: !hasJoltyComputer(engine),
                title: !hasJoltyComputer(engine) ? (engine === 'gemini' ? tr("Controlul PC-ului nu este disponibil pentru Gemini.") : tr("Controlul PC-ului nu este disponibil pentru Hermes.")) : p.computer
                  ? tr("Computer e pornit: modelul vede ecranul și folosește mouse-ul și tastatura. Ctrl+Alt+Esc îl oprește oricând. Clic ca să-l oprești.")
                  : tr("Computer: modelul vede ecranul și folosește mouse-ul și tastatura ca un om, în programele pe care le aprobi. Merge cu orice model."),
                onToggle: () => p.onComputer(!p.computer)
              },
              ...(p.onTemporary || p.temporary ? [{
                id: 'temporary', icon: <MessageSquareDashed size={14} strokeWidth={1.8} />, label: tr("Temporar"), on: Boolean(p.temporary), disabled: isAcp(engine) || !p.onTemporary,
                title: isAcp(engine) ? tr("Conversația temporară nu este disponibilă pentru Hermes.") : !p.onTemporary
                  ? tr("Conversație temporară: nu apare în listă și dispare când o părăsești sau închizi Jolty.")
                  : p.temporary
                    ? tr("Conversație temporară activă: nu se salvează nimic, nici întrebările, nici răspunsurile. Clic ca s-o oprești.")
                    : tr("Conversație temporară: nu se salvează în Jolty, nu apare în listă și dispare când o părăsești sau închizi Jolty."),
                onToggle: () => p.onTemporary?.(!p.temporary)
              }] : []),
              {
                id: 'power', icon: <Power size={14} strokeWidth={1.8} />, label: tr("Oprire PC"), on: false, action: true,
                title: tr("Oprește, repornește, adoarme sau blochează PC-ul când termină lucrul sau la o oră aleasă."),
                onToggle: () => setPowerOpen(true)
              }
            ]}
            after={{ browser: !isAcp(engine) ? <BrowserMenu /> : undefined }}
          />
          {canMcp && connectors.length > 0 && <ConnectorsMenu names={connectors} off={p.mcpOff || []} onChange={(names) => p.onMcpOff?.(names)} />}
          {p.sessionId && <GithubMenu sessionId={p.sessionId} onIssue={(issue) => { setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${issue}` : issue)); requestAnimationFrame(() => taRef.current?.focus()) }} />}
          {(powerArmed || powerOpen) && <PowerMenu autoOpen={powerOpen} onClosed={() => setPowerOpen(false)} />}
          <div className="spacer" />
          {p.running && (
            <button className="btn send-btn has-kbd" onClick={stop} title={tr("Oprește (Esc)")} aria-label={tr("Oprește (Esc)")} aria-keyshortcuts="Escape">
              <Square size={12} fill="currentColor" />
              <kbd className="kbd-chip stop-kbd" aria-hidden="true">Esc</kbd>
            </button>
          )}
          {hasJoltyTools(engine) && text.trim() && (
            <button
              className="btn send-btn"
              onClick={() => void submit(true)}
              aria-label={tr("Trimite cu sesiuni paralele")}
              title={tr("Trimite și lucrează cu sesiuni paralele (Ctrl+Shift+Enter)")}
            >
              <GitFork size={15} />
            </button>
          )}
          {(!p.running || text.trim() || atts.length > 0) && (
            <button
              className="btn primary send-btn"
              onClick={() => void submit()}
              disabled={!text.trim() && !atts.length}
              title={p.running ? tr("Pune în așteptare (Enter)") : tr("Trimite (Enter)")}
            >
              <ArrowUp size={17} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Header pieces
// ---------------------------------------------------------------------------
function PendingStatus({ mode, model }: { mode: string; model: string }) {
  return (
    <span className="pending-pill" title={`${mode} · ${model}`}>
      <span className="pending-spinner" aria-hidden />
      <span className="pending-label">{tr("Trimis, îl citește la pasul următor")}</span>
    </span>
  )
}

/**
 * What the just-sent message waits in: a live status line under the bubble, with the mode and model
 * that will answer. The spinner and the sweep keep moving, so it never looks like a dead label.
 */
function PendingTurn({ text, mode, model, onBack, onStop }: { text: string; mode: string; model: string; onBack: () => void; onStop: () => void }) {
  return (
    <div className="pending-turn" role="status" aria-live="polite">
      <PendingStatus mode={mode} model={model} />
      <span className="pending-acts" role="toolbar" aria-label={tr("Acțiuni pentru mesaj")}>
        <button type="button" className="pending-act" title={tr("Oprește și pune mesajul înapoi în căsuță")} aria-label={tr("Oprește și pune mesajul înapoi în căsuță")} onClick={onBack}>
          <Undo2 size={13} />
        </button>
        <button type="button" className="pending-act" title={tr("Oprește (Esc)")} aria-label={tr("Oprește (Esc)")} onClick={onStop}>
          <Square size={11} />
        </button>
        <CopyButton label={tr("Copiază mesajul")} said={tr("Mesaj copiat")} get={() => text} className="pending-act" />
      </span>
    </div>
  )
}

/** A message written while the model works: it keeps its place in the conversation, with the three things one wants to do to it. */
function QueuedTurn({ item, mode, model, onSteer, onEdit, onRemove }: { item: QueuedMessage; mode: string; model: string; onSteer: () => void; onEdit: () => void; onRemove: () => void }) {
  const images = item.atts.filter((a) => a.mime.startsWith('image/') && a.data)
  const files = item.atts.filter((a) => !a.mime.startsWith('image/') || !a.data)
  const { refs, body } = splitRefs(item.text)
  return (
    <div className="pending-msg" data-item={item.id}>
      <div className="msg-user">
        <RefChips refs={refs} />
        {body && <div className="message-text">{body}</div>}
        {(images.length > 0 || files.length > 0) && (
          <div className="message-attachments">
            {images.length > 0 && (
              <div className="images">
                {images.map((a) => <img key={a.id} src={attachmentUrl(a)} alt={a.name} title={a.name} />)}
              </div>
            )}
            {files.length > 0 && (
              <div className="message-files">
                {files.map((a) => <span key={a.id} title={a.mime}><Paperclip size={11} />{a.name}</span>)}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="pending-turn" role="status" aria-live="polite">
        <PendingStatus mode={mode} model={model} />
        <span className="pending-acts" role="toolbar" aria-label={tr("Acțiuni pentru mesaj")}>
          <button type="button" className="pending-steer" title={tr("Trimite acum, fără să aștepți ca răspunsul curent să se termine")} onClick={onSteer}>
            <ArrowUp size={12} /> {tr("Trimite acum")}
          </button>
          <button type="button" className="pending-act" title={tr("Editează mesajul")} aria-label={tr("Editează mesajul")} onClick={onEdit}>
            <Undo2 size={13} />
          </button>
          <button type="button" className="pending-act" title={tr("Scoate din așteptare")} aria-label={tr("Scoate mesajul din așteptare")} onClick={onRemove}>
            <X size={13} />
          </button>
        </span>
      </div>
    </div>
  )
}

/** How full the context is, with one click to compact it, like the Claude app's context indicator. */
function ContextMeter({ sessionId, running }: { sessionId: string; running: boolean }) {
  const ctx = useStore((s) => s.contexts[sessionId])
  const toast = useStore((s) => s.toast)
  if (!ctx?.used) return null
  const pct = ctx.window ? Math.min(100, (ctx.used / ctx.window) * 100) : undefined
  const k = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`)
  const tip = tr("{k}{v1} tokeni în context. Clic ca să compactezi: modelul rezumă conversația și eliberează loc.", { k: k(ctx.used), v1: ctx.window ? tr(" din {k}", { k: k(ctx.window) }) : '' })
  // not `disabled` while a turn runs: a disabled button gets no hover at all, and the person should still see what it is
  return (
    <button
      className={`context-meter ${pct !== undefined && pct >= 80 ? 'high' : ''}`}
      aria-disabled={running || undefined}
      aria-label={tip}
      data-tip={running ? `${tip} ${tr("Se poate compacta după ce se termină tura.")}` : tip}
      onClick={() => {
        if (running) return
        void api.sessions.compact(sessionId).then(() => toast(tr("Compactez conversația…"))).catch((e) => toast(errMsg(e), true))
      }}
    >
      <Liquid pct={pct ?? 0} size={21} high={pct !== undefined && pct >= 80} calm={!running} />
      {pct !== undefined ? `${Math.round(pct)}%` : k(ctx.used)}
    </button>
  )
}

function MiniLimits({ profileId }: { profileId: string }) {
  const snap = useStore((s) => s.limits[profileId])
  if (!snap?.windows.length) return null
  return (
    <div className="mini-limits">
      {snap.windows.slice(0, 2).map((w) => (
        <div className="mini-limit" key={w.label} title={tr("{label}: {pct}% folosit, {reset}", { label: tr(w.label), pct: Math.round(w.usedPercent), reset: resetIn(w.resetsAt) })}>
          {tr(w.label)} · {Math.round(w.usedPercent)}%
          <div className="track">
            <div className="fill" style={{ width: `${Math.min(100, w.usedPercent)}%`, background: levelColor(w.usedPercent) }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** A second opinion on the changes from the other model family, read-only. */
function ReviewButton({ session, running, items }: { session: SessionMeta; running: boolean; items: ChatItem[] }) {
  const [busy, setBusy] = useState(false)
  const toast = useStore((s) => s.toast)
  const changed = useMemo(() => items.some((i) => i.kind === 'tool' && i.diffs?.length), [items])
  if (!changed) return null
  return (
    <button
      className="btn small"
      disabled={busy || running}
      title={tr("Un model din altă familie (Codex pentru Claude sau invers) citește modificările și spune ce s-ar putea strica. Doar citire.")}
      onClick={() => {
        setBusy(true)
        void api.sessions
          .review(session.id)
          .catch((e) => toast(errMsg(e), true))
          .finally(() => setBusy(false))
      }}
    >
      {busy ? tr("Se verifică…") : tr("Verifică")}
    </button>
  )
}

/** conversations whose model or account is being switched right now */
const switching = new Set<string>()

function HandoffMenu({ session, profiles }: { session: SessionMeta; profiles: Profile[] }) {
  const [open, setOpen] = useState(false)
  const pop = usePresence(open)
  const [compact, setCompact] = useState(compactFirst)
  const { openSession, toast, loadSessions } = useStore(useShallow(({ openSession, toast, loadSessions }) => ({ openSession, toast, loadSessions })))
  const used = useStore((s) => s.contexts[session.id]?.used ?? 0)
  const me = profiles.find((p) => p.id === session.profileId)
  const targets = profiles.filter((p) => p.id !== session.profileId)
  if (!targets.length) return null
  const go = async (t: Profile, fresh: boolean): Promise<void> => {
    setOpen(false)
    try {
      // same chat on another account of the same provider: it reads the whole context there, so shrink it first
      const compacted = !fresh && me && sameProvider(me, t) ? await compactBefore(session.id) : true
      const meta = await api.sessions.handoff(session.id, t.id, undefined, undefined, fresh || !compacted)
      await loadSessions()
      await openSession(meta.id)
      toast(tr("Conversația continuă în {name}", { name: t.name }))
    } catch (err) {
      toast(errMsg(err), true)
    }
  }
  return (
    <div className="hdr-keep" style={{ position: 'relative' }}>
      <button className="btn small" onClick={() => setOpen(!open)} title={tr("Continuă conversația cu alt model sau alt cont")}>
       {tr("Continuă în")}
      </button>
      {pop.shown && (
        <div className="panel continue-pop" data-state={pop.state} style={{ position: 'absolute', right: 0, top: 36, zIndex: 20, width: 290, padding: 6 }} onMouseLeave={() => setOpen(false)}>
          <label className="small faint" style={{ display: 'flex', gap: 8, padding: '6px 10px 8px', cursor: 'pointer' }} title={tr("Un cont sau un model nou citește tot contextul de la zero, fără cache. Compactat, citește doar rezumatul.")}>
            <input
              type="checkbox"
              checked={compact}
              onChange={(e) => {
                setCompact(e.target.checked)
                setCompactFirst(e.target.checked)
              }}
            />
            {tr("Compactează înainte ({k}k tokeni acum)", { k: Math.round(used / 1000) })}
          </label>
          {targets.map((t) => {
            const same = Boolean(me && sameProvider(me, t))
            return (
              <Fragment key={t.id}>
                <button
                  className="nav-item"
                  style={{ width: '100%' }}
                  title={same ? tr("Același chat, pe celălalt cont. Cu bifa de sus, compactat înainte.") : tr("Chat nou cu un rezumat compact al istoricului.")}
                  onClick={() => void go(t, false)}
                >
                  <ProfileDot profile={t} />
                  <span className="ellipsis">{t.name}</span>
                  <span className="count">{same ? tr("același chat") : ENGINE_LABEL[t.engine]}</span>
                </button>
                {same && (
                  <button className="nav-item" style={{ width: '100%' }} title={tr("Chat nou cu doar un rezumat de câțiva mii de tokeni, fără compactare.")} onClick={() => void go(t, true)}>
                    <ProfileDot profile={t} />
                    <span className="ellipsis">{t.name}</span>
                    <span className="count">{tr("rezumat rapid")}</span>
                  </button>
                )}
              </Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------
export function ChatView({ session }: { session: SessionMeta }) {
  const profiles = useStore((s) => s.profiles)
  const items = useStore((s) => s.transcripts[session.id]) || EMPTY
  const status = useStore((s) => s.status[session.id])
  const perms = useStore((s) => s.permissions[session.id])
  const { toast, liveOpen, setLiveOpen, loadSessions, openSession } = useStore(useShallow(({ toast, liveOpen, setLiveOpen, loadSessions, openSession }) => ({ toast, liveOpen, setLiveOpen, loadSessions, openSession })))
  const running = status === 'running'
  const profile = profiles.find((p) => p.id === session.profileId)
  const { ref: scrollRef, stickNow } = useStickToBottom(items)
  // a chat created moments ago has no history to wait for; an old one is settled once its transcript is in
  const loaded = useStore((s) => s.transcripts[session.id] !== undefined) || Date.now() - session.createdAt < 10_000
  const settled = useSettled(loaded)
  const { start, older, reveal } = useWindowedItems(items.length, scrollRef)
  // more than three tool calls in a row fold into one row
  const { runOf } = useMemo(() => stepRuns(items), [items])
  // the task list, drawn in the flow under the reply that published it
  const planSpots = usePlanSpots(session.id, items, runOf)
  const lastReasoning = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'reasoning') return items[i].id
    return undefined
  }, [items])
  const how = tr("{v0} · efort {v1}", { v0: session.model || tr("model implicit"), v1: session.effort || tr("implicit") })
  const who = `${profile?.name || ENGINE_LABEL[session.engine]} · ${how}`
  const send = useCallback(
    async (text: string, atts: Attachment[], parallel?: boolean): Promise<void> => {
      // on the phone what was just sent is shown even when the reader had scrolled up (the desktop keeps its place)
      if (document.documentElement.classList.contains('remote')) stickNow()
      useStore.getState().onEvent({ type: 'status', sessionId: session.id, status: 'running' })
      try {
        await api.sessions.send(session.id, text, atts, parallel)
      } catch (err) {
        useStore.getState().onEvent({ type: 'status', sessionId: session.id, status: 'error', error: errMsg(err) })
        toast(errMsg(err), true)
      }
    },
    [session.id, stickNow, toast]
  )
  // what is written while the model works waits in the conversation itself, in order, and goes out when the turn ends
  const queueStore = session.temporary ? sessionStorage : localStorage
  const [queue, setQueue] = useState<QueuedMessage[]>(() => {
    try {
      const saved = JSON.parse(queueStore.getItem(`jolty:queue:${session.id}`) || '[]')
      return Array.isArray(saved)
        ? saved.filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && Array.isArray(item.atts))
        : []
    } catch { return [] }
  })
  const [restoredQueue, setRestoredQueue] = useState(() => {
    if (!queue.length) return false
    const immediateKey = `jolty:queue:immediate:${session.id}`
    const immediate = sessionStorage.getItem(immediateKey) === '1'
    if (immediate) sessionStorage.removeItem(immediateKey)
    return !immediate
  })
  // Stop is not a cue to go on with the next message: what waited stays in the conversation until the user sends or removes it
  const [stoppedQueue, setStoppedQueue] = useState(false)
  const queuedSent = useRef(false)
  const wasRunning = useRef(running || (queue.length > 0 && !restoredQueue))
  const [restore, setRestore] = useState<{ text: string; atts: Attachment[]; nonce: number }>()
  useEffect(() => {
    try {
      const key = `jolty:queue:${session.id}`
      if (queue.length) queueStore.setItem(key, JSON.stringify(queue))
      else queueStore.removeItem(key)
    } catch { toast(tr("Nu am putut salva coada locală."), true) }
  }, [queue, queueStore, session.id, toast])
  useEffect(() => {
    if (!queue.length && restoredQueue) { setRestoredQueue(false); setStoppedQueue(false); return }
    if (running) { wasRunning.current = true; queuedSent.current = false; return }
    if (!wasRunning.current) return
    if (!queue.length || restoredQueue || queuedSent.current) return
    queuedSent.current = true
    const [next, ...rest] = queue
    setQueue(rest)
    void send(next.text, next.atts, next.parallel)
  }, [queue, restoredQueue, running, send])
  const queueNow = (text: string, atts: Attachment[], parallel?: boolean): void => {
    if (document.documentElement.classList.contains('remote')) stickNow()
    setQueue((q) => [...q, { id: crypto.randomUUID(), text, atts, parallel }])
  }
  const steer = (item: QueuedMessage): void => {
    setQueue((q) => q.filter((x) => x.id !== item.id))
    void send(item.text, item.atts, item.parallel)
  }
  const unqueue = (item: QueuedMessage): void => {
    setQueue((q) => q.filter((x) => x.id !== item.id))
    setRestore({ text: item.text, atts: item.atts, nonce: Date.now() })
  }
  const removeQueued = (item: QueuedMessage): void => {
    setQueue((q) => q.filter((x) => x.id !== item.id))
  }
  const modeLabel = modesFor(session.engine).find((m) => m.id === session.permissionMode)?.label || session.permissionMode
  const lastItem = items[items.length - 1]
  const pendingText = lastItem?.kind === 'user' ? lastItem.text : ''
  const stopRun = (): void => {
    if (queue.length) { setRestoredQueue(true); setStoppedQueue(true) }
    // the chat shows "stopped" now; the engine winds down in its own time and the main process drops what it still says
    markStopped(session.id)
    useStore.getState().onEvent({ type: 'status', sessionId: session.id, status: 'idle' })
    void api.sessions.interrupt(session.id).catch((err) => toast(errMsg(err), true))
  }
  // the message the model has not answered yet goes back into the box to be changed; the run stops so it does not act on the old one
  const takeBack = (): void => {
    stopRun()
    setRestore({ text: pendingText, atts: [], nonce: Date.now() })
  }

  // the user's own messages go back, branch or resend through this (UserMsgActions.tsx); temporary chats only copy
  const branch = useMemo<BranchCtx | null>(
    () => (session.temporary ? null : { sessionId: session.id, running, restore: (text, atts) => setRestore({ text, atts, nonce: Date.now() }), send: (text, atts) => send(text, atts) }),
    [session.id, session.temporary, running, send]
  )

  return (
    <>
      <div className="chat-header">
        <ProfileDot profile={profile} size={8} />
        <div className="chat-title">{session.title}</div>
        <MachineChip profileName={profile?.name} />
        <span className="meta-chip" title={session.cwd}>
          {basename(session.cwd)}
        </span>
        <span className="meta-chip" title={profile?.name}>{profile?.name || tr("profil șters")}</span>
        <div className="spacer" />
        <ContextMeter sessionId={session.id} running={running} />
        <MiniLimits profileId={session.profileId} />
        <ReviewButton session={session} running={running} items={items} />
        <HandoffMenu session={session} profiles={profiles} />
        <SideChatButton session={session} />
        <button className="btn ghost small icon" onClick={() => setLiveOpen(!liveOpen)} title={liveOpen ? tr("Închide panoul Live") : tr("Arată panoul Live")}>
          {liveOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
        </button>
      </div>
      <AgentsDock session={session} />
      <FindBar items={items} scroller={scrollRef} start={start} reveal={reveal} />
      <BranchContext.Provider value={branch}>
      <div className="messages" ref={scrollRef}>
        <div className="messages-inner" data-live={settled ? '' : undefined}>
          {start > 0 && (
            <div ref={older} className="older-marker">
              {tr("Se încarcă mesajele mai vechi ({n})", { n: start })}
            </div>
          )}
          {items.slice(start).map((it, j) => {
            const i = start + j
            const startsReply = it.kind !== 'user' && it.kind !== 'notice' && (i === 0 || items[i - 1].kind === 'user')
            return (
              <Fragment key={it.id}>
                {startsReply && (
                  <div className="turn-head">
                    <ProfileDot profile={profile} /> {who}
                  </div>
                )}
                {runOf[i] ? (
                  i === Math.max(runOf[i]!.from, start) && <StepsGroup items={items} run={runOf[i]!} first={start} live={cardLive(items, runOf[i]!, running)} />
                ) : isPlanTool(it) ? null : (
                  <MessageItem item={it} live={running && it.id === lastReasoning && i === items.length - 1} streaming={running && i === items.length - 1} />
                )}
                {planSpots.has(i) && <PlanInline sessionId={session.id} steps={planSpots.get(i)!.steps} live={planSpots.get(i)!.live} />}
              </Fragment>
            )
          })}
          {running && lastItem?.kind === 'user' && (
            <PendingTurn
              text={pendingText}
              mode={modeLabel}
              model={session.model || tr("model implicit")}
              onBack={takeBack}
              onStop={stopRun}
            />
          )}
          {queue.map((q) => (
            <QueuedTurn
              key={q.id}
              item={q}
              mode={modeLabel}
              model={session.model || tr("model implicit")}
              onSteer={() => steer(q)}
              onEdit={() => unqueue(q)}
              onRemove={() => removeQueued(q)}
            />
          ))}
          {perms?.map((r) => (
            r.questions?.length ? (
              <QuestionCard key={r.id} req={r} onAnswer={(answers) => void api.sessions.respond(session.id, r.id, answers ? 'allow' : 'deny', answers)} />
            ) : (
              <PermissionCard key={r.id} req={r} onDecide={(d) => void api.sessions.respond(session.id, r.id, d)} />
            )
          ))}
        </div>
      </div>
      </BranchContext.Provider>
      <SelectionPopup root={scrollRef} sessionId={session.id} />
      <ChatTools />
      <Composer
        above={
          <>
            <UpdateStrip />
            <PingStrip />
            <LimitStrip session={session} />
            <CompactStrip sessionId={session.id} />
            <TaskStrip sessionId={session.id} />
            <VerificationStrip session={session} />
          </>
        }
        sessionId={session.id}
        running={running}
        profiles={profiles}
        profileId={session.profileId}
        cwd={session.cwd}
        model={session.model}
        otherProfileHint={tr("Continuă conversația în acest cont")}
        seed={session.handoffPending && session.handoffFrom ? tr("Continuă de unde ai rămas.") : undefined}
        onPick={(profileId, m, effort) => {
          const id = session.id
          // a switch already under way (compacting takes a while): a second pick would start a second new chat
          if (switching.has(id)) return toast(tr("Compactez conversația înainte, ca să nu o recitească tot noul cont sau model."))
          const same = profileId === session.profileId
          const target = profiles.find((x) => x.id === profileId)
          const from = profiles.find((x) => x.id === session.profileId)
          // a new model or account has no cache of this conversation: compact first (not when only the effort changes)
          const needsCompact = same ? m !== session.model : Boolean(from && target && sameProvider(from, target))
          switching.add(id)
          void (async () => {
            try {
              const ok = needsCompact ? await compactBefore(id) : true
              if (ok && same) {
                await api.sessions.setModel(id, m)
                if (effort) await api.sessions.setEffort(id, effort)
                await loadSessions()
                return
              }
              // another account or engine cannot join a running engine session (and a compaction that failed must not leave the
              // whole conversation to be read cold): carry a compact brief into a new chat
              const meta = await api.sessions.handoff(id, profileId, m, effort, !ok)
              await loadSessions()
              await openSession(meta.id)
              toast(tr("Conversația continuă în {v0}", { v0: target?.name || tr("alt profil") }))
            } catch (e) {
              toast(errMsg(e), true)
            } finally {
              switching.delete(id)
            }
          })()
        }}
        effort={session.effort}
        onEffort={(e) => void api.sessions.setEffort(session.id, e).then(loadSessions).catch((err) => toast(errMsg(err), true))}
        mode={session.permissionMode}
        onMode={(m) => void api.sessions.setPermissionMode(session.id, m).then(loadSessions).catch((e) => toast(errMsg(e), true))}
        browser={session.browser}
        computer={session.computer}
        mcpOff={session.mcpOff}
        onMcpOff={(names) => void api.sessions.setMcpOff(session.id, names).then(loadSessions).catch((e) => toast(errMsg(e), true))}
        onComputer={(on) => void api.sessions.setComputer(session.id, on).then(loadSessions).catch((e) => toast(errMsg(e), true))}
        temporary={session.temporary}
        onBrowser={(on) => void api.sessions.setBrowser(session.id, on).then(loadSessions).catch((e) => toast(errMsg(e), true))}
        onStop={stopRun}
        onSend={send}
        onQueue={queueNow}
        restore={restore}
      />
      <SideChat session={session} />
    </>
  )
}

// ---------------------------------------------------------------------------
// New conversation
// ---------------------------------------------------------------------------
const STARTS = [
  tr("Explică-mi cum e construit proiectul"),
  tr("Găsește bug-urile și repară-le"),
  tr("Optimizează ce e lent"),
  tr("Scrie teste pentru partea fragilă"),
  tr("Fă interfața mai fluidă"),
  tr("Pregătește-l pentru lansare")
]

export function NewChat() {
  const profiles = useStore((s) => s.profiles)
  const { loadSessions, toast } = useStore(useShallow(({ loadSessions, toast }) => ({ loadSessions, toast })))
  const sessions = useStore((s) => s.sessions)
  const [profileId, setProfileId] = useState<string>()
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<string>()
  const [mode, setMode] = useState<PermissionMode>(DEFAULT_MODE)
  const [browser, setBrowser] = useState(false)
  const [computer, setComputer] = useState(false)
  const [temporary, setTemporary] = useState(false)
  const [cwd, setCwd] = useState<string>()
  const [seed, setSeed] = useState<string>()
  const groups = useAllModels(profiles)
  const [lastModels, setLastModels] = useState<AppSettings['lastModels']>()
  const [lastComposer, setLastComposer] = useState<AppSettings['lastComposer']>()
  const [settingsRead, setSettingsRead] = useState(false)
  // the mode and the switches were put back once, from what was set last
  const composerRestored = useRef(false)
  // the profile whose last model and level were already put in the picker (or that the user picked by hand)
  const restored = useRef<string | undefined>(undefined)
  const launching = useRef(false)
  const launchQueue = useRef<{ id: string; text: string; atts: Attachment[]; parallel?: boolean }[]>([])

  useEffect(() => {
    void api.app.settings().then((s) => {
      setCwd(s.lastCwd)
      setLastModels(s.lastModels)
      setLastComposer(s.lastComposer)
      setSettingsRead(true)
      setProfileId((cur) => cur || s.lastProfileId || profiles[0]?.id)
    })
  }, [profiles])

  // a new chat opens on what this profile used last, not on the default
  useEffect(() => {
    const g = groups.find((x) => x.profile.id === profileId)
    if (!profileId || !g || g.loading || !lastModels || restored.current === profileId) return
    restored.current = profileId
    const last = lastModels[profileId]
    const m = last && g.models.find((x) => x.id === last.model || x.alias === last.model)
    if (!m) {
      // never used before: the middle level, unless the model names its own default (more effort mostly spends the limit faster)
      const first = g.models.find((x) => x.isDefault)
      if (!last && !first?.defaultEffort && first?.efforts?.includes('medium')) setEffort('medium')
      return
    }
    setModel(m.id)
    setEffort(last.effort && m.efforts?.includes(last.effort) ? last.effort : undefined)
  }, [groups, profileId, lastModels])

  // a new chat opens on the mode, Browser and Computer the user left last, as far as this profile's engine has them
  useEffect(() => {
    const engine = profiles.find((x) => x.id === profileId)?.engine
    if (!settingsRead || !profileId || !engine || composerRestored.current) return
    composerRestored.current = true
    const last = lastComposer
    if (!last) return
    if (last.mode && modesFor(engine).some((m) => m.id === last.mode)) setMode(last.mode)
    if (last.browser && hasJoltyBrowser(engine)) setBrowser(true)
    if (last.computer && hasJoltyComputer(engine)) setComputer(true)
  }, [settingsRead, profileId, profiles, lastComposer])

  /** What the user picks is kept at once, not when a chat starts: ending the task or closing Jolty must not lose it. */
  const keep = (patch: NonNullable<AppSettings['lastComposer']>): void => {
    void api.app.settings().then((s) => api.app.saveSettings({ lastComposer: { ...s.lastComposer, ...patch } }))
  }
  const keepModel = (id: string, m: string, e?: string): void => {
    void api.app.settings().then((s) => api.app.saveSettings({ lastProfileId: id, lastModels: { ...s.lastModels, [id]: { model: m, effort: e } } }))
  }

  // a phone has no folder dialog on the PC to click: it picks among the projects Jolty already knows
  const [folders, setFolders] = useState(false)
  const choose = (dir: string): void => {
    setCwd(dir)
    setFolders(false)
    void api.app.saveSettings({ lastCwd: dir })
  }
  const pickCwd = async (): Promise<void> => {
    if (document.documentElement.classList.contains('remote')) return setFolders(true)
    const dir = await api.app.pickFolder()
    if (dir) {
      setCwd(dir)
      await api.app.saveSettings({ lastCwd: dir })
    }
  }
  const profile = profiles.find((p) => p.id === profileId)
  // where the work left off in this folder: the newest conversations here, instead of a menu of things to ask
  const recents = cwd
    ? sessions.filter((x) => x.cwd === cwd && !x.archived && !x.temporary && !x.scheduled).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4)
    : []

  const known = [...new Map(sessions.filter((x) => x.cwd && !x.temporary).sort((a, b) => b.updatedAt - a.updatedAt).map((x) => [x.cwd, x.cwd])).keys()].slice(0, 30)
  return (
    <>
      {folders && (
        <div className="sheet-scrim" onClick={() => setFolders(false)}>
          <div className="sheet" role="dialog" aria-label={tr("Alege proiectul")} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-title">{tr("Alege proiectul")}</div>
            <div className="sheet-list">
              {known.map((dir) => (
                <button key={dir} className={`sheet-item ${dir === cwd ? 'on' : ''}`} onClick={() => choose(dir)}>
                  <FolderOpen size={15} />
                  <span>
                    <b>{basename(dir)}</b>
                    <span className="muted small">{dir}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className="welcome">
        <h1 className="headline">
         {tr("Ce construim")}
          <br />
         {tr("azi")}<span>?</span>
        </h1>
        <div className="context">
          {cwd ? (
            <>
             <Trans text={tr("În {folder}, cu {profile}.")} values={{ folder: <b>{basename(cwd)}</b>, profile: <b>{profile?.name || tr("un profil")}</b> }} />
            </>
          ) : (
            tr("Alege întâi folderul proiectului.")
          )}
        </div>
        <div className="starts">
          {recents.length
            ? recents.map((r) => (
                <button key={r.id} className="start" onClick={() => void useStore.getState().openSession(r.id)} title={r.title}>
                  <span className="start-title">{r.title}</span>
                  <span className="start-when">{timeAgo(r.updatedAt)}</span>
                </button>
              ))
            : STARTS.slice(0, 4).map((s) => (
                <button key={s} className="start" onClick={() => setSeed(s + ' ')}>
                  {s}
                  <ArrowRight size={14} />
                </button>
              ))}
        </div>
      </div>
      <UpdateStrip />
      <OwnKeyStrip />
      <Composer
        running={false}
        profiles={profiles}
        groups={groups}
        profileId={profileId}
        model={model}
        onPick={(id, m, e) => {
          restored.current = id
          const picked = profiles.find((p) => p.id === id)?.engine
          if (isAcp(picked)) {
            if (mode === 'auto' || (mode === 'plan' && picked === 'hermes')) setMode('ask')
            if (!hasJoltyBrowser(picked)) setBrowser(false)
            if (!hasJoltyComputer(picked)) setComputer(false)
            setTemporary(false)
          }
          if (id !== profileId) setProfileId(id)
          keepModel(id, m, e)
          setModel(m)
          setEffort(e)
        }}
        effort={effort}
        onEffort={(e) => {
          setEffort(e)
          if (profileId) keepModel(profileId, model, e)
        }}
        mode={mode}
        onMode={(m) => {
          setMode(m)
          keep({ mode: m })
        }}
        browser={browser}
        onBrowser={(on) => {
          setBrowser(on)
          keep({ browser: on })
        }}
        computer={computer}
        onComputer={(on) => {
          setComputer(on)
          keep({ computer: on })
        }}
        temporary={temporary}
        onTemporary={setTemporary}
        cwd={cwd}
        onCwd={() => void pickCwd()}
        seed={seed}
        onSend={async (text, atts, parallel) => {
          if (launching.current) {
            launchQueue.current.push({ id: crypto.randomUUID(), text, atts, parallel })
            toast(tr("Mesajul a intrat în așteptare până pornește conversația."))
            return
          }
          if (!cwd) {
            toast(tr("Alege întâi folderul proiectului."), true)
            await pickCwd()
            return false
          }
          if (!profileId) return
          launching.current = true
          let meta: SessionMeta | undefined
          try {
            meta = await api.sessions.start({
              profileId,
              cwd,
              model: model || undefined,
              effort: effort || undefined,
              permissionMode: mode,
              browser,
              computer: computer || undefined,
              temporary: temporary || undefined
            })
            const queued = launchQueue.current.splice(0)
            if (queued.length) {
              try {
                ;(temporary ? sessionStorage : localStorage).setItem(`jolty:queue:${meta.id}`, JSON.stringify(queued))
                sessionStorage.setItem(`jolty:queue:immediate:${meta.id}`, '1')
              } catch {
                toast(tr("Nu am putut salva mesajele puse în așteptare."), true)
              }
            }
            useStore.getState().activateSession(meta)
            void loadSessions().catch((err) => toast(errMsg(err), true))
            await api.sessions.send(meta.id, text, atts, parallel)
          } catch (err) {
            if (meta) useStore.getState().onEvent({ type: 'status', sessionId: meta.id, status: 'error', error: errMsg(err) })
            toast(errMsg(err), true)
            // the chat never started: the message must not be lost with it
            if (!meta) return false
          } finally {
            launching.current = false
            launchQueue.current = []
          }
        }}
      />
    </>
  )
}
