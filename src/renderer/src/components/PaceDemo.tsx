import { useEffect, useRef } from 'react'
import type { AppSettings } from '@shared/types'
import { POINTER } from '@shared/skydive'
import './skydive.css'

type Pace = NonNullable<AppSettings['computerHuman']>

/** The way from a field to a button at each pace, as fractions of the stage and of the trip: a person's arc with a small overshoot, a plain arc, a short glide, a jump. */
const TRIP: Record<Pace, { ms: number; bend: number; over: number }> = {
  max: { ms: 980, bend: 0.5, over: 9 },
  normal: { ms: 600, bend: 0.34, over: 0 },
  fast: { ms: 210, bend: 0.12, over: 0 },
  skydive: { ms: 90, bend: 0, over: 0 }
}
const STEPS = 24
const ROUND_MS = 3200

/** Shows how the pointer goes to a button at the chosen pace, with the pointer the user will see on the screen. Decoration: the names of the levels say the same. */
export function PaceDemo({ pace }: { pace: Pace }) {
  const stage = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = stage.current
    const root = document.documentElement
    if (!el || root.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const [pointer, button, ring, line] = ['.pace-pointer', '.pace-button', '.pace-ring', 'path.pace-line'].map((s) => el.querySelector(s) as HTMLElement)
    let playing: Animation[] = []
    const play = (): void => {
      // another pace: the pointer goes back to the start from where it is
      const now = getComputedStyle(pointer).transform
      playing.forEach((a) => a.cancel())
      const { ms, bend, over } = TRIP[pace]
      const box = el.getBoundingClientRect()
      const b = button.getBoundingClientRect()
      const from = { x: box.width * 0.12, y: box.height * 0.68 }
      const to = { x: b.left - box.left + b.width * 0.42, y: b.top - box.top + b.height * 0.5 }
      const way = Array.from({ length: STEPS + 1 }, (_, i) => {
        const t = i / STEPS
        const k = t * t * t * (10 - 15 * t + 6 * t * t)
        const past = over * Math.sin(Math.min(1, Math.max(0, (t - 0.72) / 0.28)) * Math.PI)
        return { x: from.x + (to.x - from.x) * k + past, y: from.y + (to.y - from.y) * k - Math.sin(k * Math.PI) * box.height * bend }
      })
      const at = (p: { x: number; y: number }): string => `translate(${p.x}px, ${p.y}px)`
      const start = 600 / ROUND_MS
      const there = (600 + ms) / ROUND_MS
      const o = { duration: ROUND_MS, iterations: Infinity, delay: now === 'none' ? 0 : 320 }
      line.setAttribute('d', way.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(''))
      const press = there + 60 / ROUND_MS
      playing = [
        ...(o.delay ? [pointer.animate([{ transform: now }, { transform: at(from) }], { duration: 320, easing: 'cubic-bezier(.4,0,.2,1)' })] : []),
        pointer.animate([{ transform: at(from) }, ...way.map((p, i) => ({ transform: at(p), offset: start + ((there - start) * i) / STEPS })), { transform: at(to), offset: 0.66, easing: 'cubic-bezier(.4,0,.2,1)' }, { transform: at(from), offset: 0.9 }, { transform: at(from) }], { ...o, fill: 'both' }),
        line.animate([{ strokeDashoffset: 1, opacity: 0.9 }, { strokeDashoffset: 1, opacity: 0.9, offset: start }, { strokeDashoffset: 0, opacity: 0.9, offset: there }, { strokeDashoffset: 0, opacity: 0, offset: there + 0.09 }, { strokeDashoffset: 0, opacity: 0 }], o),
        button.animate([{ filter: 'none' }, { filter: 'none', offset: press }, { filter: 'brightness(1.5)', offset: press + 0.02 }, { filter: 'none', offset: press + 0.12 }, { filter: 'none' }], o),
        ring.animate([{ opacity: 0, transform: `${at(to)} scale(.3)` }, { opacity: 0, transform: `${at(to)} scale(.3)`, offset: press }, { opacity: 1, transform: `${at(to)} scale(.45)`, offset: press + 0.02 }, { opacity: 0, transform: `${at(to)} scale(1)`, offset: press + 0.13 }, { opacity: 0, transform: `${at(to)} scale(1)` }], o)
      ]
    }
    play()
    const sized = new ResizeObserver(play)
    sized.observe(el)
    // nothing moves while the card is scrolled away
    const seen = new IntersectionObserver(([e]) => playing.forEach((a) => (e.isIntersecting ? a.play() : a.pause())))
    seen.observe(el)
    return () => {
      sized.disconnect()
      seen.disconnect()
      playing.forEach((a) => a.cancel())
    }
  }, [pace])

  return (
    <div className="pace-demo" ref={stage} aria-hidden>
      <i className="pace-field" />
      <i className="pace-button" />
      <svg className="pace-way">
        <path className="pace-line" pathLength={1} />
      </svg>
      <i className="pace-ring" />
      <svg className="pace-pointer" viewBox="0 0 28 44">
        <path d={POINTER} />
      </svg>
    </div>
  )
}
