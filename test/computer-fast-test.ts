// Fewer trips to the model: actions answer with the picture, several steps go in one call and stop at the first surprise,
// controls are clicked by reference. None of it may loosen the gate. Everything runs on a fake PC: nothing is really pressed.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PermissionMode } from '../src/shared/types'
import { helperCapturer } from '../src/main/computer/capture-helper'
import type { Capturer } from '../src/main/computer/capture'
import { viewOf, type DisplayInfo } from '../src/main/computer/geometry'
import type { Rect, UiNode, WinInfo } from '../src/main/computer/helper'
import type { Ev } from '../src/main/computer/plan'
import { ComputerService, type AskInput } from '../src/main/computer/service'
import type { ToolResult } from '../src/main/computer/result'

const D0: DisplayInfo = { index: 0, id: 100, x: 0, y: 0, w: 3840, h: 2160, scaleFactor: 1.5, primary: true }
const D1: DisplayInfo = { index: 1, id: 101, x: 3840, y: 0, w: 1920, h: 1080, scaleFactor: 1, primary: false }
const win = (hwnd: number, title: string, exe = 'app.exe', r: Partial<Rect> = {}): WinInfo => ({ hwnd, title, cls: '', pid: 1000 + hwnd, exe, path: `C:\\apps\\${exe}`, x: 0, y: 0, w: 2000, h: 1500, ...r, minimized: false, maximized: false, focused: true, z: 0 })
const node = (type: string, name: string, r: Partial<UiNode> = {}): UiNode => ({ d: 0, type, name, id: '', cls: '', x: 600, y: 300, w: 90, h: 30, enabled: true, focus: false, offscreen: false, password: false, pid: 1001, ...r })

