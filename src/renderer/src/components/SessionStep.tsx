import { MessageSquare } from 'lucide-react'
import { useMemo } from 'react'
import { useShallow } from 'zustand/shallow'
import { tr } from '@shared/i18n'
import { sessionStep, type SessionStep, type SessionTool } from '@shared/session-steps'
import type { ChatItem } from '@shared/types'
import { useStore } from '../store'
import './info-chips.css'

type Tool = Extract<ChatItem, { kind: 'tool' }>

const VERB: Record<SessionTool, string> = {
  start_session: tr("Pornește sesiunea"),
  send_to_session: tr("Mesaj către"),
  close_session: tr("Încheie sesiunea"),
  wait_for_sessions: tr("Așteaptă"),
  read_conversation: tr("Citește conversația")
}

/** What the chat calls a conversation now: a rename shows here too. The model's ids say nothing to a person. */
const nameOf = (step: SessionStep, title: string): string => title || step.title || tr("o conversație ștearsă")

/** A call of Jolty's session tools in words: "Message to", the name of the chat, and what was sent. Undefined for any other tool. */
export function useSessionStep(item: Tool | undefined): { verb: string; names: string; target: string; prompt?: string } | undefined {
  const step = useMemo(() => item && sessionStep(item), [item])
  const titles = useStore(useShallow((s) => (step ? step.ids.map((id) => s.sessions.find((x) => x.id === id)?.title || '') : [])))
  if (!step) return undefined
  const names = step.ids.length ? step.ids.map((_, i) => nameOf(step, titles[i])).join(', ') : step.title || (step.tool === 'wait_for_sessions' ? tr("toate sesiunile pornite") : tr("o conversație ștearsă"))
  const line = step.prompt?.replace(/\s+/g, ' ').slice(0, 300)
  return { verb: VERB[step.tool], names, target: line ? `${names} · ${line}` : names, prompt: step.prompt }
}

/** Under a folded card of several steps: the conversations it wrote to, by name; a click opens one, the hover shows what was sent. */
export function SessionChips({ items }: { items: Tool[] }) {
  const sent = useMemo(() => {
    const by = new Map<string, { step: SessionStep; prompts: string[] }>()
    for (const it of items) {
      const step = sessionStep(it)
      if (!step?.prompt || it.status === 'error') continue
      const key = step.ids[0] || step.title || it.id
      const have = by.get(key)
      if (have) have.prompts.push(step.prompt)
      else by.set(key, { step, prompts: [step.prompt] })
    }
    return [...by.entries()]
  }, [items])
  const titles = useStore(useShallow((s) => sent.map(([, { step }]) => s.sessions.find((x) => x.id === step.ids[0])?.title || '')))
  if (!sent.length) return null
  return (
    <div className="file-chips">
      {sent.map(([key, { step, prompts }], i) => (
        <button
          key={key}
          type="button"
          className="file-chip"
          disabled={!titles[i]}
          title={prompts.map((p) => (p.length > 600 ? `${p.slice(0, 600)}...` : p)).join('\n\n')}
          onClick={() => void useStore.getState().openSession(step.ids[0])}
        >
          <MessageSquare size={12} aria-hidden />
          <span className="file-chip-name">{nameOf(step, titles[i])}</span>
        </button>
      ))}
    </div>
  )
}
