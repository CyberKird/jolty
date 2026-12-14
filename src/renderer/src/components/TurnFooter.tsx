import { dateLocale, tr } from '@shared/i18n'
import { turnFooter } from '@shared/work-status'
import { fmtTokens } from '../store'
import './turn-footer.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

/** The quiet line under the last answer of a finished turn: three small dots, then "3 s · 131 tokeni". */
export function TurnFooter({ turn }: { turn: { ms: number; out?: number } }) {
  const text = turnFooter(turn, tokens)
  return (
    <div className="turn-footer" title={tr("Cât a durat răspunsul")}>
      <span className="turn-footer-dots" aria-hidden="true"><i /><i /><i /></span>
      <span className="turn-footer-text">{text}</span>
    </div>
  )
}
