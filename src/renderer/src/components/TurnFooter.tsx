import { useEffect, useState } from 'react'
import { dateLocale, tr } from '@shared/i18n'
import { turnFooter } from '@shared/work-status'
import { fmtTokens } from '../store'
import { justEnded, OrbitDots, type Effort } from './OrbitDots'
import './turn-footer.css'

/** 2.7k in Romanian and most languages is 2,7k */
function tokens(n: number): string {
  const text = fmtTokens(n)
  return (1.5).toLocaleString(dateLocale()).includes(',') ? text.replace('.', ',') : text
}

/**
 * The quiet line under the last answer of a finished turn: the three working dots settled, then "3 s · 131 tokeni". The footer of the
 * turn that just ended plays one short orbit into that pose (with that turn's effort); hovering or focusing any footer plays it again
 * (CSS). Older footers stay still, so only one moves at a time.
 */
export function TurnFooter({ turn }: { turn: { ms: number; out?: number } }) {
  const text = turnFooter(turn, tokens)
  const [play, setPlay] = useState<{ on: boolean; effort?: Effort }>({ on: false })
  useEffect(() => {
    const e = justEnded()
    if (e !== false) setPlay({ on: true, effort: e })
  }, [])
  return (
    <div className="turn-footer" title={tr("Cât a durat răspunsul")} tabIndex={0} onAnimationEnd={(e) => e.target !== e.currentTarget && play.on && setPlay((p) => ({ ...p, on: false }))}>
      <OrbitDots still play={play.on} effort={play.effort} />
      <span className="turn-footer-text">{text}</span>
    </div>
  )
}
