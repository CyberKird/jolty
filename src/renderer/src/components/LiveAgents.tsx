// What works inside a chat's turn right now (subagents, questions to other models), as rows under the chat in the Live list. A click
// opens the chat at its card. A row goes when its work is done: the card stays in the conversation.
import { liveAgents, type LiveAgent } from '@shared/agent-cards'
import { modelBadge } from '@shared/agents'
import { tr } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { useStore } from '../store'
import { showAgent } from './AgentCards'
import { Elapsed } from './Elapsed'
import { EngineMark } from './EngineMark'

export function LiveAgents({ session, depth }: { session: SessionMeta; depth: number }) {
  // one text: the rows draw again when what they say changes, not on every streamed token
  const text = useStore((s) => JSON.stringify(liveAgents(s.transcripts[session.id])))
  const profiles = useStore((s) => s.profiles)
  const openSession = useStore((s) => s.openSession)
  const agents = JSON.parse(text) as LiveAgent[]
  return (
    <>
      {agents.map((a) => {
        const own = a.profile ? profiles.find((p) => p.id === a.profile || p.name.toLowerCase() === a.profile!.toLowerCase()) : undefined
        const profile = own ?? profiles.find((p) => p.id === session.profileId)
        const model = a.model ?? (a.kind === 'consult' ? undefined : session.model)
        const kind = a.kind === 'consult' ? tr("Consultare") : a.kind === 'workflow' ? tr("Flux de lucru") : tr("Subagent")
        const facts = [kind, modelBadge(model), a.effort, own?.name].filter(Boolean).join(' · ')
        const label = a.label || kind
        const open = (): void => void openSession(session.id).then(() => showAgent(a.id))
        return (
          <div
            key={a.id}
            className="live-item running live-agent"
            style={{ paddingInlineStart: 26 + depth * 16 }}
            role="button"
            tabIndex={0}
            title={`${label}\n${facts}${a.now ? `\n${a.now}` : ''}`}
            onClick={open}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              open()
            }}
          >
            <EngineMark engine={own?.engine ?? session.engine} profile={profile} model={model} state="running" />
            <span className="live-text">
              <span className="live-title">
                <span className="ellipsis">{label}</span>
              </span>
              <span className="live-sub ellipsis">{facts}</span>
            </span>
            <span className="live-time">
              <Elapsed since={a.startedAt} />
            </span>
          </div>
        )
      })}
    </>
  )
}
