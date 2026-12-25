// The moving mark of a conversation (EngineMark.tsx) as a strip of film: every frame of a logo turning into the Joltarise bolt, of the bolt
// charging, knocking, cut in two and settling back with a spark, drawn once side by side into one small picture. The page only slides
// the strip behind a window of one frame (engine-mark.css, transform in steps), so a row at work costs no script, no layout and no paint.
//
// The turn from logo to bolt is a real change of shape. Both are read as distances to their edge and the distances are mixed: whatever
// the logo is made of (rays, holes, separate parts) flows into the bolt, and the first and last frames are exactly the two drawings.
import { AI_LOGOS, type AiLogoId } from '../assets/ai-logos'
import { DOT, LOGO_HORNS, PLAIN, type Horned } from '../assets/ai-logo-horns'

/** joltarise-symbol.svg, on its 205 x 740 field */
export const BOLT = '52,0 170,0 118,300 205,284 56,740 84,408 0,426'
const BOLT_W = 205
const BOLT_H = 740

/** Where each part of the film is, in frames. engine-mark.css names the same places. */
export const FILM = { logo: 0, bolt: 30, charge: 31, cut: 55, spark: 56, knock: 86, frames: 98 }
/** room round the logo in a frame, as a share of the logo's size: the bolt is taller than a logo and the spark flies out of it */
export const ROOM = 0.31

const isLogo = (id: string): id is AiLogoId => id in AI_LOGOS
const svgUrl = (body: string): string => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>${body}</svg>`)}")`

/** One horn, on the 24 grid the mark is drawn on: where it stands, its lean in radians, how long and how wide it is. */
type Horn = [x: number, y: number, lean: number, length: number, width: number]
/** How a mark with horns is put together: the logo a little smaller (never bent), moved so that the two together stand in the middle. */
interface HornedMark { k: number; x: number; y: number; horns: [Horn, Horn] }
/** the same for every logo, so no model looks more marked than another */
const LENGTH = 6
const WIDTH = 3.5

function hornedMark({ left, right, foot, size = 1 }: Horned): HornedMark {
  const rad = (d: number): number => (d * Math.PI) / 180
  const tip = Math.min(...[left, right].map(([, y, lean]) => y - (LENGTH * size * Math.cos(rad(lean))) / 0.84))
  const k = Math.min(0.92, Math.max(0.78, 23 / (foot - tip)))
  const x = 12 - 12 * k
  const y = 12 - (k * (tip + foot)) / 2
  const horn = ([hx, hy, lean]: Horned['left']): Horn => [hx * k + x, hy * k + y, rad(lean), LENGTH * size, WIDTH * size]
  return { k, x, y, horns: [horn(left), horn(right)] }
}
const marks = new Map<string, HornedMark>()
export function hornsOf(id: string): HornedMark {
  let m = marks.get(id)
  if (!m) marks.set(id, (m = hornedMark(isLogo(id) ? (LOGO_HORNS[id] ?? PLAIN) : DOT)))
  return m
}
/** The bolt between its horns: smaller still, for it is taller than a logo; they stand on the two corners of its top. */
const ON_BOLT: HornedMark = { k: 0.64, x: 4.3, y: 8.6, horns: [[10.7, 5.5, -0.52, 5.4, 2.7], [14, 5.5, 0.52, 5.4, 2.7]] }

/** A horn grows out of the edge it stands on and bows outwards, its tip turning up. */
function hornPath([x, y, lean, length, width]: Horn): string {
  const [ux, uy] = [Math.sin(lean), -Math.cos(lean)]
  const [px, py] = [Math.cos(lean), Math.sin(lean)]
  const bow = Math.sign(lean) * length * 0.16
  const p = (up: number, side: number): string => `${+(x + ux * up + px * side).toFixed(2)} ${+(y + uy * up + py * side).toFixed(2)}`
  const w = width / 2
  return `M${p(-0.7, -w)}Q${p(length * 0.48, -w * 0.62 + bow)} ${p(length, 0)}Q${p(length * 0.42, w * 0.62 + bow)} ${p(-0.7, w)}Z`
}
/** Both horns of a logo, as one path. */
export const hornsPath = (id: string): string => hornsOf(id).horns.map(hornPath).join('')
/** The horns alone, with nothing under them: beside a model whose maker has no logo. */
export const HORNS = hornedMark(PLAIN).horns.map(hornPath).join('')

