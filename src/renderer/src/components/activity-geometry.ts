// Where everything sits on the activity board (ActivityGraph.tsx): the 360 x 192 grid, the core, the tiles, and the route of every fibre
// from the core to its tile. The fibres leave the core's rim fanned out, close into one flat bus along the middle, and each lane turns off
// to its tiles with a rounded corner, like a ribbon cable on a circuit board. Lanes never cross: the top two serve the top row, the bottom
// two the bottom row, and a lane always ends before the next one turns off past it.
import { AppWindow, Bot, Brain, Cpu, FolderTree, Globe, MessageCircle, Puzzle, SquareTerminal, type LucideIcon } from 'lucide-react'
import { tr } from '@shared/i18n'

export type Node = 'you' | 'model' | 'files' | 'shell' | 'network' | 'browser' | 'agents' | 'skills' | 'memory'
export type Lane = 0 | 1 | 2 | 3
export type P = { x: number; y: number }

export interface Def {
  id: Node
  label: () => string
  icon: LucideIcon
  row: 'top' | 'bottom'
  x: number
  lane: Lane
}

export const W = 360
export const H = 192
export const TOP_Y = 32
export const BOTTOM_Y = 160
export const SPINE_Y = 96
/** half the side of a tile */
export const TILE = 14
export const NODES: Def[] = [
  { id: 'you', label: () => tr("Tu"), icon: MessageCircle, row: 'top', x: 181, lane: 0 },
  { id: 'model', label: () => tr("Model"), icon: Cpu, row: 'top', x: 232, lane: 0 },
  { id: 'skills', label: () => tr("Skilluri"), icon: Puzzle, row: 'top', x: 283, lane: 1 },
  { id: 'memory', label: () => tr("Memorie"), icon: Brain, row: 'top', x: 334, lane: 1 },
  { id: 'files', label: () => tr("Fișiere"), icon: FolderTree, row: 'bottom', x: 130, lane: 3 },
  { id: 'shell', label: () => tr("Shell"), icon: SquareTerminal, row: 'bottom', x: 181, lane: 3 },
  { id: 'network', label: () => tr("Rețea"), icon: Globe, row: 'bottom', x: 232, lane: 3 },
  { id: 'browser', label: () => tr("Browser"), icon: AppWindow, row: 'bottom', x: 283, lane: 2 },
  { id: 'agents', label: () => tr("Subagenți"), icon: Bot, row: 'bottom', x: 334, lane: 2 }
]

export const CORE: P = { x: 48, y: SPINE_Y }
/** the one light of the board, up and a little left of the middle: every orb's reflection is turned towards it */
export const LIGHT: P = { x: 150, y: -150 }
/** the core's radius, and the rim the fibres leave from */
export const CORE_R = 25
/** lanes from the top of the bus down */
export const LANE_Y = [-4.8, -1.6, 1.6, 4.8].map((d) => SPINE_Y + d)
const LANE_ANGLE = [-27, -9, 9, 27].map((a) => (a * Math.PI) / 180)
const BUS_X = 106
const CORNER = 7

const f = (n: number): string => n.toFixed(2)

/** Where a lane stops: the last tile it serves. */
export const laneEnd = (l: Lane): number => Math.max(...NODES.filter((n) => n.lane === l).map((n) => n.x))
export const tileY = (n: Def): number => (n.row === 'top' ? TOP_Y : BOTTOM_Y)
/** where a fibre meets its tile: the tile's edge facing the bus */
export const edgeY = (n: Def): number => (n.row === 'top' ? TOP_Y + TILE : BOTTOM_Y - TILE)

/** The fan out of the core into the bus, for one lane: from the rim to where the bus starts. */
function fan(l: Lane): string {
  const a = LANE_ANGLE[l]
  const r = CORE_R - 1
  const sx = CORE.x + Math.cos(a) * r
  const sy = CORE.y + Math.sin(a) * r
  const y = LANE_Y[l]
  return `M ${f(sx)} ${f(sy)} C ${f(sx + Math.cos(a) * 16)} ${f(sy + Math.sin(a) * 16)} ${f(BUS_X - 20)} ${f(y)} ${f(BUS_X)} ${f(y)}`
}

