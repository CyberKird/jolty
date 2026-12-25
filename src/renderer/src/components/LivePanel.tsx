import { Code2, ExternalLink, Eye, FileDiff as DiffIcon, FolderTree, Globe, ListChecks, RotateCw, SquareTerminal, X, type LucideIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem, PermissionRequest, PlanStep, SessionMeta } from '@shared/types'
import { changesOf, relPath, type Change } from '@shared/changes'
import { clock } from '@shared/eta'
import { dragShield } from '../dragShield'
import { showLines, splitHtmlLines } from '../live-lines'
import { api, basename, useStore, type Draft } from '../store'
import { sendChat } from '../outbox'
import { toolKind } from './Messages'
import { DiffView, highlight, highlightLive, langOf, type DiffReview } from './Rich'
import { reviewMessage, type ReviewComment } from '@shared/review'
import { useNow } from './Tasks'
import { activityFor, useQuiet } from './useActivity'
import { useAwaiting } from './WorkStatus'
import type { ActivityKind } from '@shared/activity'
import { tr, trn } from '@shared/i18n'
import { useAllModels } from './ModelPicker'
import { modelRow } from '@shared/claude-models'
import { iqAt, modelScore } from '@shared/scores'
import { LiveNow } from './LiveNow'
import { useLegacy } from './theme-watch'

// the board of the Legacy theme: its code, its orbs and its styles are loaded only there
const ActivityGraph = lazy(() => import('./ActivityGraph').then((m) => ({ default: m.ActivityGraph })))
const ActivitySizer = lazy(() => import('./ActivityGraph').then((m) => ({ default: m.ActivitySizer })))

type Tool = Extract<ChatItem, { kind: 'tool' }>

const EMPTY: ChatItem[] = []

// ---------------------------------------------------------------------------
// State: what the agent is doing, drawn as a map of the places it reaches (ActivityGraph)
// ---------------------------------------------------------------------------
type Wave = 'flat' | 'sine' | 'square' | 'spike' | 'saw' | 'pulse'

export interface Phase {
  key: string
  name: string
  detail?: string
  code?: boolean
  wave: Wave
  amp: number
  period: number
  speed: number
  color: string
  on: boolean
}

const PHASES: Record<string, Omit<Phase, 'key' | 'detail' | 'code'>> = {
  idle: { name: tr("În repaus"), wave: 'flat', amp: 0, period: 60, speed: 6, color: 'rgba(255,255,255,.22)', on: false },
  think: { name: tr("Se gândește"), wave: 'sine', amp: 9, period: 110, speed: 3.2, color: 'var(--volt)', on: true },
  answer: { name: tr("Scrie răspunsul"), wave: 'sine', amp: 14, period: 62, speed: 1.6, color: 'var(--volt)', on: true },
  run: { name: tr("Rulează"), wave: 'spike', amp: 24, period: 96, speed: 1.1, color: 'var(--volt)', on: true },
  read: { name: tr("Citește"), wave: 'pulse', amp: 12, period: 44, speed: 1.4, color: 'var(--volt)', on: true },
  edit: { name: tr("Editează"), wave: 'square', amp: 13, period: 52, speed: 1.3, color: 'var(--volt)', on: true },
  write: { name: tr("Creează"), wave: 'square', amp: 16, period: 40, speed: 1.1, color: 'var(--volt)', on: true },
  search: { name: tr("Caută"), wave: 'saw', amp: 13, period: 48, speed: 1.2, color: 'var(--volt)', on: true },
  web: { name: tr("Pe internet"), wave: 'saw', amp: 10, period: 70, speed: 2, color: 'var(--volt)', on: true },
  agent: { name: tr("Subagenți"), wave: 'pulse', amp: 18, period: 36, speed: 0.9, color: 'var(--volt)', on: true },
  plan: { name: tr("Planifică"), wave: 'sine', amp: 7, period: 140, speed: 3.6, color: 'var(--volt)', on: true },
  approval: { name: tr("Așteaptă acordul"), wave: 'pulse', amp: 16, period: 150, speed: 2.4, color: 'var(--warning)', on: true },
  error: { name: tr("S-a oprit"), wave: 'flat', amp: 0, period: 60, speed: 6, color: 'var(--critical)', on: false }
}

// the Live panel's phases for each kind of activity (shared/activity.ts says what the turn does; this picks the wave and colour)
const PHASE_OF: Record<ActivityKind, string> = {
  think: 'think',
  answer: 'answer',
  run: 'run',
  read: 'read',
  edit: 'edit',
  write: 'write',
  search: 'search',
  web: 'web',
  agent: 'agent',
  plan: 'plan',
  tool: 'think',
  background: 'run',
  sessions: 'agent',
  approval: 'approval',
  question: 'approval',
  compact: 'plan'
}

