// Skydive for real, on a small window of its own: THIS MOVES THE MOUSE AND TYPES for a few seconds, then asks for Esc twice.
// Never part of npm test. By hand, hands off the PC, after npm run build: npm run test:skydive-live -- --yes
import './no-dialogs'
import { app, BrowserWindow, ipcMain, screen } from 'electron'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { electronCapturer } from '../src/main/computer/capture'
import { helperCapturer } from '../src/main/computer/capture-helper'
import { NativeInput } from '../src/main/computer/helper'
import type { Humanness } from '../src/main/computer/human'
import { ScreenOverlay } from '../src/main/computer/overlay'
import { MARK_LOOKS } from '../src/main/computer/overlay-marks'
import type { ToolResult } from '../src/main/computer/result'
import { ComputerService } from '../src/main/computer/service'
import { SkydiveBar } from '../src/main/computer/skydive-bar'
import { SkydiveRun } from '../src/main/computer/skydive-run'

const PAGE = `<!doctype html><title>Jolty Skydive test</title><body style="font:16px system-ui;padding:20px">
<p><input aria-label="Name" id="a" style="width:480px"></p><p><textarea aria-label="Notes" id="b" rows="4" cols="60"></textarea></p>
<p><button onclick="o.textContent='sent '+(++n)">Send</button> <button onclick="o.textContent='saved'">Save</button> <span id="o"></span></p><script>let n=0</script>`
const LINE = 'Ăîșțâ ABC xyz 123, "ghilimele" 😀 și 日本語'
const LONG = Array.from({ length: 30 }, (_, i) => `Rândul ${i + 1}: The quick brown fox, 100%.`).join('\n')
const words = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '[picture]')).join(' ')
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function main(): Promise<void> {
  ipcMain.on('app:lang', (e) => (e.returnValue = 'ro'))
  const wa = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({ x: wa.x + 200, y: wa.y + 150, width: 760, height: 420, alwaysOnTop: true, title: 'Jolty Skydive test' })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE))
  win.focus()
  const page = <T>(js: string): Promise<T> => win.webContents.executeJavaScript(js)
  const input = new NativeInput(() => path.join(os.tmpdir(), 'jolty-computer-live'))
  let human: Humanness = 'fast'
  let stopped = false
  const run: SkydiveRun = new SkydiveRun({ active: (on) => (bar.show(on), void input.armEsc(on)), stop: (sid) => ((stopped = true), svc.release(sid)) })
  const bar: SkydiveBar = new SkydiveBar({ stop: () => run.stopAll(), calm: () => false })
  const overlay = new ScreenOverlay({ bar, run, look: () => ({ ...MARK_LOOKS.volt, calm: false }) })
  input.onStop(() => run.stopAll())
  const svc: ComputerService = new ComputerService({
    input, overlay, capturer: helperCapturer(input, electronCapturer),
    host: {
      settings: () => ({ human, paste: false, trusted: [] }), trust() {}, mode: () => 'full', enabled: () => true, ask: async () => 'deny', notice() {},
      clipboard: { readText: async () => '', writeText: async () => {}, hasImage: async () => false },
      // the test window belongs to this very process, which the service would refuse as Jolty's own
      self: { pid: -1, exe: 'none' }
    }
  })
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult & { ms: number }> => {
    const t = Date.now()
    const r = await svc.call('live', name, args)
    const ms = Date.now() - t
    console.log(`${String(ms).padStart(6)} ms  ${human}  ${name}  ${words(r).replace(/\s+/g, ' ').slice(0, 160)}`)
    return { ...r, ms }
  }
  try {
    bar.prepare()
    await input.start()
    await pause(1500)
    win.focus()
    await call('computer_screenshot')
    // Windows may keep the program the person was in in front of a new window: asked for like a model would
    if (svc.session('live').seenFg !== Number(win.getNativeWindowHandle().readBigUInt64LE())) await call('computer_focus_window', { title: 'Jolty Skydive test' })
    // the first action of a turn on the other levels waits three seconds: done here, so the times below compare the work itself
    await call('computer_click', { name: 'Name' })
    // the bar slides out of the way of a click, and what is under it can be clicked from the first moment
    const b = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Skydive')!.getBounds()
    const mid = screen.dipToScreenPoint({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) })
    bar.avoid([mid])
    assert.notEqual((await input.windowAt(mid.x, mid.y))?.title, 'Skydive', 'a click goes through the bar while it slides away')
    await pause(400)
    const times: Partial<Record<Humanness, number>> = {}
    for (human of ['fast', 'skydive'] as Humanness[]) {
      await page("a.value=b.value='';o.textContent=''")
      await call('computer_screenshot')
      const r = await call('computer_do', { steps: [{ do: 'click', name: 'Name' }, { do: 'type', text: LINE }, { do: 'click', name: 'Notes' }, { do: 'type', text: LONG }, { do: 'click', name: 'Save' }] })
      assert.ok(!r.isError, words(r))
      times[human] = r.ms
      assert.equal(await page('a.value'), LINE)
      assert.equal(await page('b.value'), LONG)
      assert.equal(await page('o.textContent'), 'saved')
    }
    console.log(`five steps, ${LINE.length + LONG.length} characters: fast ${times.fast} ms, skydive ${times.skydive} ms`)
    await call('computer_show', { text: 'Trimit după numărătoare: nu apăsa nimic', mark: 'arrow', name: 'Send' })
    const sent = await call('computer_click', { name: 'Send' })
    assert.equal(await page('o.textContent'), 'sent 1')
    assert.ok(sent.ms >= 4900, 'the countdown ran')
    console.log('\nNOW: press Esc twice, quickly (20 s)\n')
    // said on the screen too (the person may not see this console), and written down: what the window got and what the hook saw
    await page(`window.escs=[];addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.repeat)escs.push(Math.round(e.timeStamp))});
      const ask=document.createElement('div');ask.textContent='APASĂ Esc DE DOUĂ ORI, REPEDE';
      ask.style.cssText='position:fixed;inset:0;display:grid;place-items:center;background:#111;color:#e8ff00;font:700 34px system-ui;text-align:center';document.body.append(ask)`)
    let seen = 1e9
    for (let i = 0; i < 150 && !stopped; i++) {
      run.working('live')
      seen = Math.min(seen, await input.idleMs())
      await pause(200)
    }
    console.log('Escape presses the window got (ms):', JSON.stringify(await page('escs')), '| the hook saw real input', seen < 30000 ? `${Math.round(seen)} ms before a look` : 'never')
    assert.ok(stopped, 'Esc twice stops')
    assert.equal((await call('computer_key', { keys: 'tab' })).isError, true)
    console.log('ALL OK')
  } finally {
    run.clear()
    overlay.destroy()
    bar.destroy()
    await input.stop()
    win.destroy()
  }
}

if (!process.argv.includes('--yes')) {
  console.log('This moves the mouse and types. Hands off the PC, then run it with -- --yes')
  app.exit(2)
} else
  void app.whenReady().then(main).then(() => app.exit(0), (e) => {
    console.error(e)
    app.exit(1)
  })
