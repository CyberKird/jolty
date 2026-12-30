// Skydive, the quickest level of computer use: no human pace, few trips to the model, its own bar, a countdown before something is
// sent or deleted. The protections of the other levels hold. Everything runs on a fake PC; the real helper is only asked what it
// would press (dryText, dryEsc), nothing is pressed.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { PermissionMode } from '../src/shared/types'
import { DEFAULT_QUICK_KEY, DEFAULT_SKYDIVE_KEY, parseHotkey, skydiveKeyOf } from '../src/shared/background'
import type { Capturer } from '../src/main/computer/capture'
import { deletes, finalClick, finalKeys, finalText } from '../src/main/computer/final'
import { viewOf, type DisplayInfo } from '../src/main/computer/geometry'
import { compileHelper, type UiNode, type WinInfo } from '../src/main/computer/helper'
import { makeRng, type Humanness } from '../src/main/computer/human'
import type { LastCall } from '../src/main/computer/overlay'
import { chordPlan, clickPlan, dragPlan, movePlan, parseCombo, planEnd, scrollPlan, simulateTyping, typePlan, type Ev } from '../src/main/computer/plan'
import type { ToolResult } from '../src/main/computer/result'
import { ComputerService, type AskInput } from '../src/main/computer/service'
import type { ScreenMark } from '../src/main/computer/skydive'
import { freeSpot } from '../src/main/computer/skydive-place'
import { SkydiveRun } from '../src/main/computer/skydive-run'
import { showValue } from '../src/shared/settings-registry'

const D0: DisplayInfo = { index: 0, id: 100, x: 0, y: 0, w: 1920, h: 1080, scaleFactor: 1, primary: true }
const win = (hwnd: number, title: string, exe = 'app.exe'): WinInfo => ({ hwnd, title, cls: '', pid: 1000 + hwnd, exe, path: `C:\\apps\\${exe}`, x: 0, y: 0, w: 1200, h: 900, minimized: false, maximized: false, focused: true, z: 0 })
const node = (name: string, type = 'Button'): UiNode => ({ d: 0, type, name, id: '', cls: '', x: 600, y: 300, w: 90, h: 30, enabled: true, focus: false, offscreen: false, password: false, pid: 1001 })

