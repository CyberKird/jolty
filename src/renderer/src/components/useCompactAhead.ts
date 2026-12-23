import { useEffect } from 'react'
import { resumeAsk } from '@shared/resume-cost'
import type { SessionMeta } from '@shared/types'
import { api, compactFirst, useStore } from '../store'
import { choicesNow } from './effort-choice'

/** a chat left alone this long after its answer, while the user still looks at it */
const LOOKING_MS = 20_000
/** no engine compacts below this, so a small chat is not even asked about */
const WORTH = 60_000

/**
 * A chat whose context is over the engine's own limit is compacted at the start of the next message, and the user waits for it. This moves
 * that same compaction to the time the user reads the answer or writes the next message. The main process (compactAhead) starts it only if
 * the engine would do it on the very next message anyway; here it is only asked when the user is at this chat: as soon as they write in
 * it, or after a while with the chat in front of them. A chat nobody looks at is left as it is, so nothing is spent on it.
 */
export function useCompactAhead(session: SessionMeta): void {
  // 'idle' is set only when a turn ended while this window was open: a chat just opened, stopped with an error or still working is not it
  const idle = useStore((s) => s.status[session.id] === 'idle')
  const used = useStore((s) => s.contexts[session.id]?.used ?? 0)
  const on = idle && used >= WORTH && session.engine === 'claude' && !session.temporary && !session.archived
  useEffect(() => {
    if (!on) return
    let asked = false
    const ask = (): void => {
      // with "compact first" off the user wants a switch of model to carry the whole conversation: it is left whole for that
      if (asked || !compactFirst()) return
      // its cache has expired: a compaction would read it all at full price, which is what the user is being asked about (CostlyChat.tsx).
      // Once they choose to go on here it runs as always
      if (resumeAsk(useStore.getState().sessions.find((x) => x.id === session.id), choicesNow())) return
      asked = true
      void api.sessions.compactAhead(session.id).catch(() => false)
    }
    const typed = (e: Event): void => {
      const box = e.target as HTMLElement | null
      if (box instanceof HTMLTextAreaElement && box.closest('.composer') && box.value.trim().length > 2) ask()
    }
    const look = setInterval(() => document.visibilityState === 'visible' && document.hasFocus() && ask(), LOOKING_MS)
    // dictated words do not come as typing
    const spoken = (e: Event): void => {
      if ((e as CustomEvent).detail === 'listen') ask()
    }
    window.addEventListener('jolty:voice', spoken)
    document.addEventListener('input', typed)
    return () => {
      clearInterval(look)
      window.removeEventListener('jolty:voice', spoken)
      document.removeEventListener('input', typed)
    }
  }, [on, used, session.id])
}
