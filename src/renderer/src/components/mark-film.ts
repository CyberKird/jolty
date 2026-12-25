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
/** The logo as an image for a CSS mask; undefined when there is none. */
export function logoUrl(id: string): string | undefined {
  return isLogo(id) ? `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>${AI_LOGOS[id]}</svg>`)}")` : undefined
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

/** The film of a logo in a colour, as an address for `background-image`. Made once; `size` is the logo's, in CSS pixels. */
export function film(id: string, color: string, size: number): Promise<string> {
  const px = Math.round(size * (1 + ROOM * 2) * Math.min(3, Math.max(1, window.devicePixelRatio || 1)))
  const key = `${id}|${color}|${px}`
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
