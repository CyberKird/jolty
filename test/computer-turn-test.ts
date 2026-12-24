// One mouse and one keyboard for all chats: one drives at a time, the others may look and are told to wait; the turn comes free
// when the driver's turn ends, when it is stopped, or after a short quiet, and nobody waits forever. On a fake PC: nothing is pressed.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { PermissionMode } from '../src/shared/types'
import { viewOf, type DisplayInfo } from '../src/main/computer/geometry'
import { ComputerService } from '../src/main/computer/service'
import type { ToolResult } from '../src/main/computer/result'
import type { WinInfo } from '../src/main/computer/helper'
import { DriveTurn, type TurnTimes } from '../src/main/computer/turn'

const D: DisplayInfo = { index: 0, id: 1, x: 0, y: 0, w: 1920, h: 1080, scaleFactor: 1, primary: true }
const fg: WinInfo = { hwnd: 1, title: 'Editor', cls: '', pid: 1001, exe: 'app.exe', path: 'C:\\apps\\app.exe', x: 0, y: 0, w: 1000, h: 800, minimized: false, maximized: false, focused: true, z: 0 }
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const say = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !ok(); i++) await pause(5)
  assert.ok(ok(), 'waited too long')
}

function rig(turn: Partial<TurnTimes> = {}, modes: Record<string, PermissionMode> = {}) {
  /** who is moving the mouse right now; `overlap`: two at once, which must never happen */
  const pc = { now: 0, overlap: false, plays: 0, playMs: 0, slow: undefined as Promise<void> | undefined, glow: 0, idle: 1e9, answer: async (): Promise<'allow' | 'deny'> => 'allow', each: false }
  const svc = new ComputerService({
    input: {
      state: async () => ({ x: 10, y: 10, foreground: fg, secure: false, idleMs: pc.idle, virtual: { x: 0, y: 0, w: 1920, h: 1080 } }),
      idleMs: async () => pc.idle,
      windows: async () => [fg],
      windowAt: async () => fg,
      focused: async () => null,
      uiTree: async () => ({ nodes: [], truncated: false }),
      forget: async () => {},
      abort: async () => {},
      focus: async () => true,
      play: async () => {
        if (++pc.now > 1) pc.overlap = true
        pc.plays++
        await (pc.slow ?? pause(pc.playMs))
        pc.now--
        return { done: 1, total: 1, reason: 'ok' }
      }
    } as never,
    capturer: { displays: () => [D], grab: async (d: DisplayInfo) => ({ jpeg: Buffer.from('x'), view: viewOf(d, d) }), settle: async () => ({ changed: true, still: true, ms: 1 }) } as never,
    overlay: { active: () => void pc.glow++, say() {}, pulse() {}, paused() {}, idle() {}, destroy() {} },
    host: {
      settings: () => ({ human: 'fast', paste: false, trusted: [] }),
      trust() {},
      mode: (sid) => modes[sid] ?? 'full',
      enabled: () => true,
      askEach: () => pc.each,
      ask: () => pc.answer(),
      notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      self: { pid: 1, exe: 'C:\\jolty\\Jolty.exe' }
    },
    sleep: async () => {},
    turn: { waitMs: 30, ...turn }
  })
  const look = (sid: string): Promise<ToolResult> => svc.call(sid, 'computer_screenshot', {})
  const click = (sid: string): Promise<ToolResult> => svc.call(sid, 'computer_click', { x: 5, y: 5 })
  return { pc, svc, look, click }
}

test('while one chat drives, another may look but not act, and is told why', async () => {
  const { pc, svc, look, click } = rig()
  await look('a')
  assert.equal((await click('a')).isError, undefined)
  const glow = pc.glow
  assert.equal((await look('b')).isError, undefined)
  assert.equal(pc.glow, glow, 'the glow on screen stays with the chat that drives')
  assert.equal((await svc.call('b', 'computer_ui_tree', {})).isError, undefined)
  assert.equal((await svc.call('b', 'computer_wait', { seconds: 0.2 })).isError, undefined)
  for (const [name, args] of [['computer_click', { x: 5, y: 5 }], ['computer_type', { text: 'x' }], ['computer_key', { keys: 'tab' }], ['computer_scroll', {}], ['computer_mouse_move', { x: 1, y: 1 }], ['computer_drag', { x: 1, y: 1, to_x: 2, to_y: 2 }], ['computer_focus_window', { id: 1 }], ['computer_open_app', { target: 'notepad' }], ['computer_clipboard', { action: 'write', text: 'x' }], ['computer_do', { steps: [{ do: 'key', keys: 'tab' }] }]] as const) {
    const r = await svc.call('b', name, args)
    assert.equal(r.isError, true, name)
    assert.match(say(r), /Another session is using the PC/, name)
  }
  assert.equal(pc.plays, 1)
  assert.equal((await click('a')).isError, undefined, 'the driver goes on')
})

test('the end of the turn, Stop and a short quiet each free the PC', async () => {
  for (const free of ['end', 'stop', 'quiet'] as const) {
    const { svc, look, click } = rig({ idleMs: free === 'quiet' ? 60 : 1e6 })
    await look('a')
    await click('a')
    assert.equal((await click('b')).isError, true, free)
    if (free === 'end') svc.turnEnded('a')
    else if (free === 'stop') svc.release('a')
    else await pause(80)
    await look('b')
    assert.equal((await click('b')).isError, undefined, free)
  }
})