function rig(mode: PermissionMode = 'full', human: Humanness = 'skydive') {
  const pc = {
    fg: win(1, 'Editor') as WinInfo,
    windows: undefined as WinInfo[] | undefined,
    idle: 1e9,
    under: node('OK') as UiNode | null,
    focused: null as null | { password: boolean; name: string },
    screen: 0,
    onPlay: (_evs: Ev[]) => {},
    onLaunch: () => {},
    /** what the user does with the countdown, asked about every tenth of a second */
    click: (_tick: number): boolean | undefined => undefined,
    result: 'ok' as 'ok' | 'user',
    bar: true,
    human
  }
  const played: Ev[][] = []
  const asked: AskInput[] = []
  const slept: number[] = []
  const calls: LastCall[] = []
  const marks: ScreenMark[] = []
  const seen: string[] = []
  const capturer: Capturer = {
    displays: () => [D0],
    grab: async (d, region) => ({ jpeg: Buffer.from('jpg'), view: viewOf(d, region ?? d), same: false }),
    mark: async () => {},
    settle: async () => ({ changed: true, still: true, ms: 1 }),
    spot: async () => 0
  }
  const svc: ComputerService = new ComputerService({
    input: {
      state: async () => ({ x: 10, y: 10, foreground: pc.fg, secure: false, idleMs: pc.idle, virtual: { x: 0, y: 0, w: 1920, h: 1080 } }),
      idleMs: async () => pc.idle,
      windows: async () => pc.windows ?? [pc.fg],
      windowAt: async () => pc.fg,
      focused: async () => pc.focused,
      find: async (_h: number, name: string) => ({ nodes: [node(name)] }),
      elementAt: async () => pc.under,
      launch: async () => (pc.onLaunch(), 7),
      forget: async () => {},
      abort: async () => {},
      play: async (evs: Ev[]) => {
        played.push(evs)
        pc.onPlay(evs)
        return { done: 1, total: 1, reason: pc.result }
      }
    } as never,
    capturer,
    overlay: {
      active() {}, say() {}, paused() {}, idle() {}, destroy() {},
      level: (sid, on) => void seen.push(`${sid}:${on}`),
      rested: (sid) => void seen.push(`${sid}:rest`),
      show: (m) => void marks.push(m),
      confirm: (q) => {
        if (!pc.bar) return undefined
        calls.push(q)
        let tick = 0
        return { answer: () => pc.click(tick++), close: () => void seen.push('closed') }
      }
    },
    host: {
      settings: () => ({ human: pc.human, paste: false, trusted: [] }), trust() {}, mode: () => mode, enabled: () => true,
      ask: async (_sid, q) => (asked.push(q), 'allow'), notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      self: { pid: 1, exe: 'C:\\jolty\\Jolty.exe' }
    },
    sleep: async (ms) => void slept.push(ms)
  })
  const call = (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => svc.call('a', name, args)
  return { pc, svc, call, played, asked, slept, calls, marks, seen }
}
const say = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')
const pics = (r: ToolResult): number => r.content.filter((c) => c.type === 'image').length

test('no human pace: the pointer is there at once, text goes in whole, and it says the same thing', () => {
  const r = makeRng(1)
  assert.deepEqual(movePlan({ x: 5, y: 5 }, { x: 1800, y: 900 }, 'skydive', r), [['m', 0, 5, 5], ['m', 1, 1800, 900]])
  assert.ok(planEnd(clickPlan('left', 1, 'skydive', r)) <= 30)
  assert.ok(planEnd(chordPlan(parseCombo('ctrl+s'), 1, 'skydive', r)) <= 25)
  assert.ok(planEnd(scrollPlan(20, false, 'skydive', r)) < 100)
  const text = `Bună, ăîșțâ "ghilimele" 😀 și 日本語.\nRând nou\tcoloană\r\n${'x'.repeat(500)}`
  const plan = typePlan(text, 'skydive', r, true)
  assert.equal(simulateTyping(plan), text.replace('\r\n', '\n'))
  assert.ok(planEnd(plan) < 200, `${planEnd(plan)} ms for ${text.length} characters`)
  assert.ok(plan.every((e) => e[0] !== 't' || !/[\n\t]/.test(e[2])))
  assert.ok(planEnd(typePlan('y'.repeat(20000), 'skydive', r, false)) < 5000, 'the longest text fits in one call')
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i][1] >= plan[i - 1][1])
})

test('a drag still passes over what is in between', () => {
  const d = dragPlan({ x: 0, y: 0 }, { x: 800, y: 400 }, 'left', 'skydive', makeRng(1))
  assert.equal(d[0][0], 'b')
  assert.equal(d.at(-1)![0], 'b')
  const moves = d.filter((e) => e[0] === 'm')
  assert.equal(moves.length, 8)
  assert.deepEqual(moves.at(-1)!.slice(2), [800, 400])
})

test('the first action starts at once, and answers with the screen', async () => {
  const { call, slept } = rig()
  await call('computer_screenshot')
  const r = await call('computer_click', { x: 100, y: 100 })
  assert.equal(pics(r), 1)
  assert.ok(!slept.some((ms) => ms > 200), `slept ${slept}`)
})

test('the level is told to the model once per message, and only on this level', async () => {
  const { call, svc } = rig()
  assert.match(say(await call('computer_screenshot')), /Jolt mode/)
  assert.doesNotMatch(say(await call('computer_click', { x: 1, y: 1 })), /Jolt mode/)
  svc.newTurn('a')
  assert.match(say(await call('computer_screenshot')), /Jolt mode/)
  for (const h of ['max', 'normal', 'fast'] as Humanness[]) assert.doesNotMatch(say(await rig('full', h).call('computer_screenshot')), /Jolt mode/)
})

