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
 * finished turn.
 */
export function OrbitDots({ still = false }: { still?: boolean }) {
  return (
    <span className={`orbit-dots ${still ? 'still' : 'moving'}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}
