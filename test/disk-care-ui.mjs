// The disk space card in Settings, on a made-up PC: sizes, the dry run, cleaning what the list shows, the log, the switch; and the Library
// filled by the reader thread of the built app. SHOTS=folder saves pictures of the card in each theme.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-disk-care-ui-'))
const data = path.join(root, 'data')
const pc = path.join(root, 'pc')
const put = (p, v) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, v))
const w = (f, v) => put(path.join(data, f), typeof v === 'string' ? v : JSON.stringify(v))
w('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:18799', models: ['m'], color: '#e0a23b' }])
w('settings.json', { language: 'en', theme: 'volt', mascot: false, shareMcp: false, backgroundNoticeShown: true, lastProfileId: 'mock' })
const now = Date.now()
w('sessions.json', Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: 'C:\\work', title: `Chat ${i}`, permissionMode: 'ask', createdAt: now - i * 1e6, updatedAt: now - i * 1e6 })))
const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
for (let i = 0; i < 20; i++) w(`transcripts/s${i}.json`, [{ kind: 'user', id: 'u', text: `see https://example.com/${i}`, images: [{ name: `p${i}.png`, dataUrl: px }] }, { kind: 'assistant', id: 'a', text: 'x'.repeat(200000) }])
w('models/ggml.bin', 'm'.repeat(9e6))
w('skill-backups/a/SKILL.md', 'b'.repeat(2e6))
put(path.join(pc, 'home', '.claude', 'projects', 'a.jsonl'), 'c'.repeat(5e6))
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
const setup = path.join(pc, 'updates', 'pending', `Jolty-Setup-${version}.exe`)
put(setup, 's'.repeat(4e6))
put(path.join(pc, 'updates', 'installer.exe'), 's'.repeat(4e6))
put(path.join(pc, 'updates', 'pending', 'update-info.json'), JSON.stringify({ fileName: path.basename(setup) }))
put(path.join(pc, 'temp', 'jolty-images', 'mine.png'), 'keep')

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_CARE_PC: pc }
delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 90000 })
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.waitForSelector('.session-item')
  const go = (page) => app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: p }), page)

  await go('library')
  await win.waitForFunction(() => document.querySelector('.lib-chip .count')?.textContent === '20')
  await win.waitForSelector('.lib-thumb.ready img')
  assert.equal(await win.locator('.lib-thumb').first().getAttribute('title'), 'p0.png', 'newest conversation first')
  console.log('ok library: 20 pictures, newest first, drawn')

  await win.evaluate(() => localStorage.setItem('jolty.settingsTab', 'about'))
  // the Settings button: the 'settings' event is the phone's notice, it opens General at the phone card
  await win.locator('.nav-item').last().click()
  const card = win.locator('.care')
  await card.locator('.care-row').first().waitFor()
  const rows = await card.locator('.care-row').allInnerTexts()
  assert.match(rows[0], /Dictation models[\s\S]*8\.6 MB/)
  assert.ok(rows.some((r) => /Update files[\s\S]*7\.6 MB/.test(r)), rows.join('|'))
  assert.match(await card.innerText(), /never touched by Jolty: Claude Code 4\.8 MB/)
  for (const b of await card.locator('button, label, .care-row').all()) assert.ok(await b.getAttribute('title'), 'every control says what it does on hover')

  await card.getByText('Show what would be deleted').click()
  await card.locator('.care-list li').waitFor()
  assert.equal(await card.locator('.care-list li').count(), 1)
  assert.match(await card.locator('.care-list li').innerText(), /Jolty-Setup-/)
  assert.ok(fs.existsSync(setup), 'the list deletes nothing')
  console.log('ok sizes and dry run')

  if (process.env.SHOTS) {
    fs.mkdirSync(process.env.SHOTS, { recursive: true })
    for (const theme of ['volt', 'glass', 'frost']) {
      await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
      await win.waitForTimeout(900)
      await card.scrollIntoViewIfNeeded()
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
      fs.writeFileSync(path.join(process.env.SHOTS, `disk-care-${theme}.png`), Buffer.from(png, 'base64'))
    }
  }

  await card.locator('button', { hasText: /^\s*Delete 3\.8 MB/ }).click()
  await card.getByText('Freed so far: 3.8 MB').waitFor()
  assert.ok(!fs.existsSync(setup))
  assert.ok(fs.existsSync(path.join(pc, 'updates', 'installer.exe')) && fs.existsSync(path.join(pc, 'temp', 'jolty-images', 'mine.png')))
  await card.locator('summary').click()
  assert.match(await card.locator('.care-log').innerText(), /version already installed/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'housekeeping.json'), 'utf8')).runs[0].items.length, 1)
  await card.locator('input[type=checkbox]').uncheck()
  await win.waitForTimeout(400)
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).diskCare, false)
  assert.deepEqual(errors, [])
  console.log('ok cleaned what was listed, logged, switched off')
} finally {
  await app?.close().catch(() => undefined)
  await new Promise((r) => setTimeout(r, 500))
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