test('the other levels keep their tools; Skydive adds the drawing one, its kind of step and confirm', async () => {
  const list = async (h: Humanness): Promise<{ name: string; inputSchema: { properties: Record<string, never> } }[]> => ((await rig('full', h).svc.handle('a', { id: 1, method: 'tools/list' })) as never as { result: { tools: never[] } }).result.tools
  const [fast, sky] = [await list('fast'), await list('skydive')]
  assert.deepEqual(await list('max'), fast)
  assert.doesNotMatch(JSON.stringify(fast), /computer_show|"confirm"|"show"/)
  assert.deepEqual(sky.map((t) => t.name).filter((n) => !fast.some((t) => t.name === n)), ['computer_show'])
  for (const n of ['computer_click', 'computer_key', 'computer_type']) assert.ok(sky.find((t) => t.name === n)!.inputSchema.properties.confirm)
  assert.match(JSON.stringify(sky.find((t) => t.name === 'computer_do')), /"open","wait","show"/)
})

test('one call opens a program, says so on screen and types in it', async () => {
  const { call, pc, played, marks } = rig()
  await call('computer_screenshot')
  const note = win(2, 'Untitled', 'notepad.exe')
  pc.onLaunch = () => {
    pc.windows = [note, pc.fg]
    pc.fg = note
  }
  const r = await call('computer_do', { steps: [{ do: 'show', text: 'Deschid Notepad' }, { do: 'open', target: 'notepad' }, { do: 'type', text: 'salut' }] })
  assert.equal(r.isError, undefined, say(r))
  assert.equal(pics(r), 1)
  assert.deepEqual(marks.map((m) => m.text), ['Deschid Notepad'])
  assert.deepEqual(played.at(-1), [['t', 0, 'salut']])
})

test('drawing: at a place, as text only, and it touches nothing', async () => {
  const { call, marks, played } = rig('plan')
  await call('computer_screenshot')
  const scale = viewOf(D0).scale
  assert.equal((await call('computer_show', { text: 'aici\u0007 <b>x</b>', mark: 'circle', x: 100, y: 50, w: 20, h: 10 })).isError, undefined)
  assert.equal(marks[0].text, 'aici <b>x</b>')
  assert.deepEqual([marks[0].kind, marks[0].at!.x, marks[0].at!.y], ['circle', Math.round(100 / scale), Math.round(50 / scale)])
  assert.equal(played.length, 0)
  assert.equal((await call('computer_show', {})).isError, true)
  assert.equal((await call('computer_show', { mark: 'arrow' })).isError, true)
  assert.equal((await call('computer_show', { text: 'x', x: 99999, y: 1 })).isError, true)
})

test('sending: a countdown in every mode that acts, then it goes on by itself', async () => {
  for (const mode of ['full', 'project', 'auto', 'ask', 'autoEdit'] as PermissionMode[]) {
    const { call, pc, calls, played, slept, seen } = rig(mode)
    pc.under = node('Trimite')
    await call('computer_screenshot')
    const r = await call('computer_click', { x: 100, y: 100 })
    assert.equal(r.isError, undefined, `${mode}: ${say(r)}`)
    assert.deepEqual(calls.map((c) => [c.kind, c.app, c.seconds]), [['send', 'app', 5]])
    assert.equal(slept.filter((ms) => ms === 100).length, 50, 'five seconds')
    assert.equal(played.length, 1)
    assert.ok(seen.includes('closed'))
  }
})

test('the countdown: cancel stops the step, now skips the wait, Stop ends it', async () => {
  const a = rig()
  a.pc.under = node('Send')
  a.pc.click = (t) => (t === 3 ? false : undefined)
  await a.call('computer_screenshot')
  const r = await a.call('computer_click', { x: 1, y: 1 })
  assert.equal(r.isError, true)
  assert.match(say(r), /user cancelled/)
  assert.equal(a.played.length, 0)
  const b = rig()
  b.pc.under = node('Send')
  b.pc.click = (t) => (t === 2 ? true : undefined)
  await b.call('computer_screenshot')
  await b.call('computer_click', { x: 1, y: 1 })
  assert.equal(b.played.length, 1)
  assert.ok(b.slept.length < 5)
  const c = rig()
  c.pc.under = node('Send')
  c.pc.click = (t) => (t === 2 && c.svc.release('a'), undefined)
  await c.call('computer_screenshot')
  const s = await c.call('computer_click', { x: 1, y: 1 })
  assert.match(say(s), /Stopped by the user/)
  assert.equal(c.played.length, 0)
  assert.ok(c.seen.includes('closed'))
})