/** The logo as an image for a CSS mask; undefined when there is none. `horned`: as it stands between its horns (a dot, with no logo). */
export function logoUrl(id: string, horned = false): string | undefined {
  if (!horned) return isLogo(id) ? svgUrl(AI_LOGOS[id]) : undefined
  const { k, x, y } = hornsOf(id)
  return svgUrl(`<g transform='translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${k.toFixed(4)})'>${isLogo(id) ? AI_LOGOS[id] : "<circle cx='12' cy='12' r='6.5'/>"}</g>`)
}

interface Shapes {
  logo: (g: CanvasRenderingContext2D, px: number) => void
  bolt: (g: CanvasRenderingContext2D, px: number, tilt?: number) => void
}

/** Moves the drawing of a whole frame to where it stands between the horns. */
function under(g: CanvasRenderingContext2D, px: number, { k, x, y }: HornedMark): void {
  const unit = px / (1 + ROOM * 2) / 24
  const edge = 24 * ROOM
  g.translate((x + edge - edge * k) * unit, (y + edge - edge * k) * unit)
  g.scale(k, k)
}

function shapes(id: string, horned: boolean): Shapes {
  const svg = isLogo(id) ? AI_LOGOS[id] : ''
  const rule: CanvasFillRule = svg.includes('evenodd') ? 'evenodd' : 'nonzero'
  const parts = [...svg.matchAll(/<path d='([^']+)'(?: opacity='([\d.]+)')?/g)].map((m) => ({ path: new Path2D(m[1]), alpha: Number(m[2] ?? 1) }))
  const bolt = new Path2D(`M${BOLT.replace(/ /g, 'L')}Z`)
  return {
    logo: (g, px) => {
      const size = px / (1 + ROOM * 2)
      g.save()
      if (horned) under(g, px, hornsOf(id))
      g.translate((px - size) / 2, (px - size) / 2)
      if (parts.length) {
        g.scale(size / 24, size / 24)
        for (const p of parts) {
          g.globalAlpha = p.alpha
          g.fill(p.path, rule)
        }
      } else {
        g.beginPath()
        g.arc(size / 2, size / 2, size * 0.27, 0, Math.PI * 2)
        g.fill()
      }
      g.restore()
    },
    bolt: (g, px, tilt = 0) => {
      const h = px * 0.9
      const k = h / BOLT_H
      g.save()
      if (horned) under(g, px, ON_BOLT)
      g.translate(px / 2, px / 2)
      g.rotate(tilt)
      // a hair wider than drawn at these sizes, or its waist falls between two pixels
      g.scale(k * 1.12, k)
      g.translate(-BOLT_W / 2, -BOLT_H / 2)
      g.fill(bolt)
      g.restore()
    }
  }
}

const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d', { willReadFrequently: true })!]
}

const FAR = 1e20
/** Squared distance to the nearest marked cell, one line at a time (Felzenszwalb and Huttenlocher). */
function line(f: Float64Array, n: number, at: number, step: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0
  v[0] = 0
  z[0] = -FAR
  z[1] = FAR
  for (let q = 1; q < n; q++) {
    let s: number
    do {
      const r = v[k]
      s = (f[at + q * step] + q * q - f[at + r * step] - r * r) / (2 * (q - r))
    } while (s <= z[k] && --k > -1)
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = FAR
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const r = v[k]
    d[q] = (q - r) * (q - r) + f[at + r * step]
  }
  for (let q = 0; q < n; q++) f[at + q * step] = d[q]
}
function distances(a: Uint8ClampedArray, n: number): Float32Array {
  const to = (inside: boolean): Float64Array => {
    const f = new Float64Array(n * n)
    for (let i = 0; i < n * n; i++) f[i] = a[i * 4 + 3] > 127 === inside ? 0 : FAR
    const d = new Float64Array(n)
    const v = new Int32Array(n)
    const z = new Float64Array(n + 1)
    for (let x = 0; x < n; x++) line(f, n, x, n, d, v, z)
    for (let y = 0; y < n; y++) line(f, n, y * n, 1, d, v, z)
    return f
  }
  const out = to(true)
  const inn = to(false)
  return Float32Array.from(out, (v, i) => Math.sqrt(Math.min(v, n * n)) - Math.sqrt(Math.min(inn[i], n * n)))
}

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** the knock, frame by frame, in degrees */
const LEAN = [5, 11, 15, 8, -3, 0, 4, 9, 6, -2, 0, 0]

