// The action row under the user's own messages: time, Reply, Mention, Fork, Undo, Edit, Copy. Undo drops what came after and puts the text back in
// the box, Edit opens an editor in the bubble (Esc closes it), Fork opens a new chat holding what came before with the text in its box.
// Needs no model: the profile is local and nothing is sent. The window opens on the second screen without taking focus.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-msg-actions-'))
const shots = process.env.SHOTS_DIR || data
const now = Date.now()
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Branching', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: process.env.LANG_UI || 'en', newChatFolder: 'last', lastCwd: data, theme: process.env.THEME || 'volt' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([
  { kind: 'user', id: 'u1', text: 'Make the header sticky', at: now - 3 * 86400_000 },
  { kind: 'assistant', id: 'a1', text: 'Done, the header now sticks to the top.' },
  { kind: 'user', id: 'u2', text: 'Now add a dark mode toggle', at: now - 2 * 3600_000 },
  { kind: 'tool', id: 't2', name: 'Edit', title: 'Edit header.tsx', status: 'done', diffs: [{ path: 'src/header.tsx', kind: 'update', diff: '-a\n+b' }] },
  { kind: 'assistant', id: 'a2', text: 'Added the toggle in the header.' },
  { kind: 'user', id: 'u3', text: 'And a footer', at: now - 5 * 60_000 },
  { kind: 'assistant', id: 'a3', text: 'Footer added.' }
]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const width = Number(process.env.WIDTH || 1200)
// page.screenshot is off under the app's page zoom: the window paints itself instead
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  fs.writeFileSync(path.join(shots, `${name}-${process.env.THEME || 'volt'}-${width}.png`), Buffer.from(png, 'base64'))
}
try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }, w) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setBounds({ x: 3840 + 40, y: 40, width: w, height: 900 })
  }, width)
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  const row = (id) => win.locator(`.msg-row[data-item="${id}"]`)
  await row('u3').waitFor()

  // the time labels, relative then clock then day
  const time = async (id) => row(id).locator('.umsg-time').getAttribute('data-t')
  assert.equal(await time('u3'), process.env.LANG_UI === 'ro' ? '5 min' : '5 min')
  // two hours ago is still today, except in the first two hours after midnight
  assert.match(await time('u2'), new Date(now - 2 * 3600_000).getDate() === new Date(now).getDate() ? /^\d{1,2}:\d{2}/ : /, /)
  assert.match(await time('u1'), /, /)
  // each button has a hint
  for (const b of await row('u2').locator('.umsg-acts button').all()) assert.ok(await b.getAttribute('aria-label'), 'every button is labelled')
  assert.equal(await row('u2').locator('.umsg-acts button').count(), 6)
  // find does not see the time labels: no text node in the row
  assert.equal((await row('u2').locator('.umsg-acts').innerText()).trim(), '')

  await row('u2').hover()
  await pause(300)
  await shot('hover')

  // Edit: the editor takes the bubble's place with the text, Esc closes it
  await row('u2').locator('.umsg-acts button').nth(4).click()
  const ta = row('u2').locator('.umsg-edit textarea')
  await ta.waitFor()
  assert.equal(await ta.inputValue(), 'Now add a dark mode toggle')
  await pause(500)
  await shot('edit')
  await ta.press('Escape')
  await pause(200)
  assert.equal(await row('u2').locator('.umsg-edit').count(), 0, 'Esc closes the editor')

  // Undo on u2: a file was edited after it, so a small confirm says so first; Esc closes it and nothing changes
  await row('u2').hover()
  await row('u2').locator('.umsg-acts button').nth(3).click()
  const confirm = row('u2').locator('.umsg-confirm')
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /\(1\)/, 'the confirm counts the edited file')
  await shot('confirm')
  await confirm.press('Escape')
  await pause(200)
  assert.equal(await row('u2').locator('.umsg-confirm').count(), 0)
  assert.equal(await row('u3').count(), 1, 'nothing dropped without the confirm')

  // Undo on u3: only the message and its answer go, no confirm, the text returns to the box
  await row('u3').hover()
  await row('u3').locator('.umsg-acts button').nth(3).click()
  await win.waitForFunction(() => !document.querySelector('.msg-row[data-item="u3"]'), undefined, { timeout: 20000 })
  assert.equal(await win.locator('.msg-assistant[data-item="a3"]').count(), 0)
  assert.equal(await win.locator('.composer textarea').inputValue(), 'And a footer')
  const saved = JSON.parse(fs.readFileSync(path.join(data, 'transcripts', 's1.json'), 'utf8'))
  assert.deepEqual(saved.map((i) => i.id), ['u1', 'a1', 'u2', 't2', 'a2'], 'the cut is saved')

  // Fork from u2: a new chat with u1 and a1, the text in its box; the original stays
  await win.locator('.composer textarea').fill('')
  await row('u2').hover()
  await row('u2').locator('.umsg-acts button').nth(2).click()
  await win.waitForFunction(() => !document.querySelector('.msg-row[data-item="u2"]'), undefined, { timeout: 20000 })
  await row('u1').waitFor()
  assert.equal(await win.locator('.composer textarea').inputValue(), 'Now add a dark mode toggle')
  const sessions = JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8'))
  assert.equal(sessions.length, 2, 'a second chat exists')
  const fork = sessions.find((s) => s.id !== 's1')
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'transcripts', `${fork.id}.json`), 'utf8')).map((i) => i.id), ['u1', 'a1'])
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'transcripts', 's1.json'), 'utf8')).length, 5, 'the original is untouched')
  await shot('fork')
  console.log('ok, screenshots in', shots)
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
}