test('a chat that looks between its actions keeps the turn', async () => {
  const { look, click } = rig({ idleMs: 120, waitMs: 1 })
  await look('a')
  await click('a')
  for (let i = 0; i < 6; i++) {
    await pause(40)
    await look('a')
    assert.equal((await click('b')).isError, true)
  }
})

test('after another chat drove, the old picture no longer aims a click', async () => {
  const { pc, svc, look, click } = rig()
  await look('a')
  await look('b')
  await click('a')
  svc.turnEnded('a')
  const r = await click('b')
  assert.equal(r.isError, true)
  assert.match(say(r), /used the PC since you last looked/)
  assert.equal(pc.plays, 1)
  await look('b')
  assert.equal((await click('b')).isError, undefined)
  svc.turnEnded('b')
  assert.match(say(await click('a')), /used the PC since you last looked/, 'and the other way round')
  // alone on the PC nothing is asked for again
  await look('a')
  await click('a')
  svc.turnEnded('a')
  assert.equal((await click('a')).isError, undefined)
})

test('a call that waits gets the turn as soon as it is free', async () => {
  const { svc, look, click } = rig({ waitMs: 3000 })
  await look('a')
  await click('a')
  const wait = svc.call('b', 'computer_focus_window', { id: 1 })
  await pause(50)
  svc.turnEnded('a')
  assert.equal((await wait).isError, undefined)
})

test('a stopped chat stops waiting, and its place in line is gone', async () => {
  const { svc, look, click } = rig({ waitMs: 5000 })
  await look('a')
  await click('a')
  const wait = click('b')
  await pause(30)
  const t = Date.now()
  svc.release('b')
  assert.match(say(await wait), /Stopped by the user/)
  assert.ok(Date.now() - t < 1000)
  svc.turnEnded('a')
  await look('c')
  assert.equal((await click('c')).isError, undefined)
})

test('never two at once: a chat stopped in the middle of a movement keeps the turn until the movement is over', async () => {
  const { pc, svc, look, click } = rig({ waitMs: 2000 })
  let end = (): void => {}
  pc.slow = new Promise((r) => (end = r))
  await look('a')
  const first = click('a')
  await until(() => pc.plays === 1)
  svc.release('a')
  const next = svc.call('b', 'computer_key', { keys: 'tab' })
  const seen = look('b')
  await pause(150)
  assert.equal(pc.plays, 1, 'the other one waits for the hand to rest')
  end()
  await first
  await next
  await seen
  assert.equal(pc.overlap, false)
})

test('three busy chats: nobody is shut out, nobody overlaps', async () => {
  const { pc, svc, look } = rig({ idleMs: 1e6, holdMs: 60, waitMs: 40 })
  pc.playMs = 3
  const did: Record<string, number> = { a: 0, b: 0, c: 0 }
  const end = Date.now() + 2500
  await Promise.all(
    Object.keys(did).map(async (sid) => {
      while (Date.now() < end) {
        await look(sid)
        const r = await svc.call(sid, 'computer_click', { x: 5, y: 5 })
        if (!r.isError) did[sid]++
        await pause(1)
      }
    })
  )
  assert.equal(pc.overlap, false)
  for (const [sid, n] of Object.entries(did)) assert.ok(n >= 5, `${sid} acted ${n} times`)
})

test('someone who asked and gave up holds nobody back for long', async () => {
  const t = new DriveTurn({ idleMs: 1e6, holdMs: 1e6, waitMs: 0, askedMs: 50 })
  const a = t.tryTake('a')!
  assert.equal(t.tryTake('b'), undefined)
  t.leave(a)
  t.end('a')
  assert.equal(t.tryTake('c'), undefined, 'b asked first')
  await pause(70)
  const c = t.tryTake('c')
  assert.ok(c, 'b never came back')
  t.leave(c!)
})

test('the kill key frees the turn, also in the middle of a movement', async () => {
  const { pc, svc, look, click } = rig()
  let end = (): void => {}
  pc.slow = new Promise((r) => (end = r))
  await look('a')
  const first = click('a')
  await until(() => pc.plays === 1)
  await svc.killAll()
  end()
  await first
  assert.equal((await click('a')).isError, true, 'the killed chat stays off')
  await look('b')
  assert.equal((await click('b')).isError, undefined)
})

test('the user at the mouse wins, whoever has the turn', async () => {
  const { pc, svc, look } = rig()
  await look('a')
  pc.idle = 0
  const now = Date.now
  let ahead = 0
  // the 15 seconds it waits for the user's hands
  Date.now = () => now() + (ahead += 500)
  try {
    assert.match(say(await svc.call('a', 'computer_click', { x: 5, y: 5 })), /user is using the mouse/)
  } finally {
    Date.now = now
  }
  assert.equal(pc.plays, 0)
})

test('Plan mode takes no turn, and nothing is asked about a call that cannot run now', async () => {
  const { pc, svc, look, click } = rig({}, { p: 'plan' })
  await look('p')
  assert.match(say(await click('p')), /Plan mode/)
  await look('a')
  assert.equal((await click('a')).isError, undefined)
  let asked = 0
  pc.each = true
  pc.answer = async () => (asked++, 'allow')
  assert.match(say(await click('b')), /Another session/)
  assert.equal(asked, 0)
  svc.turnEnded('a')
})
