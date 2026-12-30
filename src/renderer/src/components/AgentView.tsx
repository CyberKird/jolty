// What one agent did, inside its card: its prompt, its steps and its answer, drawn with the chat's own rows, read-only. The newest part
// comes first; "earlier" brings older items a window at a time. While the agent runs, only what changed since the last look crosses over.
// Claude Code's agents are read from its files; Codex and OpenCode give an agent's conversation themselves; where nothing is left (or the
// engine reports nothing), the prompt and the answer the chat itself keeps.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import { isPlanTool } from '@shared/plan-marks'
import { stepRuns } from '@shared/steps'
import type { ChatItem } from '@shared/types'
import { api } from '../store'
import { AgentGroup } from './AgentCards'
import { MessageItem } from './Messages'
import { PicScope } from './PathPics'
import { StepsGroup } from './Steps'
import { useStickToBottom } from './useStickToBottom'

const PAGE = 60
const LIVE_MS = 1000
/** a whole conversation comes over each time, so it is asked less often */
const WHOLE_MS = 3000

interface Window {
  from: number
  items: ChatItem[]
  total: number
  rev: number
  epoch: number
}

/** The agent's conversation; `missing` when its file is gone. */
function useAgentFile(sessionId: string, agentId: string | undefined, runId: string | undefined, live: boolean): { win?: Window; missing: boolean; older(): void; loading: boolean } {
  const [win, setWin] = useState<Window>()
  const [missing, setMissing] = useState(false)
  const [loading, setLoading] = useState(false)
  const held = useRef<Window | undefined>(undefined)
  const liveRef = useRef(live)
  liveRef.current = live
  // the first window, then what changed, for as long as the agent runs (and once more after, for its last lines)
  useEffect(() => {
    if (!agentId) return
    let stop = false
    let timer = 0
    let quietTicks = 0
    const tick = async (): Promise<void> => {
      if (stop) return
      let pending = false
      if (!document.hidden) {
        try {
          const h = held.current
          const chunk = await api.sessions.agentView(h ? { sessionId, runId, agentId, from: h.from, since: h.rev, epoch: h.epoch } : { sessionId, runId, agentId, tail: PAGE })
          if (stop) return
          if (chunk.missing) {
            // one just started has no file yet
            if (!liveRef.current) return setMissing(true)
          } else {
            pending = chunk.pending
            // merged into what is held now (earlier items may have come in while this answer was on its way)
            const cur = held.current
            const base = cur && cur.epoch === chunk.epoch ? cur : undefined
            if (!base || chunk.items.length || chunk.total !== base.total) {
              const from = base ? base.from : chunk.from
              const next = base ? base.items.slice() : []
              for (const { i, item } of chunk.items) if (i >= from) next[i - from] = item
              const w = { from, items: next.filter(Boolean), total: chunk.total, rev: chunk.rev, epoch: chunk.epoch }
              held.current = w
              setWin(w)
            } else held.current = { ...base, rev: chunk.rev }
          }
        } catch {
          // the next look tries again
        }
      }
      quietTicks = liveRef.current ? 0 : quietTicks + 1
      // a big file comes over in parts: ask for the rest at once
      if (!stop && (pending || quietTicks < 2)) timer = window.setTimeout(() => void tick(), pending ? 30 : LIVE_MS)
    }
    void tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [sessionId, runId, agentId, live])
  const older = async (): Promise<void> => {
    const h = held.current
    if (!agentId || !h || h.from === 0 || loading) return
    setLoading(true)
    try {
      const from = Math.max(0, h.from - PAGE)
      const chunk = await api.sessions.agentView({ sessionId, runId, agentId, from, to: h.from, epoch: h.epoch })
      const cur = held.current
      if (!cur || chunk.epoch !== cur.epoch) return
      const before = chunk.items.filter((c) => c.i < cur.from).map((c) => c.item)
      const w = { ...cur, from: cur.from - before.length, items: [...before, ...cur.items] }
      held.current = w
      setWin(w)
    } catch {
      // the button is still there
    } finally {
      setLoading(false)
    }
  }
  return { win, missing, older: () => void older(), loading }
}

/** The conversation of an agent whose engine gives it whole; undefined while it is asked for, empty when there is none. */
function useAgentThread(sessionId: string, key: string | undefined, live: boolean): ChatItem[] | undefined {
  const [items, setItems] = useState<ChatItem[]>()
  useEffect(() => {
    if (!key) return
    let stop = false
    let timer = 0
    const tick = async (): Promise<void> => {
      const next = document.hidden ? undefined : await api.sessions.agentItems(sessionId, key).catch((): ChatItem[] => [])
      if (stop) return
      if (next) setItems((was) => (next.length || !was ? next : was))
      if (live) timer = window.setTimeout(() => void tick(), WHOLE_MS)
    }
    void tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [sessionId, key, live])
  return items
}

export interface AgentSource {
  sessionId: string
  /** the engine's id of the agent */
  id?: string
  runId?: string
  /** Claude Code writes a file per agent; the others are asked */
  files: boolean
}

export function AgentView({ from, live, prompt, answer, failed, waitText }: { from: AgentSource; live: boolean; prompt?: string; answer?: string; failed?: boolean; /** what stands there while it works, when it has no steps to show */ waitText?: string }) {
  const file = useAgentFile(from.sessionId, from.files ? from.id : undefined, from.runId, live)
  const thread = useAgentThread(from.sessionId, from.files ? undefined : from.id, live)
  const kept = useMemo<ChatItem[]>(
    () => [
      ...(prompt ? [{ kind: 'user' as const, id: 'prompt', text: prompt }] : []),
      ...(answer ? [failed ? { kind: 'notice' as const, id: 'answer', text: answer, level: 'error' as const } : { kind: 'assistant' as const, id: 'answer', text: answer }] : [])
    ],
    [prompt, answer, failed]
  )
  const asked = from.files ? file.win?.items : thread
  const waiting = Boolean(from.id) && !asked && !(from.files && file.missing)
  const items = asked?.length ? asked : kept
  const { ref: scroller } = useStickToBottom(items)
  const { runOf } = useMemo(() => stepRuns(items), [items])
  const older = from.files && asked?.length ? (file.win?.from ?? 0) : 0
  return (
    <div className="agent-view" ref={scroller} tabIndex={0} role="region" aria-label={tr("Activitatea agentului")}>
      <div className="agent-view-in">
        {older > 0 && (
          <button type="button" className="agent-older" onClick={file.older} disabled={file.loading} title={tr("Încarcă mesajele mai vechi ale agentului")}>
            {tr("Mai vechi ({n})", { n: older })}
          </button>
        )}
        <PicScope.Provider value={from.sessionId}>
          {items.map((it, i) => {
            const run = runOf[i]
            return (
              <Fragment key={it.id}>
                {run ? (
                  i === run.from && (run.agents ? <AgentGroup items={items} run={run} first={0} sessionId={from.sessionId} live={live} nested /> : <StepsGroup items={items} run={run} first={0} live={live && run.last} />)
                ) : isPlanTool(it) ? null : (
                  <MessageItem item={it} live={false} streaming={false} />
                )}
              </Fragment>
            )
          })}
        </PicScope.Provider>
        {!asked?.length && (waiting || live) && <div className="agent-view-wait">{live ? (waitText ?? tr("Pașii lui apar aici imediat ce îi face.")) : tr("Se încarcă…")}</div>}
        {!asked?.length && !waiting && !live && !answer && <div className="agent-view-wait">{tr("Nu a rămas nimic din ce a făcut agentul.")}</div>}
      </div>
    </div>
  )
}
