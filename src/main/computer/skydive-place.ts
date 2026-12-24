// Where the Skydive bar goes: top middle, and out of the way of the points the pointer is about to use.
export interface Pt2 {
  x: number
  y: number
}
interface Box extends Pt2 {
  width: number
  height: number
}

const MARGIN = 10
/** room left around a point, so the bar does not end up right beside what is being clicked */
const CLEAR = 14

const near = (b: Box, p: Pt2): boolean => p.x >= b.x - CLEAR && p.y >= b.y - CLEAR && p.x < b.x + b.width + CLEAR && p.y < b.y + b.height + CLEAR

/** The spot it is on when that is free (it does not wander), else the first free one of top, bottom and the four corners. Always inside the area. */
export function freeSpot(area: Box, size: { width: number; height: number }, points: Pt2[], spot = 0): Box & { spot: number } {
  const width = Math.min(size.width, area.width)
  const height = Math.min(size.height, area.height)
  const mid = Math.round(area.x + (area.width - width) / 2)
  const left = area.x + Math.min(MARGIN, area.width - width)
  const right = area.x + Math.max(0, area.width - width - MARGIN)
  const top = area.y + Math.min(MARGIN, area.height - height)
  const bottom = area.y + Math.max(0, area.height - height - MARGIN)
  const spots = [[mid, top], [mid, bottom], [left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => ({ x, y, width, height }))
  const free = (i: number): boolean => !points.some((p) => near(spots[i], p))
  const at = free(spot) ? spot : Math.max(0, spots.findIndex((_, i) => free(i)))
  return { ...spots[at], spot: at }
}
