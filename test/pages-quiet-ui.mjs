// Looking at Jolty's pages opens nothing: with a Gemini profile, every page of the sidebar and every tab of Settings is opened
// while the main process counts what would open a browser (a started program, shell.openExternal) or a window. Accounts shows
// the last known Gemini status with a button to check. One window on screen 2, shown without focus. Needs no model or browser.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-quiet-'))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'g1', name: 'Gemini', engine: 'gemini', auth: 'existing', isDefaultDir: true, color: '#6c8cff' }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, mascot: false, lowPower: 'off' }))
// an installed extension: the old status check would go on to start the browser
fs.cpSync('browser-extension', path.join(data, 'browser-extension'), { recursive: true })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
console.log('electron pid', app.process().pid)
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, screen, shell }) => {
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    BrowserWindow.getAllWindows()[0].setPosition(d.bounds.x + 20, d.bounds.y + 20)
    globalThis.opened = []
    const cp = process.getBuiltinModule('child_process')
    const spawn = cp.spawn
    cp.spawn = (exe, args, ...rest) => {
      if (/(chrome|vivaldi|msedge|brave|firefox|opera)[^\\/]*$/i.test(String(exe))) {
        globalThis.opened.push(`${exe} ${args}`)
        throw new Error('blocked by the test')
      }
      return spawn(exe, args, ...rest)
    }
    shell.openExternal = async (u) => void globalThis.opened.push(u)
    shell.openPath = async (p) => (globalThis.opened.push(p), '')
    globalThis.windows = BrowserWindow.getAllWindows().length
  })
  win.setDefaultTimeout(20000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.evaluate(() => document.querySelector('.nav-more[aria-expanded="false"]')?.click())
  const open = async (name) => {
    await win.locator('.nav-item', { hasText: name }).first().click()
    await new Promise((r) => setTimeout(r, 700))
  }
  await open('Accounts and keys')
  const card = win.locator('.profile-card', { has: win.getByRole('button', { name: 'Check Gemini' }) })
  check(/Unchecked/i.test(await card.innerText()), 'never checked: the card says so')
  check(!/not connected|not installed|isn't/i.test(await card.innerText()), 'and shows no error of a check nobody asked for')
  check(await card.getByRole('button', { name: 'Check Gemini' }).isVisible(), 'with a button to check')

  fs.writeFileSync(path.join(data, 'gemini-account.json'), JSON.stringify({ profileId: 'g1', at: Date.now() - 3600_000, loggedIn: true, email: 'me@example.com' }))
  const pages = await win.locator('.nav-item').allInnerTexts()
  for (const p of pages.map((x) => x.trim()).filter((x) => x && !/import/i.test(x))) await open(p)
  const tabs = win.locator('[role=tab]')
  await open('Settings')
  const n = await tabs.count()
  for (let i = 0; i < n; i++) if (await tabs.nth(i).isVisible()) await tabs.nth(i).click().then(() => new Promise((r) => setTimeout(r, 300)))
  await open('Accounts and keys')
  const text = await card.innerText()
  check(/me@example\.com/.test(text) && /Last check/i.test(text), 'the last known status is shown, with when it was checked')
  if (process.env.SHOTS_DIR) {
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
    fs.writeFileSync(path.join(process.env.SHOTS_DIR, 'accounts.png'), Buffer.from(png, 'base64'))
  }
  // the old check waited 2.5 s for the extension before it started the browser
  await new Promise((r) => setTimeout(r, 4000))
  const seen = await app.evaluate(({ BrowserWindow }) => ({ opened: globalThis.opened, more: BrowserWindow.getAllWindows().length - globalThis.windows }))
  check(seen.opened.length === 0 && seen.more === 0, `${pages.length} pages and ${n} tabs looked at, nothing opened ${JSON.stringify(seen.opened)}`)
} catch (err) {
  console.log('FAIL ', err.message)
  failed++
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
