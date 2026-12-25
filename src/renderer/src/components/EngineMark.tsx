import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { EngineKind, Profile } from '@shared/types'
import { logoFor, makerLogo, hasHorns, whoHint } from '@shared/ai-logo'
import { isUncensored } from '@shared/uncensored'
import { useThemeVersion } from './theme-watch'
import { clockNow } from './phase'
import { film, hornsPath, logoUrl } from './mark-film'
import './engine-mark.css'

export type MarkState = '' | 'running' | 'waiting' | 'error' | 'done'

/** The loop of a mark at work (engine-mark.css), and the part of it in which the bolt is up and charging. */
const LOOP = 7200
const UP = 4800
const TURN = 500
const KNOCK = 1600

/** no motion: each state is its own still frame, and no animation will end to move on from */
const still = (): boolean => /(^| )(low-power|reduce-motion)( |$)/.test(document.documentElement.className)

/**
 * Every mark at work runs on one clock: they turn back into logos together, a calm beat instead of a flicker down the list, and the window
 * is put together once for all of them. One animation at a time on the strip: with two the browser plays both on the main thread.
 */
function join(el: HTMLElement, loop: number): void {
  delete el.dataset.enter
  const now = clockNow()
  for (const a of el.getAnimations()) if (a.effect?.getComputedTiming().iterations === Infinity) a.startTime = now - (now % loop)
}

/** The two horns of an uncensored model on its logo (assets/ai-logo-horns.ts has where); the film of a mark at work has its own. */
const Horns = ({ on }: { on: string }) => (
  <svg className="em-horns" viewBox="0 0 24 24" aria-hidden>
    <path d={hornsPath(on)} />
  </svg>
)
/** With horns the mark is drawn a little larger, in the same place: the logo under it is smaller, and has to stay readable. */
const dressed = (size: number, horned: boolean): CSSProperties => (horned ? ({ '--ls': `${Math.round(size * 1.2)}px`, '--lm': `${(size - Math.round(size * 1.2)) / 2}px` } as CSSProperties) : ({ '--ls': `${size}px` } as CSSProperties))

/** The still logo of whoever answers: the model's maker, else the provider or engine, else a dot. Legacy draws the account's square from the same element. */
export function AiLogo({ engine, profile, model, size = 13, title, tint }: { engine: EngineKind; profile?: Profile; model?: string; size?: number; title?: string; /** in the account's colour, where the account is what is shown */ tint?: boolean }) {
  // an account shows itself, not the first model it lists
  const horned = isUncensored(model)
  const id = logoFor(engine, profile, model)
  const logo = logoUrl(id, horned)
  return (
    <span className="dot ai-logo" title={title ?? (horned ? 'uncensored' : undefined)} style={{ ...dressed(size, horned), background: profile?.color, ...(tint ? { '--lc': profile?.color } : {}) } as CSSProperties}>
      <i className={logo ? 'em-logo' : 'em-none'} style={logo ? { maskImage: logo } : undefined} aria-hidden />
      {horned && <Horns on={id} />}
    </span>
  )
}

/** The maker of one model in a list of models from many makers; nothing when its name does not say. */
export function MakerLogo({ model, size = 12 }: { model: string; size?: number }) {
  const horned = isUncensored(model)
  const id = makerLogo(model) || ''
  const logo = logoUrl(id, horned)
  return logo ? (
    <span className="maker-logo" title={horned ? 'uncensored' : undefined} style={dressed(size, horned)} aria-hidden={!horned}>
      <i className="em-logo" style={{ maskImage: logo }} />
      {horned && <Horns on={id} />}
    </span>
  ) : null
}

/**
 * The mark of a conversation. At rest it is the logo of the AI it uses. Once a turn starts the logo turns into the bolt, which charges as
 * long as the work goes on and turns back into the logo for a moment every few seconds; it knocks in amber while it waits for the user,
 * lies cut in two after an error, and settles into the logo with a spark when it finished and nobody has looked yet.
 * The frames come from one picture (mark-film.ts) and are played by CSS; this only says which part to play.
 */
export function EngineMark({ engine, profile, model, state = '', size = 13, className = '' }: { engine: EngineKind; profile?: Profile; model?: string; state?: MarkState; size?: number; className?: string }) {
  const id = logoFor(engine, profile, model)
  const horned = hasHorns(profile, model)
  const logo = logoUrl(id, horned)
  const drawn = horned ? Math.round(size * 1.2) : size
  const theme = useThemeVersion()
  const strip = useRef<HTMLElement>(null)
  const before = useRef(state)
  // how it leaves the bolt: with a spark (finished, not seen) or just back into the logo
  const [leaving, setLeaving] = useState<'' | 'spark' | 'back'>('')
  if (before.current !== state) {
    const was = before.current
    before.current = state
    const next = was === 'running' || was === 'waiting' ? (state === 'done' ? 'spark' : state === '' ? 'back' : '') : ''
    if (next !== leaving) setLeaving(next)
  }
  const play = state === 'running' || state === 'waiting' || state === 'error' ? state : leaving
  useLayoutEffect(() => {
    const el = strip.current
    if (!el || !play) return
    let live = true
    const look = getComputedStyle(el.parentElement!)
    void film(id, look.color, drawn, horned ? look.getPropertyValue('--horns').trim() : '').then((url) => {
      if (!live) return
      el.style.backgroundImage = url
      el.dataset.play = play
      if (play === 'waiting') return join(el, KNOCK)
      if (play !== 'running') return
      const at = clockNow() % LOOP
      // a turn that starts while the others show their logos waits for them; otherwise it turns into the bolt at once
      if (still()) return
      el.style.setProperty('--wait', `${Math.max(1, LOOP - TURN - at)}ms`)
      el.dataset.enter = at < UP - TURN ? 'turn' : 'wait'
    })
    return () => {
      live = false
    }
  }, [play, id, drawn, horned, theme])
  return (
    <span className={`dot engine-mark ${state} ${className}`} style={{ ...dressed(size, horned), ...(state === 'waiting' ? {} : { background: profile?.color }) } as CSSProperties} title={whoHint(engine, profile, model)}>
      {play ? (
        <span className="em-window" aria-hidden>
          <i key={play} ref={strip} className="em-film" onAnimationEnd={(e) => (e.currentTarget.dataset.enter ? join(e.currentTarget, LOOP) : leaving && setLeaving(''))} />
          {/* until the film is there (made once per logo and colour) the logo stands in its place */}
          <i className={logo ? 'em-logo' : 'em-none'} style={logo ? { maskImage: logo } : undefined} />
          {horned && <Horns on={id} />}
        </span>
      ) : (
        <i className={logo ? 'em-logo' : 'em-none'} style={logo ? { maskImage: logo } : undefined} aria-hidden />
      )}
      {horned && !play && <Horns on={id} />}
    </span>
  )
}