/** The turn off a lane up or down to a tile, starting on the lane `CORNER` before the tile's x. */
function turn(n: Def): string {
  const y = LANE_Y[n.lane]
  const up = n.row === 'top'
  const sweep = up ? 0 : 1
  return `L ${f(n.x - CORNER)} ${f(y)} A ${CORNER} ${CORNER} 0 0 ${sweep} ${f(n.x)} ${f(up ? y - CORNER : y + CORNER)} L ${f(n.x)} ${f(edgeY(n))}`
}

/** The whole route from the core to a tile: what a packet of light follows. */
export const ROUTES = Object.fromEntries(NODES.map((n) => [n.id, `${fan(n.lane)} ${turn(n)}`])) as Record<Node, string>

/** The drawn wires: one full route per lane (to its last tile) and a short branch for every other tile, so nothing is drawn twice. */
export const WIRES: { id: string; d: string; nodes: Node[] }[] = [
  ...([0, 1, 2, 3] as Lane[]).map((l) => {
    const last = NODES.find((n) => n.lane === l && n.x === laneEnd(l))!
    return { id: `lane${l}`, d: ROUTES[last.id], nodes: NODES.filter((n) => n.lane === l).map((n) => n.id) }
  }),
  ...NODES.filter((n) => n.x !== laneEnd(n.lane)).map((n) => {
    const y = LANE_Y[n.lane]
    return { id: `branch-${n.id}`, d: `M ${f(n.x - CORNER - 0.5)} ${f(y)} ${turn(n)}`, nodes: [n.id] }
  })
]

/** Small steps along one of the routes above (M, L, a cubic C, a quarter circle A), close enough that the bends between them are gone. */
function trace(d: string): P[] {
  const out: P[] = []
  for (const m of d.matchAll(/([MCLA])([^MCLA]+)/g)) {
    const v = m[2].trim().split(/[ ,]+/).map(Number)
    const p0 = out[out.length - 1]
    if (m[1] === 'C') {
      for (let i = 1; i <= 400; i++) {
        const t = i / 400
        const u = 1 - t
        const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
        out.push({ x: a * p0.x + b * v[0] + c * v[2] + e * v[4], y: a * p0.y + b * v[1] + c * v[3] + e * v[5] })
      }
    } else if (m[1] === 'A') {
      // radius, radius, 0, 0 (the short way), sweep, x, y: the centre is on the middle line of the chord, on the side the sweep says
      const [r, sweep, x, y] = [v[0], v[4], v[5], v[6]]
      const half = Math.hypot(x - p0.x, y - p0.y) / 2
      const h = Math.sqrt(Math.max(0, r * r - half * half)) * (sweep ? 1 : -1)
      const cx = (p0.x + x) / 2 - (h * (y - p0.y)) / (2 * half)
      const cy = (p0.y + y) / 2 + (h * (x - p0.x)) / (2 * half)
      const from = Math.atan2(p0.y - cy, p0.x - cx)
      let by = Math.atan2(y - cy, x - cx) - from
      if (sweep && by < 0) by += 2 * Math.PI
      if (!sweep && by > 0) by -= 2 * Math.PI
      const q = Math.hypot(p0.x - cx, p0.y - cy)
      for (let i = 1; i <= 100; i++) out.push({ x: cx + q * Math.cos(from + (by * i) / 100), y: cy + q * Math.sin(from + (by * i) / 100) })
    } else out.push({ x: v[0], y: v[1] })
  }
  return out
}

/**
 * The points of a route every `step` units, and its length. Computed here: asking the browser (getPointAtLength, 2300 times) held the
 * window for 100 ms the first time a conversation opened; the points are the same to 0.02 of a unit (test/activity-routes-test.ts).
 */
export function sample(d: string, step = 1): { pts: P[]; len: number } {
  const line = trace(d)
  const upTo = [0]
  for (let i = 1; i < line.length; i++) upTo.push(upTo[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y))
  const len = upTo[upTo.length - 1]
  const n = Math.max(2, Math.ceil(len / step) + 1)
  let k = 1
  const pts = Array.from({ length: n }, (_, i) => {
    const s = (len * i) / (n - 1)
    while (k < line.length - 1 && upTo[k] < s) k++
    const f = Math.min(1, (s - upTo[k - 1]) / (upTo[k] - upTo[k - 1] || 1))
    return { x: line[k - 1].x + (line[k].x - line[k - 1].x) * f, y: line[k - 1].y + (line[k].y - line[k - 1].y) * f }
  })
  return { pts, len }
}
