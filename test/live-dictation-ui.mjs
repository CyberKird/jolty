// Live dictation in the real app with the real engine: Chromium's fake microphone plays a WAV into the composer. Local only:
//   VOICE_MODEL=.../ggml-large-v3-turbo-q5_0.bin VOICE_WAV=speech.wav VOICE_EXPECT=word [VOICE_SHOTS=dir] node test/live-dictation-ui.mjs
// The WAV should hold at least 10 seconds of speech. build/whisper needs whisper-cli.exe and whisper-live.exe.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const { VOICE_MODEL: model, VOICE_WAV: wav, VOICE_EXPECT: expect, VOICE_SHOTS: shots } = process.env
assert.ok(model && wav && expect, 'set VOICE_MODEL, VOICE_WAV and VOICE_EXPECT')
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-live-'))
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-live-project-'))
fs.mkdirSync(path.join(data, 'models'))
fs.copyFileSync(model, path.join(data, 'models', 'ggml-large-v3-turbo-q5_0.bin'))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:9', models: ['mock-model'], vision: false, color: '#e0a23b' }]))
fs.writeFileSync(path.join(data, 'secrets.json'), JSON.stringify({ mock: { enc: false, value: 'sk-mock' } }))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ newChatFolder: 'last', lastCwd: project, lastProfileId: 'mock', mascot: false }))
if (shots) fs.mkdirSync(shots, { recursive: true })

