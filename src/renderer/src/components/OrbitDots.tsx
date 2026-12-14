import './orbit-dots.css'

// One listener for the whole app: a hidden window holds every loader still (Chromium draws no frames then either; this also stops
// the animations from being sampled when the window comes back).
if (typeof document !== 'undefined') {
  const mark = (): void => void document.documentElement.classList.toggle('doc-hidden', document.hidden)
  document.addEventListener('visibilitychange', mark)
  mark()
}

/**
 * Three dots in the theme accent that juggle round each other while a turn runs: two hop over to the next place, the third swings
 * under them back to the start, so after each loop the row looks the same. Depth is scale and opacity (front larger and brighter,
 * back smaller and dimmer); motion is CSS transform and opacity only, one element per dot. `still` is the calm frozen row of a
 * finished turn; `rest` holds them in the accent while something in the chat already moves (the arc of a running card, the
 * thinking sheen), so only one thing moves at a time: each loop that runs makes the window draw every frame.
 */
export function OrbitDots({ still = false, rest = false }: { still?: boolean; rest?: boolean }) {
  return (
    <span className={`orbit-dots ${still ? 'still' : rest ? 'rest' : 'moving'}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}
