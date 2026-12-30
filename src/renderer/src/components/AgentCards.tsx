// The agents a chat starts, in the conversation, where they were started: one card per agent, or one card with a row for each when
// several start together. A row says who works (the logo of its model, which is the bolt while it works), on what, what it does right now,
// for how long and with how much; it opens onto its steps and its answer. The sessions a chat starts are not here: they are conversations,
// in the sidebar. The rows stay in the order they were started: nothing moves under the pointer.
import { Check, ChevronRight, CornerLeftUp, Minus, X } from 'lucide-react'
import { memo, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { agentAnswer, agentCall, cardState, consultedWho, countStates, firstLine, type AgentCall, type CardState } from '@shared/agent-cards'
import { groupByPhase, modelBadge, type AgentInfo, type AgentRun } from '@shared/agents'
import { lastIndexWhere } from '@shared/last-index'
import { prettyModelName } from '@shared/model-names'
import { snippetOf } from '@shared/row-subtitle'
import type { StepRun } from '@shared/steps'
import type { ChatItem, EngineKind, PermissionRequest, Profile } from '@shared/types'
import { tr, trn } from '@shared/i18n'
import { useWholeItem } from '../whole-item'
import { fmtTokens, useStore } from '../store'
import { agentOfCall, useAgentFiles } from './agent-files'
import { AgentView, type AgentSource } from './AgentView'
import { Collapse } from './Collapse'
import { Elapsed } from './Elapsed'
import { EngineMark, type MarkState } from './EngineMark'
import { useNow } from './Tasks'
import './agent-cards.css'

type Tool = Extract<ChatItem, { kind: 'tool' }>

// which agents the reader opened, for as long as the app is open
const opened = new Set<string>()
const listeners = new Set<() => void>()
const setOpened = (id: string, on: boolean): void => {
  if (opened.has(id) === on) return
  if (on) opened.add(id)
  else opened.delete(id)
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const useOpened = (id: string): boolean => useSyncExternalStore(subscribe, () => opened.has(id))

/** Opens the card of one call and brings it into view, once its conversation is on screen (a click on its row in Live). */
export function showAgent(id: string): void {
  setOpened(id, true)
  let tries = 30
  const find = (): void => {
    const el = document.querySelector(`.agc-row[data-item="${CSS.escape(id)}"]`)
    if (!el) {
      if (--tries) requestAnimationFrame(find)
      return
    }
    hold(el)
    el.scrollIntoView({ block: 'center' })
  }
  requestAnimationFrame(find)
}

function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`
}

const STATE = (): Record<CardState, string> => ({ running: tr("rulează"), waiting: tr("te așteaptă"), done: tr("gata"), failed: tr("eșuat"), stopped: tr("oprit") })
const MARK: Record<CardState, MarkState> = { running: 'running', waiting: 'waiting', failed: 'error', done: 'done', stopped: '' }

const steps = (n: number): string => trn("{n} pași", n, undefined, { one: "un pas", many: "{n} de pași" })
const agentsText = (n: number): string => trn("{n} agenți", n, undefined, { one: "un agent", many: "{n} de agenți" })

interface Who {
  engine: EngineKind
  profile?: Profile
  model?: string
}

interface RowProps {
  id: string
  state: CardState
  who: Who
  label: string
  /** the kind of agent, or what the row is when it is not one */
  type?: string
  now?: string
  /** since when it does that */
  nowAt?: number
  startedAt?: number
  endedAt?: number
  /** the time it took, when the two ends are not known */
  took?: number
  tools?: number
  tokens?: number
  hint: string
  open: boolean
  onClick: () => void
  children?: ReactNode
}

/** "Opus 5.5" as everywhere, "GPT 6.2 Sol" for a model that has only its id. */
function modelText(model: string | undefined): string | undefined {
  const b = modelBadge(model)
  return b && model && /[-_]/.test(b) ? prettyModelName(model) : b
}

/** What opens grows down from the row that was clicked: the chat stops following its end, or the row would jump away under the pointer. */
const hold = (el: Element): void => void el.closest('.messages')?.dispatchEvent(new Event('jolty:hold'))

/** The time of the step under way, once it takes long enough to wonder: the agent is at it, not stuck. */
function StepTime({ since }: { since: number }) {
  const now = useNow(true)
  return now - since >= 5000 ? <span className="agc-step">{durationText(now - since)}</span> : null
}

function Row(p: RowProps) {
  const badge = modelText(p.who.model)
  const facts = [p.tools ? steps(p.tools) : '', p.tokens ? tr("{n} tokeni", { n: fmtTokens(p.tokens) }) : ''].filter(Boolean)
  const took = p.took ?? (p.startedAt && p.endedAt ? p.endedAt - p.startedAt : undefined)
  const busy = p.state === 'running' || p.state === 'waiting'
  return (
    <div className={`agc-row ${p.open ? 'is-open' : ''}`} data-state={p.state} data-item={p.id}>
      <div className="agc-line">
        <button type="button" className="agc-hit" aria-expanded={p.open} onClick={(e) => (hold(e.currentTarget), p.onClick())} title={p.hint}>
          <EngineMark engine={p.who.engine} profile={p.who.profile} model={p.who.model} state={MARK[p.state]} size={16} className="agc-mark" />
          <span className="agc-main">
            <span className="agc-top">
              <span className="agc-label">{p.label}</span>
              {p.type && <span className="agc-type">{p.type}</span>}
            </span>
            {p.now && (
              <span className="agc-doing">
                <span className="agc-now" key={busy ? p.now : ''}>{p.now}</span>
                {busy && p.nowAt !== undefined && <StepTime since={p.nowAt} />}
              </span>
            )}
          </span>
          <span className="agc-side">
            <span className="agc-state">
              {p.state === 'done' ? <Check size={13} strokeWidth={2.25} aria-hidden /> : p.state === 'failed' ? <X size={13} strokeWidth={2.25} aria-hidden /> : p.state === 'stopped' ? <Minus size={13} strokeWidth={2.25} aria-hidden /> : null}
              <span>{STATE()[p.state]}</span>
              {busy ? p.startedAt !== undefined && <span className="agc-time"><Elapsed since={p.startedAt} /></span> : took !== undefined && <span className="agc-time">{durationText(took)}</span>}
            </span>
            {(badge || facts.length > 0) && (
              <span className="agc-facts">
                {badge && <span className="agc-model">{badge}</span>}
                {facts.map((f) => <span key={f}>{f}</span>)}
              </span>
            )}
          </span>
          <ChevronRight size={15} className="agc-chev" aria-hidden />
        </button>
      </div>
      <Collapse open={p.open}>{p.children}</Collapse>
    </div>
  )
}

const hintOf = (open: boolean): string => (open ? tr("Ascunde ce a făcut agentul") : tr("Arată ce a făcut agentul"))
const oneLineOf = (text: string): string => snippetOf(text) || firstLine(text, 140)

/** The agents of a Workflow run, by phase, in the order they started. */
function Workflow({ run, sessionId, who }: { run: AgentRun; sessionId: string; who: Who }) {
  const groups = useMemo(() => groupByPhase(run).map((g) => ({ ...g, agents: [...g.agents].sort((a, b) => a.order - b.order) })), [run])
  return (
    <div className="agc-flow">
      {groups.map((g) => (
        <div key={g.name || '-'} className="agc-phase">
          {g.name && (
            <div className="agc-phase-head">
              <span className="agc-phase-name">{g.name}</span>
              <span className="agc-phase-count">{`${g.done}/${g.total}`}</span>
            </div>
          )}
          {g.agents.map((a) => <FileRow key={a.id} a={a} sessionId={sessionId} who={who} />)}
        </div>
      ))}
    </div>
  )
}

/** One agent known from Claude Code's files alone. */
function FileRow({ a, sessionId, who }: { a: AgentInfo; sessionId: string; who: Who }) {
  const id = `${a.runId}/${a.id}`
  const open = useOpened(id)
  return (
    <Row id={id} state={a.state} who={{ ...who, model: a.model ?? who.model }} label={a.label} now={a.now} startedAt={a.startedAt} endedAt={a.endedAt} hint={hintOf(open)} open={open} onClick={() => setOpened(id, !open)}>
      <AgentView from={{ sessionId, id: a.id, runId: a.runId, files: true }} live={a.state === 'running'} />
    </Row>
  )
}

function useWho(sessionId: string): Who & { claude: boolean } {
  const meta = useStore((s) => s.sessions.find((x) => x.id === sessionId))
  const profile = useStore((s) => s.profiles.find((x) => x.id === meta?.profileId))
  const engine = meta?.engine ?? profile?.engine ?? 'claude'
  return { engine, profile, model: meta?.model, claude: engine === 'claude' }
}

/** What an agent is and how it stands, from the note on its call and, where there is none, from the engine's files. */
function agentFacts(item: Tool, call: AgentCall, file: AgentInfo | undefined, live: boolean, waiting: boolean) {
  const n = item.agent
  const said = agentAnswer(item)
  const state = cardState(item, { live, waiting, file })
  return {
    state,
    said: said.text,
    key: n?.key ?? file?.id ?? call.key,
    model: n?.model ?? file?.model ?? call.model,
    tools: n?.tools ?? said.tools,
    tokens: n?.tokens ?? said.tokens,
    startedAt: n?.startedAt ?? file?.startedAt,
    endedAt: n?.endedAt ?? file?.endedAt,
    took: n?.endedAt ? undefined : said.ms,
    now: state === 'running' || state === 'waiting' ? (n?.now ?? file?.now) : said.text ? oneLineOf(said.text) : file?.now
  }
}

/** A question to another model: who was asked, with what effort and on which account, the question and the answer. */
function ConsultRow({ item, call, sessionId, live }: { item: Tool; call: AgentCall; sessionId: string; live: boolean }) {
  const open = useOpened(item.id)
  const own = useWho(sessionId)
  const profile = useStore((s) => s.profiles.find((p) => p.id === call.profile || p.name.toLowerCase() === call.profile?.toLowerCase()))
  const f = agentFacts(item, call, undefined, live, false)
  const busy = f.state === 'running'
  const said = consultedWho(item)
  useWholeItem(item, open)
  return (
    <Row
      id={item.id}
      state={f.state}
      who={{ engine: profile?.engine ?? own.engine, profile, model: f.model }}
      label={call.label || tr("Consultare")}
      type={[tr("Consultare"), call.effort, profile?.name ?? call.profile].filter(Boolean).join(' · ')}
      now={busy ? tr("Așteaptă răspunsul…") : f.said ? oneLineOf(f.said) : undefined}
      startedAt={f.startedAt}
      endedAt={f.endedAt}
      hint={open ? tr("Ascunde întrebarea și răspunsul") : tr("Arată întrebarea și răspunsul")}
      open={open}
      onClick={() => setOpened(item.id, !open)}
    >
      <AgentView from={{ sessionId, files: false }} live={busy} prompt={call.prompt} answer={said && f.said ? `**${said}**\n\n${f.said}` : f.said} failed={f.state === 'failed'} waitText={tr("Răspunsul apare aici când e gata.")} />
    </Row>
  )
}

function AgentRow({ item, call, sessionId, live, nested }: { item: Tool; call: AgentCall; sessionId: string; live: boolean; nested?: boolean }) {
  const open = useOpened(item.id)
  const who = useWho(sessionId)
  const flow = call.kind === 'workflow'
  const n = item.agent
  // an agent followed by Jolty needs no file; a Workflow is known by its files alone
  const want = who.claude && (flow || !n?.key || Boolean(nested))
  const snap = useAgentFiles(sessionId, want, want && (flow ? (n?.state ?? (live ? 'running' : 'done')) === 'running' : live && item.status === 'running'))
  const run = flow ? snap?.runs.find((r) => r.id === call.runId) : undefined
  const file = flow ? undefined : agentOfCall(snap, item.id)
  const key = n?.key
  const asking = useStore((s) => (key ? s.permissions[sessionId]?.find((r) => r.agent === key)?.title : undefined))
  const f = agentFacts(item, call, file, live, asking !== undefined)
  const busy = f.state === 'running' || f.state === 'waiting'
  const from: AgentSource = { sessionId, id: f.key, files: who.claude }
  const doing = run?.agents.find((a) => a.state === 'running')
  const failed = run?.agents.filter((a) => a.state === 'failed').length
  const now = asking ?? (busy ? (doing ? `${doing.label}${doing.now ? ` · ${doing.now}` : ''}` : f.now || tr("Pornește…")) : run ? '' : f.now)
  // the agents of a run that works are in sight without a click
  const shown = flow && run ? open !== busy : open
  // a long prompt or answer comes to a phone shortened: the rest once the card is opened
  useWholeItem(item, shown)
  return (
    <Row
      id={item.id}
      state={f.state === 'done' && failed ? 'failed' : f.state}
      who={{ ...who, model: f.model ?? who.model }}
      label={call.label || n?.name || (flow ? tr("Flux de lucru") : tr("Subagent"))}
      type={flow ? (run ? `${run.agents.filter((a) => a.state === 'done').length}/${run.agents.length}` : tr("Flux de lucru")) : call.type === 'general-purpose' ? undefined : call.type}
      now={now}
      nowAt={asking || doing ? undefined : n?.nowAt}
      startedAt={f.startedAt ?? run?.startedAt}
      endedAt={f.endedAt}
      took={f.took}
      tools={f.tools}
      tokens={f.tokens}
      hint={hintOf(shown)}
      open={shown}
      onClick={() => setOpened(item.id, !open)}
    >
      {run ? <Workflow run={run} sessionId={sessionId} who={who} /> : <AgentView from={flow ? { ...from, id: undefined } : from} live={busy} prompt={call.prompt} answer={f.said} failed={f.state === 'failed'} />}
    </Row>
  )
}

/** How many of the rows are in each state, for the line above several of them. */
function Counts({ items, sessionId, live }: { items: Tool[]; sessionId: string; live: boolean }) {
  // one text: the line renders when a count changes, not on every event
  const text = useStore((s) => {
    const asking = s.permissions[sessionId]
    const c = countStates(items.map((it) => cardState(it, { live, waiting: Boolean(it.agent?.key && asking?.some((r) => r.agent === it.agent?.key)) })))
    return JSON.stringify(c)
  })
  const c = JSON.parse(text) as ReturnType<typeof countStates>
  const asked = items.every((it) => agentCall(it)?.kind === 'consult')
  return (
    <div className="agc-head">
      <span className="agc-title">{asked ? tr("Consultări: {n}", { n: c.total }) : agentsText(c.total)}</span>
      {c.waiting > 0 && <span className="agc-n waiting">{tr("{n} te așteaptă", { n: c.waiting })}</span>}
      {c.running > 0 && <span className="agc-n running">{tr("{n} rulează", { n: c.running })}</span>}
      {c.failed > 0 && <span className="agc-n failed">{c.failed === 1 ? tr("{n} eșuat", { n: c.failed }) : tr("{n} eșuate", { n: c.failed })}</span>}
      {c.stopped > 0 && <span className="agc-n">{trn("{n} opriți", c.stopped, undefined, { one: "{n} oprit" })}</span>}
      {c.done > 0 && <span className="agc-n">{tr("{n} gata", { n: c.done })}</span>}
    </div>
  )
}

interface GroupProps {
  items: readonly ChatItem[]
  run: StepRun
  first: number
  sessionId: string
  /** the chat (or the agent) that started them works */
  live: boolean
  /** inside another agent's activity: their notes are not kept, the files say it */
  nested?: boolean
}

export const AgentGroup = memo(function AgentGroup({ items, run, first, sessionId, live, nested }: GroupProps) {
  const calls = useMemo(() => items.slice(Math.max(run.from, first), run.to + 1).filter((it): it is Tool => it.kind === 'tool' && agentCall(it) !== undefined), [items, run, first])
  // the find bar asks for the row a hit is in
  useEffect(() => {
    const onReveal = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (calls.some((c) => c.id === id)) setOpened(id, true)
    }
    window.addEventListener('jolty:reveal', onReveal)
    return () => window.removeEventListener('jolty:reveal', onReveal)
  }, [calls])
  return (
    <div className={`agc ${calls.length > 1 ? 'is-many' : ''}`} data-run={run.id} role="group" aria-label={agentsText(calls.length)}>
      {calls.length > 1 && !nested && <Counts items={calls} sessionId={sessionId} live={live} />}
      {calls.map((it) => {
        const call = agentCall(it)!
        if (call.kind === 'consult') return <ConsultRow key={it.id} item={it} call={call} sessionId={sessionId} live={live} />
        return <AgentRow key={it.id} item={it} call={call} sessionId={sessionId} live={live} nested={nested} />
      })}
    </div>
  )
}, same)

/** The transcript array is new on every streamed token: a group draws again only when one of its own calls changed. */
function same(a: GroupProps, b: GroupProps): boolean {
  if (a.live !== b.live || a.first !== b.first || a.sessionId !== b.sessionId || a.run.id !== b.run.id || a.run.from !== b.run.from || a.run.to !== b.run.to) return false
  for (let k = b.run.from; k <= b.run.to; k++) if (a.items[k] !== b.items[k]) return false
  return true
}

/** Above a request of a subagent: which one asks. */
export function AskingAgent({ sessionId, req }: { sessionId: string; req: PermissionRequest }) {
  const label = useStore((s) => {
    const it = req.agent ? s.transcripts[sessionId]?.find((x) => x.kind === 'tool' && x.agent?.key === req.agent) : undefined
    return it && agentCall(it)?.label
  })
  return label ? <div className="agc-asking">{tr("Cererea vine de la agentul „{name}”", { name: label })}</div> : null
}

/**
 * Agents that work while their card is out of sight (the conversation has gone on below, or it is not in the page yet): one line above
 * the composer, a click goes to them. With the card in sight there is no line: nothing is said twice.
 */
export function AgentStrip({ items, sessionId, scroller, reveal }: { sessionId: string; items: readonly ChatItem[]; scroller: RefObject<HTMLElement | null>; reveal: (index: number) => void }) {
  const who = useWho(sessionId)
  const busy = useMemo(() => items.filter((x) => x.kind === 'tool' && x.agent?.state === 'running').map((x) => x.id), [items])
  const key = busy.join()
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set(busy))
  useEffect(() => {
    const root = scroller.current
    if (!key || !root) return
    const watch = new IntersectionObserver(
      (rows) => setSeen((was) => {
        const next = new Set(was)
        for (const r of rows) {
          const id = (r.target as HTMLElement).dataset.item!
          if (r.isIntersecting) next.add(id)
          else next.delete(id)
        }
        return next
      }),
      { root }
    )
    const ids = key.split(',')
    const rows = ids.map((id) => root.querySelector(`.agc-row[data-item="${CSS.escape(id)}"]`))
    rows.forEach((el) => el && watch.observe(el))
    // one in the part of the conversation that is not in the page
    setSeen((was) => new Set([...was].filter((id) => { const i = ids.indexOf(id); return i < 0 || rows[i] })))
    return () => watch.disconnect()
  }, [key, scroller])
  const away = busy.filter((id) => !seen.has(id))
  if (!away.length) return null
  const go = (): void => {
    const find = (): Element | null | undefined => scroller.current?.querySelector(`.agc-row[data-item="${CSS.escape(away[0])}"]`)
    if (!find()) reveal(lastIndexWhere(items as ChatItem[], (x) => x.id === away[0]))
    // the older part comes into the page first
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = find()
      if (!el) return
      hold(el)
      el.scrollIntoView({ block: 'center' })
    }))
  }
  const first = items.find((x): x is Tool => x.id === away[0] && x.kind === 'tool')
  const label = first && agentCall(first)?.label
  return (
    <button type="button" className="agc-strip" onClick={go} title={tr("Du-te la agenții care lucrează")}>
      <EngineMark engine={who.engine} profile={who.profile} model={first?.agent?.model ?? who.model} state="running" size={13} />
      <span className="agc-strip-text">
        <b>{away.length > 1 ? trn("{n} agenți lucrează", away.length, undefined, { many: "{n} de agenți lucrează" }) : label || tr("Subagent")}</b>
        {first?.agent?.now && <span>{away.length > 1 && label ? `${label}: ${first.agent.now}` : first.agent.now}</span>}
      </span>
      <span className="agc-strip-time"><Elapsed since={first?.agent?.startedAt} /></span>
      <CornerLeftUp size={13} aria-hidden />
    </button>
  )
}