const app = await electron.launch({
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve(wav)}`, path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')],
  env: { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1', HOME: data, USERPROFILE: data }
})
const errors = []
try {
  const win = await app.firstWindow()
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.setViewportSize({ width: 1400, height: 860 })
  const box = win.locator('.composer textarea')
  const mic = win.locator('.composer .btn.voice')
  const value = () => box.inputValue()
  const shot = async (name) => shots && win.locator('.composer').screenshot({ path: path.join(shots, `${name}.png`) })
  const live = () => win.evaluate(() => ({ soft: [...document.querySelectorAll('.live-words .soft')].map((e) => e.textContent).join(' '), all: document.querySelector('.live-words')?.textContent.replace(/\u200b/g, '') }))
  const idle = () => win.waitForSelector('.composer .btn.voice.idle', { timeout: 60000 })
  const words = (n) => win.waitForFunction((n) => (document.querySelector('.live-words')?.textContent || '').split(/\s+/).length > n, n, { timeout: 60000 })
  await mic.waitFor()

  // 1. words while speaking, lighter at the end, in the same place as the box's own letters; typing before them does not disturb
  await box.fill('Prima linie.\n')
  await box.press('Control+End')
  let t0 = Date.now()
  await mic.click()
  await win.waitForSelector('.live-words .soft', { timeout: 60000 })
  console.log(`first words after ${Date.now() - t0} ms (model load included): ${(await live()).all}`)
  await words(8)
  const now = await live()
  assert.ok(now.soft, 'the last words are soft')
  const fit = await win.evaluate(() => {
    const ta = document.querySelector('.composer textarea')
    const el = document.querySelector('.live-words > div')
    const s = getComputedStyle(document.querySelector('.live-words .soft'))
    return { heights: [ta.scrollHeight, el.offsetHeight], ta: getComputedStyle(ta).color, opacity: Number(s.opacity), text: [ta.value, el.textContent.replace(/\u200b/g, '')] }
  })
  assert.equal(fit.text[0], fit.text[1])
  assert.ok(Math.abs(fit.heights[0] - fit.heights[1]) <= 1 || fit.heights[1] < fit.heights[0], `same line breaks: ${fit.heights}`)
  assert.equal(fit.ta, 'rgba(0, 0, 0, 0)')
  for (const [name, theme] of [['volt'], ['glass', 'glass'], ['frost', 'frost']]) {
    if (!shots) break
    await win.evaluate((t) => (t ? (document.documentElement.dataset.theme = t) : delete document.documentElement.dataset.theme), theme)
    await win.waitForTimeout(350)
    await shot(`live-${name}`)
  }
  await win.evaluate(() => delete document.documentElement.dataset.theme)
  await box.focus()
  await box.press('Control+Home')
  await box.pressSequentially('Nota mea: ', { delay: 60 })
  await win.waitForTimeout(1500)
  assert.equal(await box.evaluate((e) => e.selectionStart), 10, 'the caret stays where the user types')
  assert.ok((await value()).startsWith('Nota mea: Prima linie.\n'))
  t0 = Date.now()
  await mic.click()
  await idle()
  const text = await value()
  console.log(`final text ${Date.now() - t0} ms after the stop: ${text}`)
  assert.ok(text.startsWith('Nota mea: Prima linie.\n') && text.toLowerCase().includes(expect.toLowerCase()), text)
  assert.equal(await win.locator('.live-words').count(), 0)
  assert.equal(await box.evaluate((e) => e.selectionStart), 10)

  // 2. Escape takes the live words out again and leaves the typed ones
  await box.fill('ramane')
  await mic.click()
  await words(5)
  await win.keyboard.press('Escape')
  await idle()
  assert.equal(await value(), 'ramane')

  // 3. a live word fixed by hand stays fixed, and what is said after it still comes
  await box.fill('')
  await mic.click()
  await words(5)
  await box.focus()
  await box.evaluate((e) => e.setSelectionRange(3, 3))
  await win.keyboard.type('XYZ')
  await win.waitForTimeout(4000)
  await mic.click()
  await idle()
  const fixed = await value()
  console.log(`fixed by hand: ${fixed}`)
  assert.equal(fixed.slice(3, 6), 'XYZ')
  assert.ok(fixed.length > 40)

  // 4. push-to-talk
  await box.fill('')
  await box.focus()
  await win.keyboard.down('Alt')
  await win.waitForSelector('.live-words .soft', { timeout: 60000 })
  await words(4)
  await win.keyboard.up('Alt')
  await idle()
  console.log(`push-to-talk: ${await value()}`)
  assert.ok((await value()).split(' ').length >= 4)

  // 5. Enter while dictating: the message goes with the final words
  await box.fill('')
  await mic.click()
  await words(5)
  await box.focus()
  const said = await win.locator('.msg-user').count()
  await win.keyboard.press('Enter')
  // the send waits for the final words, and says so; a second Enter does not make a second message
  await win.waitForSelector('.composer .send-btn[aria-busy="true"]', { timeout: 5000 })
  await win.keyboard.press('Enter')
  assert.equal(await win.locator('.msg-user').count(), said, 'nothing goes out before the final words')
  await win.waitForSelector('.msg-user')
  const line = await win.waitForSelector('.delivery', { timeout: 5000 }).then((l) => l.getAttribute('data-view'))
  console.log(`sent by Enter while dictating: ${await win.locator('.msg-user').last().innerText()} [${line}]`)
  await win.waitForFunction(() => document.querySelector('.composer textarea')?.value === '' && !document.querySelector('.composer .btn.voice.busy, .composer .btn.voice.rec'), null, { timeout: 60000 })
  await win.waitForSelector('.chat-title')
  await win.waitForTimeout(1500)
  assert.equal(await win.locator('.msg-user').count(), said + 1, 'one message, not two')
  assert.ok((await win.locator('.msg-user').last().innerText()).toLowerCase().split(/\s+/).length > 5)
  if (shots) await win.screenshot({ path: path.join(shots, 'sent.png') })

  // 6. switched off: nothing until the end, then the same text as ever
  await win.evaluate(() => window.jolty.app.saveSettings({ liveDictation: 'off' }))
  await box.fill('')
  await mic.click()
  await win.waitForTimeout(6000)
  assert.equal(await value(), '')
  t0 = Date.now()
  await mic.click()
  await idle()
  console.log(`live words off: ${Date.now() - t0} ms: ${await value()}`)
  assert.ok((await value()).length > 10)
  await win.evaluate(() => window.jolty.app.saveSettings({ liveDictation: 'on' }))
  await box.fill('')

  // 7. a comment said about selected text: only the final text, as the question in the side chat
  await win.evaluate(() => {
    const el = document.querySelector('.msg-user') || document.querySelector('[class*="msg-user"]')
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let n = walk.nextNode()
    while (n && n.textContent.trim().length < 8) n = walk.nextNode()
    getSelection().setBaseAndExtent(n, 0, n, n.textContent.length)
  })
  const pill = win.locator('.sel-popup .sel-mic')
  await pill.click()
  await win.waitForSelector('.sel-popup .sel-mic.rec')
  await win.waitForTimeout(5000)
  assert.equal(await win.locator('.live-words').count(), 0)
  await pill.click()
  await win.waitForFunction((w) => new RegExp(`buton|setări|${w}`, 'i').test(document.querySelector('.side-chat')?.innerText || ''), expect, { timeout: 60000 })
  console.log('selection pill: the comment reached the side chat')

  // 8. the quick entry box (its page in a window of its own: the global shortcut would press the user's keys)
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, preload) => {
    const main = BrowserWindow.getAllWindows()[0]
    const url = main.webContents.getURL().split(/[?#]/)[0]
    const w = new BrowserWindow({ x: -6000, y: 100, width: 640, height: 220, webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true } })
    void w.loadURL(url + '#quick')
  }, path.resolve('out/preload/index.js'))
  const quick = await opened
  await quick.locator('.quick-box textarea').fill('Nota:')
  await quick.locator('.btn.voice').click()
  await quick.waitForFunction(() => (document.querySelector('.live-words')?.textContent || '').split(/\s+/).length > 5, null, { timeout: 60000 })
  if (shots) await quick.screenshot({ path: path.join(shots, 'quick.png') })
  await quick.locator('.btn.voice').click()
  await quick.waitForSelector('.btn.voice.idle', { timeout: 60000 })
  const note = await quick.locator('.quick-box textarea').inputValue()
  console.log(`quick entry: ${note}`)
  assert.ok(note.startsWith('Nota: ') && note.length > 20)
  assert.deepEqual(errors, [])
  console.log('ok')
} finally {
  await app.close()
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 })
}
