// The composer's extras, in the real window: the Esc chip on Stop, the working status line (no layout shift), the steps row, and
// push-to-talk on Alt with Chromium's fake microphone playing a spoken WAV and the real whisper on this PC.
//   SPEECH=<wav> WHISPER=<dir with whisper-cli.exe> MODEL=<ggml model> SHOTS=<folder> node test/composer-status-ui.mjs
// Opens ONE window; run it alone and short. The folder of screenshots defaults to the temp data folder.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-composer-status-'))
const shots = process.env.SHOTS || data
fs.mkdirSync(shots, { recursive: true })
const { SPEECH, WHISPER, MODEL } = process.env
const voice = Boolean(SPEECH && WHISPER && MODEL)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-composer-status-cwd-'))
if (voice) {
  fs.mkdirSync(path.join(work, 'build', 'whisper'), { recursive: true })
  for (const f of fs.readdirSync(WHISPER)) fs.copyFileSync(path.join(WHISPER, f), path.join(work, 'build', 'whisper', f))
  fs.mkdirSync(path.join(data, 'models'))
  fs.copyFileSync(MODEL, path.join(data, 'models', 'ggml-large-v3-turbo-q5_0.bin'))
}

const tool = (n, status = 'done') => ({ kind: 'tool', id: `t${n}`, name: 'Bash', title: `$ npm-test-${n}`, status, input: { command: `npm-test-${n}` }, output: `ok ${n}` })
const items = [
  { kind: 'user', id: 'u1', text: 'Run everything' },
  { kind: 'reasoning', id: 'r1', text: 'thinking about it' },
  ...Array.from({ length: 12 }, (_, i) => tool(i + 1)),
  { kind: 'assistant', id: 'a1', text: 'All twelve ran.' },
  { kind: 'user', id: 'u2', text: 'Just two more' },
  tool(101),
  tool(102),
  { kind: 'assistant', id: 'a2', text: 'Two ran, no folding.' }
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Claude', engine: 'claude', auth: 'subscription', color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Steps', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'ro', newChatFolder: 'last', lastCwd: data, mascot: false }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify(items))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const args = [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')]
if (voice) args.unshift('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve(SPEECH)}`)
const app = await electron.launch({ args, cwd: work, env, timeout: 60000 })
const pid = app.process().pid
console.log('electron pid', pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const send = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', ev), e)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.setViewportSize({ width: 1500, height: 860 })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(600)

  // ---- steps
  check((await win.locator('.steps').count()) === 2, 'one card per batch: twelve tool calls in one, the two of the second turn in another')
  check((await win.locator('.steps-count').first().textContent()).startsWith('12 pași'), `the row says "12 pași" (${await win.locator('.steps-count').first().textContent()})`)
  check((await win.locator('.tool').count()) === 0, 'folded, no tool call row is in the page')
  await win.screenshot({ path: path.join(shots, 'steps-folded-volt.png') })
  await win.locator('.steps-head').first().click()
  await pause(500)
  check((await win.locator('.steps .tool').count()) === 12, 'a click opens the 12 per-step rows')
  check((await win.locator('.steps-head').first().getAttribute('aria-expanded')) === 'true', 'aria-expanded follows')
  await win.screenshot({ path: path.join(shots, 'steps-open-volt.png') })
  await win.locator('.steps-head').first().click()
  await pause(500)
  check((await win.locator('.steps .tool').count()) === 0, 'a second click folds them again')

  // ---- find inside folded steps
  await win.locator('.messages').click({ position: { x: 5, y: 5 } })
  await win.keyboard.press('Control+f')
  await win.locator('.find-input').fill('npm-test-7')
  await win.keyboard.press('Enter')
  await pause(900)
  check((await win.locator('.steps.steps-open').count()) === 1, 'the find opens the folded steps that hold the hit')
  const hits = await win.evaluate(() => [...(CSS.highlights.get('find-current') ?? [])].length)
  check(hits === 1, `the current hit is highlighted (${hits})`)
  await win.screenshot({ path: path.join(shots, 'steps-find-volt.png') })
  await win.keyboard.press('Escape')
  await win.locator('.steps-head').first().click()
  await pause(400)

  // ---- the working status line and the Stop chip
  const geo = () =>
    win.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect()
      return { composer: r('.composer')?.top, bar: r('.composer-bar')?.top, messages: r('.messages')?.height, row: r('.work-status-row')?.height }
    })
  const idle = await geo()
  check((await win.locator('.work-status').count()) === 0, 'idle: no status line')
  check((await win.locator('.send-btn.has-kbd').count()) === 0, 'idle: no Stop button')
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u3', text: 'Go on' } })
  for (let n = 201; n <= 205; n++) await send({ type: 'item', sessionId: 's1', item: tool(n, n === 205 ? 'running' : 'done') })
  await pause(2300)
  const busy = await geo()
  check((await win.locator('.work-status').count()) === 1, 'running: the status line shows')
  const line = await win.locator('.work-status-text').textContent()
  check(/^Rulează comanda: npm-test-205 · \d+ s$/.test(line), `the line says what runs, then the time, no token count yet (${line})`)
  check(busy.composer === idle.composer && busy.bar === idle.bar, `the composer does not move when the line appears (${idle.composer} -> ${busy.composer})`)
  check(busy.messages === idle.messages, `the message list keeps its height (${idle.messages} -> ${busy.messages})`)
  await send({ type: 'turnOut', sessionId: 's1', out: 2700 })
  await pause(300)
  const line2 = await win.locator('.work-status-text').textContent()
  check(/↓2,7k tokeni/.test(line2), `the real output tokens appear (${line2})`)
  const chip = await win.locator('.send-btn.has-kbd .stop-kbd').textContent()
  check(chip === 'Esc', `the Stop button carries an Esc chip (${chip})`)
  const stop = win.locator('.send-btn.has-kbd')
  check(Boolean(await stop.getAttribute('title')), 'the Stop button has a hover hint')
  check((await win.locator('.steps.steps-running').count()) === 1, 'running: the 5 new calls fold into a live row')
  const c5 = await win.locator('.steps.steps-running .steps-count').textContent()
  check(c5 === '5 pași până acum', `"5 pași până acum" (${c5})`)
  const now = await win.locator('.steps-now').textContent()
  check(/^Folosește Bash → npm-test-205$/.test(now), `the current tool in plain words (${now})`)
  await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await pause(300)
  await win.screenshot({ path: path.join(shots, 'running-volt.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("document.documentElement.setAttribute('data-theme','glass')"))
  await pause(700)
  await win.screenshot({ path: path.join(shots, 'running-glass.png') })
  // Esc stops the answer (the engine is not real here: the click is the same function)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript("document.documentElement.setAttribute('data-theme','volt')"))
  await send({ type: 'status', sessionId: 's1', status: 'idle' })
  // no answer closed this turn, so no footer takes the mark: the line says how it ended for up to 2 s, then leaves
  await pause(2600)
  const after = await geo()
  check((await win.locator('.work-status').count()) === 0, 'idle again: the line is gone')
  check(after.composer === idle.composer, 'and the composer is where it was')

  // ---- push to talk
  const ta = win.locator('.composer textarea')
  const mic = win.locator('.composer .btn.voice')
  const kbd = await win.locator('.mic-kbd').textContent()
  check(kbd === 'Alt', `the mic button shows an Alt chip (${kbd})`)
  check(/Alt/.test((await mic.getAttribute('title')) || ''), 'its hint says to hold Alt')
  await win.screenshot({ path: path.join(shots, 'idle-volt.png') })
  const rec = () => win.locator('.composer .btn.voice.rec').count()
  await ta.click()
  await win.keyboard.down('Alt')
  await pause(150)
  await win.keyboard.up('Alt')
  await pause(700)
  check((await rec()) === 0, 'a quick Alt tap does nothing')
  await win.keyboard.down('Alt')
  await win.keyboard.press('1')
  await pause(700)
  check((await rec()) === 0, 'Alt+1 never starts a recording')
  await win.keyboard.up('Alt')
  if (voice) {
    await win.keyboard.down('Alt')
    await pause(900)
    check((await rec()) === 1, 'holding Alt alone starts recording')
    await win.screenshot({ path: path.join(shots, 'ptt-recording-volt.png') })
    await win.keyboard.press('Escape')
    await pause(300)
    check((await rec()) === 0, 'Esc cancels it')
    await win.keyboard.up('Alt')
    await pause(500)
    check((await ta.inputValue()) === '', 'nothing was written after the cancel')
    await win.keyboard.down('Alt')
    await pause(900)
    check((await rec()) === 1, 'a new hold records again')
    await pause(4500)
    await win.keyboard.up('Alt')
    await win.waitForFunction(() => (document.querySelector('.composer textarea')?.value || '').length > 3, null, { timeout: 90000 }).catch(async (e) => {
      console.log('no text; voice button:', await mic.getAttribute('class'), '| page text with toast:', (await win.locator('[class*=toast]').allInnerTexts()).join(' / '))
      throw e
    })
    const said = await ta.inputValue()
    console.log('transcribed:', said)
    check(/hello/i.test(said), `releasing Alt writes the words at the cursor (${said})`)
  } else console.log('SKIP  push-to-talk recording (set SPEECH, WHISPER, MODEL)')

  // ---- settings row
  await win.locator('.nav-item', { hasText: 'Setări' }).click()
  await win.locator('.page-tab', { hasText: 'General' }).click()
  await win.waitForSelector('text=Dictare cu tasta apăsată', { timeout: 10000 })
  check(true, 'the Settings page has the push-to-talk row')
  await win.getByText('Dictare cu tasta apăsată').scrollIntoViewIfNeeded()
  await win.screenshot({ path: path.join(shots, 'settings-ptt-volt.png') })
} finally {
  await app.close().catch(() => undefined)
  await pause(1500)
  try { fs.rmSync(work, { recursive: true, force: true }) } catch { console.log('temp cwd kept:', work) }
  if (!process.env.SHOTS) console.log('data kept:', data)
  else try { fs.rmSync(data, { recursive: true, force: true }) } catch { /* the app still holds it */ }
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
