// Asks before a message to a big chat whose cache has expired (shared/resume-cost.ts has the rules, CostlyChat.tsx the card).
import { useEffect, useRef, useState } from 'react'
import { cacheEnds, resumeAsk, resumeCost, type ResumeCost } from '@shared/resume-cost'
import { withQuote } from '@shared/quote'
import { withRefs } from '@shared/msg-ref'
import { getLang } from '@shared/i18n'
import type { Attachment, SessionMeta } from '@shared/types'
import { api, errMsg, useStore } from '../store'
import { clearDraft, draftTextKey, setDraftAtts } from '../drafts'
import { sendChat } from '../outbox'
import { useAwaiting } from './WorkStatus'
import { useEffortChoices } from './effort-choice'

/** two sends closer than this are one press (a double tap, a bouncing key), not an answer */
const SAME_PRESS_MS = 500

/** What going on in this chat would cost now, for the quiet mark in the header. It appears by itself when the cache ends. */
export function useResumeCost(session: SessionMeta | undefined): ResumeCost | undefined {
  const settings = useEffortChoices()
  const [, again] = useState(0)
  const ends = cacheEnds(session?.ctx)
  useEffect(() => {
    const left = (ends ?? 0) - Date.now()
    if (left <= 0) return
    const t = setTimeout(() => again((n) => n + 1), Math.min(left + 100, 2 ** 31 - 1))
    return () => clearTimeout(t)
  }, [ends])
  return resumeCost(session, settings)
}

export interface CostlyChat {
  /** set while the card is on screen */
  cost?: ResumeCost
  /** a message waits for the answer; it changes with every try to send */
  held: number
  busy: boolean
  /** true: the message stays in the box, the card asks; a second send goes on here */
  hold(parallel: boolean): boolean
  goOn(): void
  mute(): void
  fresh(): Promise<void>
}

/** `ready`: something is written or attached. `asksLevel`: a new chat would first ask for the thinking level, so nothing is sent for the user. */
export function useCostlyChat(p: { sessionId?: string; running: boolean; text: string; atts: Attachment[]; asksLevel: boolean; submit: (parallel: boolean) => void }): CostlyChat {
  const settings = useEffortChoices()
  const session = useStore((s) => (p.sessionId ? s.sessions.find((x) => x.id === p.sessionId) : undefined))
  const compacting = useStore((s) => Boolean(p.sessionId && s.compactions[p.sessionId]?.active))
  const awaiting = useAwaiting(p.sessionId ?? '')
  const [held, setHeld] = useState<{ n: number; at: number; parallel: boolean }>()
  const [busy, setBusy] = useState(false)
  // the pause this window has an answer for, by the time of the call before it: known here before the main process has saved it
  const passed = useRef<number>(0)
  useEffect(() => {
    if (p.running) setHeld(undefined)
  }, [p.running])

  const now = (): ResumeCost | undefined =>
    // a chat that waits for the sessions it started gets their results here: it is not the moment to leave it
    p.running || compacting || awaiting > 0 || !session?.ctx || passed.current === session.ctx.at ? undefined : resumeAsk(session, settings)
  const cost = p.text.trim() || p.atts.length ? now() : undefined

  const answer = (choice: 'continue' | 'mute'): void => {
    if (!session?.ctx) return
    passed.current = session.ctx.at
    setHeld(undefined)
    void api.sessions.resumeChoice(session.id, choice).catch(() => undefined)
  }

  return {
    cost,
    held: held?.n ?? 0,
    busy,
    hold: (parallel) => {
      if (busy) return true
      if (!now()) return false
      const t = Date.now()
      if (held && t - held.at > SAME_PRESS_MS) {
        answer('continue')
        return false
      }
      setHeld({ n: (held?.n ?? 0) + 1, at: held?.at ?? t, parallel })
      return true
    },
    goOn: () => {
      const waiting = held
      answer('continue')
      if (waiting) p.submit(waiting.parallel)
    },
    mute: () => answer('mute'),
    fresh: async () => {
      if (!session || busy) return
      setBusy(true)
      const st = useStore.getState()
      try {
        const meta = await api.sessions.continueFresh(session.id)
        const quote = st.quotes[session.id]
        const refs = st.mentions[session.id]
        const own = p.text.trim()
        // a message already sent goes out there; one still being written moves into the new box, with its files, quote and mentions
        const send = Boolean(held) && !p.asksLevel
        if (!send) {
          try {
            if (p.text) localStorage.setItem(draftTextKey(meta.id), p.text)
          } catch {
            // no room to keep it: the old box still has it
            throw new Error('localStorage')
          }
          setDraftAtts(draftTextKey(meta.id), p.atts)
          if (quote) st.setQuote(meta.id, quote)
          for (const r of refs ?? []) st.addMention(meta.id, r)
        }
        await st.loadSessions()
        await st.openSession(meta.id)
        // only now: until the new chat is there, the message is still in this one
        clearDraft(draftTextKey(session.id))
        try { localStorage.removeItem(draftTextKey(session.id)) } catch { /* nothing to remove */ }
        if (quote) st.setQuote(session.id, undefined)
        if (refs?.length) st.dropMention(session.id)
        if (send) await sendChat(meta.id, own ? withRefs(refs, withQuote(quote, own), getLang() === 'ro' ? 'ro' : 'en') : own, p.atts, held?.parallel || undefined)
        else requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
      } catch (err) {
        st.toast(errMsg(err), true)
      } finally {
        setBusy(false)
      }
    }
  }
}
