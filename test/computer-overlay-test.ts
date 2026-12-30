// What the user sees of a step is the step itself: the same way, times and presses the helper plays, on every level, with the bar out of
// the way. And what makes a step quick: no wait nobody needs, fewer calls. On a fake PC; the real helper is only asked to look.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { PermissionMode } from '../src/shared/types'
import type { Capturer } from '../src/main/computer/capture'
import { viewOf, type DisplayInfo } from '../src/main/computer/geometry'
import { compileHelper, type SettleTimes, type UiNode, type WinInfo } from '../src/main/computer/helper'
import { makeRng, type Humanness } from '../src/main/computer/human'
import type { Aim } from '../src/main/computer/overlay'
import { sceneOf } from '../src/main/computer/overlay-scene'
import { clickPlan, dragPlan, later, movePlan, planEnd, scrollPlan, type Ev } from '../src/main/computer/plan'
import type { ToolResult } from '../src/main/computer/result'
import { ComputerService } from '../src/main/computer/service'
import { SkydiveRun } from '../src/main/computer/skydive-run'

const D0: DisplayInfo = { index: 0, id: 100, x: 0, y: 0, w: 1920, h: 1080, scaleFactor: 1, primary: true }
const win = (hwnd: number, title: string, exe = 'app.exe'): WinInfo => ({ hwnd, title, cls: '', pid: 1000 + hwnd, exe, path: `C:\\apps\\${exe}`, x: 0, y: 0, w: 1200, h: 900, minimized: false, maximized: false, focused: true, z: 0 })
const node = (name: string, type = 'Button'): UiNode => ({ d: 0, type, name, id: '', cls: '', x: 600, y: 300, w: 90, h: 30, enabled: true, focus: false, offscreen: false, password: false, pid: 1001 })

