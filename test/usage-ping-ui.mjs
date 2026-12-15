// The anonymous usage count in the window. A chat open and the count not answered yet: the strip above the composer asks,
// its buttons carry hover hints, the text wraps inside the composer at any width. "No thanks" hides it and saves false.
// In Settings, Privacy: turning the count on shows the number made on this PC at once, turning it off deletes it.
// Nothing leaves the PC: automated runs never send (main/usage-ping.ts), the profile is local and nothing runs.
// One window, on the second screen, without taking focus.
// Env: THEME (volt, glass, frost, calm...), WIDTH (default 1200), LANG_UI (en), SHOTS_DIR.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-usage-ping-'))
const shots = process.env.SHOTS_DIR || data
fs.mkdirSync(shots, { recursive: true })
const theme = process.env.THEME || 'volt'
const width = Number(process.env.WIDTH || 1200)
const lang = process.env.LANG_UI || 'en'
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Count', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
// null = not answered yet; without it a test run starts with the count answered "no"
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: lang, lastCwd: data, theme, usagePing: null }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([
  { kind: 'user', id: 'u1', text: 'Hello', at: Date.now() - 60_000 },
  { kind: 'assistant', id: 'a1', text: 'Hi, what are we building today?', turn: { ms: 2_000 } }
]))
const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--no-sandbox'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const shot = async (name) => {
  await pause(250)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  const file = path.join(shots, `ping-${name}-${theme}-${width}.png`)
  fs.writeFileSync(file, Buffer.from(png, 'base64'))
  return file
}
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}

try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, screen }, w) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    // position first, then size: bounds across screens of different scale shrink the window
    b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
    b.setSize(Math.min(w, d.workArea.width - 40), Math.min(900, d.workArea.height - 40))
  }, width)
  win.setDefaultTimeout(20000)
  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.locator('[data-item="a1"]').waitFor()

  // 1. the question shows above the composer, with a hint on each button
  const strip = win.locator('.ping-strip')
  await strip.waitFor()
  const buttons = strip.locator('button')
  check((await buttons.count()) === 2, 'the strip has a yes and a no')
  for (let i = 0; i < 2; i++) check(Boolean(await buttons.nth(i).getAttribute('title')), `button ${i + 1} has a hover hint`)
  await buttons.first().hover()
  await shot('strip')

  // 2. the strip stays inside the composer column at a narrow window too (the window's own minimum is 960)
  for (const w of [width, 960, 700]) {
    if (w !== width) await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 0, mobile: false })
    await pause(300)
    const fit = await strip.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const parts = [...el.children].map((c) => c.getBoundingClientRect())
      const t = el.querySelector('.verification-text')
      return {
        inView: r.left >= 0 && r.right <= window.innerWidth + 0.5,
        inside: parts.every((p) => p.left >= r.left - 0.5 && p.right <= r.right + 0.5),
        noScroll: el.scrollWidth <= el.clientWidth + 1,
        // the question is read whole: no ellipsis, nothing hidden
        whole: t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1
      }
    })
    check(fit.inView && fit.inside && fit.noScroll && fit.whole, `at ${w} px the strip, its whole question and its buttons stay inside (${JSON.stringify(fit)})`)
    await shot(`strip-${w}`)
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await pause(200)

  // 3. "No thanks": gone, saved as false, no number made
  await buttons.nth(1).click()
  await strip.waitFor({ state: 'detached' })
  await pause(200)
  check(settings().usagePing === false && !settings().pingId, '"No thanks" saves false and makes no number')

  // 4. Settings, Privacy: on shows the number at once, off deletes it
  await win.getByText('Settings', { exact: true }).first().click()
  await win.getByRole('tab', { name: /Privacy/ }).click()
  const box = win.locator('.ping-setting input[type="checkbox"]')
  await box.waitFor()
  check(!(await box.isChecked()), 'the switch shows the count off')
  await box.check()
  const id = win.locator('.ping-setting .mono')
  await id.waitFor()
  const saved = settings()
  check(saved.usagePing === true && /^[0-9a-f-]{36}$/.test(saved.pingId || '') && (await id.innerText()).includes(saved.pingId), 'turning it on makes the number and shows it')
  check(!saved.lastPing, 'a test run sends nothing (no day marked)')
  await win.locator('.ping-setting').scrollIntoViewIfNeeded()
  await shot('settings-on')
  await box.uncheck()
  await id.waitFor({ state: 'detached' })
  await pause(200)
  check(settings().usagePing === false && !('pingId' in settings()), 'turning it off deletes the number')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await app.close().catch(() => undefined)
  try {
    if (proc.exitCode === null) process.kill(proc.pid)
  } catch {}
  if (!process.env.SHOTS_DIR) fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  else console.log('shots in', shots)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
