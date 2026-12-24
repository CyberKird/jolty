import { useStore } from '../store'
import { dust, sparks, streak } from './fx'
import { play, type Sound } from './sfx'
import { FLOORS, goal, spot, visible, WORK, type Eyes, type Goal, type Pose } from './places'
import { HIP_Y, Ragdoll, scaleRagdoll, type Ledge } from './ragdoll'
import type { Puppet } from './Rig3D'
import { dim } from './size'
import { blocked, coveredOver, forget, freeSpot, modalOpen, pathBlocked, type Spot } from './free'
import { GAGS, pickGag } from './brain-gags'

type Mode = 'ground' | 'walk' | 'jump' | 'air' | 'held' | 'dash' | 'rag'

// everything below is in px at the size he has now (size.ts): set again whenever a Brain is made
let W = 60
let H = 82
/** px from the top of the element to the feet: the stage's ground line (132 units) */
let FOOT = 132 * 0.6
/** px from the feet to the hood top, where a cursor holds him */
let GRIP = 71
/** the window's floor: his feet on its bottom edge (seated there he sits on the ground, Rig3D) */
const FLOOR = (): number => innerHeight - 7
let GRAVITY = 2600
/** px from the pelvis down to the feet when he stands (the rig's hip height) */
let HIP = HIP_Y * 0.6
let WALK = 95
let RUN = 270
function scaleToSize(): void {
  const k = dim.k
  scaleRagdoll(dim.px)
  ;[W, H, FOOT, GRIP, HIP, WALK, RUN, GRAVITY] = [60 * k, 82 * k, 132 * dim.px, 71 * k, HIP_Y * dim.px, 95 * k, 270 * k, 2600 * k]
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo)
/** a landing this fast (px/s) knocks him flat: the same fall of his own heights, so it scales with how high he is */
const HARD = (): number => 1100 * Math.sqrt(dim.k)
const calm = (): boolean => document.documentElement.classList.contains('reduce-motion')

/**
 * What Jolty does and where he goes. He stands on the top edge of real interface elements (the composer,
 * an approval card, user messages, settings cards, the window floor), walks or runs along one, jumps
 * between nearby ones and zips as a spark across far ones. The store says what is going on:
 * a running turn means typing on the composer, an approval means pointing at its card, the end of a turn
 * is a little victory jump, an error knocks him over. He can be picked up by the hood and thrown.
 * All drawing is CSS (data-pose / data-eyes on the element); this file only moves the feet point.
 */
export class Brain {
  private x = innerWidth - 80
  private y = FLOOR()
  private dir: 1 | -1 = -1
  private mode: Mode = 'ground'
  private anchor: Element | null = null
  private anchorDx = 0
  /** feet below the anchor's top (0: on it; beside the composer he stands on the chat column's floor) */
  private anchorDy = 0
  /** measured from the anchor's bottom instead: the composer's area grows upward as you type, its floor stays */
  private byBottom = false
  private pose: Pose = 'idle'
  private vx = 0
  private vy = 0
  private walkTo = 0
  private walkSpeed = WALK
  /** how fast he is walking now: it builds up from a standstill and eases off near the end */
  private wv = 0
  private stride = 0
  private jump?: { x0: number; y0: number; el: Element | null; tx: number; dy: number; t0: number; ms: number; lift: number }
  private floors: { el: Element; r: DOMRect }[] = []
  private floorsAt = 0
  private busyUntil = 0
  /** dropped somewhere by the user: stays there a while unless there is work to do */
  private freeUntil = 0
  private lastActive = performance.now()
  private pointer = { x: -1, y: -1 }
  private press?: { x: number; y: number; t: number; dragged: boolean; vx: number; vy: number; lt: number }
  private raf = 0
  /** the physical body while he is held, flung or down (ragdoll.ts); undefined on the animation */
  private rag?: Ragdoll
  private ragWorldAt = 0
  private last = performance.now()
  private timers = new Set<number>()
  private off: (() => void)[] = []
  private entered = false
  /** 1, or less while the only room left is small: he shrinks to fit (free.ts) */
  private scale = 1
  private cool = new Map<string, number>()
  private blockedSince = 0
  /** until then he stays at the window's edge: there was no clear spot (free.ts edge) */
  private edgeUntil = 0
  private stepAside = false
  private typedAt = 0
  private pokes: number[] = []
  private dodgedAt = 0
  private ran = 0
  private ptr = { x: 0, y: 0, at: 0, speed: 0 }
  /** the floor he stands on changed size (the composer grows, a panel slides): re-read his position */
  private resize = new ResizeObserver(() => this.frame())

  constructor(private el: HTMLElement, private body: Puppet, private onMenu: (e: MouseEvent) => void) {
    scaleToSize()
    this.watchStore()
    this.listen()
    this.frame()
    // jumps out of the bolt in the title bar once the page has laid out
    this.later(() => {
      const bolt = document.querySelector('.titlebar-brand .bolt')?.getBoundingClientRect()
      const home = this.home()
      this.entered = true
      if (!bolt || calm()) return this.decide()
      this.x = bolt.left + bolt.width / 2
      this.y = bolt.top + FOOT * 0.6
      this.face(1)
      this.leap(home.el, home.x, home.y)
    }, 600)
    this.blink()
    this.idleLoop()
    this.thinkLoop()
  }