/** The big phrase: the same words as the working line above the composer (activityFor), drawn with the phase's wave. */
function phaseOf(items: ChatItem[], status: string | undefined, perms: PermissionRequest[], drafts: Draft[], children: number, quiet: boolean, compacting: boolean): Phase {
  const make = (key: string, detail?: string, code = false): Phase => ({ key, detail, code, ...PHASES[key] })
  if (!perms.length && status === 'error') return make('error', tr("Vezi mesajul din conversație."))
  if (!perms.length && status !== 'running') return make('idle', tr("Trimite un mesaj și urmărești aici fiecare pas."))
  const act = activityFor(items, perms, drafts, children, quiet, compacting)
  const key = PHASE_OF[act.kind]
  let detail = act.detail
  if (act.kind === 'think' && !detail) {
    const last = items[items.length - 1]
    if (last?.kind === 'reasoning') detail = last.text.split('\n').filter(Boolean).pop()?.slice(0, 140)
  }
  return { ...make(key, detail, Boolean(act.detail) && act.kind !== 'think'), name: act.head }
}

// ---------------------------------------------------------------------------
// Files touched in this conversation
// ---------------------------------------------------------------------------
interface FileCell {
  path: string
  dir: string
  edited: boolean
  created: boolean
  hot: boolean
  last: number
}

/** A path shown relative to the project, back to the full path the menu actions need. */
function absPath(p: string, cwd: string): string {
  return /^[a-z]:[\\/]/i.test(p) ? p : `${cwd.replace(/[\\/]+$/, '')}/${p}`
}

function toolPaths(t: Tool): string[] {
  const input = (t.input || {}) as Record<string, unknown>
  const p = (input.file_path || input.notebook_path) as string | undefined
  if (p) return [p]
  return (t.diffs || []).map((d) => d.path)
}

function fileCells(items: ChatItem[], cwd: string, drafts: Draft[]): FileCell[] {
  const files = new Map<string, FileCell>()
  const tools = items.filter((i): i is Tool => i.kind === 'tool')
  const touch = (raw: string, idx: number, kind: string, running: boolean): void => {
    const path = relPath(raw, cwd)
    const parts = path.split('/')
    const f = files.get(path) || { path, dir: parts.length > 1 ? parts.slice(0, -1).join('/') : '/', edited: false, created: false, hot: false, last: 0 }
    if (kind === 'edit') f.edited = true
    if (kind === 'write') f.created = true
    f.hot = f.hot || running
    f.last = idx
    files.set(path, f)
  }
  tools.forEach((t, idx) => {
    const k = toolKind(t.name)
    if (k === 'run') return
    const kind = t.diffs?.some((d) => d.kind === 'add') ? 'write' : t.diffs?.length ? 'edit' : k
    for (const p of toolPaths(t)) touch(p, idx, kind, t.status === 'running')
  })
  for (const d of drafts) if (!d.done && d.path) touch(d.path, tools.length, d.name === 'Write' ? 'write' : 'edit', true)
  return [...files.values()]
}

