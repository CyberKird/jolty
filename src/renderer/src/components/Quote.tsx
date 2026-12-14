// Replying to a message like in a chat app: select text for the pill in SelectionPopup.tsx (as on
// Android), or use the reply button on a message. The quote waits above the composer and goes out
// as Markdown quote lines in front of the next message.
import { Reply, X } from 'lucide-react'
import { clipQuote as clip } from '@shared/quote'
import { useStore } from '../store'
import { tr } from '@shared/i18n'

export const quoteActive = (text: string): void => {
  const id = useStore.getState().activeId
  if (!id) return
  useStore.getState().setQuote(id, clip(text))
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
}

/** The quote waiting above the composer. */
export function QuoteBar({ sessionId }: { sessionId?: string }) {
  const quote = useStore((s) => (sessionId ? s.quotes[sessionId] : undefined))
  const setQuote = useStore((s) => s.setQuote)
  if (!sessionId || !quote) return null
  return (
    <div className="quote-bar">
      <Reply size={13} aria-hidden />
      <span className="quote-text" title={quote}>
        {quote}
      </span>
      <button onClick={() => setQuote(sessionId, undefined)} aria-label={tr("Renunță la citat")} title={tr("Renunță la citat")}>
        <X size={12} />
      </button>
    </div>
  )
}
