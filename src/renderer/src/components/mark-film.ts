// The moving mark of a conversation (EngineMark.tsx) as a strip of film: every frame of a logo turning into the Joltarise bolt, of the bolt
// charging, knocking, cut in two and settling back with a spark, drawn once side by side into one small picture. The page only slides
// the strip behind a window of one frame (engine-mark.css, transform in steps), so a row at work costs no script, no layout and no paint.
//
// The turn from logo to bolt is a real change of shape. Both are read as distances to their edge and the distances are mixed: whatever
// the logo is made of (rays, holes, separate parts) flows into the bolt, and the first and last frames are exactly the two drawings.
import { AI_LOGOS, type AiLogoId } from '../assets/ai-logos'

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

/** How the eye patch of an uncensored model sits on a logo, on its 24 grid: the middle of the patch, its size, and the tilt of the strap in
 *  degrees (it runs from edge to edge of the grid, so it goes round the head and not through the air). */
type Fit = [x: number, y: number, size: number, tilt: number]
/** Logos with a face wear it on an eye; letters and signs where they can still be told: in a counter, or on one of two halves. */
const FITS: Partial<Record<string, Fit>> = {
  // the eye of the whale, the llama, the girl, the cat, the eye that is the whole logo
  deepseek: [14.2, 11.6, 0.9, 30],
  ollama: [16.4, 11.2, 0.66, 30],
  hermes: [9.4, 11, 0.7, -30],
  longcat: [15, 13.4, 0.72, 30],
  nvidia: [10.2, 11.8, 0.86, 30],
  // the right one of two: loops, ears, panes, and the letters over the smile
  meta: [17.6, 12, 0.7, 30],
  mistral: [16.4, 11, 0.8, 30],
  microsoft: [17.4, 7.6, 0.72, 30],
  aws: [16.8, 9, 0.76, 30],
  xiaomi: [16, 11.4, 0.8, 30],
  // the middle of a ring or a star, the counter of a letter
  qwen: [12, 12.4, 0.84, 30],
  google: [11.6, 12.4, 0.92, 30],
  gemini: [12, 12, 0.74, 30],
  claude: [12, 12.4, 0.84, 30],
  openai: [12, 12.4, 0.84, 30],
  hunyuan: [12.4, 12.2, 0.9, 30],
  grok: [12, 12.4, 0.84, 30],
  ling: [10.6, 14.4, 0.84, 30],
  opencode: [12, 12, 0.8, 30],
  // between the arms of the K, its stem, its foot and its dot stay free; under the top bar of the Z
  kimi: [15.6, 12, 0.8, 30],
  moonshot: [13, 12, 0.9, 30],
  zai: [12.6, 11.6, 0.9, 30]
}
const FIT: Fit = [12.6, 12, 0.82, 30]
/** on the bolt: small, for the bolt is thin and its colour is the state */
const ON_BOLT: Fit = [12.2, 11.8, 0.68, 30]
const fitOf = (id: string): Fit => FITS[id] ?? FIT

/** The strap and the patch as one path: a thin strap on a slant and a round patch that rises above it. Few shapes, seen 15 pixels wide. */
function patchPath([x, y, size, tilt]: Fit): string {
  const a = (tilt * Math.PI) / 180
  const at = (u: number, v: number): string => `${+(x + u * Math.cos(a) - v * Math.sin(a)).toFixed(2)} ${+(y + u * Math.sin(a) + v * Math.cos(a)).toFixed(2)}`
  const p = (u: number, v: number): string => `${+(x + u * size).toFixed(2)} ${+(y + v * size).toFixed(2)}`
  const left = -(x + 0.6) / Math.cos(a)
  const right = (24.6 - x) / Math.cos(a)
  const line = -1.6 * size
  return `M${at(left, line - 1)}L${at(right, line - 1)}L${at(right, line + 1)}L${at(left, line + 1)}ZM${p(-5.4, -0.6)}C${p(-5.4, -4)} ${p(-3, -5)} ${p(0, -5)}C${p(3, -5)} ${p(5.4, -4)} ${p(5.4, -0.6)}C${p(5.4, 3.2)} ${p(3, 5.6)} ${p(0, 5.6)}C${p(-3, 5.6)} ${p(-5.4, 3.2)} ${p(-5.4, -0.6)}Z`
}
export const patchOn = (id: string): string => patchPath(fitOf(id))
/** The patch alone, with nothing under it: beside a model whose maker has no logo. */
export const PATCH = patchPath(FIT)
/** the rim cut out of the logo round the patch, so it stands apart on any background, glass too */
const RIM = 2.3