function FileMap({ items, cwd, drafts }: { items: ChatItem[]; cwd: string; drafts: Draft[] }) {
  const cells = useMemo(() => fileCells(items, cwd, drafts), [items, cwd, drafts])
  const ordered = useMemo(() => [...cells].sort((a, b) => b.last - a.last), [cells])
  if (!cells.length) return <div className="faint small">{tr("Fișierele citite sau modificate apar aici.")}</div>
  return (
    <>
      {ordered.map((c) => (
        <div
          className="filemap-row"
          key={c.path}
          title={c.path}
          data-path={absPath(c.path, cwd)}
        >
          <span className={`cell ${c.hot ? 'hot' : c.created ? 'created' : c.edited ? 'edited' : ''}`} aria-hidden="true" />
          <div className="filemap-info">
            <div className="filemap-name">{basename(c.path)}</div>
            <div className="filemap-dir">{c.dir === '/' ? basename(cwd) : c.dir}</div>
          </div>
        </div>
      ))}
      <div className="filemap-legend">
        <span>
          <i className="cell" /> {tr("citit")}
        </span>
        <span>
          <i className="cell edited" /> {tr("modificat")}
        </span>
        <span>
          <i className="cell created" /> {tr("creat")}
        </span>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Live code
// ---------------------------------------------------------------------------
function looksLikeDiff(s: string): boolean {
  return /^(@@|---|\+\+\+|diff )/m.test(s)
}

/**
 * A file being written arrives whole every 60 ms. Putting all of it in the page each time (parse, colour,
 * then the layout the scroll to the bottom forces) grew with the file and kept the page busy, so clicks
 * stopped landing. While it is written only its last lines, the ones in view, are shown, and only the ones that
 * changed are written again (live-lines.ts); all of it once done.
 */
const LIVE_TAIL = 150

function tailOf(text: string): { above: number; tail: string } {
  let cut = text.length
  for (let i = 0; i < LIVE_TAIL && cut > 0; i++) cut = text.lastIndexOf('\n', cut - 1)
  if (cut <= 0) return { above: 0, tail: text }
  let above = 1
  for (let i = text.indexOf('\n'); i !== -1 && i < cut; i = text.indexOf('\n', i + 1)) above++
  return { above, tail: text.slice(cut + 1) }
}

const diffLines = (text: string): string[] =>
  text.split('\n').map((l) => {
    const esc = l.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const cls = l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''
    return `<span class="diff-line ${cls}" style="display:block;padding:0">${esc || ' '}</span>`
  })

/** The file while the model writes it. */
function WritingCode({ draft }: { draft: Draft }) {
  const linesRef = useRef<HTMLSpanElement>(null)
  const { above, tail } = useMemo(() => tailOf(draft.content), [draft])
  useLayoutEffect(() => {
    if (linesRef.current) showLines(linesRef.current, { from: above, lines: looksLikeDiff(draft.content) ? diffLines(tail) : splitHtmlLines(highlightLive(tail, langOf(draft.path))) })
  }, [draft, above, tail])
  return (
    <>
      <code>
        {above > 0 && (
          <>
            <span className="code-above">{tr("… încă {v0} rânduri mai sus", { v0: above })}</span>
            {'\n'}
          </>
        )}
        <span ref={linesRef} />
      </code>
      <span className="caret" />
    </>
  )
}

function WrittenCode({ draft }: { draft: Draft }) {
  const html = useMemo(() => (looksLikeDiff(draft.content) ? diffLines(draft.content).join('') : highlight(draft.content, langOf(draft.path))), [draft])
  return <code dangerouslySetInnerHTML={{ __html: html }} />
}

function LiveCode({ drafts }: { drafts: Draft[] }) {
  const [pinned, setPinned] = useState<string>()
  const preRef = useRef<HTMLPreElement>(null)
  const current = drafts.find((d) => d.toolId === pinned) || drafts[drafts.length - 1]
  useEffect(() => {
    if (preRef.current && current && !current.done) preRef.current.scrollTop = preRef.current.scrollHeight
  }, [current])
  if (!current) return <div className="faint small">{tr("Codul apare aici caracter cu caracter, cât timp modelul îl scrie.")}</div>
  const files = drafts.slice(-5)
  return (
    <>
      {files.length > 1 && (
        <div className="file-tabs">
          {files.map((d) => (
            <button key={d.toolId} className={`file-tab ${d.toolId === current.toolId ? 'on' : ''}`} onClick={() => setPinned(d.toolId)}>
              {basename(d.path || d.name)}
            </button>
          ))}
        </div>
      )}
      <div className="code-live">
        <div className="code-live-head">
          <span className="ellipsis" style={{ flex: 1 }}>
            {current.path || current.name}
          </span>
          <span className={`tag ${current.done ? '' : 'volt'}`}>{current.done ? 'scris' : current.name === 'Write' ? 'scrie' : tr("editează")}</span>
        </div>
        <pre ref={preRef}>{current.done ? <WrittenCode draft={current} /> : <WritingCode key={current.toolId} draft={current} />}</pre>
      </div>
    </>
  )
}

function PlanView({ steps }: { steps: PlanStep[] }) {
  const done = steps.filter((s) => s.status === 'done').length
  return (
    <>
      <div className="plan-eta">
        <span>
          {done}/{steps.length} {tr("gata")}
        </span>
      </div>
      <div className="plan-progress">
        <div style={{ width: `${(done / Math.max(steps.length, 1)) * 100}%` }} />
      </div>
      {steps.map((s, i) => (
        <div key={i} className={`plan-step ${s.status}`}>
          <span className="box" />
          <span>{s.text}</span>
        </div>
      ))}
    </>
  )
}

// ---------------------------------------------------------------------------
// Changes: every file the agent touched, with its diff, like Claude Code's diff pane
// ---------------------------------------------------------------------------
function ChangesView({ changes, cwd, review, onSend, onClear }: { changes: Change[]; cwd: string; review: DiffReview; onSend: () => void; onClear: () => void }) {
  const [open, setOpen] = useState<string>()
  const noted = review.comments.length
  if (!changes.length) return <div className="faint small">{tr("Fișierele modificate apar aici, cu diferențele linie cu linie.")}</div>
  const add = changes.reduce((a, c) => a + c.add, 0)
  const del = changes.reduce((a, c) => a + c.del, 0)
  return (
    <>
      <div className="changes-sum">
        {changes.length} {changes.length === 1 ? tr("fișier") : tr("fișiere")} <b className="plus">+{add}</b> <b className="minus">-{del}</b>
      </div>
      {changes.map((c) => {
        const dir = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/') + 1) : ''
        return (
          <div className="change" key={c.path} data-path={absPath(c.path, cwd)}>
            <button className="change-row" aria-expanded={open === c.path} onClick={() => setOpen(open === c.path ? undefined : c.path)} title={c.path}>
              <span className={`change-kind ${c.kind}`}>{c.kind === 'add' ? 'A' : c.kind === 'delete' ? 'D' : 'M'}</span>
              <span className="ellipsis change-path">
                <span className="faint">{dir}</span>
                {basename(c.path)}
              </span>
              <b className="plus">+{c.add}</b>
              <b className="minus">-{c.del}</b>
            </button>
            {open === c.path && (
              <div className="change-diff">
                <DiffView diffs={c.diffs} review={review} />
              </div>
            )}
          </div>
        )
      })}
      {noted > 0 && (
        <div className="review-bar">
          <span>{noted === 1 ? tr("1 comentariu") : trn("{n} comentarii", noted, undefined, { many: "{n} de comentarii" })}</span>
          <button className="btn ghost small" onClick={onClear}>{tr("Șterge tot")}</button>
          <button className="btn primary small" onClick={onSend}>{tr("Trimite comentariile")}</button>
        </div>
      )}
    </>
  )
}

function TerminalView({ items }: { items: ChatItem[] }) {
  const runs = items.filter((i): i is Tool => i.kind === 'tool' && toolKind(i.name) === 'run').slice(-20)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  })
  if (!runs.length) return <div className="faint small">{tr("Comenzile și tot ce afișează ele apar aici.")}</div>
  return (
    <div className="terminal" ref={ref}>
      {runs.map((r) => (
        <div key={r.id} style={{ marginBottom: 10 }}>
          <div className="cmd">{r.command || r.title.replace(/^\$ /, '')}</div>
          {r.output ? r.output.slice(-3000) : r.status === 'running' ? '…' : ''}
        </div>
      ))}
    </div>
  )
}

