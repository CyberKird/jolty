// Sidebar rows with a second line, the Live counter, the "next" footer and Ctrl+J / Ctrl+D in the real window.
// Events are sent to the page from the main process (channel jolty:event), no engine runs. SHOTS=<folder> keeps screenshots.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-live-list-ui-'))
const shots = process.env.SHOTS || data
fs.mkdirSync(shots, { recursive: true })
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
const mk = (id, title, extra = {}) => ({ id, profileId: 'p1', engine: 'claude', cwd: path.join(data, 'proj'), title, permissionMode: 'ask', createdAt: 1, updatedAt: 5000, ...extra })
const list = [
  mk('a', 'Fix the login bug', { lastSnippet: 'Fixed the token refresh and added a test.' }),
  mk('b', 'Plan the release', { lastSnippet: 'Here is the plan.' }),
  mk('c', 'Refactor the sidebar', { lastSnippet: 'The sidebar now uses one component for every row, so the list stays short.' }),
  mk('d', 'Write the changelog'),
  mk('e', 'Old chat from before')
]
list.forEach((s, i) => (s.updatedAt = 5000 - i))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(list))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'ro', newChatFolder: 'last', lastCwd: data }))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: data, APPDATA: path.join(data, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = (win, name) => win.screenshot({ path: path.join(shots, name + '.png') })

const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const send = (event) => app.evaluate(({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e), event)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.session-item', { timeout: 60000 })
  await win.keyboard.press('Escape')

  // finished sessions show their last answer as a second line, old ones stay single-line
  const rowOf = (t) => win.locator('.session-item', { hasText: t }).first()
  assert.equal((await rowOf('Fix the login bug').locator('.row-sub').innerText()).trim(), 'Fixed the token refresh and added a test.')
  assert.equal(await rowOf('Write the changelog').locator('.row-sub').count(), 0)
  const h1 = (await rowOf('Write the changelog').boundingBox()).height
  const h2 = (await rowOf('Fix the login bug').boundingBox()).height
  assert.ok(h2 > h1, `two-line row is taller (${h2} vs ${h1})`)
  await shot(win, '1-idle')

  // a runs with an active plan step, b waits for an approval, c finished while nobody looked
  await send({ type: 'status', sessionId: 'a', status: 'running' })
  await send({ type: 'plan', sessionId: 'a', steps: [{ text: 'Read the auth module', status: 'done' }, { text: 'Patch the refresh call', status: 'active' }] })
  await send({ type: 'status', sessionId: 'b', status: 'running' })
  await send({ type: 'permission', sessionId: 'b', request: { id: 'p1', toolName: 'Bash', title: 'Run npm publish', canAllowForSession: false } })
  await send({ type: 'status', sessionId: 'c', status: 'running' })
  await send({ type: 'status', sessionId: 'c', status: 'idle' })
  await win.waitForSelector('.live-item.done')
  assert.equal((await rowOf('Fix the login bug').locator('.row-sub').innerText()).trim(), 'Patch the refresh call')
  assert.ok(await rowOf('Fix the login bug').locator('.dot.running').count(), 'running dot')
  assert.match((await rowOf('Fix the login bug').locator('.when').innerText()).trim(), /^\d+:\d\d$/, 'elapsed time on a running row')
  assert.equal((await rowOf('Plan the release').locator('.row-sub').innerText()).trim(), 'Run npm publish')
  assert.ok(await rowOf('Plan the release').locator('.dot.waiting').count(), 'amber dot while waiting')
  assert.ok(await rowOf('Refactor the sidebar').locator('.row-check').count(), 'check mark when finished and unseen')
  assert.match(await win.locator('.live-need').innerText(), /2/, 'two need the user')
  const next = win.locator('.live-next')
  assert.match(await next.innerText(), /Plan the release/, 'waiting comes first')
  assert.match(await next.innerText(), /așteaptă/i)
  await shot(win, '2-live')

  // Ctrl+J jumps to the waiting one; then the finished one is next
  await win.keyboard.press('Control+j')
  await win.waitForSelector('.session-item.active')
  assert.match(await win.locator('.session-item.active .title').innerText(), /Plan the release/)
  assert.match(await next.innerText(), /Refactor the sidebar/)
  assert.match(await next.innerText(), /gata/i)
  await win.keyboard.press('Control+j')
  await win.waitForFunction(() => document.querySelector('.session-item.active .title')?.textContent.includes('Refactor the sidebar'))
  await win.waitForFunction(() => !document.querySelector('.live-item.done'))
  await shot(win, '3-after-jump')

  // a focused finished row hides itself with Ctrl+D
  await send({ type: 'status', sessionId: 'd', status: 'running' })
  await send({ type: 'status', sessionId: 'd', status: 'idle' })
  const done = win.locator('.live-item.done')
  await done.waitFor()
  await done.focus()
  await shot(win, '4-hide-hint')
  await win.keyboard.press('Control+d')
  await win.waitForFunction(() => !document.querySelector('.live-item.done'))

  // the setting turns the second line off
  await win.evaluate(() => window.jolty.app.saveSettings({ sessionSubtitles: false }))
  await win.waitForFunction(() => !document.querySelector('.row-sub'))
  assert.equal((await rowOf('Write the changelog').boundingBox()).height, h1, 'rows are single-line again')
  await win.evaluate(() => window.jolty.app.saveSettings({ sessionSubtitles: true }))
  await win.waitForSelector('.row-sub')

  // glass theme
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'glass' }))
  await win.waitForFunction(() => document.documentElement.dataset.theme === 'glass')
  await send({ type: 'status', sessionId: 'c', status: 'running' })
  await send({ type: 'status', sessionId: 'c', status: 'idle' })
  await pause(500)
  await shot(win, '5-glass')
  console.log('ok, screenshots in', shots)
} finally {
  const proc = app.process()
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
}