  /** test hooks (Mascot.tsx offers them only with the localStorage flag jolty-mascot-debug) */
  debug = {
    pose: (pose: Pose, ms = 3000): void => this.react(pose, 'open', ms),
    gag: (name: string): void => this.gag(name),
    free: (): unknown => ({ blocked: blocked(this.x, this.y, this.scale), spot: freeSpot({ el: this.anchor, x: this.x, y: this.y, scale: this.scale }), blockedSince: this.blockedSince, busy: this.busyUntil - performance.now() }),
    state: (): { x: number; y: number; mode: Mode; pose: Pose; scale: number; goal: Pose } => ({ x: this.x, y: this.y, mode: this.mode, pose: this.pose, scale: this.scale, goal: goal().pose })
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    this.resize.disconnect()
    for (const t of this.timers) clearTimeout(t)
    for (const f of this.off) f()
  }

  // -------------------------------------------------------------------------------------------
  // what should he be doing now

  private decide = (): void => {
    if (this.mode !== 'ground' || !this.entered) return
    const now = performance.now()
    if (now < this.busyUntil) return
    const g = goal()
    const work = WORK.has(g.pose)
    if (!work && now < this.freeUntil) return
    const to = this.home(g)
    this.setScale(to.scale)
    if (this.anchor === to.el && Math.abs(to.x - this.x) < 8) return this.settle(g)
    this.travel(to, g)
  }

  /** where he belongs now, moved to the nearest place where he is not in the way (free.ts) */
  private home(g: Goal = goal()): Spot {
    const to = spot(g)
    return freeSpot({ ...to, scale: this.scale })
  }

  private setScale(k: number): void {
    if (k === this.scale) return
    this.scale = k
    this.el.style.setProperty('scale', String(k))
  }

  /** someone is in the way (a menu opened, you typed, the layout moved): out to the nearest free spot */
  private yield(): void {
    if (this.mode === 'walk') {
      this.mode = 'ground'
      this.place(this.anchor, this.x, this.y)
    }
    if (this.mode !== 'ground') return
    const g = goal()
    const to = freeSpot({ el: this.anchor, x: this.x, y: this.y, scale: this.scale })
    if (to.el === this.anchor && Math.abs(to.x - this.x) < 12 && Math.abs(to.y - this.y) < 12) return
    this.busyUntil = 0
    this.setScale(to.scale)
    this.travel(to, g)
  }

  /** every moment he is checked against what is under him: still in the way after a beat, he moves */
  private guard = (): void => {
    if (document.hidden || (this.mode !== 'ground' && this.mode !== 'walk')) return void (this.blockedSince = 0)
    // a picture, a right-click menu or a dialog over everything: he is behind it, so he stays put and quiet until it closes
    if (coveredOver() || performance.now() < this.edgeUntil) return void (this.blockedSince = 0)
    // on his way to a free spot: a turn back now would only send him to and fro
    const ok = !blocked(this.x, this.y, this.scale) || (this.mode === 'walk' && !blocked(this.walkTo, this.y, this.scale))
    if (ok) {
      // stepped aside for lack of room, and the page made room where he stands: he is back
      if (this.stepAside) this.aside(false)
      return void (this.blockedSince = 0)
    }
    const now = performance.now()
    this.blockedSince ||= now
    if (now - this.blockedSince < 280) return
    this.blockedSince = 0
    this.yield()
  }

  private settle(g: Goal): void {
    if (g.pose === 'idle' && (this.pose === 'sit' || this.pose === 'sleep')) return
    this.set(g.pose, g.eyes, g.bubble)
    if (g.pose === 'point') {
      const r = g.el?.getBoundingClientRect()
      this.face(r && r.left + r.width / 2 < this.x ? -1 : 1)
    }
  }

  /** out of sight while the window has no clear spot for him; nothing to see, nothing to click, no sound */
  private aside(on: boolean): void {
    if (on) this.edgeUntil = performance.now() + 4000
    if (on === this.stepAside) return
    this.stepAside = on
    this.el.classList.toggle('aside', on)
  }

  private travel(to: { el: Element | null; x: number; y: number; edge?: boolean }, g: Goal): void {
    // nowhere clear (a narrow window, a crowded page): he used to hop into the right corner, over the message box, and hop there
    // again every beat. He steps aside instead and looks again in a few seconds
    if (to.edge) return this.aside(true)
    this.aside(false)
    if (calm()) {
      this.place(to.el, to.x, to.y)
      return this.settle(g)
    }
    const dx = to.x - this.x
    const dist = Math.hypot(dx, to.y - this.y)
    // already there: no crouch, no jump, no landing sound for a move of a few pixels
    if (to.el === this.anchor && dist < 8) return this.settle(g)
    // walking would take him across something in the way: he jumps it instead
    if (to.el === this.anchor && Math.abs(to.y - this.y) < 4 && !pathBlocked(this.x, to.x, this.y, this.scale)) {
      this.mode = 'walk'
      this.wv = 0
      this.walkTo = to.x
      this.walkSpeed = Math.abs(dx) > 200 || g.pose !== 'idle' ? RUN : WALK
      this.face(dx < 0 ? -1 : 1)
      this.set(this.walkSpeed === RUN ? 'run' : 'walk', g.pose === 'idle' ? 'open' : g.eyes)
    } else if (dist < 560) {
      this.face(dx < 0 ? -1 : 1)
      this.leap(to.el, to.x, to.y)
    } else {
      this.dash(to.el, to.x, to.y)
    }
  }