/** Playwright MCP's tools, whatever prefix the engine gives them (mcp__jolty-browser__browser_click). */
const isBrowserTool = (name: string): boolean => /(^|__)browser_/.test(name)

/** One line for what a browser tool call does, from its own input: "Click · Add to cart". */
function browserAction(t: Tool): string {
  const i = (t.input || {}) as Record<string, unknown>
  const s = (k: string): string => (typeof i[k] === 'string' ? (i[k] as string) : '')
  const verb = t.name.replace(/^.*browser_/, '')
  const label: Record<string, [string, string]> = {
    click: [tr("Click"), s('element')],
    hover: [tr("Click"), s('element')],
    type: [tr("Tastează"), s('element')],
    fill_form: [tr("Tastează"), ''],
    press_key: [tr("Tastează"), s('key')],
    navigate: [tr("Navighează"), s('url')],
    navigate_back: [tr("Navighează"), ''],
    take_screenshot: [tr("Screenshot"), ''],
    scroll: [tr("Derulează"), ''],
    snapshot: [tr("Citește pagina"), ''],
    find: [tr("Citește pagina"), s('query')]
  }
  const [name, what] = label[verb] || [verb.replace(/_/g, ' '), '']
  return what ? `${name} · ${what}` : name
}

function BrowserView({ items }: { items: ChatItem[] }) {
  const live = useStore((s) => s.browserLive)
  const actions = items.filter((i): i is Tool => i.kind === 'tool' && isBrowserTool(i.name)).slice(-4).reverse()
  // the stream runs only while this tab is on screen, and pauses while the window is hidden (each frame is a JPEG over IPC)
  useEffect(() => {
    const follow = (): void => void api.browser.live(!document.hidden)
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      void api.browser.live(false)
    }
  }, [])
  // the actions show even before there is a picture: they say what the model is doing right now
  const list = (
    <div className="browser-actions">
      {actions.map((a, n) => (
        <div key={a.id} className={`browser-action ${n === 0 ? 'now' : ''} ${a.status === 'running' ? 'running' : ''}`}>
          {browserAction(a)}
        </div>
      ))}
    </div>
  )
  if (live.note || !live.frame)
    return (
      <>
        {list}
        <div className="faint small">{live.note || tr("Se conectează la browserul Jolty…")}</div>
      </>
    )
  return (
    <div className="browser-live">
      {list}
      <div className="browser-live-url ellipsis" title={live.url}>
        {live.url}
      </div>
      <img src={`data:image/jpeg;base64,${live.frame}`} alt={live.title ? `Pagina ${live.title}` : tr("Pagina din browserul Jolty")} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Preview: the page or dev server the model is building, rendered and kept current
// ---------------------------------------------------------------------------
const DEV_SERVER = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}/g
const HTML_FILE = /\.html?$/i
// a dev server the model started in the background says nothing in the tool result, so its command is the hint
const SERVER_CMD = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve)\b|\bnext\s+dev\b|\bvite\b(?!\s+build)|\bastro\s+dev\b|\bnuxt\s+dev\b|http\.server|live-server|\bnpx\s+serve\b/
const DEV_PORTS = [3000, 3001, 3002, 4321, 5173, 5174, 4200, 8000, 8080, 1313]

