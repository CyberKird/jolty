// The thin line under a maximized window when the taskbar hides itself (src/main/edge-strip.ts), on what Windows really puts on the screen.
// A bright window goes behind Jolty, a bar that hides itself is announced to Windows at the right edge (fake-autohide-bar.ps1; the person's
// own taskbar is left alone), and the last pixels of the monitor are read. The bottom edge: edge-strip-test.ts. Needs a second monitor; shows a window there for a few seconds per scale, never focused. SCALES=1,1.25,1.5,1.75
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const ps = (file, ...args) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('test', file), ...args.map(String)]
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
for (const scale of (process.env.SCALES || '1,1.25,1.5,1.75').split(',').map(Number)) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-strip-'))
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', lastCwd: data, mascot: false, backgroundNoticeShown: true }))
  const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), `--force-device-scale-factor=${scale}`], env, timeout: 60000 })
  let bar
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.brand-name', { timeout: 60000 })
    await win.keyboard.press('Escape')
    const hwnd = await app.evaluate(({ BrowserWindow, BaseWindow, screen }) => {
      const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id)
      if (!d) return null
      const w = BrowserWindow.getAllWindows()[0]
      w.setFocusable(false)
      w.setBounds({ x: d.workArea.x + 40, y: d.workArea.y + 40, width: 1000, height: 640 })
      if (screen.getDisplayMatching(w.getBounds()).id !== d.id) return null
      // what must not be seen: a bright window right behind Jolty
      const back = (globalThis.__back = new BaseWindow({ ...d.workArea, frame: false, thickFrame: false, focusable: false, skipTaskbar: true, show: false, backgroundColor: '#ff00ff' }))
      back.setAlwaysOnTop(true)
      back.showInactive()
      // made on one monitor's scale, shown on another's: its size is right only when set there (workArea: with a forced scale `bounds` is not)
      back.setBounds(d.workArea)
      w.setAlwaysOnTop(true)
      return String(w.getNativeWindowHandle().readBigInt64LE())
    })
    if (!hwnd) {
      console.log('skipped: no second monitor to try it on')
      break
    }
    const rows = () => execFileSync('powershell', ps('screen-rows.ps1', '-Hwnd', hwnd), { encoding: 'utf8', windowsHide: true }).trim()
    const themes = async (at, open) => {
      for (const theme of ['volt', 'glass', 'frost']) {
        await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
        await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
        await pause(900)
        const [, w, h, below, right] = /open (-?\d+)x(-?\d+) bright below (\d+) right (\d+)/.exec(rows()).map(Number)
        check(`${w}x${h}` === open, `${scale * 100}% ${theme} ${at}: the page leaves ${open} px open here (${w}x${h})`)
        check(below + right === 0, `${scale * 100}% ${theme} ${at}: what is behind does not show (${below + right} px do)`)
      }
    }
    const max = (on) => app.evaluate(({ BrowserWindow }, on) => { const w = BrowserWindow.getAllWindows()[0]; on ? w.maximize() : w.unmaximize() }, on)
    // without the bar the page reaches every edge and nothing is laid over it
    await max(true)
    await pause(700)
    check((await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)) === 2, `${scale * 100}% without a hidden taskbar: no strip`)
    await max(false)
    await pause(400)
    bar = spawn('powershell', ps('fake-autohide-bar.ps1', '-Hwnd', hwnd, '-Seconds', 20), { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
    const said = await new Promise((r) => bar.stdout.once('data', (t) => r(String(t).trim())))
    assert.match(said, /^registered 1/, 'the bar is announced')
    await max(true)
    // nothing but the maximizing itself may be needed for the strip to come
    await pause(1200)
    check(/ below 0 right 0$/.test(rows()), `${scale * 100}% right after maximizing: ${rows()}`)
    await themes('right', '2x0')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    await pause(400)
    check((await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)) === 2, 'back at its own size there is no strip left')
  } finally {
    await app.close().catch(() => undefined)
    // it takes its announcement back itself
    if (bar && bar.exitCode === null) await new Promise((r) => bar.once('exit', r))
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
assert.equal(failed, 0)
