// The chat's action cards and the "Thinking" line, in the real window: one card per batch of tool calls (arc while it runs, check
// when done, chevron on the right), the short sentence between cards, the thinking sheen at the bottom (a click opens the thought and
// it stays open), copy and time under the answer. Needs no model: events go straight to the window.
//   THEME=volt|glass|frost WIDTH=1200 SHOTS_DIR=<folder> node test/chat-cards-ui.mjs
//   PERF=1 node test/chat-cards-ui.mjs  -> a 3840x2160 window on the main screen, GPU of this run per state (C:/work/jolty-gpu/gpu.py)
// Opens ONE window (on the second screen unless PERF), without focus, closed by its PID at the end.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-chat-cards-'))
const shots = process.env.SHOTS_DIR || data
fs.mkdirSync(shots, { recursive: true })
const theme = process.env.THEME || 'volt'
const width = Number(process.env.WIDTH || 1200)
const perf = Boolean(process.env.PERF)
const now = Date.now()
const tool = (id, name, input, status = 'done', extra = {}) => ({ kind: 'tool', id, name, title: id, status, input, output: 'ok', ...extra })
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Claude', engine: 'claude', auth: 'subscription', color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Cards', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: process.env.LANG_UI || 'en', lastCwd: data, theme, mascot: false, reduceMotion: Boolean(process.env.CALM) }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(
  path.join(data, 'transcripts', 's1.json'),
  JSON.stringify([
    { kind: 'user', id: 'u1', text: 'Make the header sticky and add a footer', at: now - 600_000 },
    { kind: 'reasoning', id: 'r1', text: 'The header lives in src/header.tsx. I will read it first, then the layout.' },
    tool('t1', 'Read', { file_path: 'src/header.tsx' }),
    tool('t2', 'Grep', { pattern: 'position: sticky' }),
    tool('t3', 'Bash', { command: 'npm run lint' }),
    { kind: 'assistant', id: 'a1', text: 'The header is a plain block. Making it sticky now.' },
    tool('t4', 'Edit', { file_path: 'src/header.tsx' }, 'done', { diffs: [{ path: 'src/header.tsx', kind: 'update', diff: '-a\n+b' }] }),
    { kind: 'assistant', id: 'a2', text: 'Done: the header sticks to the top and the footer sits under the content.', turn: { ms: 41_000, out: 1310 } }
  ])
)

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const pid = app.process().pid
console.log('electron pid', pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const send = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', ev), e)
const shot = async (name) => {
  if (perf) return
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  const file = path.join(shots, `${name}-${theme}-${width}.png`)
  fs.writeFileSync(file, Buffer.from(png, 'base64'))
  console.log('shot', file)
}
const gpu = (label) => {
  const v = execFileSync('python', ['-I', 'C:/work/jolty-gpu/gpu.py', path.basename(data), '6'], { encoding: 'utf8' }).trim()
  console.log(`GPU ${label}: ${v} %`)
}
// a stream of thinking text from the main process (no per-delta round trip from this script)
const stream = (on) =>
  app.evaluate(({ BrowserWindow }, on) => {
    const g = globalThis
    clearInterval(g.__thinkStream)
    if (!on) return
    let n = 0
    g.__thinkStream = setInterval(() => {
      BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'delta', sessionId: 's1', itemId: 'r9', kind: 'reasoning', delta: `step ${n++} of the reasoning goes on here. ` })
    }, 33)
  }, on)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await app.evaluate(({ BrowserWindow }, { w, perf }) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setBounds(perf ? { x: 0, y: 0, width: 3840, height: 2160 } : { x: 3840 + 40, y: 40, width: w, height: 900 })
  }, { w: width, perf })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(900)

  // ---- a finished turn: two cards, the sentence between them, copy and time under the answer
  const cards = await win.locator('.steps').count()
  check(cards === 2, `one card per batch of tool calls (${cards})`)
  check((await win.locator('.steps .steps-done').count()) === 2, 'finished cards show a check')
  check((await win.locator('.msg-assistant[data-item="a1"]').count()) === 1, 'the sentence between the cards is in the flow')
  check((await win.locator('.msg-assistant[data-item="a2"] .msgbar [aria-label]').count()) >= 2, 'the answer has its action buttons')
  const hintless = await win.evaluate(() => [...document.querySelectorAll('.messages button')].filter((b) => !b.textContent.trim() && !(b.title && b.getAttribute('aria-label'))).length)
  check(hintless === 0, `every icon-only button has a title and an aria-label (${hintless} without)`)
  await shot('cards-done')
  if (perf) gpu('idle, finished chat')
  if (cards) {
    await win.locator('.steps-head').first().hover()
    await pause(300)
    await shot('cards-hover')
    await win.locator('.steps-head').first().click()
    await pause(500)
    check((await win.locator('.steps.steps-open .tool').count()) === 3, 'a click opens the card with its three steps')
    await shot('cards-open')
    await win.locator('.steps-head').first().click()
    await pause(400)
  }

  // ---- a running turn: the card spins while its tool runs
  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u2', text: 'Now run the tests', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await send({ type: 'item', sessionId: 's1', item: tool('t8', 'Bash', { command: 'npm test' }, 'running') })
  await pause(600)
  check((await win.locator('.steps.steps-running .steps-spin').count()) === 1, 'the running card shows the arc')
  await shot('cards-running')
  if (perf) gpu('running card, arc')

  // ---- then it thinks: the sheen at the bottom, the card's arc holds still (one animation at a time)
  await send({ type: 'item', sessionId: 's1', item: { ...tool('t8', 'Bash', { command: 'npm test' }, 'done') } })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'reasoning', id: 'r9', text: 'The tests pass. ' } })
  await stream(true)
  await pause(800)
  check((await win.locator('.think-shimmer').count()) === 1, 'the thinking line shimmers')
  const anims = await win.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.messages')).length)
  check(anims <= 1, `at most one animation runs in the chat (${anims})`)
  await shot('thinking')
  if (perf) gpu('thinking sheen + streaming thought')
  await win.locator('.think-head, .reasoning-live .reasoning-head').first().click()
  await pause(500)
  check((await win.locator('.reasoning-live .body').count()) === 1, 'a click opens the thought, live')
  await shot('thinking-open')
  await stream(false)
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a9', text: 'All 214 tests pass.', turn: { ms: 9000, out: 200 } } })
  await send({ type: 'status', sessionId: 's1', status: 'idle' })
  await pause(600)
  check((await win.locator('.reasoning[open], .reasoning .body').count()) >= 1, 'the opened thought stays open after the model is done')
  check((await win.locator('.think-shimmer').count()) === 0, 'no sheen once the turn ended')
  await shot('turn-done')
  if (perf) gpu('idle after the turn')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await app.close().catch(() => undefined)
  try {
    process.kill(pid)
  } catch {
    /* already closed */
  }
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
