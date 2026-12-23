import { useEffect } from 'react'
import type { SessionMeta } from '@shared/types'
import { api } from '../store'

/**
 * A Gemini chat lives on a page that takes a few seconds to open. It is opened when the user starts to write (or dictate) in the chat, not
 * when the chat is only looked at, so the first message finds it ready. The main process decides whether that can be done unseen.
 */
export function usePrepare(session: SessionMeta): void {
  const on = session.engine === 'gemini' && !session.archived
  useEffect(() => {
    if (!on) return
    // once in a while, not at every key: a page that was closed in between is opened again
    let asked = 0
    const ask = (): void => {
      if (Date.now() - asked < 30_000) return
      asked = Date.now()
      void api.sessions.prepare(session.id).catch(() => false)
    }
    const typed = (e: Event): void => {
      const box = e.target as HTMLElement | null
      if (box instanceof HTMLTextAreaElement && box.closest('.composer') && box.value.trim()) ask()
    }
    // dictated words do not come as typing
    const spoken = (e: Event): void => {
      if ((e as CustomEvent).detail === 'listen') ask()
    }
    window.addEventListener('jolty:voice', spoken)
    document.addEventListener('input', typed)
    return () => {
      window.removeEventListener('jolty:voice', spoken)
      document.removeEventListener('input', typed)
    }
  }, [on, session.id])
}
