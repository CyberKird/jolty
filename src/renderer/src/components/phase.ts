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

/** Puts the CSS loops of `el` and its subtree on the shared clock, `key`'s anchor taken as their start. */
export function lockPhase(el: Element | null, key: string): void {
  if (!el) return
  // the start time, not the current time: an animation that has not drawn its first frame yet would hold a current time until then
  const start = anchorOf(key)
  for (const a of el.getAnimations({ subtree: true })) {
    if (a.effect?.getComputedTiming().iterations !== Infinity) continue
    a.startTime = start
  }
}
