import { dateLocale, tr } from '@shared/i18n'
import { workElapsed, workStatus } from '@shared/work-status'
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

/** How many sessions this chat started are working now (a lead that ended its turn and waits for them). */
export function useAwaiting(sessionId: string): number {
  return useStore((s) => s.sessions.reduce((n, x) => n + (x.parentId === sessionId && s.status[x.id] === 'running' ? 1 : 0), 0))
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
