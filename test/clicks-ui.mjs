// Every click finds what it was aimed at (npm run test:clicks-ui): right after a switch of page or conversation, while the lists of the
// sidebar would sort themselves again between press and release, and when a second click comes before the first one has its content.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-clicks-ui-'))
const w = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const now = Date.now()
fs.mkdirSync(path.join(data, 'transcripts'))
w('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['m'], color: '#e0a23b' }])
w('settings.json', { language: 'en', theme: 'volt', mascot: false, reduceMotion: false, usagePing: false, backgroundNoticeShown: true, lastProfileId: 'mock' })
w('sessions.json', Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: 'C:\\work\\one', title: `Chat ${i}.`, permissionMode: 'ask', createdAt: now - i * 1e6, updatedAt: now - i * 1e6, lastSnippet: 'Said something' })))
const long = Array.from({ length: 600 }, (_, i) => (i % 2 ? { kind: 'assistant', id: `i${i}`, text: `Answer ${i}` } : { kind: 'user', id: `i${i}`, text: `Question ${i}` }))
for (let i = 0; i < 12; i++) w(`transcripts/s${i}.json`, i === 5 ? long : long.slice(0, 6))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const emit = (...events) => app.evaluate((_e, l) => l.forEach((e) => globalThis.joltyTestEvent(e)), events)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(-6000, 100); b.setSize(1400, 1100) })
  await win.waitForSelector('.session-item')
  await win.keyboard.press('Escape')
  await pause(800)
  const openName = () => win.evaluate(() => document.querySelector('.session-item.active .title')?.textContent)
  const at = (sel, text) => win.evaluate(([s, t]) => { const x = [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t)); const r = x.getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 } }, [sel, text])
  const order = (sel) => win.evaluate((s) => [...document.querySelectorAll(s)].map((e) => /Chat \d+/.exec(e.textContent)?.[0]).join(), sel)

  // 1. the sidebar and the message box take clicks at every moment of a switch
  const blocked = await win.evaluate(async () => {
    const nav = document.querySelectorAll('.nav-item')[1]
    const spot = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + 60, r.y + r.height / 2)) }
    const bad = []
    ;[...document.querySelectorAll('.session-item')].find((e) => e.textContent.includes('Chat 3.')).click()
    const t0 = performance.now()
    while (performance.now() - t0 < 900) {
      await new Promise((r) => setTimeout(r, 5))
      if (!spot(nav)) bad.push(`sidebar at ${Math.round(performance.now() - t0)} ms`)
      const box = document.querySelector('.composer textarea')
      if (box && !spot(box)) bad.push(`message box at ${Math.round(performance.now() - t0)} ms`)
    }
    return bad
  })
  assert.deepEqual(blocked, [], 'something lies over the window during a switch')
  assert.equal(await openName(), 'Chat 3.')

  // 2. chats end and start between press and release: the row under the pointer stays
  await win.mouse.move(900, 500)
  await emit(...[7, 8, 9].map((i) => ({ type: 'status', sessionId: `s${i}`, status: 'running' })))
  await win.waitForFunction(() => document.querySelectorAll('.live-item').length === 3)
  const live = await order('.live-item')
  const p = await at('.live-item', 'Chat 8.')
  await win.mouse.move(p.x, p.y, { steps: 3 })
  await emit({ type: 'delta', sessionId: 's9', itemId: 'x', kind: 'assistant', delta: 'Done' }, { type: 'status', sessionId: 's9', status: 'idle' })
  await pause(150)
  await win.mouse.down()
  await emit({ type: 'status', sessionId: 's6', status: 'running' }, { type: 'status', sessionId: 's7', status: 'idle' })
  await pause(150)
  assert.equal(await order('.live-item'), live, 'the Live list waits while a click is under way')
  await win.mouse.up()
  await pause(500)
  assert.equal(await openName(), 'Chat 8.')
  assert.notEqual(await order('.live-item'), live, 'after the click it shows what changed')

  // 3. the last click wins, also when the one before was still being read
  await win.evaluate(() => {
    const row = (t) => [...document.querySelectorAll('.session-item')].find((e) => e.textContent.includes(t))
    row('Chat 4.').click()
    row('Chat 3.').click()
  })
  await pause(700)
  assert.equal(await openName(), 'Chat 3.')
  await win.evaluate(() => {
    ;[...document.querySelectorAll('.session-item')].find((e) => e.textContent.includes('Chat 10.')).click()
    ;[...document.querySelectorAll('.nav-item')].find((e) => e.textContent.includes('Settings')).click()
  })
  await win.waitForSelector('.page')
  await pause(500)
  assert.ok(await win.locator('.page').count(), 'the page clicked last stays')

  // 4. a long chat known only from the pieces of its running turn opens with its last part, not with all of its past in the page
  await emit({ type: 'status', sessionId: 's5', status: 'running' }, { type: 'delta', sessionId: 's5', itemId: 'n1', kind: 'assistant', delta: 'Working' })
  await pause(200)
  await win.evaluate(() => [...document.querySelectorAll('.session-item')].find((e) => e.textContent.includes('Chat 5.')).click())
  await win.waitForSelector('.messages-inner')
  await pause(900)
  const drawn = await win.locator('.messages-inner > *').count()
  assert.ok(drawn > 50 && drawn < 300, `${drawn} messages in the page`)
  console.log('clicks ok')
} finally {
  await app.close().catch(() => undefined)
  await pause(300)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
