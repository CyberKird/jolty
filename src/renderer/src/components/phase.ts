// Loops that never start over. A CSS animation starts at 0 whenever its element mounts, so a loader that is drawn again (the chat
// opened again, the working line handing over to the task strip, a card re-rendered) jumps back to its first frame. Here every loop
// reads its time from one clock: the document timeline less an anchor (the moment that loop first began), so an element that mounts
// again picks the motion up where it would be, as if it had never left.

const anchors = new Map<string, number>()

/** Now on the clock all the loops share (ms). */
export function clockNow(): number {
  const t = document.timeline?.currentTime
  return typeof t === 'number' ? t : performance.now()
}

/** When the loop named `key` began; the first call sets it. */
export function anchorOf(key: string): number {
  let a = anchors.get(key)
  if (a === undefined) {
    a = clockNow()
    anchors.set(key, a)
  }
  return a
}

/** Moves where the loop named `key` began (a new pace starts from the boundary of the loop just passed). */
export function setAnchor(key: string, at: number): void {
  anchors.set(key, at)
}

// ---- small loops at 60 steps a second on a fast screen ----
// A loop on the compositor is drawn at the screen's own rate: at 144 Hz each spinner or 3 px dot makes the whole window be put together
// 144 times a second (measured at 4K: about 18% of a core in the GPU process for one small icon). Their time is cut into steps of 1/60 s,
// all on the same grid, so all of them move in the same 60 frames and the frames between cost nothing. On a 60 Hz screen nothing changes.
const STEP = 1000 / 60
let fast = false
let measured = -Infinity

/** Whether the screen draws clearly more than 60 frames a second: looked at now and then, the window may have moved to another one. */
function lookAtScreen(): void {
  const now = performance.now()
  if (now - measured < 60e3 || document.hidden) return
  measured = now
  const gaps: number[] = []
  let last = 0
  const tick = (t: number): void => {
    if (last) gaps.push(t - last)
    last = t
    if (gaps.length < 15) return void requestAnimationFrame(tick)
    // the quicker frames tell the screen's rate, the slow ones only that the page was busy
    fast = gaps.sort((a, b) => a - b)[4] < 11
  }
  requestAnimationFrame(tick)
}
if (typeof requestAnimationFrame === 'function') lookAtScreen()

const ms = (css: string): number => (parseFloat(css) || 0) * (/[^m]s\s*$/.test(css) ? 1000 : 1)

/** Puts the CSS loops of `el` and its subtree on the shared clock, `key`'s anchor taken as their start. */
export function lockPhase(el: Element | null, key: string): void {
  if (!el) return
  lookAtScreen()
  // the start time, not the current time: an animation that has not drawn its first frame yet would hold a current time until then
  const start = anchorOf(key)
  for (const a of el.getAnimations({ subtree: true })) {
    const effect = a.effect as KeyframeEffect | null
    if (!effect || effect.getComputedTiming().iterations !== Infinity) continue
    if (!fast || !effect.target) {
      a.startTime = start
      continue
    }
    // read from the style: once set here, the effect no longer follows a new pace given in CSS
    const cs = getComputedStyle(effect.target, effect.pseudoElement)
    const n = Math.max(1, Math.round(ms(cs.animationDuration) / STEP))
    effect.updateTiming({ duration: n * STEP, delay: Math.round(ms(cs.animationDelay) / STEP) * STEP, easing: `steps(${n}, end)` })
    a.startTime = Math.round(start / STEP) * STEP
  }
}