/** What the preview shows: a dev server the model started (HMR keeps it current), else the latest HTML page it touched. */
function previewSource(items: ChatItem[], cwd: string, drafts: Draft[]): Source {
  const runs = items.filter((i): i is Tool => i.kind === 'tool' && toolKind(i.name) === 'run').slice(-20)
  const dev = runs.flatMap((r) => r.output?.match(DEV_SERVER) || []).pop()?.replace('0.0.0.0', 'localhost')
  const hint = runs.some((r) => SERVER_CMD.test(r.command || r.title))
  const page = fileCells(items, cwd, drafts)
    // inside the project only: the preview server serves nothing else
    .filter((c) => HTML_FILE.test(c.path) && !c.path.includes('node_modules/') && !/^[a-z]:|^\.\./i.test(c.path))
    .sort((a, b) => b.last - a.last)[0]?.path
  return { dev, page, hint }
}

interface Source {
  dev?: string
  page?: string
  hint?: boolean
}

function PreviewView({ source, cwd, drafts }: { source: Source; cwd: string; drafts: Draft[] }) {
  const [base, setBase] = useState('')
  const [nonce, setNonce] = useState(0)
  const sent = useRef(0)
  const [probed, setProbed] = useState('')
  const { page, hint } = source
  const dev = source.dev || probed
  // no address in the output: look for the server on the usual ports until one answers
  useEffect(() => {
    if (source.dev || !hint) return
    let live = true
    // each look connects to every port from main: not while the window is hidden
    const look = (): void => {
      if (!document.hidden) void api.preview.probe(DEV_PORTS).then((up) => live && up.length && setProbed(`http://localhost:${up[0]}`))
    }
    look()
    const t = setInterval(look, 2500)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [source.dev, hint])
  useEffect(() => {
    if (!dev && page && cwd) void api.preview.open(cwd).then(setBase)
  }, [dev, page, cwd])
  // a page still being written is handed to the server (at most every 0.7 s), so it renders while the model types
  const writing = drafts.filter((d) => d.name === 'Write' && d.path && HTML_FILE.test(d.path)).pop()
  useEffect(() => {
    if (!writing?.path || !base) return
    const rel = relPath(writing.path, cwd)
    const wait = writing.done ? 0 : Math.max(0, sent.current + 700 - Date.now())
    const t = setTimeout(() => {
      sent.current = Date.now()
      void api.preview.draft(rel, writing.done ? null : writing.content)
    }, wait)
    return () => clearTimeout(t)
  }, [writing?.content, writing?.done, writing?.path, base, cwd])
  const url = dev || (page && base ? `${base}/${page.split('/').map(encodeURIComponent).join('/')}` : '')
  if (!url) return <div className="faint small">{tr("Când modelul face o pagină HTML sau pornește un server (Next.js, Vite), o vezi aici cum se schimbă, fără refresh.")}</div>
  return (
    <div className="preview-live">
      <div className="preview-live-bar">
        <span className="ellipsis" title={url}>
          {url}
        </span>
        <button onClick={() => setNonce(nonce + 1)} aria-label={tr("Reîncarcă previzualizarea")} title={tr("Reîncarcă previzualizarea")}>
          <RotateCw size={13} />
        </button>
        <button onClick={() => window.open(url)} aria-label={tr("Deschide în browser")} title={tr("Deschide în browser")}>
          <ExternalLink size={13} />
        </button>
      </div>
      <iframe key={`${url}#${nonce}`} src={url} title={tr("Previzualizare")} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" />
    </div>
  )
}

type Tab = 'changes' | 'plan' | 'terminal' | 'code' | 'preview' | 'browser' | 'files'
type TabDef = { id: Tab; label: string; icon: LucideIcon; count?: string }

/** The tab strip: when the labels do not fit, the tabs not in use keep only their icon; a volt bar slides to the one in use. */
function LiveTabs({ tabs, tab, onPick }: { tabs: TabDef[]; tab: Tab; onPick: (t: Tab) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const full = useRef(0)
  const [compact, setCompact] = useState(false)
  const [bar, setBar] = useState<{ x: number; w: number }>()
  const labels = tabs.map((t) => t.label + (t.count || '')).join('|')
  // new labels or counts: measure again with every label shown (layout effects run before paint, no flicker)
  useLayoutEffect(() => setCompact(false), [labels])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = (): void => {
      if (!compact) {
        full.current = el.scrollWidth
        if (el.scrollWidth > el.clientWidth + 1) return setCompact(true)
      } else if (el.clientWidth >= full.current) return setCompact(false)
      const on = el.querySelector<HTMLElement>('.live-tab.on')
      if (on) setBar((b) => (b?.x === on.offsetLeft && b.w === on.offsetWidth ? b : { x: on.offsetLeft, w: on.offsetWidth }))
      // the one in use (also when the model switches it) is never left off the edge
      if (el.clientWidth && el.scrollWidth > el.clientWidth) on?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [compact, labels, tab])
  return (
    <div ref={ref} className={`live-tabs ${compact ? 'compact' : ''}`} role="tablist" aria-label={tr("Panouri")}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={tab === t.id}
          aria-label={t.count ? `${t.label} ${t.count}` : t.label}
          title={compact && tab !== t.id ? t.label : undefined}
          className={`live-tab ${tab === t.id ? 'on' : ''}`}
          onClick={() => onPick(t.id)}
        >
          <t.icon size={13} strokeWidth={1.8} />
          <span className="live-tab-label">{t.label}</span>
          {t.count && <span className="live-tab-count">{t.count}</span>}
        </button>
      ))}
      {bar && <span className="live-tab-bar" style={{ width: bar.w, transform: `translateX(${bar.x}px)` }} aria-hidden />}
    </div>
  )
}

