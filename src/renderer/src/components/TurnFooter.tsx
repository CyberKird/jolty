import { useLayoutEffect, useState } from 'react'
import { dateLocale, tr } from '@shared/i18n'
import { turnFooter } from '@shared/work-status'
import { fmtTokens } from '../store'
import { claimEnd, OrbitDots, type EndKind, type MarkState } from './OrbitDots'
import { freshStamp } from '../turn-stamps'
import './turn-footer.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

/**
 * The quiet line under the last answer of a finished turn: the end mark (a check when it finished, a square when the user stopped it,
 * an exclamation mark when it failed), then "3 s · 131 tokeni". The footer of the turn that just ended takes the working mark over:
 * the dots come from where they were and turn into the end mark (OrbitDots, claimEnd), then settle; nothing moves after that, so an
 * old answer never looks like work in progress. Hovering or focusing a footer draws its strokes once more (CSS).
 */
export function TurnFooter({ turn }: { turn: { ms: number; out?: number; end?: 'stopped' | 'error' } }) {
  const text = turnFooter(turn, tokens)
  const kind: EndKind = turn.end ?? 'done'
  const [from, setFrom] = useState<MarkState>()
  // only the footer of the turn that just ended takes its mark: one whose stamp arrived live a moment ago
  useLayoutEffect(() => (freshStamp(turn) ? claimEnd(setFrom) : undefined), [turn])
  return (
    <div className="turn-footer" data-end={kind} title={tr("Cât a durat răspunsul")} tabIndex={0}>
      <OrbitDots end={kind} from={from} effort={from?.effort} />
      <span className="turn-footer-text">{text}</span>
    </div>
  )
}