  private leap(el: Element | null, tx: number, at?: number): void {
    const top = el ? visible(el)?.top : undefined
    const dy = top !== undefined && at !== undefined ? at - top : 0
    const ty = top !== undefined ? top + dy : FLOOR()
    const dist = Math.hypot(tx - this.x, ty - this.y)
    this.mode = 'jump'
    this.jump = { x0: this.x, y0: this.y, el, tx, dy, t0: performance.now() + 150, ms: clamp(380 + dist * 0.55, 420, 760), lift: (46 + Math.max(0, this.y - ty) * 0.6) * dim.k }
    // a beat of crouching first, then the spring
    this.set('crouch', 'happy')
  }

  private dash(el: Element | null, tx: number, ty: number): void {
    // where he stands is measured from the element's top (a wrapper's floor is not its top), re-read on arrival
    const top = el ? visible(el)?.top : undefined
    const dy = top === undefined ? 0 : ty - top
    this.mode = 'dash'
    this.set('dash', 'open')
    play('zap')
    streak(this.x, this.y - 40, tx, ty - 40)
    this.face(tx < this.x ? -1 : 1)
    this.later(() => {
      const now = el ? visible(el)?.top : undefined
      this.place(el, tx, now === undefined ? ty : now + dy)
      play('arrive')
      this.landed(0)
    }, 170)
  }

  /** into the ragdoll: from where he stands, with this speed, or already held by the cursor */
  private ragdoll(vx: number, vy: number, stand = false, spin = 0): Ragdoll | undefined {
    if (calm()) return undefined
    try {
      const rag = new Ragdoll(this.x, this.y - HIP, this.dir, { impact: (s, x, y) => this.hit(s, x, y) }, this.body.stance(), vx, vy, 0, this.dir * spin)
      if (stand) rag.state = 'stand'
      this.rag = rag
      this.mode = 'rag'
      this.anchor = null
      this.jump = undefined
      this.resize.disconnect()
      this.body.floor(false)
      this.ragWorld(true)
      this.frame()
      return rag
    } catch {
      return undefined
    }
  }

  /** the window and the platforms around him, as the ragdoll's world */
  private ragWorld(force = false): void {
    const now = performance.now()
    if (!this.rag || (!force && now - this.ragWorldAt < 120)) return
    this.ragWorldAt = now
    const ledges: Ledge[] = [...document.querySelectorAll(FLOORS)].flatMap((el) => {
      const r = visible(el)
      return r ? [{ key: el, left: r.left, right: r.right, top: r.top }] : []
    })
    this.rag.setWorld(innerWidth, FLOOR(), ledges)
  }

  /** something hit him: a sound as hard as the blow */
  private hit(s: number, x: number, y: number): void {
    play(s > 1.2 ? 'thud' : 'land', Math.min(1, s / 2))
    if (s > 1.2) play('oof')
    if (s > 0.4) dust(x, y, Math.min(2, s))
  }

  /** the ragdoll frame: the physics, and the body that wears it */
  private stepRag(dt: number): void {
    const rag = this.rag
    if (!rag) return void (this.mode = 'ground')
    this.ragWorld()
    rag.step(dt)
    const p = rag.pose()
    this.x = p.x
    this.y = p.y + HIP
    this.body.ragdoll(p)
    const eyes: Eyes = rag.state === 'lie' ? 'dizzy' : rag.state === 'air' ? 'worried' : 'open'
    if (this.pose !== 'trip' || this.el.dataset.eyes !== eyes) this.set('trip', eyes)
    if (rag.down) this.getUp(rag)
    else if (rag.up) this.stand(rag)
  }

  /** where the floor is under him and which element it belongs to (null: the window's own floor) */
  private floorUnder(x: number, y: number): { el: Element | null; y: number } {
    const f = [...document.querySelectorAll(FLOORS)].flatMap((el) => {
      const r = visible(el)
      return r && Math.abs(r.top - y) < 10 && x > r.left + 12 && x < r.right - 12 ? [{ el, y: r.top }] : []
    })[0]
    return f ?? { el: null, y: FLOOR() }
  }

  /** lying and quiet: the animation gets him up (arms push, legs tuck, a squat, then up), from where he lies */
  private getUp(rag: Ragdoll): void {
    const p = rag.pose()
    const floor = this.floorUnder(p.x, p.y + rag.groundGap())
    this.rag = undefined
    this.body.getup(p.tilt)
    this.place(floor.el, p.x, floor.y)
    this.set('getup', 'worried')
    // what it sounds like: cloth on the floor, a push, a second push as he comes up, the feet settling
    play('rustle')
    this.later(() => play('effort'), 700)
    this.later(() => play('rustle'), 1500)
    this.later(() => play('effort'), 2300)
    this.later(() => {
      play('step')
      dust(this.x, this.y - 1, 0.5)
    }, 3000)
    this.busyUntil = performance.now() + 3200
    this.later(() => {
      if (this.pose === 'getup') this.set('idle', 'open')
      this.decide()
    }, 3200)
  }

  /** he is on his feet again: back to the animation, standing on whatever is under him */
  private stand(rag: Ragdoll): void {
    const x = this.x
    const floor = this.floorUnder(x, rag.feetY())
    this.rag = undefined
    this.body.ragdoll(null)
    this.place(floor.el, x, floor.y)
    this.set('idle', 'open')
    this.later(this.decide, 150)
  }

  /** a knock (an error, a shove): he staggers on the spot, and goes down if it is hard */
  private knock(vx: number): boolean {
    if (this.mode !== 'ground') return false
    const rag = this.ragdoll(0, 0, true)
    rag?.shove(vx)
    return Boolean(rag)
  }

