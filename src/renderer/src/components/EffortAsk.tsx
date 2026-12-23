// Asked once per model, in the message box: how much should it think? One click answers and it is remembered (effort-choice.ts).
// Pressing Enter without an answer keeps the message in the box, brings the levels to the eye and to the keyboard, and the
// message goes out with the click.
import { useEffect, useRef } from 'react'
import { effortPosition, effortTier } from '@shared/effort-level'
import { effortStops } from '@shared/effort-choice'
import { iqAt } from '@shared/scores'
import { tr } from '@shared/i18n'
import type { ModelOption } from '@shared/types'
import { EFFORT_TITLES } from './ModelPicker'
import './effort-ask.css'

export function EffortAsk(p: {
  model: ModelOption
  /** the level in use now, shown as the one to confirm */
  value?: string
  /** a message waits for the answer; the number changes with every try to send */
  held: number
  onPick: (effort: string) => void
  onCancel: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const stops = effortStops(p.model)
  const now = stops.includes(p.value || '') ? p.value || '' : (p.model.defaultEffort ?? stops[0])
  const name = p.model.label.replace(/^[\w.-]+\//, '') || p.model.label
  useEffect(() => {
    if (p.held) box.current?.querySelector<HTMLElement>('.ea-chip.on')?.focus({ preventScroll: true })
  }, [p.held])
  const score = p.model.score?.levels ? p.model.score : undefined
  const tip = (e: string): string =>
    [
      e ? EFFORT_TITLES[e] || e : tr("Efortul implicit al modelului"),
      score && e ? tr("inteligență {iq}", { iq: iqAt(score, e) }) : '',
      e && e === p.model.defaultEffort ? tr("implicit") : ''
    ].filter(Boolean).join(' · ')
  return (
    <div
      ref={box}
      className={`effort-ask ${p.held ? 'held' : ''}`}
      role="group"
      aria-label={tr("Cât să gândească {model}?", { model: name })}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (step) {
          const chips = [...box.current!.querySelectorAll<HTMLElement>('.ea-chip')]
          const rtl = getComputedStyle(box.current!).direction === 'rtl'
          chips[(chips.indexOf(document.activeElement as HTMLElement) + (rtl ? -step : step) + chips.length) % chips.length]?.focus()
          e.preventDefault()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          p.onCancel()
        }
        // the Enter that tried to send, still held down, is not an answer
        else if (e.key === 'Enter' && e.repeat) e.preventDefault()
      }}
    >
      <span className="ea-text">
        <b title={p.model.label}>{tr("Cât să gândească {model}?", { model: name })}</b>
        <span key={p.held ? 'held' : 'calm'} className="ea-hint" role={p.held ? 'status' : undefined}>
          {p.held ? tr("Alege și mesajul pleacă.") : tr("Întreb o singură dată pentru fiecare model.")}
        </span>
      </span>
      <span className="ea-chips">
        {stops.map((e, i) => {
          const at = effortPosition(e, p.model.efforts || [], p.model.defaultEffort)
          return (
            <button
              key={e || 'auto'}
              type="button"
              className={`ea-chip ${e === now ? 'on' : ''}`}
              data-tier={effortTier(at)}
              data-level={e || 'auto'}
              style={{ '--i': i, '--effort': at.toFixed(3) } as React.CSSProperties}
              title={tip(e)}
              onClick={() => p.onPick(e)}
            >
              <svg className="ea-bolt" viewBox="0 0 205 740" aria-hidden>
                <polygon points="52,0 170,0 118,300 205,284 56,740 84,408 0,426" />
              </svg>
              {e || tr("auto")}
            </button>
          )
        })}
      </span>
    </div>
  )
}
