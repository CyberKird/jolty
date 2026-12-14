import { useEffect, useRef, type CSSProperties } from 'react'
import './orbit-dots.css'

// One listener for the whole app: a hidden window holds every loader still (Chromium draws no frames then either; this also stops
// the animations from being sampled when the window comes back).
if (typeof document !== 'undefined') {
  const mark = (): void => void document.documentElement.classList.toggle('doc-hidden', document.hidden)
  document.addEventListener('visibilitychange', mark)
  mark()
}

export interface Effort {
  position: number
  tier: number
}

// The working line leaves when its turn ends; it notes when and at what effort, so the footer that appears in the same commit
// (the one of that turn, and no older one) plays its flourish once with that turn's energy.
let ended: { at: number; effort?: Effort } = { at: 0 }
/** Called by the working line and the strip clock: marks the end of the turn when they leave because it ended (not when the reader
 *  opens another chat: then the turn still runs). */
export function useTurnEndMark(effort: Effort, stillRuns: () => boolean): void {
  const last = useRef({ effort, stillRuns })
  last.current = { effort, stillRuns }
  useEffect(
    () => () => {
      if (!last.current.stillRuns()) ended = { at: Date.now(), effort: last.current.effort }
    },
    []
  )
}
/** The effort of a turn that ended a moment ago, if the footer asking was born with it. */
export function justEnded(): Effort | undefined | false {
  if (Date.now() - ended.at >= 1500) return false
  // one footer takes it: older ones that happen to mount now (the list loading more) stay still
  ended = { ...ended, at: 0 }
  return ended.effort
}

/**
 * Three dots in the theme accent that juggle round each other while a turn runs: two hop over to the next place, the third swings
 * under them back to the start, so after each loop the row looks the same. Depth is scale and opacity (front larger and brighter,
 * back smaller and dimmer); motion is CSS transform and opacity only, one element per dot.
 * - `rest` holds them in the accent while something in the chat already moves (the arc of a running card, the thinking sheen), so
 *   only one thing moves at a time: each loop that runs makes the window draw every frame.
 * - `still` is the settled pose under a finished answer (a calm triangle); with `play` it reaches that pose through one short orbit
 *   that slows down (the turn that just ended); hovering or focusing its footer plays it once more (CSS, see orbit-dots.css).
 *
 * `effort` is where the chat's effort sits on its model's levels (0 to 1, shared/effort-level.ts, the same scale as the effort
 * slider): a light level juggles slowly with small faint dots, a heavy one fast, with a wider swing, a short trail and more glow.
 */
export function OrbitDots({ still = false, rest = false, play = false, effort }: { still?: boolean; rest?: boolean; play?: boolean; effort?: Effort }) {
  const style = effort ? ({ '--effort': effort.position.toFixed(3) } as CSSProperties) : undefined
  const trail = !still && !rest && (effort?.tier ?? 0) >= 3
  const mode = still ? `still${play ? ' play' : ''}` : rest ? 'rest' : 'moving'
  return (
    <span className={`orbit-dots ${mode}`} data-tier={effort?.tier} style={style} aria-hidden="true">
      {trail && (
        <>
          <i className="ghost" />
          <i className="ghost" />
          <i className="ghost" />
        </>
      )}
      <i />
      <i />
      <i />
    </span>
  )
}
