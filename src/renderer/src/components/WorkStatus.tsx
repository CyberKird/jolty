import { dateLocale, tr } from '@shared/i18n'
import { workElapsed, workParts, workStatus } from '@shared/work-status'
import { awaitingText } from '@shared/lead-wake'
import { fmtTokens, useStore } from '../store'
import { useNow } from './Tasks'
import './composer-status.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

/**
 * The quiet line above the composer while the model works: "Lucrez · 30 s · ↓2,7k tokeni". It ticks on its own clock, so the chat
 * does not re-render each second. The tokens are the output the engine has reported so far (Claude: after each of its messages,
 * Codex: with its usage updates); an engine that reports none shows the time alone.
 */
export function WorkStatus({ sessionId }: { sessionId: string }) {
  const turn = useStore((s) => s.clocks[sessionId]?.turn)
  const out = useStore((s) => s.clocks[sessionId]?.out)
  const now = useNow(true)
  const text = workStatus(now - (turn || now), out, tokens)
  return (
    <div className="work-status" role="status" aria-label={tr("Lucrează de {clock}", { clock: workElapsed(now - (turn || now)) })}>
      <span className="work-clock-dot" aria-hidden="true" />
      <span className="work-status-text" aria-hidden="true">{text}</span>
    </div>
  )
}

/**
 * The same clock folded into the task strip when the chat has a list: "30 s · ↓2,7k tokeni" before the strip's chevron, so no
 * separate line sits between the strip and the composer. It ticks on its own; the strip and the chat do not re-render with it.
 * The tokens go first when the strip is narrow (task-strip CSS), the time stays.
 */
export function StripClock({ sessionId }: { sessionId: string }) {
  const turn = useStore((s) => s.clocks[sessionId]?.turn)
  const out = useStore((s) => s.clocks[sessionId]?.out)
  const now = useNow(true)
  const { time, tokens: down } = workParts(now - (turn || now), out, tokens)
  return (
    <span className="tasks-clock" role="status" aria-label={tr("Lucrează de {clock}", { clock: time })}>
      <span className="work-clock-dot" aria-hidden="true" />
      <span className="tasks-clock-time" aria-hidden="true">
        {time}
        {down && <span className="tasks-clock-tokens">{` · ${down}`}</span>}
      </span>
    </span>
  )
}

/** How many sessions this chat started are working now (a lead that ended its turn and waits for them). */
export function useAwaiting(sessionId: string): number {
  return useStore((s) => runningChildren(s.sessions, s.status).get(sessionId) ?? 0)
}

// The selector runs on every store update, and a streaming answer updates the store dozens of times a second. Walking all the
// conversations each time (thousands on a used install) cost a quarter of the main thread, so the counts are built once per change
// of the session list or the status map, which streaming text never touches.
let countsFor: { sessions: unknown; status: unknown } | null = null
let counts = new Map<string, number>()
function runningChildren(sessions: ReturnType<typeof useStore.getState>['sessions'], status: ReturnType<typeof useStore.getState>['status']): Map<string, number> {
  if (countsFor && countsFor.sessions === sessions && countsFor.status === status) return counts
  const next = new Map<string, number>()
  for (const x of sessions) if (x.parentId && status[x.id] === 'running') next.set(x.parentId, (next.get(x.parentId) ?? 0) + 1)
  countsFor = { sessions, status }
  counts = next
  return next
}

/** The same quiet line while the chat waits for its sessions: no model runs, Jolty wakes it when one ends. */
export function AwaitingStatus({ count }: { count: number }) {
  return (
    <div className="work-status awaiting" role="status">
      <span className="awaiting-mark" aria-hidden="true" />
      <span className="work-status-text">{awaitingText(count)}</span>
    </div>
  )
}
