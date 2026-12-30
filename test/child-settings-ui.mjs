// The card of the sessions a chat starts, in the built app: when they compact, and that they give way to other programs, saved and read back,
// in every theme, wide and narrow. Its own data dir and home, a window off screen. Shots go to SHOTS_DIR. Run with: npm run test:child-settings-ui
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-child-set-'))
const [data, home, project] = ['data', 'home', 'project'].map((d) => path.join(root, d))
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, project, shots, path.join(home, '.claude'), path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:9', models: ['mock-model'], vision: false, color: '#e0a23b' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'ro', theme: 'volt', lastProfileId: 'mock', lastCwd: project, newChatFolder: 'last', mascot: false, lowPower: 'off', quickKey: '' })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_TEST_AT: '-20000,-20000', JOLTY_DATA_DIR: data, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), HOME: home, USERPROFILE: home, APPDATA: path.join(root, 'appdata') }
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
  await app.evaluate(({ dialog }) => {
    dialog.showErrorBox = (t, c) => console.error(t, c)
  })
  win.setDefaultTimeout(20000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.composer textarea', { timeout: 60000 })
  const card = win.locator('.card', { has: win.locator('b', { hasText: /^Sesiunile pornite de un chat$/ }) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: 'settings' }))
  await win.locator('[role=tab]').first().waitFor()
  await pause(800)
  for (const t of await win.locator('[role=tab]').all()) {
    await t.click()
    await pause(350)
    if (await card.count()) break
  }
  check((await card.count()) === 1, 'the card')
  const low = card.locator('label', { hasText: 'Cu prioritate mică pe PC' }).locator('input')
  check(await low.isChecked(), 'they give way unless told otherwise')
  await low.click()
  await pause(400)
  check(settings().childLowPriority === false && !(await low.isChecked()), 'turned off, and saved')
  await low.click()
  await pause(400)
  check(settings().childLowPriority !== false && (await low.isChecked()), 'and on again')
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
fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
process.exit(failed ? 1 : 0)