function rig(human: Humanness = 'fast', mode: PermissionMode = 'full') {
  const pc = { fg: win(1, 'Editor') as WinInfo, windows: undefined as WinInfo[] | undefined, focused: null as unknown, onLaunch: () => {} }
  const log: string[] = []
  const shown: { events: Ev[]; aim?: Aim }[] = []
  const settles: SettleTimes[] = []
  const slept: number[] = []
  const capturer: Capturer = {
    displays: () => [D0],
    grab: async (d, region) => ({ jpeg: Buffer.from('jpg'), view: viewOf(d, region ?? d), same: false }),
    mark: async () => {},
    settle: async (_k, _r, t) => (settles.push(t), { changed: true, still: true, ms: 1 }),
    spot: async () => 0
  }
  const svc = new ComputerService({
    input: {
      state: async () => ({ x: 10, y: 10, foreground: pc.fg, secure: false, idleMs: 1e9, virtual: { x: 0, y: 0, w: 1920, h: 1080 } }),
      idleMs: async () => 1e9,
      windows: async () => pc.windows ?? [pc.fg],
      windowAt: async () => pc.fg,
      focused: async () => pc.focused,
      find: async () => ({ nodes: [node('Save')] }),
      elementAt: async () => null,
      uiTree: async () => ({ nodes: [node('Save'), node('Name', 'Edit')], truncated: false }),
      forget: async () => {},
      abort: async () => {},
      launch: async () => (pc.onLaunch(), 5),
      play: async () => (log.push('play'), { done: 1, total: 1, reason: 'ok' })
    } as never,
    capturer,
    overlay: {
      active() {},
      say: (t) => void log.push(`say ${t}`),
      play: (events, aim) => (shown.push({ events, aim }), void log.push('draw')),
      warn: (n) => void log.push(`warn ${n}`),
      steps: (at, of) => void log.push(at ? `step ${at}/${of}` : 'steps over'),
      avoid: () => void log.push('avoid'),
      paused() {}, idle() {}, destroy() {}
    },
    host: {
      settings: () => ({ human, paste: false, trusted: [] }), trust() {}, mode: () => mode, enabled: () => true, ask: async () => 'allow', notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      self: { pid: 1, exe: 'C:\\jolty\\Jolty.exe' }
    },
    sleep: async (ms) => void slept.push(ms)
  })
  const call = (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => svc.call('a', name, args)
  return { pc, svc, call, log, shown, settles, slept }
}
const say = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')

const same = (p: { x: number; y: number }): { x: number; y: number } => p

test('a click is drawn on the way and at the moment it is played', () => {
  const r = makeRng(3)
  const way = movePlan({ x: 100, y: 100 }, { x: 900, y: 500 }, 'max', r, 40)
  const events = [...way, ...later(clickPlan('left', 2, 'max', r), planEnd(way) + 25)]
  const s = sceneOf(events, { x: 100, y: 100 }, { x: 900, y: 500, w: 80, h: 30 }, same)
  assert.ok(s.path.length <= 42, `${s.path.length} points`)
  assert.deepEqual(s.path[0], [0, 100, 100])
  assert.deepEqual(s.path.at(-1)?.slice(1), [900, 500], 'it ends on the target')
  assert.ok(s.path.every((p, i) => !i || p[0] > s.path[i - 1][0]), 'in time order')
  const downs = events.filter((e) => e[0] === 'b' && e[3] === 1).map((e) => e[1])
  assert.deepEqual(s.press.map((p) => p[0]), downs)
  assert.equal(s.drag, undefined)
  assert.deepEqual(s.aim, { x: 857, y: 482, w: 86, h: 36 }, 'around the control, not on its edge')
  assert.equal(s.end, planEnd(events))
})

test('drawn in the pixels of the display it lies on: a second monitor at 150 %', () => {
  const local = (p: { x: number; y: number }): { x: number; y: number } => ({ x: (p.x - 3840) / 1.5, y: p.y / 1.5 })
  const s = sceneOf(movePlan({ x: 3840, y: 0 }, { x: 5340, y: 900 }, 'skydive', makeRng(1)), { x: 3840, y: 0 }, { x: 5340, y: 900, w: 150, h: 60 }, local)
  assert.deepEqual(s.path.map((p) => p.slice(1)), [[0, 0], [1000, 600]])
  assert.deepEqual([s.aim?.w, s.aim?.h], [106, 46])
})

test('a drag has its two ends, scrolling its direction, a click in place a place', () => {
  const r = makeRng(5)
  for (const mode of ['fast', 'skydive', 'max'] as Humanness[]) {
    const s = sceneOf(dragPlan({ x: 10, y: 20 }, { x: 400, y: 300 }, 'left', mode, r), { x: 10, y: 20 }, undefined, same)
    assert.deepEqual([s.drag?.x0, s.drag?.y0, s.drag?.x1, s.drag?.y1], [10, 20, 400, 300], mode)
  }
  const dir = (n: number, across: boolean): number[] => {
    const w = sceneOf(scrollPlan(n, across, 'fast', r), { x: 5, y: 6 }, undefined, same).wheel
    return [w?.x ?? 0, w?.y ?? 0, w?.dx ?? 0, w?.dy ?? 0]
  }
  assert.deepEqual([dir(3, false), dir(-3, false), dir(3, true), dir(-3, true)], [[5, 6, 0, 1], [5, 6, 0, -1], [5, 6, 1, 0], [5, 6, -1, 0]])
  assert.deepEqual(sceneOf(clickPlan('left', 1, 'fast', r), { x: 7, y: 8 }, undefined, same).path, [[0, 7, 8]])
})

test('scrolling right scrolls right: Windows counts to the right as positive, down as negative', () => {
  const data = (n: number, across: boolean): number => scrollPlan(n, across, 'fast', makeRng(1))[0][2] as number
  assert.deepEqual([data(1, false), data(-1, false), data(1, true), data(-1, true)], [-120, 120, 120, -120])
})

test('every level: the bar moves away first, the picture starts with the plan, the countdown gives the line back', async () => {
  for (const human of ['fast', 'max', 'skydive'] as Humanness[]) {
    const { call, log, shown } = rig(human)
    await call('computer_screenshot')
    log.length = 0
    await call('computer_click', { name: 'Save' })
    assert.ok(log.indexOf('avoid') >= 0 && log.indexOf('avoid') < log.indexOf('draw'), human)
    // at the most human pace the hand rests on the mouse first, which is not drawn
    assert.equal(log.indexOf('draw') + 1, log.lastIndexOf('play'), `${human}: drawn right before it is played`)
    assert.deepEqual(shown.at(-1)?.aim, { x: 645, y: 315, w: 90, h: 30 })
    const warned = log.indexOf('warn 3')
    assert.equal(warned >= 0, human !== 'skydive')
    if (warned >= 0) assert.match(log.slice(warned).find((l) => l.startsWith('say')) ?? '', /Click/, 'after the seconds it says again what it does')
  }
})

test('the field that is typed into is marked, a page as large as a document is not', async () => {
  const { pc, call, shown } = rig()
  await call('computer_screenshot')
  pc.focused = { password: false, name: 'Name', x: 100, y: 200, w: 300, h: 30 }
  await call('computer_type', { text: 'Ana' })
  assert.deepEqual(shown.at(-1)?.aim, { x: 250, y: 215, w: 300, h: 30 })
  pc.focused = { password: false, name: 'Page', x: 0, y: 0, w: 1900, h: 1000 }
  await call('computer_type', { text: 'Ana' })
  assert.equal(shown.at(-1)?.aim, undefined)
})

test('a series says which step runs and waits once at its end, not twice', async () => {
  const { call, log, settles } = rig()
  await call('computer_screenshot')
  settles.length = 0
  const r = await call('computer_do', { steps: [{ do: 'click', name: 'Save' }, { do: 'type', text: 'x' }, { do: 'key', keys: 'tab' }] })
  assert.ok(!r.isError, say(r))
  assert.deepEqual(log.filter((l) => l.startsWith('step')), ['step 1/3', 'step 2/3', 'step 3/3', 'steps over'])
  assert.equal(settles.length, 3, 'after two steps, and at the end')
  assert.equal(settles.at(-1)?.minMs, 80)
  await call('computer_do', { steps: [{ do: 'focus', title: 'Editor' }] })
  assert.equal(settles.at(-1)?.minMs, 120, 'a window that comes up gets longer')
})

test('the quick levels wait briefly, the ones like a person as before', async () => {
  const min = async (human: Humanness): Promise<number | undefined> => {
    const { call, settles } = rig(human)
    await call('computer_screenshot')
    await call('computer_key', { keys: 'tab' })
    return settles.at(-1)?.minMs
  }
  assert.deepEqual([await min('skydive'), await min('fast'), await min('normal'), await min('max')], [80, 80, 200, 200])
})

test('the controls come with the picture when asked for, so a click needs one call less', async () => {
  const { pc, call } = rig()
  const r = await call('computer_screenshot', { controls: true })
  assert.match(say(r), /\[0\] Button "Save" @\(/)
  assert.equal(r.content.filter((c) => c.type === 'image').length, 1)
  assert.doesNotMatch(say(await call('computer_screenshot')), /\[0\]/)
  assert.match(say(await call('computer_do', { steps: [{ do: 'key', keys: 'tab' }], controls: true })), /\[1\] Edit "Name"/)
  // a window that must not be looked into is not listed on this way either
  pc.fg = win(2, 'KeePassXC', 'keepassxc.exe')
  assert.doesNotMatch(say(await call('computer_screenshot', { controls: true })), /\[0\]/)
})

test('how to need fewer calls is said once per message, never in Manual mode', async () => {
  const { svc, call } = rig('fast')
  assert.match(say(await call('computer_screenshot')), /computer_do/)
  assert.doesNotMatch(say(await call('computer_screenshot')), /Fewer calls/)
  svc.newTurn('a')
  assert.match(say(await call('computer_screenshot')), /Fewer calls/)
  assert.doesNotMatch(say(await rig('fast', 'ask').call('computer_screenshot')), /Fewer calls/)
})

test('a link opened in a browser that already runs is not waited for until the end, and the next steps still stop for a look', async () => {
  const { pc, call, slept, log } = rig()
  await call('computer_screenshot')
  const browser = win(9, 'News', 'browser.exe')
  pc.windows = [pc.fg, browser]
  pc.onLaunch = () => void (pc.fg = browser)
  slept.length = 0
  const r = await call('computer_do', { steps: [{ do: 'open', target: 'https://example.com' }, { do: 'key', keys: 'a' }] })
  assert.match(say(r), /No new window: "News"/)
  assert.ok(slept.length < 20, `${slept.length} looks instead of 168`)
  assert.equal(r.isError, true, 'another window came to the front: the model looks first')
  assert.equal(log.filter((l) => l === 'play').length, 0)
})

test('Stop is there on every level, Esc twice only counts for Skydive', () => {
  const log: string[] = []
  const run = new SkydiveRun({ active: (on) => void log.push(`bar ${on}`), esc: (on) => void log.push(`esc ${on}`), stop: (sid) => void log.push(`stop ${sid}`) })
  run.working('a', false)
  assert.deepEqual(log.splice(0), ['bar true'])
  run.working('b', true)
  run.working('b', true)
  run.ended('b')
  assert.deepEqual(log.splice(0), ['esc true', 'esc false'])
  run.stopAll()
  assert.deepEqual(log, ['bar false', 'stop a'])
})

test('the helper: both ways of reading the screen give a picture, and what moves by itself does not hold up a wait', { timeout: 60000 }, async (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-helper-look-'))
  const exe = await compileHelper(dir)
  const run = async (args: string[]): Promise<Record<string, unknown>[]> => {
    const child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    const at = { x: 0, y: 0, w: 640, h: 480, key: 'k' }
    const asks = [{ cmd: 'hello' }, { cmd: 'warm' }, { cmd: 'warm', looks: 1 }, { cmd: 'grab', ...at, ow: 320, oh: 240, quality: 80 }, { cmd: 'mark', ...at }, { cmd: 'settle', ...at, minMs: 0, quietMs: 0, hopeMs: 50, maxMs: 200 }, { cmd: 'spot', ...at, w: 64, h: 64 }]
    const out: Record<string, unknown>[] = []
    let buf = ''
    await new Promise<void>((resolve) => {
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        buf += d
        for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
          const m = JSON.parse(buf.slice(0, i))
          out[m.id] = m
          if (out.filter(Boolean).length === asks.length) resolve()
        }
      })
      child.once('exit', () => resolve())
      asks.forEach((a, id) => child.stdin.write(JSON.stringify({ id, ...a }) + '\n'))
    })
    child.stdin.end()
    child.kill()
    return out
  }
  try {
    for (const args of [[], ['gdi']]) {
      const r = await run(args)
      assert.ok(r.every((m) => m.ok === true), `${args}: ${JSON.stringify(r.filter((m) => m.ok !== true)).slice(0, 300)}`)
      const jpeg = Buffer.from(String(r[3].jpeg), 'base64')
      assert.deepEqual([jpeg[0], jpeg[1]], [0xff, 0xd8], `${args}: a JPEG`)
      assert.ok(Number(r[5].ms) < 1000)
    }
  } finally {
    await new Promise((r) => setTimeout(r, 200))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
