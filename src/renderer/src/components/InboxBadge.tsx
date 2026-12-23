import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/shallow'
import { inboxOf, needsYou, type Inbox } from '@shared/inbox'
import { tr, trn } from '@shared/i18n'
import type { SessionMeta } from '@shared/types'
import { api, useStore } from '../store'
import './inbox.css'

/** The "Waiting for you" groups. Sorted again only when a chat starts, ends or asks, never while text streams in. */
export function useInbox(): Inbox<SessionMeta> {
  const { sessions, status, permissions, outcomes } = useStore(useShallow(({ sessions, status, permissions, outcomes }) => ({ sessions, status, permissions, outcomes })))
  return useMemo(() => inboxOf({ sessions, status, permissions, outcomes }), [sessions, status, permissions, outcomes])
}

/** What the badge says in words. */
function hint(need: number, news: number): string {
  return [
    need && trn("{n} conversații au nevoie de tine", need, undefined, { one: "O conversație are nevoie de tine", many: "{n} de conversații au nevoie de tine" }),
    news && trn("{n} conversații au terminat", news, undefined, { one: "O conversație a terminat", many: "{n} de conversații au terminat" })
  ]
    .filter(Boolean)
    .join('\n')
}

/** A number for what cannot go on without the user; only a small dot when there is just news. */
export function InboxBadge() {
  const box = useInbox()
  const need = needsYou(box)
  const news = box.finished.length
  if (!need && !news) return null
  const text = hint(need, news)
  return need ? (
    <span className="count inbox-count" title={text} aria-label={text}>
      {need}
    </span>
  ) : (
    <span className="count inbox-news" title={text} role="img" aria-label={text} />
  )
}

/** The same on the button that opens a hidden sidebar, only for what needs the user. */
export function InboxDot() {
  return needsYou(useInbox()) ? <span className="inbox-dot" role="img" aria-label={tr("Te așteaptă")} /> : null
}

/**
 * The open chat ended while nobody was at the PC, so it still counts as not seen: the first click, key or scroll in it says somebody
 * is there. Nothing listens at any other time.
 */
export function SeenOnTouch({ id }: { id: string }) {
  const kept = useStore((s) => Boolean(s.outcomes[id]) && s.status[id] !== 'running')
  useEffect(() => {
    const main = kept && document.querySelector('.main')
    if (!main) return
    const gone = new AbortController()
    const seen = (): void => {
      gone.abort()
      void api.sessions.seen(id).catch(() => undefined)
    }
    for (const e of ['pointerdown', 'keydown', 'wheel']) main.addEventListener(e, seen, { signal: gone.signal, passive: true })
    return () => gone.abort()
  }, [kept, id])
  return null
}
