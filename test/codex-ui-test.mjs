import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-codex-ui-'))
const project = path.join(data, 'project')
const config = path.join(data, 'profiles', 'mock', 'codex')
fs.mkdirSync(project, { recursive: true })
fs.mkdirSync(config, { recursive: true })
const write = (file, value) => fs.writeFileSync(path.join(data, file), JSON.stringify(value))
write('profiles.json', [{ id: 'mock', name: 'Local Codex test', engine: 'codex', auth: 'apiKey', isDefaultDir: false, color: '#123456' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('sessions.json', [{ id: 'chat', profileId: 'mock', engine: 'codex', cwd: project, title: 'Compaction regression', model: 'mock-model', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }])
write('settings.json', { newChatFolder: 'last', lastCwd: project, lastProfileId: 'mock', askEffort: false })
fs.writeFileSync(path.join(config, 'config.toml'), [
  'model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]',
  'name = "Local Responses"', `base_url = "${process.env.MOCK_RESPONSES || 'http://127.0.0.1:8767'}/v1"`,
  'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'
].join('\n'))
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({
  executablePath: path.resolve(process.platform === 'win32' ? 'node_modules/electron/dist/electron.exe' : 'node_modules/.bin/electron'),
  args: ['--no-sandbox', path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env
})
try {
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (err) => errors.push(String(err)))
  await win.locator('.session-item').first().click()
  await win.locator('.chat-title', { hasText: 'Compaction regression' }).waitFor()
  await win.waitForTimeout(500)
  const input = win.locator('.composer textarea')
  const stop = win.locator('.composer .stop-kbd')
  // whether the chat ever stopped looking live, or an error showed, between two messages
  await win.evaluate(() => {
    window.__gaps = 0
    window.__errors = 0
    let live = false
    new MutationObserver(() => {
      const now = Boolean(document.querySelector('.composer .stop-kbd'))
      if (live && !now) window.__gaps++
      live = now
      if (document.querySelector('.pending-msg, .toast.error')) window.__errors++
    }).observe(document.body, { subtree: true, childList: true })
  })
  await input.fill('First message')
  await win.getByRole('button', { name: 'Trimite (Enter)', exact: true }).click()
  await stop.waitFor({ state: 'visible' })
  await input.fill('Sent during startup STEER_ME')
  await win.getByRole('button', { name: 'Trimite (Enter)', exact: true }).click()
  // Codex may answer both in one go: what counts is that an answer knows the second message
  await win.locator('.msg-assistant', { hasText: '[steered]' }).first().waitFor({ timeout: 45000 })
  await stop.waitFor({ state: 'hidden', timeout: 45000 })
  assert.equal(await input.inputValue(), '')
  assert.deepEqual(await win.evaluate(() => [window.__gaps, window.__errors]), [1, 0], 'live from the first message to the last answer, no error, nothing waiting for a button')
  console.log('PASS a message sent during startup is read and answered')

  await win.locator('.context-meter').click()
  await stop.waitFor({ state: 'visible' })
  await input.fill('Sent during compaction')
  const before = await win.locator('.msg-assistant').count()
  await win.getByRole('button', { name: 'Trimite (Enter)', exact: true }).click()
  await win.getByText('Conversația a fost compactată ca să încapă în context.', { exact: true }).waitFor({ timeout: 45000 })
  await win.waitForFunction((n) => document.querySelectorAll('.msg-assistant').length > n, before, { timeout: 45000 })
  await stop.waitFor({ state: 'hidden', timeout: 45000 })
  assert.equal(await input.inputValue(), '')
  assert.deepEqual(errors, [])
  console.log('PASS compaction completes, the message sent meanwhile is answered, running indicator clears')
} finally {
  await app.close()
}
