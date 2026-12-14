// The thinking level as one slider: a notch per level, the Jolty bolt as the thumb, energy that grows with the level.
// The thumb follows the pointer 1:1 while dragging and settles on the nearest notch with a spring whose start speed is the
// pointer's. Where the level sits on the model's list (effort-level.ts) picks its look: --effort (0 to 1) and data-tier (0 to 4)
// on the root, so the same scale can drive other parts of the app. A level's motion plays a few times after a snap and stops:
// nothing runs while the picker sits still, and nothing at all once it is closed (the component is gone).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { effortPosition, effortTier } from '@shared/effort-level'
import { tr } from '@shared/i18n'
import './effort-slider.css'

// the overshoot grows with the level: an easy settle at the bottom, a lively one at the top
const DAMPING = [0.94, 0.82, 0.7, 0.6, 0.52]
const DURATION = [180, 200, 220, 240, 260]

/** A damped spring from 0 to 1 as a CSS `linear()` easing, starting at `v0` (fraction of the distance per ms). */
function spring(tier: number, v0 = 0): string {
  const z = DAMPING[tier]
  const d = DURATION[tier]
  const w = 4.6 / (z * d)
  const steps = 240
  const dt = d / steps
  let x = 0
  let v = v0
  const out = ['0']
  for (let i = 1; i <= steps; i++) {
    v += (-w * w * (x - 1) - 2 * z * w * v) * dt
    x += v * dt
    if (i % 10 === 0) out.push(i === steps ? '1' : x.toFixed(3))
  }
  return `linear(${out.join(', ')})`
}
const RESTING = DAMPING.map((_, t) => spring(t))

/** The bolt of the Joltarise mark (the same polygon as the title bar's). */
function Bolt() {
  return (
    <svg className="es-bolt" viewBox="0 0 205 740" aria-hidden>
      <polygon points="52,0 170,0 118,300 205,284 56,740 84,408 0,426" />
    </svg>
  )
}

