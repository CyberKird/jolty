// Dialogs opened from the sidebar cover the window on every theme, the quick entry is readable on Frost, Save in Settings keeps a theme
// chosen a moment before, and "automatic updates off" is still off after a start. BENCH_OUT_DIR: another built app; SHOTS: folder.
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const out = path.resolve(process.env.BENCH_OUT_DIR || 'out')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed++
}
for (const theme of ['volt', 'glass', 'frost']) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-dlg-'))
  fs.mkdirSync(path.join(data, 'transcripts'))
  fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:1', models: ['m'], color: '#e0a23b' }]))
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', theme, mascot: false, lowPower: 'off', autoUpdate: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true }))
  const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: [path.join(out, 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env })
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.bug-btn')
    await pause(1500)
    await win.click('.bug-btn')
    await pause(500)
    const r = await win.evaluate(() => {
      const b = document.querySelector('.modal-back').getBoundingClientRect()
      const m = document.querySelector('.bug-modal').getBoundingClientRect()
      const hit = document.elementFromPoint(m.left + m.width - 12, m.top + m.height / 2)
      return { wide: b.width >= innerWidth - 1 && b.height >= innerHeight - 60, seen: Boolean(hit?.closest('.bug-modal')) }
    })
    check(r.wide && r.seen, `${theme}: the bug report covers the window and is not cut off ${JSON.stringify(r)}`)
    if (process.env.SHOTS) await win.screenshot({ path: path.join(process.env.SHOTS, `bug-${theme}.png`) })
    await win.locator('.modal-back').click({ position: { x: 5, y: 5 }, force: true })
    await pause(400)
    // the quick entry page, read in a tab of its own size (its real window would take the keyboard)
    const quick = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, pre) => {
      const main = BrowserWindow.getAllWindows()[0]
      const w = new BrowserWindow({ width: 640, height: 200, show: false, webPreferences: { preload: pre, contextIsolation: true, sandbox: true } })
      void w.loadURL(main.webContents.getURL().replace(/#.*$/, '') + '#quick')
    }, path.join(out, 'preload/index.js'))
    const q = await quick
    await q.waitForSelector('.quick-box')
    await pause(700)
    const contrast = await q.evaluate(() => {
      const lum = (c) => {
        const [x, y, z] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const n = v / 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4 })
        return 0.2126 * x + 0.7152 * y + 0.0722 * z
      }
      const a = lum(getComputedStyle(document.querySelector('.quick-box')).backgroundColor)
      const b = lum(getComputedStyle(document.querySelector('.quick-box textarea')).color)
      return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10
    })
    check(contrast > 7, `${theme}: quick entry text contrast ${contrast}`)
    if (theme === 'volt') {
      await win.evaluate(() => localStorage.setItem('jolty.settingsTab', 'general'))
      await win.locator('.nav-item', { hasText: 'Settings' }).click()
      await win.locator('.theme-sel').click()
      await win.locator('.sel-pop [role=option]', { has: win.getByText('Glass', { exact: true }) }).click()
      await pause(300)
      await win.getByRole('tab', { name: 'Models and sessions' }).or(win.locator('[role=tab]').nth(2)).first().click()
      await win.locator('.settings-pane ~ * .btn.primary, .page .btn.primary').last().click()
      await pause(500)
      const saved = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
      check(saved.theme === 'glass', `Save keeps the theme just chosen (${saved.theme})`)
      check(saved.autoUpdate === false, 'automatic updates stay off in the file')
    }
  } finally {
    await app.close().catch(() => undefined)
    await pause(300)
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
}
process.exit(failed ? 1 : 0)
