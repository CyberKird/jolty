// The glass spheres on the page (Liquid.tsx): one WebGL context for all of them, each copied into a small canvas of its own. It draws only
// when something changes: a level that moved, a new theme, the surface still swinging, or a conversation at work (then at WORK_FPS). A
// sphere out of sight, a hidden window and a surface at rest cost nothing at all.
import { themeOf } from '@shared/themes'
import { FRAG, VERT } from './glass-orb-shader'

type RGB = [number, number, number]
export interface Look {
  /** radius of the hollow (the rest is glass) */
  hollow: number
  dense: number
  milk: number
  gloss: number
}
/** The three looks that were compared (test/activity-gallery, mode=orbs); the page uses `crystal`. */
export const LOOKS = {
  thin: { hollow: 0.93, dense: 0.55, milk: 0.62, gloss: 0.8 },
  crystal: { hollow: 0.86, dense: 0.95, milk: 0.95, gloss: 1.0 },
  heavy: { hollow: 0.76, dense: 1.5, milk: 0.8, gloss: 1.15 }
} satisfies Record<string, Look>

/** the canvas is this much wider than the sphere, for the shadow and the light it leaves under it */
export const PAD = 1.22
const WORK_FPS = 15
const MOVE_FPS = 30

// ------------------------------------------------------------------ the shared context
interface Gpu {
  gl: WebGLRenderingContext
  canvas: HTMLCanvasElement
  at: (name: string) => WebGLUniformLocation | null
}
let gpu: Gpu | null | undefined

function open(): Gpu | null {
  const canvas = document.createElement('canvas')
  // a new canvas is 300 by 150: square from the start, `draw` only looks at one side
  canvas.width = canvas.height = 64
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' })
  if (!gl) return null
  const prog = gl.createProgram()!
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      if (!gl.isContextLost()) console.warn('[orb]', gl.getShaderInfoLog(s))
      return null
    }
    gl.attachShader(prog, s)
  }
  gl.bindAttribLocation(prog, 0, 'p')
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  canvas.addEventListener('webglcontextlost', () => {
    // the next picture opens a new one
    gpu = undefined
    for (const o of orbs) o.wake()
  }, { once: true })
  const names = new Map<string, WebGLUniformLocation | null>()
  return { gl, canvas, at: (n) => (names.has(n) ? names.get(n)! : (names.set(n, gl.getUniformLocation(prog, n)), names.get(n)!)) }
}

// ------------------------------------------------------------------ colours
function rgb(css: string): RGB {
  const m = css.trim().match(/^#([0-9a-f]{6})$/i)
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) as RGB
  const n = css.match(/[\d.]+/g)
  return n && n.length >= 3 ? ([n[0], n[1], n[2]].map((v) => Number(v) / 255) as RGB) : [0.83, 1, 0]
}
/** A little more colour than the ink of a warning has: a liquid that takes light goes brown otherwise. */
function vivid(c: RGB): RGB {
  const g = (c[0] + c[1] + c[2]) / 3
  const top = Math.max(...c)
  const k = c.map((v) => Math.max(0, g + (v - g) * 1.45)) as RGB
  const up = Math.max(top, 0.96) / Math.max(...k)
  return k.map((v) => Math.min(1, v * up)) as RGB
}
function colours(high: boolean): { liquid: RGB; light: number } {
  const root = document.documentElement
  const theme = themeOf(root.dataset.theme)
  // the theme's accent as a surface, not as ink: on paper the ink is a dark olive, the marker is not
  return { liquid: high ? vivid(rgb(getComputedStyle(root).getPropertyValue('--serious'))) : rgb(theme.mark.accent), light: theme.scheme === 'light' ? 1 : 0 }
}

// ------------------------------------------------------------------ one sphere
const orbs = new Set<GlassOrb>()
let ticker = 0
let lastTick = 0

const still = (): boolean => {
  const c = document.documentElement.classList
  return c.contains('low-power') || c.contains('reduce-motion')
}

export class GlassOrb {
  private ctx: CanvasRenderingContext2D | null
  private seen = true
  private dirty = true
  private level: number
  private to: number
  private speed = 0
  private tilt = [0, 0]
  private tiltSpeed = [0, 0]
  private ripple = 0
  private phase = 0
  private colour?: RGB
  private high = false
  private work = false
  private drawnAt = 0
  private nextPush = 0
  private watch: IntersectionObserver
  private look: Look = LOOKS.crystal

  constructor(private canvas: HTMLCanvasElement, private size: number, pct: number) {
    this.ctx = canvas.getContext('2d')
    this.level = this.to = pct
    this.watch = new IntersectionObserver((e) => {
      this.seen = e[e.length - 1].isIntersecting
      if (this.seen) this.wake()
    })
    this.watch.observe(canvas)
    orbs.add(this)
  }

  /** false when this PC cannot draw it: the caller shows the plain sphere instead */
  get ok(): boolean {
    if (gpu === undefined) gpu = open()
    return Boolean(gpu && this.ctx)
  }

  set(pct: number, high: boolean, work: boolean): void {
    const by = pct - this.to
    this.to = pct
    this.high = high
    this.work = work
    if (still()) this.level = pct
    else if (Math.abs(by) > 0.2) {
      // what pours in comes from one side: the surface swings with it
      const push = Math.min(1, 0.25 + Math.abs(by) / 25)
      this.tiltSpeed[0] += (by > 0 ? 1 : -1) * 2.6 * push
      this.tiltSpeed[1] += 1.1 * push
      this.ripple = Math.max(this.ripple, 0.05 * push)
    }
    this.wake()
  }

