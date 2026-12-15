// Mentions: "this next message is about that earlier one". From the right-click menu, the @ button under a message, or "@" in
// the composer. A mention waits as a chip above the composer (several allowed), goes out as a plain line in front of the
// message (shared/msg-ref.ts) and shows again as a chip on the sent bubble; a click there brings the message it points at.
import { AtSign, X } from 'lucide-react'
import { refFor, type MsgRef, type SentRef } from '@shared/msg-ref'
import { clock } from '@shared/msg-ref'
import { tr } from '@shared/i18n'
import { useStore } from '../store'
import './msg-refs.css'

const EMPTY: MsgRef[] = []

const focusComposer = (): void => {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.chat-main .composer textarea, .composer textarea')?.focus())
}

/** Mentions transcript item `id` of the open chat in the next message. */
export function mentionActive(id: string): void {
  const { activeId, transcripts, addMention } = useStore.getState()
  if (!activeId) return
  const ref = refFor(transcripts[activeId] || EMPTY, id)
  if (!ref) return
  addMention(activeId, ref)
  focusComposer()
}

const whoLabel = (who: MsgRef['who']): string => (who === 'user' ? tr("Tu") : tr("Răspuns"))

/** The mentions waiting above the composer. */
export function MentionBar({ sessionId }: { sessionId?: string }) {
  const refs = useStore((s) => (sessionId ? s.mentions[sessionId] : undefined)) || EMPTY
  const drop = useStore((s) => s.dropMention)
  if (!sessionId || !refs.length) return null
  return (
    <div className="ref-bar" role="list" aria-label={tr("Mesaje menționate")}>
      {refs.map((r) => (
        <span className="ref-chip" role="listitem" key={r.id} data-who={r.who} title={`${whoLabel(r.who)}${r.at ? ` · ${clock(r.at)}` : ''}: ${r.excerpt}`}>
          <AtSign size={12} aria-hidden />
          <span className="ref-who">{whoLabel(r.who)}{r.at ? ` · ${clock(r.at)}` : ''}</span>
          <span className="ref-text">{r.excerpt}</span>
          <button type="button" onClick={() => drop(sessionId, r.id)} aria-label={tr("Scoate mențiunea")} title={tr("Scoate mențiunea")}>
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
    </div>
  )
}

/** Scrolls to the message a sent chip points at (the newest one before it whose text holds the excerpt) and flashes it. */
function bring(ref: SentRef, from: HTMLElement): void {
  const want = ref.excerpt.replace(/…$/, '').slice(0, 60)
  if (!want) return
  const scope = from.closest('.messages, .side-list') || document
  const rows = [...scope.querySelectorAll<HTMLElement>(ref.who === 'user' ? '.msg-row.umsg' : '.msg-assistant')]
  const norm = (s: string): string => s.replace(/[«»“”]/g, '"').replace(/\s+/g, ' ')
  const hit = rows.reverse().find((row) => {
    if (row.contains(from)) return false
    const text = row.querySelector<HTMLElement>(ref.who === 'user' ? '.message-text' : '.md')?.innerText || ''
    return norm(text).includes(want)
  })
  if (!hit) return
  hit.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth' })
  hit.classList.remove('ref-flash')
  void hit.offsetWidth
  hit.classList.add('ref-flash')
  window.setTimeout(() => hit.classList.remove('ref-flash'), 1400)
}

/** The mentions a sent message carries, as chips on its bubble. */
export function RefChips({ refs }: { refs: SentRef[] }) {
  if (!refs.length) return null
  return (
    <div className="ref-sent">
      {refs.map((r, i) => (
        <button
          type="button"
          key={i}
          className="ref-chip sent"
          data-who={r.who}
          title={`${tr("Arată mesajul menționat")}: ${r.excerpt}`}
          onClick={(e) => bring(r, e.currentTarget)}
        >
          <AtSign size={12} aria-hidden />
          <span className="ref-who">{whoLabel(r.who)}{r.time ? ` · ${r.time}` : ''}</span>
          <span className="ref-text">{r.excerpt}</span>
        </button>
      ))}
    </div>
  )
}
