import { dateLocale, tr } from '@shared/i18n'
import { turnFooter } from '@shared/work-status'
import { fmtTokens } from '../store'
import { OrbitDots } from './OrbitDots'
import './turn-footer.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

/** The quiet line under the last answer of a finished turn: the three working dots at rest, then "3 s · 131 tokeni". */
export function TurnFooter({ turn }: { turn: { ms: number; out?: number } }) {
  const text = turnFooter(turn, tokens)
  return (
    <div className="turn-footer" title={tr("Cât a durat răspunsul")}>
      <OrbitDots still />
      <span className="turn-footer-text">{text}</span>
    </div>
  )
}
