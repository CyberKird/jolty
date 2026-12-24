// The first message of a new chat whose turn is over before the page change is (Volt cross-fades it, and on a busy PC the browser is
// late): the chat must not go on showing "running", nor lose its model and title. Real Claude Code on the mock API, a window off screen.
// Needs: python test/mocks/mock_anthropic.py <port>, MOCK_ANTHROPIC=http://127.0.0.1:<port>.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-fast-turn-'))
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: process.env.MOCK_ANTHROPIC || 'http://127.0.0.1:8850', models: ['mock-model', 'mock-mini'], color: '#e0a23b' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'en', newChatFolder: 'last', lastCwd: data, lastProfileId: 'mock', theme: 'volt', mascot: false })
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60000)
  await win.waitForSelector('.composer textarea')
  await win.evaluate(() => {
    window.__idle = 0
    window.jolty.sessions.onEvent((e) => { if (e.type === 'status' && e.status === 'idle') window.__idle++ })
    // the page changes only once the turn is over
    document.startViewTransition = (update) => ({
      finished: new Promise((done) => {
        const t = setInterval(() => {
          if (!window.__idle) return
          clearInterval(t)
          setTimeout(() => (update(), done()), 300)
        }, 50)
      })
    })
  })
  await win.fill('.composer textarea', 'Hello')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.msg-assistant')
  await win.waitForTimeout(1500)
  check((await win.evaluate(() => window.__idle)) > 0, 'the turn ended')
  check((await win.locator('.composer .send-btn.has-kbd').count()) === 0, 'the message box does not offer to stop a turn that is over')
  check((await win.locator('.work-status').count()) === 0, 'nothing says it still works')
  const said = await win.locator('.messages').innerText()
  check(/mock-model/i.test(said) && !/default model/i.test(said), 'the chat knows its model')
} catch (e) {
  console.error(e)
  failed++
} finally {
  await app.close().catch(() => undefined)
  if (proc.exitCode === null) proc.kill()
}
console.log(failed ? `${failed} FAILED` : 'fast turn ok')
process.exit(failed ? 1 : 0)
