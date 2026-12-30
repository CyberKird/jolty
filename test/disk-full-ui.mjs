// A full disk in the real app: the main process gets ENOSPC from every write (fs patched from outside), the window says it once,
// no "JavaScript error" dialog appears, what was changed is still there, and it reaches the disk when there is room again.
// One window on screen 2, shown without focus. Needs no model.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-disk-ui-'))
const shots = process.env.SHOTS_DIR
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Before', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, mascot: false, lowPower: 'off' }))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
console.log('electron pid', app.process().pid)
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const onDisk = () => JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8'))[0].title

try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, screen }) => {
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    BrowserWindow.getAllWindows()[0].setPosition(d.bounds.x + 20, d.bounds.y + 20)
  })
  win.setDefaultTimeout(20000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await app.evaluate(({ dialog }) => {
    const fs = process.getBuiltinModule('fs')
    globalThis.boxes = []
    dialog.showErrorBox = (title, text) => void globalThis.boxes.push(`${title}: ${text}`)
    const full = () => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
    }
    globalThis.room = { w: fs.writeFileSync, a: fs.appendFileSync, c: fs.copyFileSync }
    fs.writeFileSync = fs.appendFileSync = fs.copyFileSync = full
  })
  await win.evaluate(() => window.jolty.sessions.rename('s1', 'While full'))
  await win.evaluate(() => window.jolty.sessions.rename('s1', 'While full 2'))
  // a write nobody caught, in a timer: the dialog of 2026-12-19
  await app.evaluate(() => void setTimeout(() => process.getBuiltinModule('fs').writeFileSync('x', 'y'), 0))
  await win.locator('.toast-stack', { hasText: 'The disk is full' }).waitFor()
  await new Promise((r) => setTimeout(r, 500))
  check((await win.locator('.toast-stack').innerText()).split('The disk is full').length === 2, 'the window says once that the disk is full')
  if (shots) {
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
    fs.writeFileSync(path.join(shots, 'disk-full.png'), Buffer.from(png, 'base64'))
  }
  check((await app.evaluate(() => globalThis.boxes.length)) === 0, 'no error dialog')
  check(onDisk() === 'Before', 'the file on the disk is whole')
  check((await win.evaluate(() => window.jolty.sessions.list())).find((s) => s.id === 's1')?.title === 'While full 2', 'the app keeps the change')

  await app.evaluate(() => void setTimeout(() => { throw new Error('another bug') }, 0))
  await new Promise((r) => setTimeout(r, 300))
  const boxes = await app.evaluate(() => globalThis.boxes)
  check(boxes.length === 1 && /JavaScript error occurred[\s\S]*another bug/.test(boxes[0]), 'any other error still shows its dialog')

  await app.evaluate(() => {
    const fs = process.getBuiltinModule('fs')
    fs.writeFileSync = globalThis.room.w
    fs.appendFileSync = globalThis.room.a
    fs.copyFileSync = globalThis.room.c
  })
  for (let i = 0; i < 40 && onDisk() === 'Before'; i++) await new Promise((r) => setTimeout(r, 500))
  check(onDisk() === 'While full 2', 'saved by itself once there is room')
} catch (err) {
  console.log('FAIL ', err.message)
  failed++
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