  private fall(vx: number, vy: number): void {
    // thrown: the physical body takes over with the speed of the hand (a throw turns him like a tossed doll)
    if (this.ragdoll(vx, vy, false, clamp(-vx / 1100, -5, 5))) return this.set('trip', 'worried')
    this.mode = 'air'
    this.anchor = null
    this.vx = vx
    this.vy = vy
    this.floorsAt = 0
    this.set('fall', 'worried')
  }

  private place(el: Element | null, x: number, y: number): void {
    this.anchor = el
    this.x = x
    this.y = y
    const r = el?.getBoundingClientRect()
    this.anchorDx = r ? x - r.left : 0
    this.byBottom = Boolean(r && Math.abs(y - r.bottom) < Math.abs(y - r.top))
    this.anchorDy = r ? y - (this.byBottom ? r.bottom : r.top) : 0
    this.body.floor(!el || el.matches('.composer-wrap'))
    this.mode = 'ground'
    this.resize.disconnect()
    if (el) this.resize.observe(el)
  }

  private landed(speed: number): void {
    this.mode = 'ground'
    // every landing kicks up a little dust at his feet, more for a harder one
    dust(this.x, this.y - 1, speed > HARD() ? 1.6 : 0.45)
    play(speed > HARD() ? 'thud' : 'land', speed / 1800)
    if (speed > HARD()) play('oof')
    // a hard landing knocks him flat (Rig3D bounces him and picks the side he spun to), then he gets up
    if (speed > HARD()) return this.react('trip', 'dizzy', 1700)
    this.react('land', 'open', 260)
  }

  /** a short reaction; the usual behaviour resumes when it ends */
  private react(pose: Pose, eyes: Eyes, ms: number, bubble?: string): void {
    if (this.mode !== 'ground') return
    this.set(pose, eyes, bubble)
    this.busyUntil = performance.now() + ms
    this.later(this.decide, ms + 10)
  }

  /** the frame loop: movement, physics, and staying on a floor that scrolls or resizes */
  private tick = (now: number): void => {
    this.raf = 0
    const dt = Math.min(0.05, Math.max(0, now - this.last) / 1000)
    this.last = now
    if (this.mode === 'ground') this.follow()
    else if (this.mode === 'walk') this.stepWalk(dt)
    else if (this.mode === 'jump') this.stepJump(now)
    else if (this.mode === 'air') this.stepAir(dt)
    else if (this.mode === 'rag') this.stepRag(dt)
    this.look()
    this.apply()
    // standing still costs nothing: the loop only runs while he moves, events wake it for one frame
    if (this.mode === 'walk' || this.mode === 'jump' || this.mode === 'air' || this.mode === 'rag') this.frame()
  }

