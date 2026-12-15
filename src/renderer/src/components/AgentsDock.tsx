// The agents a chat started (Workflow runs and Agent tool subagents), in a bar of their own under the chat header. The bar is
// there only while the chat has agents; it opens a panel over the conversation with one row per agent, grouped by run and phase,
// running first. A row opens that agent's own conversation (AgentView), read-only. Everything comes from Claude Code's files,
// polled only while something runs (main/agents.ts reads them, only the parts that changed).
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentInfo, AgentRun, AgentsSnapshot, PhaseGroup } from '@shared/agents'
import { groupByPhase, modelBadge, runCounts, sameSnapshot, sortAgents, sortRuns } from '@shared/agents'
import { dateLocale, tr } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { api, useStore } from '../store'
import { Elapsed } from './Elapsed'
import { AgentView } from './AgentView'
import './agents.css'

const POLL_MS = 1500

/** The chat's agents, asked again every 1.5 s while the chat or one of its agents runs and the window is visible. */
function useAgents(session: SessionMeta, running: boolean): AgentsSnapshot | undefined {
  const [snap, setSnap] = useState<AgentsSnapshot>()
  const last = useRef<AgentsSnapshot | undefined>(undefined)
  const claude = session.engine === 'claude'
  useEffect(() => {
    if (!claude) return
    let stop = false
    let timer = 0
    const tick = async (): Promise<void> => {
      if (stop) return
      if (!document.hidden) {
        try {
          const next = await api.sessions.agents(session.id)
          if (stop) return
          // the same content keeps the same object: nothing below draws again
          if (!sameSnapshot(last.current, next)) {
            last.current = next
            setSnap(next)
          }
        } catch {
          // a chat being removed, or a phone without this channel: no agents to show
        }
      }
      const live = running || Boolean(last.current?.runs.some((r) => r.agents.some((a) => a.state === 'running')))
      if (!stop && live) timer = window.setTimeout(() => void tick(), POLL_MS)
    }
    void tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [claude, session.id, session.engineSessionId, running])
  return snap
}

export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`
}

const STATE_TEXT = (): Record<AgentInfo['state'], string> => ({ running: tr("rulează"), done: tr("gata"), failed: tr("eșuat"), stopped: tr("oprit") })

export function AgentMark({ state }: { state: AgentInfo['state'] }) {
  if (state === 'done') return <Check size={12} strokeWidth={2.5} className="agent-mark done" aria-hidden="true" />
  if (state === 'failed') return <X size={12} strokeWidth={2.5} className="agent-mark failed" aria-hidden="true" />
  return <span className={`agent-mark ${state}`} aria-hidden="true" />
}

const AgentRow = memo(function AgentRow({ a, onOpen }: { a: AgentInfo; onOpen: (a: AgentInfo) => void }) {
  const badge = modelBadge(a.model)
  return (
    <button type="button" className="agent-row" data-state={a.state} data-agent={a.id} onClick={() => onOpen(a)} title={tr("Deschide conversația agentului: {name}", { name: a.label })}>
      <AgentMark state={a.state} />
      <span className="agent-main">
        <span className="agent-label">{a.label}</span>
        {a.now && <span className={`agent-now k-${a.nowKind || 'none'}`}>{a.now}</span>}
      </span>
      {badge && <span className="agent-model">{badge}</span>}
      <span className="agent-time" aria-label={STATE_TEXT()[a.state]}>
        {a.state === 'running' ? <Elapsed since={a.startedAt} /> : a.startedAt && a.endedAt ? durationText(a.endedAt - a.startedAt) : STATE_TEXT()[a.state]}
      </span>
    </button>
  )
})

function Count({ done, total, running, failed }: { done: number; total: number; running: number; failed: number }) {
  return (
    <span className="agents-count">
      {running > 0 && <span className="agents-count-run">{tr("{n} rulează", { n: running })}</span>}
      {failed > 0 && <span className="agents-count-fail">{failed === 1 ? tr("{n} eșuat", { n: failed }) : tr("{n} eșuate", { n: failed })}</span>}
      <span className="agents-count-done">{`${done}/${total}`}</span>
    </span>
  )
}

function Phase({ g, open, onToggle, onOpen }: { g: PhaseGroup; open: boolean; onToggle: () => void; onOpen: (a: AgentInfo) => void }) {
  const named = Boolean(g.name)
  return (
    <div className={`agents-phase ${open ? 'is-open' : ''}`}>
      {named && (
        <button type="button" className="agents-phase-head" aria-expanded={open} onClick={onToggle} title={open ? tr("Restrânge faza") : tr("Extinde faza")}>
          <ChevronRight size={13} className="agents-chev" aria-hidden="true" />
          <span className="agents-phase-name">{g.name}</span>
          {g.running > 0 && <span className="agent-mark running is-small" aria-hidden="true" />}
          <Count done={g.done} total={g.total} running={0} failed={g.failed} />
        </button>
      )}
      {(open || !named) && (
        <div className="agents-rows">
          {g.agents.map((a) => (
            <AgentRow key={a.id} a={a} onOpen={onOpen} />
          ))}
        </div>
      )}
    </div>
  )
}

const timeOf = (ms?: number): string => (ms ? new Date(ms).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) : '')

function Run({ run, open, phaseOpen, onToggle, onTogglePhase, onOpen }: { run: AgentRun; open: boolean; phaseOpen: (g: PhaseGroup) => boolean; onToggle: () => void; onTogglePhase: (g: PhaseGroup) => void; onOpen: (a: AgentInfo) => void }) {
  const counts = runCounts(run)
  const groups = useMemo<PhaseGroup[]>(
    () => (run.kind === 'workflow' ? groupByPhase(run) : [{ name: '', agents: sortAgents(run.agents), ...counts }]),
    [run] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const title = run.kind === 'workflow' ? tr("Flux de lucru") : tr("Subagenți")
  return (
    <section className={`agents-run ${open ? 'is-open' : ''}`} data-run={run.id}>
      <button type="button" className="agents-run-head" aria-expanded={open} onClick={onToggle} title={open ? tr("Restrânge grupul") : tr("Extinde grupul")}>
        <ChevronRight size={14} className="agents-chev" aria-hidden="true" />
        <span className="agents-run-title">{title}</span>
        {run.kind === 'workflow' && <span className="agents-run-id">{timeOf(run.startedAt) || run.id}</span>}
        <Count {...counts} />
      </button>
      {open && (
        <div className="agents-run-body">
          {groups.map((g) => (
            <Phase key={g.name || '-'} g={g} open={phaseOpen(g)} onToggle={() => onTogglePhase(g)} onOpen={onOpen} />
          ))}
        </div>
      )}
    </section>
  )
}

/** The room from under the bar to the bottom of the chat column, for the panel and the agent's conversation. */
function useRoom(bar: React.RefObject<HTMLDivElement | null>, on: boolean): number {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = bar.current
    const main = el?.closest('.main') as HTMLElement | null
    if (!on || !el || !main) return
    // a theme that floats the bar keeps a gap round the sheet (--agents-gap, Glass and Frost)
    const measure = (): void => {
      const gap = parseFloat(getComputedStyle(el).getPropertyValue('--agents-gap')) || 0
      setRoom(Math.max(160, Math.round(main.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom - gap)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(main)
    return () => ro.disconnect()
  }, [bar, on])
  return room
}

/** Memoised: the chat draws again on every streamed token, the bar only when its own data or the chat's meta changes. */
export const AgentsDock = memo(function AgentsDock({ session }: { session: SessionMeta }) {
  const running = useStore((s) => s.status[session.id]) === 'running'
  const snap = useAgents(session, running)
  const [open, setOpen] = useState(false)
  const [viewing, setViewing] = useState<AgentInfo>()
  // what the reader opened or closed by hand; everything else follows the defaults (running and failed open)
  const [runOpen, setRunOpen] = useState<Record<string, boolean>>({})
  const [phaseOpenBy, setPhaseOpenBy] = useState<Record<string, boolean>>({})
  const bar = useRef<HTMLDivElement>(null)
  const room = useRoom(bar, open)
  const runs = useMemo(() => sortRuns(snap?.runs ?? []), [snap])
  const total = useMemo(() => {
    const all = runs.flatMap((r) => r.agents)
    return { total: all.length, done: all.filter((a) => a.state === 'done').length, running: all.filter((a) => a.state === 'running').length, failed: all.filter((a) => a.state === 'failed').length }
  }, [runs])
  // the agent being read, with its newest state
  const current = viewing && runs.flatMap((r) => r.agents).find((a) => a.id === viewing.id && a.runId === viewing.runId)
  const close = useCallback(() => {
    setViewing(undefined)
    setOpen(false)
  }, [])
  useEffect(() => {
    if (!open) return
    // Esc steps back (agent, then list). Focus inside the bar takes it first; focus in the message box keeps Esc for the box (stop)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const a = document.activeElement
      if (a && a !== document.body && !bar.current?.contains(a)) return
      e.preventDefault()
      e.stopPropagation()
      if (viewing) setViewing(undefined)
      else setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, viewing])
  const onOpen = useCallback((a: AgentInfo) => setViewing(a), [])
  if (!total.total) return null
  const live = total.running > 0
  const isRunOpen = (r: AgentRun): boolean => runOpen[r.id] ?? (runs.length === 1 || r.agents.some((a) => a.state === 'running' || a.state === 'failed'))
  const isPhaseOpen = (r: AgentRun) => (g: PhaseGroup): boolean => phaseOpenBy[`${r.id}/${g.name}`] ?? (g.running > 0 || g.failed > 0 || groupByPhase(r).length === 1)
  return (
    <div className={`agents-dock ${open ? 'is-open' : ''} ${live ? 'is-live' : ''} ${running ? 'chat-busy' : ''}`} ref={bar}>
      <button type="button" className="agents-dock-head" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} title={open ? tr("Ascunde agenții (Esc)") : tr("Arată agenții acestei conversații")}>
        <span className={`agent-mark ${live ? 'running' : 'idle'}`} aria-hidden="true" />
        <span className="agents-dock-title">{tr("Agenți")}</span>
        <Count {...total} />
        <span className="agents-dock-now">{live ? runs.flatMap((r) => r.agents).find((a) => a.state === 'running')?.label : ''}</span>
        <ChevronDown size={15} className="agents-dock-chev" aria-hidden="true" />
      </button>
      {open && (
        <div className={`agents-sheet ${viewing ? 'is-viewing' : ''}`} style={viewing ? { height: room } : { maxHeight: Math.min(room - 8, 620) }}>
          {viewing ? (
            <AgentView key={`${viewing.runId}/${viewing.id}`} sessionId={session.id} agent={current ?? viewing} onBack={() => setViewing(undefined)} />
          ) : (
            <div className="agents-panel" role="list">
              {runs.map((r) => (
                <Run
                  key={r.id}
                  run={r}
                  open={isRunOpen(r)}
                  phaseOpen={isPhaseOpen(r)}
                  onToggle={() => setRunOpen((s) => ({ ...s, [r.id]: !isRunOpen(r) }))}
                  onTogglePhase={(g) => setPhaseOpenBy((s) => ({ ...s, [`${r.id}/${g.name}`]: !isPhaseOpen(r)(g) }))}
                  onOpen={onOpen}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
})
