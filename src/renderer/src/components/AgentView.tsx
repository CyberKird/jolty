// One agent's own conversation, read-only, drawn with the chat's own rows (MessageItem, StepsGroup). The newest part comes first;
// "earlier" brings older items a window at a time. While the agent runs, only what changed since the last look crosses over.
import { ArrowLeft } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentInfo } from '@shared/agents'
import { modelBadge } from '@shared/agents'
import { tr } from '@shared/i18n'
import { isPlanTool } from '@shared/plan-marks'
import { stepRuns } from '@shared/steps'
import type { ChatItem } from '@shared/types'
import { api } from '../store'
import { AgentMark, durationText } from './AgentsDock'
import { Elapsed } from './Elapsed'
import { MessageItem } from './Messages'
import { PicScope } from './PathPics'
import { StepsGroup } from './Steps'
import { useStickToBottom } from './useStickToBottom'

const PAGE = 60
const LIVE_MS = 1000

interface Window {
  from: number
  items: ChatItem[]
  total: number
  rev: number
  epoch: number
}

export function AgentView({ sessionId, agent, onBack }: { sessionId: string; agent: AgentInfo; onBack: () => void }) {
  const [win, setWin] = useState<Window>()
  const [missing, setMissing] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const held = useRef<Window | undefined>(undefined)
  const live = agent.state === 'running'
  const liveRef = useRef(live)
  liveRef.current = live
  const items = win?.items ?? EMPTY
  const { ref: scroller } = useStickToBottom(items)

  // the first window, then what changed, for as long as the agent runs (and once more after, for its last lines)
  useEffect(() => {
    let stop = false
    let timer = 0
    let quietTicks = 0
    const tick = async (): Promise<void> => {
      if (stop) return
      let pending = false
      if (!document.hidden) {
        try {
          const h = held.current
          const chunk = await api.sessions.agentView(h ? { sessionId, runId: agent.runId, agentId: agent.id, from: h.from, since: h.rev, epoch: h.epoch } : { sessionId, runId: agent.runId, agentId: agent.id, tail: PAGE })
          if (stop) return
          if (chunk.missing) {
            setMissing(true)
            return
          }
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
  }, [sessionId, agent.runId, agent.id, live])

  const older = async (): Promise<void> => {
    const h = held.current
    if (!h || h.from === 0 || loadingOlder) return
    setLoadingOlder(true)
    try {
      const from = Math.max(0, h.from - PAGE)
      const chunk = await api.sessions.agentView({ sessionId, runId: agent.runId, agentId: agent.id, from, to: h.from, epoch: h.epoch })
      const cur = held.current
      if (!cur || chunk.epoch !== cur.epoch) return
      const before = chunk.items.filter((c) => c.i < cur.from).map((c) => c.item)
      const w = { ...cur, from: cur.from - before.length, items: [...before, ...cur.items] }
      held.current = w
      setWin(w)
    } finally {
      setLoadingOlder(false)
    }
  }

  const { runOf } = useMemo(() => stepRuns(items), [items])
  const badge = modelBadge(agent.model)
  const stateText = { running: tr("rulează"), done: tr("gata"), failed: tr("eșuat"), stopped: tr("oprit") }[agent.state]
  return (
    <div className="agent-view" data-state={agent.state}>
      <div className="agent-view-head">
        <button type="button" className="btn ghost small icon agent-view-back" autoFocus onClick={onBack} title={tr("Înapoi la agenți (Esc)")} aria-label={tr("Înapoi la agenți (Esc)")}>
          <ArrowLeft size={15} />
        </button>
        <AgentMark state={agent.state} />
        <span className="agent-view-title" title={agent.label}>
          {agent.label}
        </span>
        {agent.phase && <span className="agent-view-chip">{agent.phase}</span>}
        {badge && <span className="agent-model">{badge}</span>}
        <span className="agent-view-state">
          {stateText}
          {' · '}
          {live ? <Elapsed since={agent.startedAt} /> : agent.startedAt && agent.endedAt ? durationText(agent.endedAt - agent.startedAt) : ''}
        </span>
        <span className="agent-view-ro">{tr("doar citire")}</span>
      </div>
      <div className="messages agent-messages" ref={scroller}>
        <div className="messages-inner">
          {missing ? (
            <div className="msg-notice warn">{tr("Fișierul acestui agent nu mai e pe disc.")}</div>
          ) : !win ? (
            <div className="agent-view-wait">{tr("Se încarcă…")}</div>
          ) : (
            <>
              {win.from > 0 && (
                <button type="button" className="agent-older" onClick={() => void older()} disabled={loadingOlder} title={tr("Încarcă mesajele mai vechi ale agentului")}>
                  {tr("Mai vechi ({n})", { n: win.from })}
                </button>
              )}
              <PicScope.Provider value={sessionId}>
                {items.map((it, i) => (
                  <Fragment key={it.id}>
                    {runOf[i] ? (
                      i === runOf[i]!.from && <StepsGroup items={items} run={runOf[i]!} first={0} live={live && runOf[i]!.last} />
                    ) : isPlanTool(it) ? null : (
                      <MessageItem item={it} live={false} streaming={false} />
                    )}
                  </Fragment>
                ))}
              </PicScope.Provider>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const EMPTY: ChatItem[] = []
