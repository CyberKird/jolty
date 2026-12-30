// Skydive in the built app: the level and its shortcut in Settings, at every size and theme, the ordinary quick entry shortcut beside it,
// and a chat started for it (Computer on for that chat only). Its own data dir and home, a window off screen, no global shortcut is
// really registered and no input is sent. Shots go to SHOTS_DIR.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-skydive-set-'))
const [data, home, project] = ['data', 'home', 'project'].map((d) => path.join(root, d))
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, project, shots, path.join(home, '.claude'), path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:9', models: ['mock-model'], vision: false, color: '#e0a23b' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'ro', theme: 'volt', lastProfileId: 'mock', lastCwd: project, newChatFolder: 'last', mascot: false, lowPower: 'off', quickKey: '' })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), HOME: home, USERPROFILE: home, APPDATA: path.join(root, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
let app
try {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 60000 })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, globalShortcut, dialog }) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setPosition(-6000, 100)
    b.setSize(1320, 900)
    dialog.showErrorBox = (t, c) => console.error(t, c)
    // the keys are only written down; F8 plays the program that already has the combination
    globalThis.keys = new Set()
    globalShortcut.register = (k) => (/F8$/.test(k) || globalThis.keys.has(k) ? false : (globalThis.keys.add(k), true))
    globalShortcut.unregister = (k) => void globalThis.keys.delete(k)
  })
  const keys = () => app.evaluate(() => [...globalThis.keys])
  win.setDefaultTimeout(20000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.composer textarea', { timeout: 60000 })
  check((await keys()).length === 0, 'nothing new is registered for who never chose the level')

  const card = win.locator('.card', { has: win.locator('b', { hasText: /^Computer$/ }) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: 'settings' }))
  await win.locator('[role=tab]').first().waitFor()
  await pause(800)
  for (const t of await win.locator('[role=tab]').all()) {
    await t.click()
    await pause(350)
    if (await card.count()) break
  }
  check((await card.count()) === 1, 'the Computer card')
  check((await card.locator('input.mono').count()) === 0, 'no shortcut field on the other levels')
  await win.evaluate(() => window.jolty.app.saveSettings({ computerHuman: 'skydive' }))
  check((await keys()).join() === 'Ctrl+Alt+Shift+Space', 'choosing the level brings its shortcut')
  await card.locator('input.mono').waitFor()
  check(/scurtătura jolt/i.test(await card.innerText()), 'its text and shortcut are there')
  const field = card.locator('input.mono')
  const press = async (combo) => {
    await field.click()
    await win.keyboard.press(combo)
    await pause(300)
  }
  await press('Control+Alt+F9')
  check(settings().skydiveKey === 'Ctrl+Alt+F9' && (await keys()).join() === 'Ctrl+Alt+F9', 'another combination, recorded')
  await press('Control+Alt+F8')
  check(settings().skydiveKey === 'Ctrl+Alt+F9' && (await keys()).join() === 'Ctrl+Alt+F9' && (await card.locator('[role=alert]').count()) === 1, 'a taken combination says so and the old one stays')
  await win.evaluate(() => window.jolty.background.setQuickKey('Ctrl+Alt+F10'))
  const clash = await win.evaluate(() => window.jolty.background.setSkydiveKey('Ctrl+Alt+F10').then(() => '', (e) => e.message))
  check(/cealaltă scurtătură/.test(clash) && (await keys()).length === 2, 'the two Jolty shortcuts cannot be the same')
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await pause(600)
    for (const [w, h] of [[1320, 900], [820, 620], [390, 800], [320, 568]]) {
      await app.evaluate(({ BrowserWindow }, [a, b]) => { const x = BrowserWindow.getAllWindows()[0]; x.setMinimumSize(300, 400); x.setSize(a, b) }, [w, h])
      await win.evaluate((p) => { document.documentElement.classList.toggle('remote', p); document.querySelector('.app')?.classList.toggle('no-sidebar', p) }, w < 600)
      await pause(400)
      const bad = await card.evaluate((c) => {
        const r = c.getBoundingClientRect()
        return [...c.querySelectorAll('*')].filter((e) => { const q = e.getBoundingClientRect(); return q.width && (q.left < r.left - 1 || q.right > r.right + 1) }).map((e) => `${e.tagName}.${e.className}`)
      })
      check(!bad.length, `${theme} ${w}: fits ${bad.slice(0, 3)}`)
      await card.scrollIntoViewIfNeeded()
      await win.screenshot({ path: path.join(shots, `settings-${theme}-${w}.png`) })
    }
  }
  await win.evaluate(() => window.jolty.app.saveSettings({ computerHuman: 'fast' }))
  check((await keys()).includes('Ctrl+Alt+F9'), 'a key the user chose stays on every level')
  // the chat the start bar makes. The helper of Computer is played by a small program: the real one listens to the mouse and keyboard of this PC
  const helper = path.join(root, 'helper.cjs')
  fs.writeFileSync(helper, "require('readline').createInterface({ input: process.stdin }).on('line', (l) => console.log(JSON.stringify({ id: JSON.parse(l).id, ok: true })))")
  await app.evaluate((_e, js) => {
    const cp = process.getBuiltinModule('node:child_process')
    const spawn = cp.spawn
    cp.spawn = (exe, args, o) => (/[\\/]helper-[^\\/]*\.exe$/i.test(String(exe)) ? spawn(process.execPath, [js], { ...o, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } }) : spawn(exe, args, o))
  }, helper)
  const meta = await win.evaluate((cwd) => window.jolty.sessions.start({ profileId: 'mock', cwd, permissionMode: 'autoEdit', skydive: true }), project)
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).find((s) => s.id === meta.id)
  check(saved.skydive === true && saved.computer === true, 'the chat works on that level with Computer on')
  check(settings().lastComposer?.computer !== true, 'new chats do not start with Computer on because of it')
  check(!errors.length, `no page errors ${errors.slice(0, 2)}`)
  console.log(failed ? `${failed} FAILED` : 'ALL OK', shots)
} catch (e) {
  failed++
  console.error(e)
} finally {
  const pid = app?.process().pid
  await Promise.race([app?.close().catch(() => undefined), pause(15000)])
  try {
    process.kill(pid)
  } catch {
    /* it ended by itself */
  }
}
process.exit(failed ? 1 : 0)