  private frame(): void {
    if (this.raf) return
    if (this.mode !== 'walk' && this.mode !== 'jump' && this.mode !== 'air' && this.mode !== 'rag') this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private follow(): void {
    if (!this.anchor) {
      this.y = FLOOR()
      this.x = clamp(this.x, W / 2, innerWidth - W / 2)
      return
    }
    // the card was answered or the composer replaced: hop to where he is needed; scrolled away: fall off
    if (!this.anchor.isConnected) {
      const home = this.home()
      this.setScale(home.scale)
      return calm() ? this.place(home.el, home.x, home.y) : this.leap(home.el, home.x, home.y)
    }
    const r = visible(this.anchor)
    if (!r) return this.fall(0, 0)
    this.y = (this.byBottom ? r.bottom : r.top) + this.anchorDy
    this.x = clamp(r.left + this.anchorDx, r.left + 14, r.right - 14)
  }

  private stepWalk(dt: number): void {
    this.follow()
    if (this.mode !== 'walk') return
    const left = Math.abs(this.walkTo - this.x)
    this.wv += (this.walkSpeed * clamp(left / 70, 0.3, 1) - this.wv) * (1 - Math.exp(-dt * 7))
    const step = this.wv * dt
    if (this.walkSpeed === RUN) this.ran += step
    if (left <= step + 0.4) {
      this.x = this.walkTo
      this.wv = 0
      this.place(this.anchor, this.x, this.y)
      if (this.ran > 900 * dim.k) {
        // a long sprint: he stops to catch his breath
        this.ran = 0
        play('pant')
        return this.react('tired', 'sleepy', 2200)
      }
      this.ran = 0
      this.set('idle', 'open')
      return this.decide()
    }
    this.x += step * Math.sign(this.walkTo - this.x)
    // a footfall every half stride (Rig3D's STRIDE is a whole one: 49 px a walk, 81 a run)
    this.stride += step
    if (this.stride >= (this.walkSpeed === RUN ? 40 : 24)) {
      this.stride = 0
      play('step')
    }
    const r = this.anchor?.getBoundingClientRect()
    this.anchorDx = r ? this.x - r.left : 0
  }

  private stepJump(now: number): void {
    const j = this.jump
    if (!j || now < j.t0) return
    if (this.pose === 'crouch') this.set('jump', 'happy')
    const t = Math.min(1, (now - j.t0) / j.ms)
    const top = j.el ? visible(j.el)?.top : undefined
    const ty = top !== undefined ? top + j.dy : FLOOR()
    this.x = j.x0 + (j.tx - j.x0) * t
    this.y = j.y0 + (ty - j.y0) * t - j.lift * 4 * t * (1 - t)
    if (t > 0.55 && this.pose === 'jump') this.set('fall', 'happy')
    if (t >= 1) {
      this.jump = undefined
      this.place(j.el && visible(j.el) ? j.el : null, this.x, ty)
      this.landed(0)
    }
  }

  private stepAir(dt: number): void {
    const py = this.y
    this.vy += GRAVITY * dt
    this.x += this.vx * dt
    this.y += this.vy * dt
    if (this.x < W / 2 || this.x > innerWidth - W / 2) {
      this.x = clamp(this.x, W / 2, innerWidth - W / 2)
      // a bump into the wall, by how hard he hit it
      if (Math.abs(this.vx) > 150) play('thud', Math.abs(this.vx) / 1800)
      this.vx *= -0.5
    }
    if (this.y < H && this.vy < 0) {
      this.y = H
      if (this.vy < -150) play('thud', -this.vy / 1800)
      this.vy *= -0.3
    }
    this.body.tilt(clamp(this.vx / 28, -40, 40))
    if (this.vy <= 0) return
    const now = performance.now()
    if (now - this.floorsAt > 150) {
      this.floorsAt = now
      this.floors = [...document.querySelectorAll(FLOORS)].flatMap((el) => {
        const r = visible(el)
        return r ? [{ el, r }] : []
      })
    }
    for (const f of this.floors) {
      if (py <= f.r.top + 1 && this.y >= f.r.top && this.x > f.r.left + 12 && this.x < f.r.right - 12) {
        this.place(f.el, this.x, f.r.top)
        return this.landed(this.vy)
      }
    }
    if (this.y >= FLOOR()) {
      this.place(null, this.x, FLOOR())
      this.landed(this.vy)
    }
  }

  /** the eyes follow the cursor */
  private look(): void {
    if (this.pointer.x < 0) return
    const dx = this.pointer.x - this.x
    const dy = this.pointer.y - (this.y - 50)
    this.body.look(clamp(dx / 260, -1, 1), clamp(dy / 260, -1, 1))
  }

  private placed = ''
  private moved = { at: 0, x: 0, y: 0 }
  private apply(): void {
    // his on-screen velocity, for the body's secondary motion and a throw's spin
    const now = performance.now()
    const dt = (now - this.moved.at) / 1000
    if (dt > 0.004) {
      if (dt < 0.25) this.body.motion((this.x - this.moved.x) / dt, (this.y - this.moved.y) / dt)
      Object.assign(this.moved, { at: now, x: this.x, y: this.y })
    }
    // to the device pixel, not the css one: whole css pixels made a slow walk step along the screen
    const dpr = devicePixelRatio || 1
    const snap = (v: number): number => Math.round(v * dpr) / dpr
    // `translate`, not `transform`: the shrink (`scale`, free.ts) must not scale the position too
    const t = `${snap(this.x - W / 2)}px ${snap(this.y - FOOT)}px`
    if (t !== this.placed) this.el.style.translate = this.placed = t
  }

  private set(pose: Pose, eyes: Eyes, bubble = ''): void {
    const was = this.pose
    this.pose = pose
    if (pose !== was) {
      // a sound for each change of what he does, soft and short (sfx.ts)
      const cue: Partial<Record<Pose, Sound>> = { jump: 'hop', held: 'grab', cheer: 'cheer', wave: 'hello', point: 'ding', type: 'click', read: 'click' }
      if (pose === 'type' && was !== 'type') this.keys(++this.keying)
      if (pose === 'think') play('blip')
      if (pose === 'sleep') this.snore(++this.snoring)
      if (pose === 'stretch') this.later(() => play('effort'), 500)
      if (pose === 'shrug') this.later(() => play('rustle'), 100)
      if (pose === 'fall' && was === 'held') play('whoosh', 0.8)
      else if (cue[pose]) play(cue[pose]!)
      // on the floor a seat means the stool sliding out (Rig3D)
      const seat = pose === 'sit' || pose === 'type' || pose === 'read' || pose === 'sleep'
      const wasSeat = was === 'sit' || was === 'type' || was === 'read' || was === 'sleep'
      if (seat && !wasSeat && (!this.anchor || this.anchor.matches('.composer-wrap'))) {
        this.later(() => play('scrape'), 120)
        this.later(() => play('knock'), 600)
      }
    }
    if (pose === 'zap' && was !== 'zap' && !calm()) this.later(this.crackle, 500)
    this.el.dataset.pose = pose
    this.el.dataset.eyes = eyes
    this.body.set(pose, eyes)
    const b = this.el.querySelector('.mascot-bubble')
    if (b && b.textContent !== bubble) b.textContent = bubble
    this.frame()
  }

  private face(dir: 1 | -1): void {
    this.dir = dir
    this.body.face(dir)
  }

  // -------------------------------------------------------------------------------------------
  // reacting to the app

  private watchStore(): void {
    let prev = useStore.getState()
    this.off.push(
      useStore.subscribe((s) => {
        const p = prev
        prev = s
        const id = s.activeId
        // the app's own moments, each with a reaction that fits it
        if (s.update?.state === 'ready' && p.update?.state !== 'ready') this.react('point', 'happy', 2600, '↑')
        if (s.power.armed && !p.power.armed) this.react('wave', 'sleepy', 1600, 'z')
        const toast = s.toasts.at(-1)
        if (toast && toast !== p.toasts.at(-1)) {
          if (toast.error) {
            play('worry')
            this.react('facepalm', 'worried', 1500)
          }
          // a nod: "done" (copied, saved, removed)
          else this.react('land', 'happy', 300)
        }
        if (s.page === 'chat' && !id && p.activeId) this.react('wave', 'happy', 900)
        if (s.page !== p.page || id !== p.activeId) return void this.later(this.decide, 120)
        if (!id) return
        const was = p.status[id]
        const now = s.status[id]
        if (was === 'running' && now === 'idle') {
          // done: a cheer, or now and then a thumbs-up at you
          const roll = Math.random()
          if (roll < 0.3) {
            this.react('like', 'happy', 1600)
            play('hello')
          } else if (roll < 0.5 && this.cool.get('dance')! < performance.now()) this.gag('dance')
          else this.react('cheer', 'happy', 1400)
          this.spark()
        } else if (now === 'error' && was !== 'error') this.hurt()
        else if (now !== was) this.later(this.decide, 120)
        const asks = s.permissions[id]?.length ?? 0
        if (asks !== (p.permissions[id]?.length ?? 0)) {
          // something waits for you: he waves and cries out first, then points at the card
          if (asks) this.react('wave', 'worried', 1100, '!')
          else this.later(this.decide, 120)
        }
        const list = s.transcripts[id]
        const before = p.transcripts[id]
        if (list && list !== before && list.length > (before?.length ?? 0)) {
          const item = list[list.length - 1]
          if (item.kind === 'notice' && item.level === 'error') this.react('facepalm', 'worried', 1500)
          else if (item.kind === 'tool') this.zap()
          // a new answer: he glances up at it
          else if (item.kind === 'assistant') this.body.look(this.dir * 0.2, -1)
          // your message is off: a little hop, then he gets to work
          else if (item.kind === 'user') this.react('cheer', 'happy', 450)
        }
        // a step starts or ends, a file starts being written: he switches to what the model does now
        if (now === 'running' && (list !== before || s.drafts[id] !== p.drafts[id])) this.soon()
      })
    )
  }

  /** an error: knocked backwards */
  private hurt(): void {
    // a beat of "oh no" first, then the error knocks him over
    this.react('facepalm', 'worried', 900)
    this.later(() => {
      if (this.pose === 'facepalm' && !this.knock(-this.dir * 520)) this.react('trip', 'dizzy', 1800)
    }, 850)
  }

  /** a burst from the bolt on his head: up and fanned, or (radial) outward over the upper half from that point */
  private spark(radial = false): void {
    const a = this.body.anchor('bolt')
    // he may be shrunk to fit (free.ts): the scale turns around his feet, so the bolt and the reach of the burst follow it
    sparks(this.x + a.x * this.scale, this.y + a.y * this.scale, -Math.PI / 2, radial, this.scale)
  }

  private zap(): void {
    this.body.zap()
  }

  private pending = false
  /** decide again shortly, once for a burst of store changes (a streaming step updates many times) */
  private soon(): void {
    if (this.pending) return
    this.pending = true
    this.later(() => {
      this.pending = false
      this.decide()
    }, 150)
  }

  /** a command running: the charge crackles off his bolt */
  private crackle = (): void => {
    if (this.pose !== 'zap' || this.mode !== 'ground') return
    this.body.zap()
    play('crackle')
    // the charge crackles off the bolt, outward from that one point
    this.spark(true)
    this.later(this.crackle, rand(650, 1100))
  }

  /** what he does when nothing is happening */
  private idleLoop = (): void => {
    // unhurried: something every 9 to 17 s, so he lives on the page without pulling at your eye
    this.later(this.idleLoop, rand(9000, 17000))
    if (this.mode !== 'ground' || performance.now() < this.busyUntil || calm() || this.quiet()) return
    if (goal().pose !== 'idle') return
    const now = performance.now()
    if (now - this.lastActive > 60000) return this.set('sleep', 'sleepy', 'z')
    if (this.pose === 'sleep') return
    const home = spot(goal())
    if (now > this.freeUntil && (home.el !== this.anchor || Math.abs(home.x - this.x) > 40)) return this.decide()
    if (this.pose === 'sit') return this.set('idle', 'open')
    // a gag now and then, from the ones whose cooldown is over (brain-gags.ts)
    if (Math.random() < 0.35) {
      const pick = pickGag(this.cool, now, blocked(this.x + this.dir * 70 * dim.k, this.y, this.scale))
      if (pick) return this.gag(pick.name)
    }
    const roll = Math.random()
    if (roll < 0.35) this.stroll(60, 200)
    else if (roll < 0.47) {
      // on the floor this brings out his stool (Rig3D)
      this.set('sit', 'open')
    } else if (roll < 0.58) {
      this.react('read', 'focus', 4500) // a look at his laptop
    } else if (roll < 0.67) {
      this.react('scout', 'open', 2600) // looks around
    } else if (roll < 0.74) {
      this.react('think', 'open', 3000)
    } else if (roll < 0.82) {
      // a visit: hops onto the last message on screen, sits there a while, then comes home
      const msg = [...document.querySelectorAll('.msg-user')].reverse().find((el) => visible(el))
      const r = msg && visible(msg)
      if (!msg || !r || msg === this.anchor || blocked(clamp(r.right - 60, r.left + 30, r.right - 30), r.top, this.scale)) return
      this.freeUntil = performance.now() + 14000
      this.face(r.left + 60 < this.x ? -1 : 1)
      this.leap(msg, clamp(r.right - 60, r.left + 30, r.right - 30))
    } else if (roll < 0.88) {
      this.react('stretch', 'sleepy', 2100)
    } else if (roll < 0.94) {
      this.react('shrug', 'open', 1300)
    } else if (Math.hypot(this.pointer.x - this.x, this.pointer.y - this.y) < 320) {
      this.face(this.pointer.x < this.x ? -1 : 1)
      this.react('wave', 'happy', 1400)
    }
  }

  /** the user is busy with the page (typing, a menu, a selection): nothing playful */
  private quiet(): boolean {
    const sel = getSelection()
    return modalOpen() || performance.now() - this.typedAt < 5000 || Boolean(sel && !sel.isCollapsed)
  }

  /** a gag from brain-gags.ts, with the sounds that go with it */
  private gag(name: string): void {
    const g = GAGS.find((x) => x.name === name)
    if (!g) return
    this.cool.set(g.name, performance.now() + g.cool * 1000)
    this.react(g.pose, g.eyes, g.ms, g.bubble)
    if (g.sound) for (let t = 0; t < g.ms; t += 500) this.later(() => this.pose === g.pose && play(g.sound!), t)
  }

  /** a few steps along what he stands on, where nothing is in the way */
  private stroll(min: number, max: number): void {
    const r = this.anchor?.getBoundingClientRect()
    // beside the composer he strolls in the margin only, never over the box
    const box = this.anchor?.matches('.composer-wrap') ? this.anchor.querySelector('.composer')?.getBoundingClientRect() : undefined
    const lo = box ? box.right + 30 : r ? r.left + 30 : 40
    const hi = r ? r.right - 30 : innerWidth - 40
    const to = clamp(this.x + rand(min, max) * dim.k * (Math.random() < 0.5 ? -1 : 1), lo, hi)
    if (Math.abs(to - this.x) < 30 || pathBlocked(this.x, to, this.y, this.scale)) return
    this.mode = 'walk'
    this.wv = 0
    this.walkTo = to
    this.walkSpeed = WALK
    this.face(to < this.x ? -1 : 1)
    this.freeUntil = performance.now() + 15000
    this.set('walk', 'open')
  }

  /** while he thinks he scratches his head or paces a few steps (and back: the work spot calls him home) */
  private thinkLoop = (): void => {
    this.later(this.thinkLoop, rand(7000, 12000))
    if (this.pose !== 'think' || this.mode !== 'ground' || calm() || this.quiet() || performance.now() < this.busyUntil) return
    if (Math.random() < 0.5) this.stroll(40, 90)
    else this.react('scratch', 'focus', 2300)
  }

  private blink = (): void => {
    this.later(this.blink, rand(2400, 6200))
    this.body.blink()
    // now and then twice in a row
    if (Math.random() < 0.2) this.later(() => this.body.blink(), 240)
  }

  private keying = 0
  private snoring = 0
  /** the laptop's keys while he types: short bursts of ticks, as long as he types */
  private keys = (id: number): void => {
    if (id !== this.keying || this.pose !== 'type') return
    const n = 2 + Math.floor(Math.random() * 4)
    for (let i = 0; i < n; i++) this.later(() => play('key'), i * rand(70, 110))
    this.later(() => this.keys(id), rand(420, 900))
  }
  /** and the slow breath while he sleeps */
  private snore = (id: number): void => {
    if (id !== this.snoring || this.pose !== 'sleep') return
    play('snore')
    this.later(() => this.snore(id), 3000)
  }

  // -------------------------------------------------------------------------------------------
  // the cursor: eyes follow it, a click says hello, a drag picks him up by the hood

  private listen(): void {
    // what you do in the page: approving or refusing, typing, searching, dropping files
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void): void => {
      window.addEventListener(type, fn, true)
      this.off.push(() => window.removeEventListener(type, fn, true))
    }
    let typedAt = 0
    on('click', (e) => {
      const b = (e.target as Element | null)?.closest?.('.permission .btn')
      if (!b) return
      if (b.classList.contains('danger')) {
        play('worry')
        this.react('idle', 'worried', 1200)
      }
      else this.react('cheer', 'happy', 800)
    })
    on('input', (e) => {
      const el = e.target as Element | null
      const now = performance.now()
      if (now - typedAt < 700 || !el?.closest) return
      typedAt = now
      this.typedAt = now
      // the search box: out comes the magnifying glass; the composer: he reads along as you type
      if (el.closest('.search')) this.react('search', 'focus', 1400)
      else if (el.closest('.composer') && this.mode === 'ground' && WORK.has(goal().pose) === false) this.react('idle', 'focus', 1100)
    })
    // aware of the page: he turns to what you click and glances up at what scrolls by
    on('pointerdown', (e) => {
      if (this.mode !== 'ground' || (e.target as Element | null)?.closest?.('.mascot')) return
      if (this.pose === 'idle' || this.pose === 'sit') this.face(e.clientX < this.x ? -1 : 1)
    })
    let scrolledAt = 0
    on('scroll', (e) => {
      const now = performance.now()
      if (now - scrolledAt < 400 || !(e.target as Element | null)?.closest?.('.messages')) return
      scrolledAt = now
      this.body.look(this.dir * 0.3, -1)
    })
    // dictation: a hand to his ear while you talk
    const voice = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === 'listen') this.react('scout', 'focus', 120000)
      else {
        this.busyUntil = 0
        this.decide()
      }
    }
    window.addEventListener('jolty:voice', voice)
    this.off.push(() => window.removeEventListener('jolty:voice', voice))
    on('dragenter', (e) => {
      if (e.dataTransfer?.types.includes('Files')) this.react('point', 'happy', 1600, '+')
    })
    on('drop', (e) => {
      if (e.dataTransfer?.types.includes('Files')) this.react('cheer', 'happy', 800)
    })
    const hit = this.el.querySelector('.m-hit') as SVGElement | null
    const wake = (): void => {
      if (this.pose === 'sleep' && this.mode === 'ground') this.react('land', 'open', 300)
    }
    const move = (e: PointerEvent): void => {
      this.pointer = { x: e.clientX, y: e.clientY }
      // the button was released where we could not see it (a screenshot tool, another window took the focus):
      // let go, or he stays glued to the cursor
      if (this.press && (e.buttons & 1) === 0) {
        up()
        return this.frame()
      }
      this.frame()
      this.lastActive = performance.now()
      this.chase(e)
      if (Math.hypot(e.clientX - this.x, e.clientY - this.y) < 200) wake()
      const p = this.press
      if (!p) return
      if (!p.dragged && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) {
        p.dragged = true
        // by the hood, glued to the cursor: his limbs and the hood swing with how you move him (Rig3D). A
        // ragdoll lying on the floor is picked up from where it is
        if (this.rag) {
          this.rag = undefined
          this.body.ragdoll(null)
        }
        this.mode = 'held'
        this.anchor = null
        this.jump = undefined
        this.set('held', 'worried')
      }
      if (!p.dragged) return
      const dt = Math.max(1, e.timeStamp - p.lt) / 1000
      p.vx = p.vx * 0.5 + ((e.clientX - this.x) / dt) * 0.5
      p.vy = p.vy * 0.5 + ((e.clientY + GRIP - this.y) / dt) * 0.5
      p.lt = e.timeStamp
      this.x = clamp(e.clientX, W / 2, innerWidth - W / 2)
      this.y = clamp(e.clientY + GRIP, H, FLOOR())
    }
    const down = (e: PointerEvent): void => {
      if (e.button !== 0) return
      e.preventDefault()
      hit?.setPointerCapture(e.pointerId)
      this.press = { x: e.clientX, y: e.clientY, t: e.timeStamp, dragged: false, vx: 0, vy: 0, lt: e.timeStamp }
    }
    const up = (): void => {
      const p = this.press
      this.press = undefined
      if (!p) return
      if (!p.dragged) {
        if (this.mode !== 'ground') return
        this.face(this.pointer.x < this.x ? -1 : 1)
        // poked again and again: he squirms with laughter
        const now = performance.now()
        this.pokes = [...this.pokes.filter((t) => now - t < 2500), now]
        if (this.pokes.length >= 3) {
          this.pokes = []
          play('giggle')
          return this.react('tickle', 'happy', 2200)
        }
        this.react('wave', 'happy', 1300)
        return this.spark()
      }
      this.freeUntil = performance.now() + 9000
      if (calm()) {
        this.place(null, this.x, FLOOR())
        return this.landed(0)
      }
      this.fall(clamp(p.vx, -1800, 1800), clamp(p.vy, -1800, 1800))
    }
    const menu = (e: MouseEvent): void => {
      e.stopPropagation()
      this.onMenu(e)
    }
    const vis = (): void => void this.el.classList.toggle('paused', document.hidden)
    const key = (): void => {
      this.lastActive = performance.now()
      wake()
    }
    const signal = new AbortController()
    const opts = { signal: signal.signal }
    hit?.addEventListener('pointerdown', down, opts)
    hit?.addEventListener('pointerup', up, opts)
    hit?.addEventListener('pointercancel', up, opts)
    hit?.addEventListener('lostpointercapture', up, opts)
    window.addEventListener('blur', up, opts)
    hit?.addEventListener('contextmenu', menu, opts)
    window.addEventListener('pointermove', move, { ...opts, passive: true })
    window.addEventListener('keydown', key, { ...opts, passive: true })
    document.addEventListener('visibilitychange', vis, opts)
    const nudge = (): void => this.frame()
    window.addEventListener('scroll', nudge, { ...opts, capture: true, passive: true })
    window.addEventListener('resize', nudge, opts)
    const poll = window.setInterval(nudge, 1000)
    const watch = window.setInterval(this.guard, 250)
    this.off.push(() => signal.abort(), () => clearInterval(poll), () => clearInterval(watch))
  }

  /** a cursor racing at him: a hop out of the way, rarely, and never while you work with him */
  private chase(e: PointerEvent): void {
    const now = performance.now()
    const dt = (now - this.ptr.at) / 1000
    const speed = dt > 0.004 && dt < 0.2 ? Math.hypot(e.clientX - this.ptr.x, e.clientY - this.ptr.y) / dt : 0
    this.ptr = { x: e.clientX, y: e.clientY, at: now, speed }
    if (speed < 1600 || this.mode !== 'ground' || this.press || calm() || now - this.dodgedAt < 25000 || WORK.has(this.pose) || this.quiet()) return
    if (Math.hypot(e.clientX - this.x, e.clientY - (this.y - 40 * dim.k)) > 120 * dim.k) return
    this.dodgedAt = now
    const away = e.clientX < this.x ? 1 : -1
    const to = freeSpot({ el: null, x: clamp(this.x + away * 280 * dim.k, 40, innerWidth - 40), y: FLOOR(), scale: this.scale })
    this.freeUntil = now + 8000
    this.busyUntil = 0
    play('worry')
    this.face(away)
    this.travel(to, goal())
  }

  private later(fn: () => void, ms: number): void {
    const t = window.setTimeout(() => {
      this.timers.delete(t)
      fn()
    }, ms)
    this.timers.add(t)
  }
}
