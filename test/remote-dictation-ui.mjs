// Dictation from the phone, whole path: Chromium's fake microphone plays a WAV into the phone's page, the page records it, sends it over
// the phone link (its own port, no Tailscale) and Whisper on this PC writes it. Three phones: Chrome on Android, an iPhone's sound
// (its own sample rate, sound switched off until asked for) and a slow line that is cut halfway. Local only, like voice-test.mjs:
//   VOICE_MODEL=.../ggml-large-v3-turbo-q5_0.bin VOICE_WAV=speech.wav VOICE_EXPECT=word node test/remote-dictation-ui.mjs
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { shaper } from './net-shaper.mjs'

const { VOICE_MODEL: model, VOICE_WAV: wav, VOICE_EXPECT: expect } = process.env
assert.ok(model && wav && expect, 'set VOICE_MODEL, VOICE_WAV and VOICE_EXPECT')
const PORT = 47941
const PROXY = 47942
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-phone-voice-'))
fs.mkdirSync(path.join(data, 'models'))
fs.copyFileSync(model, path.join(data, 'models', 'ggml-large-v3-turbo-q5_0.bin'))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Tools', engine: 'claude', auth: 'subscription', color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data }))
fs.writeFileSync(path.join(data, 'remote.json'), JSON.stringify({ enabled: true, port: PORT, devices: [] }))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const net = shaper(PORT, {})
await net.listen(PROXY)
const app = await electron.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve(wav)}`, path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  env,
  timeout: 60000
})
const failed = []
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  // an iPhone: the page's wish for 16000 is not granted, and the sound is off until resume()
  await app.context().addInitScript(() => {
    const rate = Number(localStorage.getItem('test-ios'))
    if (!rate) return
    const Real = window.AudioContext
    window.AudioContext = class extends Real {
      #on = false
      constructor() {
        super({ sampleRate: rate })
        void super.suspend()
      }
      get state() {
        return this.#on ? super.state : 'suspended'
      }
      resume() {
        this.#on = true
        return super.resume()
      }
    }
  })
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, show: true, webPreferences: { sandbox: true } })
    void w.loadURL(url)
  }, `http://127.0.0.1:${PROXY}/#pair=${code}`)
  const phone = await opened
  phone.setDefaultTimeout(60000)
  const box = phone.locator('.composer textarea')
  const mic = phone.locator('.composer .btn.voice')
  const dictate = async (name, seconds, during) => {
    await phone.reload()
    await mic.waitFor()
    net.reset()
    await mic.click()
    await phone.waitForSelector('.composer .btn.voice.rec')
    await phone.waitForTimeout(seconds * 1000)
    const t0 = Date.now()
    if (during) net.set({ kbps: 100, rttMs: 400 })
    await mic.click()
    await during?.()
    await phone.waitForSelector('.composer .btn.voice.idle', { timeout: 240000 })
    const text = await box.inputValue()
    const ok = text.toLowerCase().includes(expect.toLowerCase())
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${Date.now() - t0} ms, ${Math.round(net.peek().wsUp / 1024)} KB up, "${text}"`)
    if (!ok) failed.push(name)
  }
  await phone.waitForSelector('.titlebar-btn')
  await dictate('Chrome on Android', 7)
  for (const rate of [48000, 44100]) {
    await phone.evaluate((r) => localStorage.setItem('test-ios', r), String(rate))
    await dictate(`iPhone at ${rate}`, 7)
  }
  await phone.evaluate(() => localStorage.removeItem('test-ios'))
  // 100 kbps: 12 s of sound take over half a minute, longer than a line may stay silent, and it is cut on the way
  if (!process.env.FAST)
    await dictate('slow line, cut halfway', 12, async () => {
      await phone.waitForTimeout(15000)
      net.cut(2000)
    }).finally(() => net.set({}))
  assert.deepEqual(failed, [])
  console.log('remote dictation ui ok')
} finally {
  await app.close().catch(() => undefined)
  await net.close()
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}