test('a cancelled step also ends the rest of a computer_do', async () => {
  const { call, pc, played } = rig()
  pc.click = () => false
  await call('computer_screenshot')
  const r = await call('computer_do', { steps: [{ do: 'type', text: 'salut' }, { do: 'click', name: 'Send' }, { do: 'type', text: 'mai mult' }] })
  assert.equal(r.isError, true)
  assert.equal(played.length, 1)
})

test('without the bar the question goes to the chat; without Skydive there is no countdown', async () => {
  const a = rig()
  a.pc.bar = false
  a.pc.under = node('Send')
  await a.call('computer_screenshot')
  await a.call('computer_click', { x: 1, y: 1 })
  assert.equal(a.asked.length, 1)
  const b = rig('full', 'fast')
  b.pc.under = node('Send')
  await b.call('computer_screenshot')
  await b.call('computer_click', { x: 1, y: 1 })
  assert.equal(b.calls.length + b.asked.length, 0)
})

test('what the model marks itself counts too, and a command is followed to its Enter', async () => {
  const { call, pc, calls } = rig()
  pc.under = null
  await call('computer_screenshot')
  await call('computer_click', { x: 1, y: 1, confirm: 'delete' })
  assert.deepEqual(calls.map((c) => [c.kind, c.seconds]), [['delete', 8]])
  pc.fg = win(3, 'Terminal', 'WindowsTerminal.exe')
  await call('computer_screenshot')
  await call('computer_type', { text: 'rm -rf ' })
  await call('computer_type', { text: 'build' })
  assert.equal(calls.length, 1, 'typing alone does nothing yet')
  await call('computer_key', { keys: 'enter' })
  assert.deepEqual([calls.length, calls[1].detail], [2, 'rm -rf build'])
  await call('computer_type', { text: 'dir\n' })
  await call('computer_key', { keys: 'enter' })
  assert.equal(calls.length, 2)
})

test('the protections hold: forbidden windows, Jolty itself, secret fields, the user at the mouse', async () => {
  const a = rig()
  a.pc.fg = win(4, 'Vault', 'KeePassXC.exe')
  await a.call('computer_screenshot')
  assert.match(say(await a.call('computer_click', { x: 1, y: 1 })), /password manager/)
  a.pc.fg = { ...win(5, 'Jolt', 'Jolty.exe'), pid: 1 }
  await a.call('computer_screenshot')
  assert.match(say(await a.call('computer_click', { x: 1, y: 1 })), /Jolty window/)
  const b = rig()
  b.pc.focused = { password: true, name: '' }
  await b.call('computer_screenshot')
  assert.match(say(await b.call('computer_type', { text: 'x' })), /password/)
  assert.equal(a.played.length + b.played.length, 0)
  const c = rig()
  await c.call('computer_screenshot')
  c.pc.result = 'user'
  assert.match(say(await c.call('computer_click', { x: 1, y: 1 })), /gave control back/)
  const d = rig('auto')
  await d.call('computer_screenshot')
  await d.call('computer_click', { x: 1, y: 1 })
  assert.equal(d.asked.length, 1, 'a program is still approved first')
})

test('recognised: buttons that send or delete for good, in the languages of Jolty', () => {
  for (const n of ['Send', 'Send \u202a(Ctrl-Enter)\u202c', 'TRIMITE', 'Trimite mesajul', 'Senden', 'Envoyer', 'Enviar', 'Invia', 'Kirim', '送信', '보내기', 'إرسال', 'भेजें', 'Publică']) assert.equal(finalClick(n), 'send', n)
  for (const n of ['Delete permanently', 'Șterge definitiv', 'Sterge definitiv', 'Endgültig löschen', 'Vider la corbeille', '완전히'.replace('완전히', '영구 삭제'), '完全に削除', 'Empty Recycle Bin']) assert.equal(finalClick(n), 'delete', n)
  for (const n of ['', undefined, 'OK', 'Delete', 'Sender', 'Send later', 'Trimise', 'Resend code', 'Save']) assert.equal(finalClick(n), undefined, String(n))
})