/** The film in black on nothing; coloured afterwards. */
function draw(id: string, px: number, horned: boolean): HTMLCanvasElement {
  const s = shapes(id, horned)
  const [film, g] = canvas(px * FILM.frames, px)
  const frame = (i: number, paint: () => void): void => {
    g.save()
    g.beginPath()
    g.rect(i * px, 0, px, px)
    g.clip()
    g.translate(i * px, 0)
    paint()
    g.restore()
  }
  // the shapes in between, measured on a finer grid
  const FINE = 3
  const n = px * FINE
  const read = (paint: (c: CanvasRenderingContext2D, size: number) => void): Float32Array => {
    const [, c] = canvas(n, n)
    paint(c, n)
    return distances(c.getImageData(0, 0, n, n).data, n)
  }
  const from = read(s.logo)
  const to = read((c, size) => s.bolt(c, size))
  const between = (t: number): HTMLCanvasElement => {
    const [c, ctx] = canvas(px, px)
    const img = ctx.createImageData(px, px)
    // thin parts that do not overlap would vanish halfway: the middle keeps some body
    const body = Math.sin(Math.PI * t) * n * 0.022
    for (let y = 0; y < px; y++)
      for (let x = 0; x < px; x++) {
        let hit = 0
        for (let v = 0; v < FINE; v++)
          for (let u = 0; u < FINE; u++) {
            const i = (y * FINE + v) * n + x * FINE + u
            hit += Math.min(1, Math.max(0, 0.5 - (from[i] * (1 - t) + to[i] * t - body)))
          }
        img.data[(y * px + x) * 4 + 3] = Math.round((hit / (FINE * FINE)) * 255)
      }
    ctx.putImageData(img, 0, 0)
    return c
  }

  frame(FILM.logo, () => s.logo(g, px))
  const steps: HTMLCanvasElement[] = []
  for (let i = 1; i < FILM.bolt; i++) {
    steps[i] = between(ease(i / FILM.bolt))
    frame(i, () => g.drawImage(steps[i], 0, 0))
  }
  frame(FILM.bolt, () => s.bolt(g, px))

  // charging: it fills from its point upwards along a slanted edge, holds, and lets go
  const CHARGE = FILM.cut - FILM.charge
  for (let i = 0; i < CHARGE; i++) {
    const up = Math.min(1, i / 15)
    const low = 0.4
    frame(FILM.charge + i, () => {
      g.globalAlpha = i >= 19 ? 1 - ((1 - low) * (i - 18)) / (CHARGE - 18) : low
      s.bolt(g, px)
      if (i < 19) {
        const y = px * (0.97 - 0.96 * (1 - (1 - up) ** 1.7))
        g.beginPath()
        g.moveTo(0, y + px * 0.1)
        g.lineTo(px, y - px * 0.1)
        g.lineTo(px, px)
        g.lineTo(0, px)
        g.clip()
        g.globalAlpha = 1
        s.bolt(g, px)
      }
    })
  }

  // cut in two: a clean slanted cut, the lower half slipped
  frame(FILM.cut, () => {
    const cut = (upper: boolean): void => {
      g.save()
      g.translate(upper ? -px * 0.05 : px * 0.07, upper ? -px * 0.035 : px * 0.035)
      g.beginPath()
      const a = px * 0.56
      const b = px * 0.4
      g.moveTo(0, a)
      g.lineTo(px, b)
      g.lineTo(px, upper ? 0 : px)
      g.lineTo(0, upper ? 0 : px)
      g.clip()
      s.bolt(g, px)
      g.restore()
    }
    cut(true)
    cut(false)
  })

  // settling: the way back to the logo, with a few needles thrown out, as on the brand's crest
  const SPARK = FILM.knock - FILM.spark
  for (let i = 0; i < SPARK; i++) {
    const t = i / (SPARK - 1)
    const at = Math.round((1 - Math.min(1, t * 1.25)) * FILM.bolt)
    frame(FILM.spark + i, () => {
      if (at <= 0) s.logo(g, px)
      else if (at >= FILM.bolt) s.bolt(g, px)
      else g.drawImage(steps[at], 0, 0)
      const near = px * (0.2 + 0.26 * (1 - (1 - t) ** 3))
      const len = px * 0.2 * Math.sin(Math.PI * Math.min(1, t * 1.05))
      g.globalAlpha = Math.max(0, 1 - t ** 3)
      g.translate(px / 2, px / 2)
      for (const [turn, k] of [[-62, 1], [-20, 0.7], [28, 0.95], [118, 1], [160, 0.7], [208, 0.95]]) {
        g.save()
        g.rotate((turn * Math.PI) / 180)
        g.beginPath()
        g.moveTo(near, -px * 0.026)
        g.lineTo(near + len * k, 0)
        g.lineTo(near, px * 0.026)
        g.fill()
        g.restore()
      }
    })
  }

  // knocking: it leans out and hits twice, the second time softer
  for (let i = 0; i < FILM.frames - FILM.knock; i++) frame(FILM.knock + i, () => s.bolt(g, px, (LEAN[i] * Math.PI) / 180))
  return film
}