  /** a tap on the glass */
  nudge(force = 1): void {
    if (still()) return
    this.tiltSpeed[0] += 1.7 * force
    this.ripple = Math.max(this.ripple, 0.022 * force)
    this.wake()
  }

  setLook(look: Look): void {
    this.look = look
    this.wake()
  }

  wake(): void {
    this.dirty = true
    if (!ticker) ticker = requestAnimationFrame(tick)
  }

  close(): void {
    this.watch.disconnect()
    orbs.delete(this)
  }

  /** still something to move? */
  private get moving(): boolean {
    return Math.abs(this.to - this.level) > 0.05 || Math.abs(this.speed) > 0.2 || Math.hypot(...this.tilt) + Math.hypot(...this.tiltSpeed) * 0.1 > 0.006 || this.ripple > 0.003
  }

  /** Moves it to `now` and draws it when it is due; true while it wants more. */
  step(now: number): boolean {
    if (!this.seen || document.hidden) return false
    const quiet = still()
    const moving = !quiet && this.moving
    const alive = !quiet && (moving || this.work)
    // while it only idles along with the work a few pictures a second are enough
    const due = 1000 / (this.lively ? MOVE_FPS : WORK_FPS)
    if (!this.dirty && (!alive || now - this.drawnAt < due - 4)) return alive
    const dt = Math.min(0.1, this.drawnAt ? (now - this.drawnAt) / 1000 : 0.016)
    if (alive) this.move(dt, now)
    this.drawnAt = now
    this.dirty = false
    this.draw(quiet ? 1 : dt)
    return alive || this.dirty
  }

  private get lively(): boolean {
    return Math.abs(this.to - this.level) > 0.4 || Math.hypot(...this.tilt) > 0.07 || this.ripple > 0.02
  }

  private move(dt: number, now: number): void {
    if (this.work && now > this.nextPush) {
      // something is going on in there: a small push now and then, never twice the same
      this.nextPush = now + 1500 + Math.random() * 1700
      const a = Math.random() * Math.PI * 2
      this.tiltSpeed[0] += Math.cos(a) * 0.75
      this.tiltSpeed[1] += Math.sin(a) * 0.4
    }
    for (let left = dt; left > 1e-4; left -= 1 / 120) {
      const s = Math.min(left, 1 / 120)
      this.speed += ((this.to - this.level) * 26 - this.speed * 8.5) * s
      this.level += this.speed * s
      for (const i of [0, 1]) {
        // a sphere of water this size swings about once a second and a half, and calms down in three or four swings
        this.tiltSpeed[i] += (-this.tilt[i] * 46 - this.tiltSpeed[i] * 1.7) * s
        this.tilt[i] += this.tiltSpeed[i] * s
      }
      const floor = this.work ? 0.011 : 0
      this.ripple += (floor - this.ripple) * Math.min(1, s * 1.3)
      this.phase += s * 5.2
    }
    if (!this.work && !this.moving) {
      this.level = this.to
      this.speed = this.ripple = 0
      this.tilt = [0, 0]
      this.tiltSpeed = [0, 0]
    }
  }

  private draw(dt: number): void {
    if (!this.ok) return
    const { gl, canvas, at } = gpu!
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
    const px = Math.round(this.size * PAD * dpr)
    if (this.canvas.width !== px) this.canvas.width = this.canvas.height = px
    // one size for all of them would cost the small ones: the buffer only grows, each draws in its corner
    if (canvas.width < px) canvas.width = canvas.height = px
    const c = colours(this.high)
    const from = this.colour ?? c.liquid
    const k = Math.min(1, dt * 5)
    this.colour = from.map((v, i) => v + (c.liquid[i] - v) * k) as RGB
    if (this.colour.some((v, i) => Math.abs(v - c.liquid[i]) > 0.004)) this.dirty = true
    const lim = 0.55
    const l = this.look
    gl.viewport(0, 0, px, px)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform2f(at('uRes'), px, px)
    gl.uniform1f(at('uPad'), PAD)
    // an empty sphere has no puddle, a full one keeps a bubble of air
    gl.uniform1f(at('uLevel'), l.hollow * (this.level < 0.7 ? -1.3 : -0.92 + (Math.min(100, this.level) / 100) * 1.76))
    gl.uniform2f(at('uTilt'), Math.max(-lim, Math.min(lim, this.tilt[0])), Math.max(-lim, Math.min(lim, this.tilt[1])))
    gl.uniform2f(at('uWave'), this.ripple, this.phase)
    gl.uniform3f(at('uLiq'), ...this.colour)
    gl.uniform1f(at('uLight'), c.light)
    gl.uniform1f(at('uIn'), l.hollow)
    gl.uniform1f(at('uDense'), l.dense)
    gl.uniform1f(at('uMilk'), l.milk)
    gl.uniform1f(at('uGloss'), l.gloss)
    gl.uniform1f(at('uFine'), px < 90 ? 1 : px > 160 ? 0 : (160 - px) / 70)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.ctx!.clearRect(0, 0, px, px)
    this.ctx!.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, px, px)
  }
}

function tick(now: number): void {
  lastTick = now
  let more = false
  for (const o of orbs) more = o.step(now) || more
  // between two pictures a timer waits, not the screen: asking for every frame would keep the whole window at its full rate
  ticker = more ? window.setTimeout(() => (ticker = requestAnimationFrame(tick)), Math.max(1, 1000 / MOVE_FPS - 6 - (performance.now() - lastTick))) : 0
}

const wakeAll = (): void => orbs.forEach((o) => o.wake())
document.addEventListener('visibilitychange', () => !document.hidden && wakeAll())
new MutationObserver(wakeAll).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