test('recognised: Enter where it sends, not in a search box, an editor or for a line break', () => {
  const k = (keys: string, exe: string, title = 'x', field?: string, before?: string): string | undefined => finalKeys(parseCombo(keys), win(1, title, exe), field, before)
  assert.equal(k('enter', 'Discord.exe'), 'send')
  assert.equal(k('enter', 'WhatsApp.Root.exe'), 'send')
  assert.equal(k('enter', 'chrome.exe', '(2) WhatsApp - Google Chrome'), 'send')
  assert.equal(k('ctrl+enter', 'vivaldi.exe', 'Inbox - Gmail - Vivaldi'), 'send')
  assert.equal(k('enter', 'vivaldi.exe', 'Inbox - Gmail - Vivaldi'), undefined)
  assert.equal(k('enter', 'Discord.exe', 'x', 'Search'), undefined)
  assert.equal(k('shift+enter', 'Discord.exe'), undefined)
  assert.equal(k('enter', 'notepad.exe'), undefined)
  assert.equal(k('shift+delete', 'explorer.exe', 'Downloads'), 'delete')
  assert.equal(k('delete', 'explorer.exe', 'Downloads'), undefined)
  assert.equal(k('delete', 'explorer.exe', 'Recycle Bin'), 'delete')
  assert.equal(k('shift+delete', 'Code.exe'), undefined)
  assert.equal(k('enter', 'cmd.exe', 'x', undefined, 'del /s *.tmp'), 'delete')
  assert.equal(finalText('salut', win(1, 'x', 'Discord.exe')), undefined)
  assert.equal(finalText('salut\n', win(1, 'x', 'Discord.exe')), 'send')
  assert.equal(finalText('ls\nrm x\n', win(1, 'x', 'mintty.exe')), 'delete')
  for (const c of ['rm -rf x', 'cd a && rm b', 'sudo rm x', 'Remove-Item a', 'del a.txt', 'git clean -fdx', 'git push origin main --force', 'psql -c "DROP TABLE a"', 'find . -name a -delete']) assert.ok(deletes(c), c)
  for (const c of ['npm run format', 'echo rm', 'git push', 'ls', 'charm x', 'docker run --rm x', 'git status']) assert.ok(!deletes(c), c)
})

test('the bar keeps out of the way of the pointer and inside the screen', () => {
  const area = { x: 0, y: 40, width: 1920, height: 1000 }
  const size = { width: 480, height: 64 }
  const top = freeSpot(area, size, [])
  assert.deepEqual([top.x, top.y, top.spot], [720, 50, 0])
  const moved = freeSpot(area, size, [{ x: 960, y: 60 }])
  assert.equal(moved.spot, 1)
  assert.equal(freeSpot(area, size, [], moved.spot).spot, 1, 'it does not wander back')
  const both = freeSpot(area, size, [{ x: 960, y: 60 }, { x: 960, y: 1000 }])
  assert.equal(both.spot, 2)
  const small = freeSpot({ x: -300, y: 0, width: 300, height: 50 }, size, [])
  assert.deepEqual([small.x, small.y, small.width, small.height], [-300, 0, 300, 50])
})

test('at work: from the first call until the turn ends or half a minute of quiet; Stop reaches every chat', async () => {
  const log: string[] = []
  const run = new SkydiveRun({ active: (on) => void log.push(on ? 'on' : 'off'), stop: (sid) => void log.push(`stop ${sid}`) }, 20)
  run.working('a')
  run.rested('a')
  run.working('a')
  await new Promise((r) => setTimeout(r, 40))
  assert.deepEqual(log, ['on'], 'a long call is not quiet')
  run.rested('a')
  await new Promise((r) => setTimeout(r, 40))
  assert.deepEqual(log.splice(0), ['on', 'off'])
  run.started('a')
  run.working('b')
  run.ended('a')
  assert.equal(run.on, true)
  run.started('a')
  run.stopAll()
  assert.deepEqual(log.splice(0), ['on', 'off', 'stop b', 'stop a'])
  run.ended('a')
  run.clear()
  assert.deepEqual(log, [])
})

test('every call says which level it runs on, and when it is over', async () => {
  const { call, seen, pc } = rig()
  await call('computer_screenshot')
  pc.human = 'fast'
  await call('computer_screenshot')
  assert.deepEqual(seen, ['a:true', 'a:rest', 'a:false', 'a:rest'])
})

