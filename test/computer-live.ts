// The whole of computer use for real, on a small window of its own: THIS MOVES THE MOUSE AND TYPES for about half a minute.
// Never part of npm test. Run it by hand, with your hands off the PC: npm run test:computer-live -- --yes
// Expected since 0.44 on a PC that is not busy: the five steps of a computer_do about 1 to 2 s on fast, 0.6 to 1.5 s on skydive, 5 to 7 s
// on max; a single click or key on fast 0.2 to 0.5 s. (0.43.0: fast 3 to 5 s, a click 0.9 to 1.3 s.)
// It prints how long each call took and checks in the window's page what really arrived.
import { app, BrowserWindow, screen } from 'electron'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { electronCapturer } from '../src/main/computer/capture'
import { helperCapturer } from '../src/main/computer/capture-helper'
import { NativeInput } from '../src/main/computer/helper'
import type { Humanness } from '../src/main/computer/human'
import { ComputerService } from '../src/main/computer/service'
import type { ToolResult } from '../src/main/computer/result'

const PAGE = `<!doctype html><title>Jolty live test</title><body style="font:16px system-ui;padding:20px">
<p><input aria-label="First name" id="a"> <input aria-label="City" id="b"></p>
<p>${Array.from({ length: 12 }, (_, i) => `<input type="checkbox" aria-label="box ${i}" id="c${i}" style="width:13px;height:13px;margin:1px">`).join('')}</p>
<p><button onclick="document.getElementById('o').textContent=a.value+'|'+b.value">Save</button> <span id="o"></span></p>`

const words = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '[picture]')).join(' ')

async function main(): Promise<void> {
  const wa = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({ x: wa.x + 200, y: wa.y + 150, width: 620, height: 320, alwaysOnTop: true, title: 'Jolty live test' })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE))
  win.focus()
  const page = <T>(js: string): Promise<T> => win.webContents.executeJavaScript(js)
  const input = new NativeInput(() => path.join(os.tmpdir(), 'jolty-computer-live'))
  let human: Humanness = 'fast'
  // where the time of a call goes: every ask of the helper, counted
  const spent = new Map<string, [number, number]>()
  for (const name of ['play', 'state', 'idleMs', 'find', 'element', 'elementAt', 'focused', 'windowAt', 'windows', 'uiTree', 'grab', 'mark', 'settle', 'spot'] as const) {
    const real = (input[name] as (...a: unknown[]) => Promise<unknown>).bind(input)
    Object.assign(input, {
      [name]: async (...a: unknown[]) => {
        const t = Date.now()
        try {
          return await real(...a)
        } finally {
          const [n, ms] = spent.get(name) ?? [0, 0]
          spent.set(name, [n + 1, ms + Date.now() - t])
        }
      }
    })
  }
  const svc = new ComputerService({
    input,
    capturer: helperCapturer(input, electronCapturer),
    overlay: { active() {}, say() {}, paused() {}, idle() {}, destroy() {} },
    host: {
      settings: () => ({ human, paste: false, trusted: [] }), trust() {}, mode: () => 'full', enabled: () => true, ask: async () => 'deny', notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      self: { pid: -1, exe: 'none' }
    }
  })
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const t = Date.now()
    spent.clear()
    const r = await svc.call('live', name, args)
    console.log(`${String(Date.now() - t).padStart(6)} ms  ${name}  ${words(r).replace(/\s+/g, ' ').slice(0, 220)}`)
    if (name === 'computer_do') console.log(`         of which ${[...spent].map(([k, [n, ms]]) => `${k} ${ms} ms/${n}`).join(', ')}`)
    return r
  }
  try {
    await call('computer_screenshot')
    // Windows may keep the program the person was in (Jolty, a video) in front of a new window: asked for like a model would
    if (svc.session('live').seenFg !== Number(win.getNativeWindowHandle().readBigUInt64LE())) await call('computer_focus_window', { title: 'Jolty live test' })
    assert.equal(svc.session('live').seenFg, Number(win.getNativeWindowHandle().readBigUInt64LE()), 'the test window is in front')
    // the first move of a turn waits three seconds: done here, or the first series below would carry it
    await call('computer_mouse_move', { x: 60, y: 60, look: false })
    for (human of ['fast', 'skydive', 'max', 'fast'] as Humanness[]) {
      console.log(`--- ${human}`)
      await page("a.value=b.value='';document.getElementById('o').textContent=''")
      const r = await call('computer_do', { steps: [{ do: 'click', name: 'First name' }, { do: 'type', text: 'Ana Maria' }, { do: 'key', keys: 'tab' }, { do: 'type', text: 'Oradea' }, { do: 'click', name: 'Save' }] })
      assert.ok(!r.isError, words(r))
      assert.equal(await page("document.getElementById('o').textContent"), 'Ana Maria|Oradea')
    }
    human = 'fast'
    const tree = words(await call('computer_ui_tree'))
    const ref = Number(/\[(\d+)\] CheckBox "box 7"/.exec(tree)?.[1])
    await call('computer_click', { ref })
    assert.equal(await page('c7.checked'), true, 'a 13 px box by reference')
    // a neighbour 15 px away, by coordinates in the enlarged picture of the window
    await call('computer_screenshot', { area: 'window' })
    const at = /CheckBox "box 3".*?@\((\d+), (\d+)\)/.exec(words(await call('computer_ui_tree')))
    await call('computer_click', { x: Number(at?.[1]), y: Number(at?.[2]) })
    assert.deepEqual(await page('[2,3,4].map(i=>document.getElementById("c"+i).checked)'), [false, true, false], 'a 13 px box by coordinates')
    // the page changes under a step that was planned from the old picture: it must stop
    await page("setTimeout(()=>{},0);document.querySelector('button').addEventListener('click',()=>{document.querySelector('p').style.marginTop='90px'})")
    const t2 = words(await call('computer_ui_tree'))
    const box = /CheckBox "box 9".*?@\((\d+), (\d+)\)/.exec(t2)
    const stop = await call('computer_do', { steps: [{ do: 'click', name: 'Save' }, { do: 'click', x: Number(box?.[1]), y: Number(box?.[2]) }] })
    assert.equal(stop.isError, true)
    assert.equal(await page('c9.checked'), false)
    console.log('ALL OK')
  } finally {
    await input.stop()
    win.destroy()
  }
}

if (!process.argv.includes('--yes')) {
  console.log('This moves the mouse and types for about half a minute. Hands off the PC, then run it with -- --yes')
  app.exit(2)
} else
  void app.whenReady().then(main).then(() => app.exit(0), (e) => {
    console.error(e)
    app.exit(1)
  })
