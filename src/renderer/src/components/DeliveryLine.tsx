import { Check, CheckCheck, CircleAlert, CloudOff, RotateCcw, Square, Undo2, X } from 'lucide-react'
import type { Attachment, ChatItem } from '@shared/types'
import { deliveryView, type DeliveryView } from '@shared/outbox'
import { deliver, discard } from '../outbox'
import { useStore } from '../store'
import { tr } from '@shared/i18n'
import { CopyButton } from './CopyField'
import { Spin } from './Spin'
import './delivery.css'

const WORDS: Record<DeliveryView, () => string> = {
  sending: () => tr("Se trimite"),
  offline: () => tr("Fără legătură cu PC-ul, pleacă singur când revine"),
  starting: () => tr("Pornesc conversația"),
  received: () => tr("Primit, pornește modelul"),
  queued: () => tr("Trimis, îl citește la pasul următor"),
  compacting: () => tr("Primit, îl citește după compactare"),
  read: () => tr("A ajuns la model, urmează răspunsul"),
  failed: () => tr("Nu s-a trimis")
}

function Mark({ view }: { view: DeliveryView }) {
  if (view === 'failed') return <CircleAlert size={13} aria-hidden />
  if (view === 'offline') return <CloudOff size={13} aria-hidden />
  if (view === 'read') return <CheckCheck size={14} aria-hidden />
  if (view === 'sending' || view === 'starting') return <Spin size={11} />
  return <Check size={13} aria-hidden />
}

/**
 * The line under a message the user sent, from Enter to the first word of the answer: on its way, received, waiting for the running
 * step, with the model, or not sent (and then what to do about it). It leaves when the answer starts.
 */
export function DeliveryLine({ view, text, error, how, onBack, onStop, onRetry, onEdit, onRemove }: {
  view: DeliveryView
  text: string
  error?: string
  /** the mode and the model that will answer */
  how?: string
  onBack?: () => void
  onStop?: () => void
  onRetry?: () => void
  onEdit?: () => void
  onRemove?: () => void
}) {
  const words = WORDS[view]()
  return (
    <div className="pending-turn delivery" data-view={view} role={view === 'failed' ? 'alert' : 'status'} aria-live="polite">
      <span className="pending-pill" title={error || how}>
        {/* keyed: each new state's mark comes in with its own small motion */}
        <span className="delivery-mark" key={view}>
          <Mark view={view} />
        </span>
        <span className="pending-label">{words}</span>
        {view === 'failed' && error && <span className="delivery-why">{error}</span>}
      </span>
      <span className="pending-acts" role="toolbar" aria-label={tr("Acțiuni pentru mesaj")}>
        {onRetry && (
          <button type="button" className="pending-steer" title={tr("Trimite din nou același mesaj, fără să ajungă de două ori")} onClick={onRetry}>
            <RotateCcw size={12} /> {tr("Trimite din nou")}
          </button>
        )}
        {(onBack || onEdit) && (
          <button
            type="button"
            className="pending-act"
            title={onBack ? tr("Oprește și pune mesajul înapoi în căsuță") : tr("Editează mesajul")}
            aria-label={onBack ? tr("Oprește și pune mesajul înapoi în căsuță") : tr("Editează mesajul")}
            onClick={onBack || onEdit}
          >
            <Undo2 size={13} />
          </button>
        )}
        {onStop && (
          <button type="button" className="pending-act" title={tr("Oprește (Esc)")} aria-label={tr("Oprește (Esc)")} onClick={onStop}>
            <Square size={11} />
          </button>
        )}
        {onRemove && (
          <button type="button" className="pending-act" title={tr("Șterge mesajul netrimis")} aria-label={tr("Șterge mesajul netrimis")} onClick={onRemove}>
            <X size={13} />
          </button>
        )}
        <CopyButton label={tr("Copiază mesajul")} said={tr("Mesaj copiat")} get={() => text} className="pending-act" />
      </span>
    </div>
  )
}

/** The same line, for one message of an open conversation: it reads where the message is from the store. */
export function MessageDelivery({ sessionId, item, last, running, how, onBack, onStop, onEdit }: {
  sessionId: string
  item: Extract<ChatItem, { kind: 'user' }>
  /** nothing came after it yet */
  last: boolean
  running: boolean
  how?: string
  onBack?: () => void
  onStop?: () => void
  onEdit: (text: string, atts: Attachment[]) => void
}) {
  const out = useStore((s) => s.outbox.find((m) => m.id === item.id))
  const state = useStore((s) => s.delivery[sessionId]?.[item.id])
  const compacting = useStore((s) => Boolean(s.compactions[sessionId]?.active))
  const online = useStore((s) => s.online)
  const view = deliveryView({ out, state, last, running, compacting, online })
  if (!view) return null
  if (out?.state === 'failed') {
    return (
      <DeliveryLine
        view={view}
        text={item.text}
        error={out.error}
        onRetry={() => void deliver(out)}
        onEdit={() => {
          discard(out.id)
          onEdit(out.text, out.atts)
        }}
        onRemove={() => discard(out.id)}
      />
    )
  }
  // only the newest one can be taken back, and only once it is known to have arrived
  const mine = last && !out
  return <DeliveryLine view={view} text={item.text} how={how} onBack={mine ? onBack : undefined} onStop={mine ? onStop : undefined} />
}
