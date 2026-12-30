// A question from the real Claude Code on the mock API: its own AskUserQuestion with a picture in a preview shows on the card, the answer
// with its note reaches the model, and what was chosen is in the saved conversation after a restart.
// Needs: python test/mocks/mock_anthropic.py <port>, MOCK_ANTHROPIC=http://127.0.0.1:<port>.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-question-engine-'))
const pic = path.join(data, 'one.png')
fs.writeFileSync(pic, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
const W = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
W('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: process.env.MOCK_ANTHROPIC || 'http://127.0.0.1:8850', models: ['mock-model'], color: '#e0a23b' }])
W('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
W('settings.json', { language: 'en', newChatFolder: 'last', lastCwd: data, lastProfileId: 'mock', theme: 'volt', mascot: false, shareMcp: false })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: data, USERPROFILE: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const run = async (work) => {
  const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
  const proc = app.process()
  try {
    const win = await app.firstWindow()
    win.setDefaultTimeout(60000)
    await win.waitForSelector('.composer textarea')
    await work(win)
  } finally {
    await Promise.race([app.close().catch(() => undefined), pause(10000)])
    if (proc.exitCode === null) proc.kill()
    await pause(600)
  }
}
try {
  const args = { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'First', description: 'the plain one', preview: `![first](<${pic.split(path.sep).join('/')}>)` }, { label: 'Second', description: 'the other one' }] }] }
  await run(async (win) => {
    await win.fill('.composer textarea', `RUN_MCP=AskUserQuestion MCP_ARGS=${JSON.stringify(args)}`)
    await win.keyboard.press('Enter')
    await win.waitForSelector('.question-thumb img')
    await win.locator('.question-option').first().click()
    await win.locator('.question-note').fill('but smaller')
    await win.keyboard.press('Enter')
    await win.waitForSelector('.asked')
    assert.match(await win.locator('.asked').innerText(), /Which one\?[\s\S]*First\s+but smaller/)
    // the mock repeats the beginning of what the tool gave it
    await win.waitForFunction(() => /am vazut rezultatul/.test([...document.querySelectorAll('.msg-assistant')].at(-1)?.textContent ?? ''))
    await pause(1500)
  })
  const saved = fs.readdirSync(path.join(data, 'transcripts')).map((f) => fs.readFileSync(path.join(data, 'transcripts', f), 'utf8')).join('\n')
  assert.match(saved, /Note from the user about this choice: but smaller/)
  await run(async (win) => {
    await win.locator('.session-item').first().click()
    await win.waitForSelector('.asked img')
  })
  console.log('ok question through the engine')
} finally {
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }) } catch { /* cleaned later */ }
}