const drawn = new Map<string, HTMLCanvasElement>()
const films = new Map<string, Promise<string>>()

/** How far each frame is from the logo (0) to the bolt (1), as draw() made it: the horns go along. */
function turned(i: number): number {
  if (i < FILM.bolt) return ease(i / FILM.bolt)
  if (i < FILM.spark || i >= FILM.knock) return 1
  const t = (i - FILM.spark) / (FILM.knock - FILM.spark - 1)
  return ease(Math.round((1 - Math.min(1, t * 1.25)) * FILM.bolt) / FILM.bolt)
}
/** The horns on every frame, in their own colour: from where the logo has them onto the bolt, leaning with it when it knocks. */
function crown(g: CanvasRenderingContext2D, id: string, px: number, color: string): void {
  const from = hornsOf(id).horns
  // the colouring before this drew only inside what was there
  g.globalCompositeOperation = 'source-over'
  const unit = px / (1 + ROOM * 2) / 24
  for (let i = 0; i < FILM.frames; i++) {
    const t = turned(i)
    g.save()
    g.beginPath()
    g.rect(i * px, 0, px, px)
    g.clip()
    g.translate(i * px + unit * 24 * ROOM, unit * 24 * ROOM)
    g.scale(unit, unit)
    if (i >= FILM.knock) {
      const [cx, cy] = [12 * ON_BOLT.k + ON_BOLT.x, 12 * ON_BOLT.k + ON_BOLT.y]
      g.translate(cx, cy)
      g.rotate((LEAN[i - FILM.knock] * Math.PI) / 180)
      g.translate(-cx, -cy)
    } else if (i === FILM.cut) g.translate(-0.05 * 24 * (1 + ROOM * 2) * ON_BOLT.k, -0.035 * 24 * (1 + ROOM * 2) * ON_BOLT.k)
    g.fillStyle = color
    from.forEach((h, n) => g.fill(new Path2D(hornPath(h.map((v, q) => v + (ON_BOLT.horns[n][q] - v) * t) as Horn))))
    g.restore()
  }
}

/** The film of a logo in a colour, as an address for `background-image`. Made once; `size` is the logo's, in CSS pixels; `horns` the
 *  colour of the horns, for an uncensored model. */
export function film(id: string, color: string, size: number, horns = ''): Promise<string> {
  const px = Math.round(size * (1 + ROOM * 2) * Math.min(3, Math.max(1, window.devicePixelRatio || 1)))
  const key = `${id}|${color}|${px}|${horns}`
  let f = films.get(key)
  if (!f) {
    f = new Promise((done) => {
      const shape = `${id}|${px}|${horns ? 1 : 0}`
      let black = drawn.get(shape)
      if (!black) drawn.set(shape, (black = draw(id, px, Boolean(horns))))
      const [c, g] = canvas(black.width, black.height)
      g.drawImage(black, 0, 0)
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
      if (horns) crown(g, id, px, horns)
      c.toBlob((b) => {
        if (!b) return done('none')
        const url = URL.createObjectURL(b)
        // read before it is shown, or the first turn of a logo would begin on an empty frame
        const img = new Image()
        img.src = url
        void img.decode().catch(() => undefined).then(() => done(`url("${url}")`))
      })
    })
    films.set(key, f)
  }
  return f
}