/** The logo as an image for a CSS mask; undefined when there is none. */
export function logoUrl(id: string, patch = false): string | undefined {
  if (!isLogo(id)) return undefined
  if (!patch) return svgUrl(AI_LOGOS[id])
  return svgUrl(`<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='24' height='24'><path fill='#fff' d='M0 0H24V24H0Z'/><path stroke='#000' stroke-width='${RIM}' d='${patchOn(id)}'/></mask><g mask='url(#m)'>${AI_LOGOS[id]}</g>`)
}

interface Shapes {
  logo: (g: CanvasRenderingContext2D, px: number) => void
  bolt: (g: CanvasRenderingContext2D, px: number, tilt?: number) => void
}

function shapes(id: string): Shapes {
  const svg = isLogo(id) ? AI_LOGOS[id] : ''
  const rule: CanvasFillRule = svg.includes('evenodd') ? 'evenodd' : 'nonzero'
  const parts = [...svg.matchAll(/<path d='([^']+)'(?: opacity='([\d.]+)')?/g)].map((m) => ({ path: new Path2D(m[1]), alpha: Number(m[2] ?? 1) }))
  const bolt = new Path2D(`M${BOLT.replace(/ /g, 'L')}Z`)
  return {
    logo: (g, px) => {
      const size = px / (1 + ROOM * 2)
      g.save()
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

/** The film in black on nothing; coloured afterwards. */
function draw(id: string, px: number): HTMLCanvasElement {
  const s = shapes(id)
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
  const lean = [5, 11, 15, 8, -3, 0, 4, 9, 6, -2, 0, 0]
  for (let i = 0; i < FILM.frames - FILM.knock; i++) frame(FILM.knock + i, () => s.bolt(g, px, (lean[i] * Math.PI) / 180))
  return film
}

const drawn = new Map<string, HTMLCanvasElement>()
const films = new Map<string, Promise<string>>()

/** How far each frame is from the logo (0) to the bolt (1), as draw() made it: the patch goes along. */
function turned(i: number): number {
  if (i < FILM.bolt) return ease(i / FILM.bolt)
  if (i < FILM.spark || i >= FILM.knock) return 1
  const t = (i - FILM.spark) / (FILM.knock - FILM.spark - 1)
  return ease(Math.round((1 - Math.min(1, t * 1.25)) * FILM.bolt) / FILM.bolt)
}
/** The patch on every frame, sliding from where the logo wears it to the bolt and back. */
function dress(g: CanvasRenderingContext2D, id: string, px: number, color: string): void {
  const from = fitOf(id)
  const unit = px / (1 + ROOM * 2) / 24
  for (let i = 0; i < FILM.frames; i++) {
    const k = turned(i)
    const path = new Path2D(patchPath(from.map((v, n) => v + (ON_BOLT[n] - v) * k) as Fit))
    g.save()
    g.beginPath()
    g.rect(i * px, 0, px, px)
    g.clip()
    g.translate(i * px + unit * 24 * ROOM, unit * 24 * ROOM)
    g.scale(unit, unit)
    g.globalCompositeOperation = 'destination-out'
    g.lineWidth = RIM
    g.stroke(path)
    g.fill(path)
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = color
    g.fill(path)
    g.restore()
  }
}

/** The film of a logo in a colour, as an address for `background-image`. Made once; `size` is the logo's, in CSS pixels; `patch` the
 *  colour of the eye patch, when it wears one. */
export function film(id: string, color: string, size: number, patch = ''): Promise<string> {
  const px = Math.round(size * (1 + ROOM * 2) * Math.min(3, Math.max(1, window.devicePixelRatio || 1)))
  const key = `${id}|${color}|${px}|${patch}`
  let f = films.get(key)
  if (!f) {
    f = new Promise((done) => {
      const shape = `${id}|${px}`
      let black = drawn.get(shape)
      if (!black) drawn.set(shape, (black = draw(id, px)))
      const [c, g] = canvas(black.width, black.height)
      g.drawImage(black, 0, 0)
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
      if (patch) dress(g, id, px, patch)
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