const WIDTH_KEY = 'jolty.liveWidth'
function savedWidth(): number {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || 380
  } catch {
    return 380
  }
}

const NO_COMMENTS: ReviewComment[] = []

export function LivePanel({ session }: { session?: SessionMeta }) {
  const id = session?.id || ''
  const cwd = session?.cwd || ''
  // the model's intelligence at the thinking level the chat runs at
  const profiles = useStore((s) => s.profiles)
  const own = useMemo(() => profiles.filter((p) => p.id === session?.profileId), [profiles, session?.profileId])
  const [modelGroup] = useAllModels(own)
  const modelOpt = modelRow(modelGroup?.models, session?.model)
  const modelSc = modelGroup && modelOpt ? modelScore(modelGroup.profile, modelOpt) : undefined
  const runEffort = session?.effort || modelOpt?.defaultEffort
  const modelIq = modelSc ? iqAt(modelSc, runEffort) : undefined
  const items = useStore((s) => s.transcripts[id]) || EMPTY
  const status = useStore((s) => s.status[id])
  const perms = useStore((s) => s.permissions[id]) || []
  const plan = useStore((s) => s.plans[id])
  const draftMap = useStore((s) => s.drafts[id])
  const open = useStore((s) => s.liveOpen)
  const setLiveOpen = useStore((s) => s.setLiveOpen)
  const drafts = useMemo(() => Object.values(draftMap || {}).sort((a, b) => a.at - b.at), [draftMap])
  // review comments written on diff lines: kept here so they outlive a switch of tab, sent together as one message
  const [reviews, setReviews] = useState<Record<string, ReviewComment[]>>({})
  const review: DiffReview = {
    comments: reviews[id] || NO_COMMENTS,
    add: (c) => setReviews((r) => ({ ...r, [id]: [...(r[id] || []), { ...c, id: crypto.randomUUID() }] })),
    remove: (cid) => setReviews((r) => ({ ...r, [id]: (r[id] || []).filter((c) => c.id !== cid) }))
  }
  const sendReview = async (): Promise<void> => {
    const text = reviewMessage(review.comments, tr("Comentarii la modificări:"))
    // the comments stay until Jolty has the message
    if (await sendChat(id, text)) setReviews((r) => ({ ...r, [id]: [] }))
  }
  const awaiting = useAwaiting(id)
  const quiet = useQuiet(items)
  const compacting = useStore((st) => Boolean(st.compactions[id]?.active))
  const phase = phaseOf(items, status, perms, drafts, awaiting, quiet, compacting)
  const legacy = useLegacy()
  const known = useStore((st) => st.contexts[id])
  // a chat from before this start of Jolty: the size it was left with
  const ctx = known ?? (legacy ? undefined : session?.ctx)
  const ctxPct = ctx?.window ? Math.min(100, (ctx.used / ctx.window) * 100) : undefined
  const tools = items.filter((i): i is Tool => i.kind === 'tool')
  const reads = new Set(tools.filter((t) => toolKind(t.name) === 'read').flatMap(toolPaths)).size
  const edits = new Set(tools.filter((t) => ['edit', 'write'].includes(toolKind(t.name)) || t.diffs?.length).flatMap(toolPaths)).size
  const runs = tools.filter((t) => toolKind(t.name) === 'run').length
  const planDone = plan ? plan.filter((s) => s.status === 'done').length : 0
  const changes = useMemo(() => changesOf(items, cwd), [items, cwd])
  const fileCount = useMemo(() => fileCells(items, cwd, drafts).length, [items, cwd, drafts])
  const source = useMemo(() => previewSource(items, cwd, drafts), [items, cwd, drafts])
  const previewable = !!(source.dev || source.page || source.hint)
  const timer = useStore((s) => s.clocks[id])
  const running = status === 'running'
  const now = useNow(running)
  const lastTool = tools[tools.length - 1]
  const browsing = running && lastTool?.status === 'running' && isBrowserTool(lastTool.name)

  // The tab follows what the agent does until the user picks one; each conversation starts following again.
  const [picked, setPicked] = useState<Tab>()
  const auto = useRef<Tab>('changes')
  useEffect(() => {
    setPicked(undefined)
    auto.current = 'changes'
  }, [id])
  if (phase.key === 'write' || phase.key === 'edit') auto.current = previewable ? 'preview' : 'code'
  else if (phase.key === 'run') auto.current = 'terminal'
  else if (browsing) auto.current = 'browser'
  else if (phase.key === 'plan' && plan?.length) auto.current = 'plan'
  else if (phase.key === 'idle' && changes.length) auto.current = 'changes'
  const tab = picked || auto.current

  const [width, setWidth] = useState(savedWidth)
  const panel = useRef<HTMLElement>(null)
  const startResize = (e: React.PointerEvent): void => {
    const el = panel.current
    if (!el || e.button !== 0) return
    e.preventDefault()
    const x0 = e.clientX
    // start from what is on screen: the CSS cap can hold the panel below the saved width, and then
    // dragging from the saved width does nothing until the mouse has crossed the whole gap
    const w0 = el.getBoundingClientRect().width
    const cap = parseFloat(getComputedStyle(el).maxWidth)
    const top = Math.min(window.innerWidth * 0.55, Number.isFinite(cap) ? cap : Infinity)
    let w = w0
    el.classList.add('resizing')
    const unshield = dragShield('col-resize')
    // the drag sets the width on the element itself; React renders the panel once, on release
    const move = (ev: PointerEvent): void => {
      // the panel sits on the left in right-to-left layouts, so dragging right widens it there
      const pull = document.documentElement.dir === 'rtl' ? ev.clientX - x0 : x0 - ev.clientX
      w = Math.round(Math.max(300, Math.min(top, w0 + pull)))
      el.style.width = `${w}px`
      el.style.setProperty('--live-w', `${w}px`)
    }
    const up = (): void => {
      setWidth(w)
      el.classList.remove('resizing')
      unshield()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      try {
        localStorage.setItem(WIDTH_KEY, String(Math.round(w)))
      } catch {
        // remembering the width is a convenience only
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const TABS: TabDef[] = [
    { id: 'changes', label: tr("Modificări"), icon: DiffIcon, count: changes.length ? String(changes.length) : undefined },
    { id: 'plan', label: tr("Plan"), icon: ListChecks, count: plan?.length ? `${planDone}/${plan.length}` : undefined },
    { id: 'terminal', label: tr("Terminal"), icon: SquareTerminal, count: runs ? String(runs) : undefined },
    { id: 'code', label: tr("Cod live"), icon: Code2, count: drafts.some((d) => !d.done) ? '●' : undefined },
    { id: 'preview', label: tr("Previzualizare"), icon: Eye, count: previewable && drafts.some((d) => !d.done) ? '●' : undefined },
    { id: 'browser', label: tr("Browser"), icon: Globe, count: browsing ? '●' : undefined },
    { id: 'files', label: tr("Fișiere"), icon: FolderTree, count: fileCount ? String(fileCount) : undefined }
  ]

  return (
    <aside ref={panel} className={`live ${open ? '' : 'closed'}`} style={{ '--live-w': `${width}px`, ...(open ? { width } : {}) } as React.CSSProperties} aria-label={tr("Ce face modelul acum")}>
      {open && <div className="live-resize" onPointerDown={startResize} role="separator" aria-orientation="vertical" aria-label={tr("Lățimea panoului")} />}
      {!legacy && (
        <LiveNow
          session={session}
          profile={own[0]}
          items={items}
          phase={phase}
          failed={status === 'error'}
          ms={running && timer?.turn ? now - timer.turn : undefined}
          context={ctxPct}
          model={modelOpt?.label}
          effort={runEffort}
          iq={modelIq}
          touched={{ reads, edits }}
          onTab={setPicked}
          onClose={() => setLiveOpen(false)}
        />
      )}
      {legacy && (
      <div className="live-section live-status">
        <div className="live-label">
          <span>{tr("Live")}</span>
          {phase.on && <span className="volt">{tr("● activ")}</span>}
          {/* only shown when the panel floats over the chat and covers the header toggle */}
          <button className="live-close" onClick={() => setLiveOpen(false)} aria-label={tr("Închide panoul Live")} title={tr("Închide panoul Live")}>
            <X size={14} />
          </button>
        </div>
        {open && <Suspense fallback={<div style={{ aspectRatio: '360 / 192', margin: '4px auto 10px', width: 'min(100%, 380px)' }} />}><ActivityGraph items={items} phase={phase} engine={session?.engine || 'claude'} model={session?.model} context={ctxPct} iq={modelIq} effort={runEffort} /></Suspense>}
        <div className={`state-name ${phase.on && phase.key !== 'approval' ? 'on' : ''}`} style={phase.key === 'approval' ? { color: 'var(--warning)' } : undefined}>
          {phase.name}
        </div>
        {phase.detail && <div className={`state-detail ${phase.code ? 'code' : ''}`} title={phase.detail}>{phase.detail}</div>}
        {(running || reads > 0 || edits > 0 || runs > 0) && (
        <div className="counters">
          {/* a number that changes ticks once (the key remounts it) */}
          <div className="counter">
            <div className="v tick" key={reads}>{reads}</div>
            <div className="k">{tr("citite")}</div>
          </div>
          <div className="counter">
            <div className="v tick" key={edits}>{edits}</div>
            <div className="k">{tr("modificate")}</div>
          </div>
          <div className="counter">
            <div className="v tick" key={runs}>{runs}</div>
            <div className="k">{tr("comenzi")}</div>
          </div>
          <div className="counter" title={tr("Cât lucrează la mesajul curent")}>
            <div className="v">{running && timer?.turn ? clock(now - timer.turn) : '0:00'}</div>
            <div className="k">{tr("timp")}</div>
          </div>
        </div>
        )}
      </div>
      )}
      {legacy && open && <Suspense fallback={null}><ActivitySizer /></Suspense>}
      <LiveTabs tabs={TABS} tab={tab} onPick={setPicked} />
      <div className="live-pane" role="tabpanel" key={tab}>
        {tab === 'changes' && <ChangesView changes={changes} cwd={cwd} review={review} onSend={() => void sendReview()} onClear={() => setReviews((r) => ({ ...r, [id]: [] }))} />}
        {tab === 'plan' &&
          (plan?.length ? <PlanView steps={plan} /> :<div className="faint small">{tr("Pașii pe care și-i propune modelul apar aici și se bifează pe măsură ce îi termină.")}</div>)}
        {tab === 'terminal' && <TerminalView items={items} />}
        {tab === 'code' && <LiveCode drafts={drafts} />}
        {tab === 'preview' && <PreviewView source={source} cwd={cwd} drafts={drafts} />}
        {tab === 'browser' && <BrowserView items={items} />}
        {tab === 'files' && <FileMap items={items} cwd={cwd} drafts={drafts} />}
      </div>
    </aside>
  )
}