export function EffortSlider(p: {
  efforts: string[]
  /** the model runs its own level when none is picked: the slider gets an "auto" stop first */
  defaultEffort?: string
  /** the session's effort; empty means the model's default */
  value?: string
  onChange: (effort: string) => void
  titleOf: (effort: string) => string
  /** the intelligence score of a level, when the model has one per level */
  iqOf?: (effort: string) => number | undefined
}) {
  const stops = useMemo(() => (p.defaultEffort ? p.efforts : ['', ...p.efforts]), [p.efforts, p.defaultEffort])
  const last = stops.length - 1
  const want = p.value || (p.defaultEffort ?? '')
  const propIdx = Math.max(0, stops.indexOf(stops.includes(want) ? want : (p.defaultEffort ?? '')))
  // a picked level shows at once; the session catches up after the save
  const [pending, setPending] = useState<number | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [fx, setFx] = useState({ key: 0, tier: 0, up: true })
  const at = preview ?? pending ?? propIdx
  const energy = (i: number): number => effortPosition(stops[i], p.efforts, p.defaultEffort)
  const tier = effortTier(energy(at))

  const root = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ left: number; width: number; rtl: boolean; f: number; v: number; t: number; id: number } | null>(null)

  useEffect(() => setPending(null), [propIdx])
  useEffect(() => {
    if (pending === null) return
    const t = setTimeout(() => setPending(null), 1500)
    return () => clearTimeout(t)
  }, [pending])

  // where the thumb rests; while dragging the pointer owns it
  useLayoutEffect(() => {
    if (!drag.current) root.current?.style.setProperty('--f', String(last ? at / last : 0))
  }, [at, last])

  const commit = (i: number, ease?: string): void => {
    const t = effortTier(energy(i))
    root.current?.style.setProperty('--es-ease', ease || RESTING[t])
    root.current?.style.setProperty('--es-dur', `${DURATION[t]}ms`)
    root.current?.style.setProperty('--f', String(last ? i / last : 0))
    const was = pending ?? propIdx
    if (i === was) return
    setFx((f) => ({ key: f.key + 1, tier: t, up: i > was }))
    setPending(i)
    p.onChange(stops[i])
  }

  const fracAt = (x: number): number => {
    const d = drag.current!
    const f = Math.min(1, Math.max(0, (x - d.left) / d.width))
    return d.rtl ? 1 - f : f
  }
  const onDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || !track.current || !last) return
    e.preventDefault()
    const r = track.current.getBoundingClientRect()
    const rtl = getComputedStyle(track.current).direction === 'rtl'
    drag.current = { left: r.left, width: r.width, rtl, f: 0, v: 0, t: e.timeStamp, id: e.pointerId }
    drag.current.f = fracAt(e.clientX)
    e.currentTarget.setPointerCapture(e.pointerId)
    root.current?.focus({ preventScroll: true })
    root.current?.classList.add('dragging')
    root.current?.style.setProperty('--f', String(drag.current.f))
    setPreview(Math.round(drag.current.f * last))
  }
  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    const f = fracAt(e.clientX)
    const dt = Math.max(1, e.timeStamp - d.t)
    // the speed is smoothed over the last moves, so one jittery event does not decide the throw
    d.v = d.v * 0.6 + ((f - d.f) / dt) * 0.4
    d.f = f
    d.t = e.timeStamp
    root.current?.style.setProperty('--f', String(f))
    const i = Math.round(f * last)
    if (i !== preview) setPreview(i)
  }
  const onUp = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    drag.current = null
    root.current?.classList.remove('dragging')
    const i = Math.round(d.f * last)
    const dist = i / last - d.f
    // the release speed as a share of what is left to travel: thrown toward the notch it lands harder, away from it it swings back
    const t = effortTier(energy(i))
    const v0 = Math.abs(dist) > 0.004 && e.timeStamp - d.t < 80 ? Math.max(-3, Math.min(3, (d.v / dist) * DURATION[t])) / DURATION[t] : 0
    setPreview(null)
    commit(i, spring(t, v0))
  }

  const onKey = (e: React.KeyboardEvent): void => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl'
    const cur = pending ?? propIdx
    const step: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowUp: 1, ArrowDown: -1, PageUp: 2, PageDown: -2 }
    let i: number
    if (e.key in step) i = cur + step[e.key]
    else if (e.key === 'Home') i = 0
    else if (e.key === 'End') i = last
    else return
    // the popover moves between rows with the arrows: here they belong to the slider
    e.preventDefault()
    e.stopPropagation()
    commit(Math.max(0, Math.min(last, i)))
  }

  // the level's name crossfades: the old one leaves while the new one comes in
  const [label, setLabel] = useState({ cur: at, prev: -1, k: 0 })
  if (label.cur !== at) setLabel({ cur: at, prev: label.cur, k: label.k + 1 })
  const name = (i: number): string => (stops[i] ? stops[i] : tr("auto"))
  const iq = stops[at] ? p.iqOf?.(stops[at]) : undefined
  const tip = (i: number): string => {
    const base = stops[i] ? p.titleOf(stops[i]) : tr("Efortul implicit al modelului")
    const q = stops[i] ? p.iqOf?.(stops[i]) : undefined
    return q ? `${base} · ${tr("inteligență {iq}", { iq: q })}` : base
  }

  return (
    <div
      ref={root}
      className="es"
      role="slider"
      tabIndex={0}
      aria-label={tr("Nivel de gândire")}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={`${name(at)}: ${tip(at)}`}
      title={tip(at)}
      data-tier={tier}
      data-level={stops[at] || 'auto'}
      style={{ '--effort': energy(at).toFixed(3), '--n': last } as React.CSSProperties}
      onKeyDown={onKey}
    >
      <div className="es-head">
        <span className="picker-foot-label">{tr("Gândire")}</span>
        <span className="es-names" aria-hidden>
          {label.prev >= 0 && (
            <span key={`o${label.k}`} className="es-name out" onAnimationEnd={() => setLabel((l) => ({ ...l, prev: -1 }))}>
              {name(label.prev)}
            </span>
          )}
          <span key={`n${label.k}`} className={`es-name ${label.k ? 'in' : ''}`}>
            {name(at)}
          </span>
        </span>
        {iq !== undefined && <span className="es-iq">{tr("inteligență {iq}", { iq })}</span>}
      </div>
      <div className="es-rail" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onLostPointerCapture={onUp}>
        <span className="es-track" ref={track}>
          <span className="es-fill">{fx.key > 0 && fx.tier === 4 && fx.up && <span key={fx.key} className="es-arc" />}</span>
        </span>
        <span className="es-ticks">
          {stops.map((s, i) => (
            <span key={s || 'auto'} className={`es-tick ${i <= at ? 'lit' : ''} ${Math.abs(i - at) === 1 ? 'near' : ''} ${i === at ? 'at' : ''}`} style={{ '--i': i, '--x': last ? i / last : 0 } as React.CSSProperties} />
          ))}
        </span>
        {fx.key > 0 && fx.tier === 3 && (
          <span key={fx.key} className="es-run">
            <span className="es-spark" />
          </span>
        )}
        <span className="es-pos">
          <span className="es-thumb">
            <span className="es-halo" />
            {fx.key > 0 && <span key={fx.key} className={`es-pulse t${fx.tier}`} />}
            {fx.key > 0 && fx.tier === 4 && (
              <span key={`b${fx.key}`} className="es-burst">
                {[0, 1, 2, 3, 4, 5].map((k) => (
                  <i key={k} style={{ '--a': `${k * 60 + 30}deg` } as React.CSSProperties} />
                ))}
              </span>
            )}
            <span className="es-plate">
              <Bolt />
            </span>
          </span>
        </span>
      </div>
    </div>
  )
}