test('the shortcut exists only for who chose the level or a key, and collides with nothing of Jolty', () => {
  assert.equal(skydiveKeyOf({}), '')
  assert.equal(skydiveKeyOf({ computerHuman: 'fast' }), '')
  assert.equal(skydiveKeyOf({ computerHuman: 'skydive' }), DEFAULT_SKYDIVE_KEY)
  assert.equal(skydiveKeyOf({ computerHuman: 'skydive', skydiveKey: '' }), '')
  assert.equal(skydiveKeyOf({ skydiveKey: 'Ctrl+Alt+F9' }), 'Ctrl+Alt+F9')
  assert.deepEqual(parseHotkey(DEFAULT_SKYDIVE_KEY), { key: DEFAULT_SKYDIVE_KEY })
  assert.notEqual(DEFAULT_SKYDIVE_KEY, DEFAULT_QUICK_KEY)
})

test('the helper: what a run of text would press, and which Escs stop', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-helper-'))
  const child = spawn(await compileHelper(dir), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  let out = ''
  child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
  let id = 0
  const ask = async (cmd: string, args: object): Promise<Record<string, never>> => {
    child.stdin.write(JSON.stringify({ id: ++id, cmd, ...args }) + '\n')
    for (let i = 0; i < 200; i++) {
      const line = out.split('\n').find((l) => l.includes(`"id":${id},`) || l.includes(`"id":${id}}`))
      if (line) return JSON.parse(line)
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`${cmd} did not answer`)
  }
  try {
    const { keys } = (await ask('dryText', { text: 'aBCș!😀' })) as never as { keys: [number, number, number][] }
    const down = keys.filter((k) => !(k[2] & 2))
    // unicode ones carry the character in the second place
    assert.equal(String.fromCharCode(...down.filter((k) => k[2] & 4).map((k) => k[1])), 'ș!😀')
    assert.equal(keys.filter((k) => k[2] & 2).length, down.length, 'every key comes up again')
    assert.equal(down.filter((k) => k[0] === 0x10).length <= 2, true, 'Shift is held over neighbours')
    const esc = async (...k: number[][]): Promise<boolean[]> => ((await ask('dryEsc', { keys: k })) as never as { stops: boolean[] }).stops
    const [D, U] = [1, 0]
    assert.deepEqual(await esc([27, D, 1, 0], [27, U, 1, 60], [27, D, 1, 200]), [false, false, true])
    assert.deepEqual(await esc([27, D, 1, 0], [27, U, 1, 60], [27, D, 1, 700]), [false, false, false], 'too slow')
    assert.deepEqual(await esc([27, D, 1, 0], [27, D, 1, 40], [27, D, 1, 80]), [false, false, false], 'held down')
    assert.deepEqual(await esc([27, D, 1, 0], [27, U, 1, 40], [65, D, 1, 80], [27, D, 1, 120]), [false, false, false, false], 'something typed in between')
    assert.deepEqual(await esc([27, D, 0, 0], [27, U, 0, 40], [27, D, 0, 100]), [false, false, false], 'with Ctrl or Alt held')
  } finally {
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve())
      child.kill()
    })
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

test('the level is called Jolt everywhere a person reads it; the saved value stays skydive', () => {
  const root = process.cwd()
  assert.equal(showValue('computerHuman', 'skydive'), 'Jolt')
  for (const f of fs.readdirSync(path.join(root, 'src/shared/locales'))) assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/shared/locales', f), 'utf8'), /skydive/i, f)
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), /skydive/i)
  // in the code the old name lives on in names of files, types and classes: never in a text
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []))
  for (const f of walk(path.join(root, 'src'))) {
    const s = fs.readFileSync(f, 'utf8')
    for (const m of s.matchAll(/\btrn?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1|>([^<>{}=;()\n]*Skydive[^<>{}=;()\n]*)<|(?:label|title|what|placeholder): (["'`])((?:\\.|(?!\4)[^\\])*)\4/g)) assert.doesNotMatch(m[2] ?? m[3] ?? m[5] ?? '', /\bSkydive\b/, `${path.basename(f)}: ${m[0].slice(0, 80)}`)
  }
})