function rig(mode: PermissionMode = 'auto') {
  const pc = {
    fg: win(1, 'Editor') as WinInfo | null,
    /** the window under any point, when not the one in front */
    over: undefined as WinInfo | undefined,
    screen: 0,
    idle: 1e9,
    nodes: [] as UiNode[],
    found: [] as UiNode[],
    focused: null as null | { password: boolean; name: string },
    spot: 0,
    /** a change on the screen that is painted only once it was watched this long (ms) */
    late: undefined as { after: number; spot: number } | undefined,
    answer: 'allow' as 'allow' | 'deny' | 'allowSession',
    /** what each plan that is played does to the PC */
    onPlay: (_n: number, _evs: Ev[]) => {},
    broken: false
  }
  const played: Ev[][] = []
  const grabs: { display: number; region?: Rect; key?: string }[] = []
  const asked: AskInput[] = []
  const slept: number[] = []
  let shown = -1
  const capturer: Capturer = {
    displays: () => [D0, D1],
    async grab(d, region, _c, o) {
      if (pc.broken) throw new Error('locked')
      grabs.push({ display: d.index, region, key: o?.key })
      const same = o?.skipSame === true && shown === pc.screen
      shown = pc.screen
      return { jpeg: Buffer.from('jpg'), view: viewOf(d, region ?? d), same, changed: { x: 100, y: 100, w: 50, h: 50 } }
    },
    mark: async () => {},
    settle: async (_k, _r, t) => {
      if (pc.late && t.minMs >= pc.late.after) pc.spot = pc.late.spot
      return { changed: true, still: true, ms: 1 }
    },
    spot: async () => pc.spot
  }
  const svc: ComputerService = new ComputerService({
    input: {
      state: async () => ({ x: 10, y: 10, foreground: pc.fg, secure: false, idleMs: pc.idle, virtual: { x: 0, y: 0, w: 5760, h: 2160 } }),
      idleMs: async () => pc.idle,
      windows: async () => (pc.fg ? [pc.fg] : []),
      windowAt: async () => pc.over ?? pc.fg,
      focused: async () => pc.focused,
      element: async (_k: string, ref: number) => ({ element: pc.nodes[ref] ?? null, listed: pc.nodes.length, hwnd: 1 }),
      find: async () => ({ nodes: pc.found }),
      elementAt: async () => node('Button', 'OK'),
      uiTree: async () => ({ nodes: pc.nodes, truncated: false }),
      forget: async () => {},
      abort: async () => {},
      play: async (evs: Ev[]) => {
        played.push(evs)
        pc.onPlay(played.length, evs)
        return { done: 1, total: 1, reason: 'ok' }
      }
    } as never,
    capturer,
    overlay: { active() {}, say() {}, paused() {}, idle() {}, destroy() {} },
    host: {
      settings: () => ({ human: 'fast', paste: false, trusted: [] }),
      trust() {},
      mode: () => mode,
      enabled: () => true,
      ask: async (_sid, q) => (asked.push(q), pc.answer),
      notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      self: { pid: 1, exe: 'C:\\jolty\\Jolty.exe' }
    },
    sleep: async (ms) => void slept.push(ms)
  })
  const call = (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => svc.call('a', name, args)
  return { pc, svc, call, played, grabs, asked, slept }
}
const say = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
const pics = (r: ToolResult): number => r.content.filter((c) => c.type === 'image').length
const pressedAt = (evs: Ev[]): [number, number] => {
  const m = evs.filter((e) => e[0] === 'm').at(-1) as ['m', number, number, number]
  return [m[2], m[3]]
}

test('an action answers with the new screen, and its coordinates work for the next one', async () => {
  const { pc, call, grabs } = rig()
  pc.onPlay = () => void pc.screen++
  await call('computer_screenshot')
  const r = await call('computer_click', { x: 100, y: 100 })
  assert.equal(pics(r), 1)
  assert.match(say(r), /Clicked \(left\) at \(100, 100\)[\s\S]*coordinates as before[\s\S]*Changed since/)
  assert.equal(grabs.length, 2)
  const next = await call('computer_click', { x: 200, y: 100 })
  assert.equal(next.isError, undefined)
})

test('nothing changed: said in words, without a picture', async () => {
  const { call } = rig()
  await call('computer_screenshot')
  const r = await call('computer_click', { x: 100, y: 100 })
  assert.equal(pics(r), 0)
  assert.match(say(r), /Nothing on the screen changed/)
})

test('look: false, a model that never took a screenshot, and Manual mode get words only', async () => {
  const a = rig()
  await a.call('computer_screenshot')
  assert.equal(pics(await a.call('computer_key', { keys: 'tab', look: false })), 0)
  assert.equal(a.grabs.length, 1)
  const b = rig()
  await b.call('computer_windows')
  assert.equal(pics(await b.call('computer_key', { keys: 'tab' })), 0)
  assert.equal(b.grabs.length, 0)
  const c = rig('ask')
  await c.call('computer_screenshot')
  const r = await c.call('computer_click', { x: 5, y: 5 })
  assert.equal(pics(r), 0)
  assert.match(say(r), /Take a screenshot to see the result/)
  assert.equal(c.grabs.length, 1, 'no look the user did not approve')
})

test('a picture that fails does not make the action look undone', async () => {
  const { pc, call, played } = rig()
  await call('computer_screenshot')
  pc.broken = true
  const r = await call('computer_click', { x: 5, y: 5 })
  assert.equal(r.isError, undefined)
  assert.match(say(r), /Clicked.*[\s\S]*Take a screenshot/)
  assert.equal(played.length, 1)
})

test('a window that opens on the other display is shown there, and says so', async () => {
  const { pc, call, grabs } = rig()
  await call('computer_screenshot')
  pc.onPlay = () => ((pc.fg = win(2, 'Dialog', 'app.exe', { x: 4000, y: 100, w: 500, h: 300 })), void pc.screen++)
  const r = await call('computer_click', { x: 5, y: 5 })
  assert.equal(grabs.at(-1)?.display, 1)
  assert.match(say(r), /THIS picture/)
})

test('area "window" shows only the window in front, larger, and clicks land in it', async () => {
  const { pc, call, grabs, played } = rig()
  pc.fg = win(1, 'Editor', 'app.exe', { x: 1000, y: 500, w: 1000, h: 800 })
  await call('computer_screenshot', { area: 'window' })
  assert.deepEqual(grabs[0].region, { x: 1000, y: 500, w: 1000, h: 800 })
  await call('computer_click', { x: 10, y: 20 })
  assert.deepEqual(pressedAt(played[0]), [1010, 520], 'one to one, not 2.7 pixels per pixel')
})

test('the kill key during the 3 second warning stops the action that was about to start', async () => {
  const { svc, call, played } = rig()
  await call('computer_screenshot')
  const sleep = svc.sleep
  ;(svc as { sleep: typeof sleep }).sleep = async (ms) => {
    if (ms === 3000) await svc.killAll()
    return sleep(ms)
  }
  const r = await call('computer_click', { x: 5, y: 5 })
  assert.equal(r.isError, true)
  assert.equal(played.length, 0)
})

test('Stop ends a computer_do for good, even when the next message switches the tools on again at once', async () => {
  const { pc, svc, call, played } = rig()
  await call('computer_screenshot')
  pc.onPlay = () => (svc.release('a'), svc.setEnabled('a', true))
  const r = await call('computer_do', { steps: FORM })
  assert.equal(r.isError, true)
  assert.equal(played.length, 1)
  assert.equal((await call('computer_screenshot')).isError, undefined, 'the new turn works')
})

test('a control is clicked by its number exactly at its center, wherever it is now', async () => {
  const { pc, call, played } = rig()
  await call('computer_screenshot')
  pc.nodes = [node('Button', 'Save')]
  await call('computer_ui_tree')
  pc.nodes = [node('Button', 'Save', { x: 1601, y: 803, w: 41, h: 21 })]
  const r = await call('computer_click', { ref: 0 })
  assert.deepEqual(pressedAt(played[0]), [1622, 814])
  assert.match(say(r), /\[0\] Button "Save"/)
})

test('a control that is gone, disabled, hidden or covered is refused, not clicked past', async () => {
  const { pc, call, played } = rig()
  await call('computer_screenshot')
  const refuse = async (n: UiNode[], args: Record<string, unknown>, why: RegExp): Promise<void> => {
    pc.nodes = n
    pc.found = n
    const r = await call('computer_click', args)
    assert.equal(r.isError, true)
    assert.match(say(r), why)
  }
  await refuse([], { ref: 0 }, /computer_ui_tree first/)
  await refuse([node('Button', 'A')], { ref: 7 }, /no control 7/)
  await refuse([node('Button', 'A', { enabled: false })], { ref: 0 }, /disabled/)
  await refuse([node('Button', 'A', { offscreen: true })], { ref: 0 }, /not visible/)
  await refuse([], { name: 'Save' }, /No visible control named "Save"/)
  await refuse([node('Button', 'A'), node('Button', 'A', { x: 900 })], { name: 'A' }, /2 controls are named/)
  pc.over = win(9, 'On top', 'other.exe')
  await refuse([node('Button', 'A')], { name: 'A' }, /covered by "On top"/)
  assert.equal(played.length, 0)
})

test('by name: the button wins over the text inside it, and a blocked window gives no controls', async () => {
  const { pc, call, played } = rig()
  await call('computer_windows')
  pc.found = [node('Text', 'Save', { x: 610 }), node('Button', 'Save')]
  assert.equal((await call('computer_click', { name: 'Save' })).isError, undefined)
  assert.deepEqual(pressedAt(played[0]), [645, 315])
  pc.fg = win(3, 'Vault', 'KeePass.exe')
  await call('computer_windows')
  assert.match(say(await call('computer_click', { name: 'Save' })), /password manager/)
  assert.equal(played.length, 1)
})

test('by name: a program that lists its controls only once it is asked is asked again, a missing name still says so', async () => {
  const { pc, call, played, slept } = rig()
  await call('computer_windows')
  let asked = 0
  Object.defineProperty(pc, 'found', { get: () => (asked++ ? [node('Button', 'Save')] : []), configurable: true })
  assert.equal((await call('computer_click', { name: 'Save' })).isError, undefined)
  assert.equal(asked, 2)
  assert.ok(slept.includes(150))
  assert.equal(played.length, 1)
  Object.defineProperty(pc, 'found', { get: () => (asked++, []), configurable: true })
  asked = 0
  assert.match(say(await call('computer_click', { name: 'Save' })), /No visible control named "Save"/)
  assert.equal(asked, 3)
})

const FORM = [{ do: 'click', x: 100, y: 100 }, { do: 'type', text: 'Ana' }, { do: 'key', keys: 'tab' }, { do: 'type', text: 'Pop' }]

test('computer_do runs the steps in one call, looks once, and counts every action', async () => {
  const { pc, svc, call, grabs, played, asked } = rig()
  pc.onPlay = () => void pc.screen++
  await call('computer_screenshot')
  const r = await call('computer_do', { steps: FORM })
  assert.equal(r.isError, undefined)
  assert.equal(played.length, 4)
  assert.equal(grabs.length, 2)
  assert.equal(pics(r), 1)
  assert.equal(svc.session('a').acts, 4)
  assert.equal(asked.length, 4, 'an "only this time" yes is asked again for each step, as for single calls')
})

test('computer_do stops when another window comes to the front, unless that window was expected', async () => {
  const { pc, call, played } = rig()
  await call('computer_screenshot')
  pc.onPlay = (n) => void (n === 1 && (pc.fg = win(2, 'Save As')))
  const steps = [{ do: 'key', keys: 'ctrl+s' }, { do: 'type', text: 'a.txt' }]
  const r = await call('computer_do', { steps })
  assert.equal(r.isError, true)
  assert.match(say(r), /Stopped after step 1.*"Save As"/s)
  assert.equal(played.length, 1)

  const b = rig()
  await b.call('computer_screenshot')
  b.pc.onPlay = (n) => void (n === 1 && (b.pc.fg = win(2, 'Save As')))
  const ok = await b.call('computer_do', { steps: [{ ...steps[0], expect_window: 'save as' }, steps[1]] })
  assert.equal(ok.isError, undefined)
  assert.equal(b.played.length, 2)
})

test('computer_do stops when the spot changed, cannot be compared, or the user took the mouse', async () => {
  for (const [set, why] of [[(p: ReturnType<typeof rig>['pc']) => (p.spot = 0.6), /no longer looks/], [(p) => (p.spot = -1), /could not be compared/], [(p) => (p.idle = -1), /user touched/]] as [(p: ReturnType<typeof rig>['pc']) => unknown, RegExp][]) {
    const { pc, call, played, grabs } = rig()
    await call('computer_screenshot')
    pc.onPlay = () => void set(pc)
    const r = await call('computer_do', { steps: [{ do: 'click', x: 10, y: 10 }, { do: 'click', x: 300, y: 300 }] })
    assert.equal(r.isError, true)
    assert.match(say(r), why)
    assert.equal(played.length, 1)
    if (pc.idle < 0) assert.equal(grabs.length, 1, 'not even a look once the user has the mouse')
  }
})

test('computer_do sees a change that is painted a moment after the click that caused it', async () => {
  const { pc, call, played } = rig()
  await call('computer_screenshot')
  // as in the live probe: the quick wait after the first click ends on the hover, the page moves only later
  pc.onPlay = () => void (pc.late = { after: 100, spot: 0.6 })
  const r = await call('computer_do', { steps: [{ do: 'click', x: 10, y: 10 }, { do: 'click', x: 300, y: 300 }] })
  assert.match(say(r), /no longer looks/)
  assert.equal(played.length, 1)
})

test('inside computer_do blocked windows, secret fields, refusals and the action limit hold for every step', async () => {
  const click = { do: 'click', x: 10, y: 10 }
  const a = rig('full')
  await a.call('computer_screenshot')
  a.pc.onPlay = () => void (a.pc.over = win(5, 'My bank - payment', 'browser.exe'))
  assert.match(say(await a.call('computer_do', { steps: [click, click] })), /Step 2.*banking or payment/s)
  assert.equal(a.played.length, 1)

  const b = rig('full')
  await b.call('computer_screenshot')
  b.pc.onPlay = () => void (b.pc.focused = { password: true, name: 'x' })
  assert.match(say(await b.call('computer_do', { steps: [click, { do: 'type', text: 'abc' }] })), /holds a password/)
  assert.equal(b.played.length, 1)

  const c = rig()
  await c.call('computer_screenshot')
  c.pc.answer = 'deny'
  assert.match(say(await c.call('computer_do', { steps: [click, click] })), /declined/)
  assert.equal(c.played.length, 0)

  const d = rig('full')
  await d.call('computer_screenshot')
  d.svc.session('a').acts = 149
  assert.match(say(await d.call('computer_do', { steps: [click, click] })), /Action limit/)
  assert.equal(d.played.length, 1)
})

test('a text too long for one call stops computer_do before the next step', async () => {
  const { pc, svc, call, played } = rig()
  const settings = svc.host.settings()
  svc.host.settings = () => ({ ...settings, human: 'max' })
  await call('computer_screenshot')
  pc.focused = null
  const r = await call('computer_do', { steps: [{ do: 'type', text: 'word and '.repeat(400) }, { do: 'key', keys: 'enter' }] })
  assert.equal(r.isError, true)
  assert.match(say(r), /only the first \d+ of 3600 characters/)
  assert.equal(played.flat().some((e) => e[0] === 'k' && e[2] === 0x0d), false, 'no Enter after half a text')
})

test('computer_do: not in Manual or Plan mode, and a bad step means nothing runs', async () => {
  for (const mode of ['ask', 'plan'] as const) {
    const { call, played } = rig(mode)
    await call('computer_screenshot')
    assert.equal((await call('computer_do', { steps: FORM })).isError, true)
    assert.equal(played.length, 0)
  }
  const { call, played } = rig()
  await call('computer_screenshot')
  for (const bad of [{ do: 'open_app', target: 'calc' }, { do: 'clipboard' }, { do: 'key', keys: 'a', text: 'b' }, { do: 'computer_do' }]) {
    const r = await call('computer_do', { steps: [FORM[0], bad] })
    assert.match(say(r), /Step 2: .*Nothing was run/)
  }
  assert.equal(played.length, 0)
})

test('the helper capture falls back to Electron when it fails or sees a black screen', async () => {
  const used: string[] = []
  const fallback: Capturer = { displays: () => [D0], grab: async (d) => (used.push('electron'), { jpeg: Buffer.from('e'), view: viewOf(d) }) }
  const make = (grab: () => Promise<unknown>): Capturer => helperCapturer({ grab, mark: async () => {}, settle: async () => ({}), spot: async () => 0 } as never, fallback)
  await make(async () => { throw new Error('gone') }).grab(D0, undefined, undefined, { key: 'a' })
  await make(async () => ({ black: 1 })).grab(D0, undefined, undefined, { key: 'a' })
  assert.deepEqual(used, ['electron', 'electron'])
  const ok = await make(async () => ({ jpeg: Buffer.from('h').toString('base64'), changed: { share: 0 } })).grab(D0, undefined, undefined, { key: 'a' })
  assert.equal(ok.jpeg.toString(), 'h')
  const { width, height, scale } = viewOf(D0)
  assert.deepEqual([ok.view.width, ok.view.height, ok.view.scale], [width, height, scale], 'the same size and scale as before')
})
