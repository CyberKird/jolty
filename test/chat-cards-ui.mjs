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
// EFFORT=off|max|<other>: a DeepSeek endpoint profile (its levels are known offline: off, low, high, max) so the loader shows a tier
const effort = process.env.EFFORT
fs.writeFileSync(
  path.join(data, 'profiles.json'),
  JSON.stringify([
    effort
      ? { id: 'p1', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', baseUrl: 'https://api.deepseek.com/anthropic', local: true, models: ['deepseek-chat'], color: '#4d6bfe' }
      : { id: 'p1', name: 'Claude', engine: 'claude', auth: 'subscription', color: '#d97757' }
  ])
)
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Cards', permissionMode: 'ask', createdAt: 2, updatedAt: 2, ...(effort ? { model: 'deepseek-chat', effort } : {}) }, { id: 's2', profileId: 'p1', engine: 'claude', cwd: data, title: 'Child', parentId: 's1', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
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
// a run of crops round the working dots, for a frame strip (window pixels: the page zoom is applied)
const frames = async (name, n = 8, gap = 140, sel = '.orbit-dots.moving') => {
  if (perf) return
  for (let k = 0; k < n; k++) {
    const png = await app.evaluate(async ({ BrowserWindow }, sel) => {
      const w = BrowserWindow.getAllWindows()[0]
      const r = await w.webContents.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el?.scrollIntoView({ block: "nearest" }); const b = el?.getBoundingClientRect(); return b ? [b.left, b.top, b.width, b.height, innerWidth, innerHeight] : null })()`)
      if (!r) return ''
      const z = w.webContents.getZoomFactor()
      const pad = 8
      // keep the crop inside the window (a crop past its edge fails to capture)
      const x0 = Math.max(0, r[0] - pad), y0 = Math.max(0, r[1] - pad)
      const x1 = Math.min(r[4], r[0] + r[2] + pad), y1 = Math.min(r[5], r[1] + r[3] + pad)
      if (x1 - x0 < 2 || y1 - y0 < 2) return ''
      const rect = { x: Math.floor(x0 * z), y: Math.floor(y0 * z), width: Math.floor((x1 - x0) * z), height: Math.floor((y1 - y0) * z) }
      return (await w.capturePage(rect)).toPNG().toString('base64')
    }, sel)
    if (png) fs.writeFileSync(path.join(shots, `frames-${name}-${theme}-${k}.png`), Buffer.from(png, 'base64'))
    else console.log('frame', name, k, 'not on screen')
    await pause(gap)
  }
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
  // GPU bisect: one CSS override per run (BISECT='.x{animation:none!important}')
  if (process.env.BISECT) await win.addStyleTag({ content: process.env.BISECT })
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

  // ---- a running turn: the card spins while its tool runs; past 20 s the working line shows the step's own time
  const line = () => win.locator('.work-status-text').textContent()
  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u2', text: 'Build the installer', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  // the model thinks a moment first, so the command starts after the turn (its own time then differs from the turn's)
  if (!perf) await pause(6000)
  await send({ type: 'item', sessionId: 's1', item: tool('t8', 'Bash', { command: 'npm run dist -- --win nsis --x64 --publish never && node scripts/verify-installer.mjs out/Jolty-Setup.exe' }, 'running') })
  await pause(1500)
  check((await win.locator('.steps.steps-running .steps-spin').count()) === 1, 'the running card shows the arc')
  check(/^Rulează comanda: npm run dist/.test((await line()) || ''), `the working line says what runs (${await line()})`)
  check((await win.locator('.work-status .orbit-dots.rest').count()) === 1, 'while the card arc turns, the working dots rest')
  await shot('cards-running')
  if (perf) gpu('running card, arc')
  await pause(perf ? 14_000 : 20_500)
  const longLine = (await line()) || ''
  if (!perf) check(/ · \d+ s · \d+ s$/.test(longLine), `a long step shows its own time beside the turn's (${longLine})`)
  const oneRow = await win.evaluate(() => {
    const el = document.querySelector('.work-status-text')
    return el ? el.getBoundingClientRect().height < 24 && el.scrollWidth >= el.clientWidth : false
  })
  check(oneRow, 'the long command stays on one line')
  await shot('work-long-command')

  // ---- then it thinks: the sheen at the bottom, the card's arc holds still (one animation at a time)
  await send({ type: 'item', sessionId: 's1', item: { ...tool('t8', 'Bash', { command: 'npm run dist' }, 'done') } })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'reasoning', id: 'r9', text: 'The build is done. ' } })
  await stream(true)
  await pause(1500)
  check((await win.locator('.think-shimmer').count()) === 1, 'the thinking line shimmers')
  const anims = await win.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.messages')).length)
  check(anims <= 2, `one moving thing in the chat: the sheen (its window and its words move as one) (${anims})`)
  check(/^Se gândește/.test((await line()) || ''), `the working line says it thinks (${await line()})`)
  check((await win.locator('.work-status .orbit-dots.rest').count()) === 1, 'while the sheen moves, the working dots rest (one moving thing)')
  await shot('thinking')
  if (perf) {
    gpu('thinking sheen + streaming thought')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
    await pause(1000)
    gpu('window hidden, still thinking')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
    await pause(1000)
  }
  await win.locator('.think-head').click()
  await pause(500)
  check((await win.locator('.reasoning-live .body').count()) === 1, 'a click opens the thought, live')
  await shot('thinking-open')
  await stream(false)

  // ---- it writes the answer
  await send({ type: 'item', sessionId: 's1', item: tool('t9', 'Bash', { command: 'node scripts/sign.mjs', description: 'sign the installer', run_in_background: true }) })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a8', text: 'Signing runs in the background. ' } })
  await pause(1100)
  check(/^Scrie răspunsul/.test((await line()) || ''), `while text arrives: writing the reply (${await line()})`)
  await shot('work-writing')
  // ---- the answer went quiet, the background command still runs
  await send({ type: 'delta', sessionId: 's1', itemId: 'a8', kind: 'assistant', delta: 'Te anunț automat când pachetul e gata.' })
  await pause(4200)
  check(/^Așteaptă o comandă în fundal: sign the installer/.test((await line()) || ''), `quiet with a background command: says it waits on it (${await line()})`)
  check((await win.locator('.work-status .orbit-dots.moving > i:not(.ghost)').count()) === 3, 'nothing moves in the chat: the working dots juggle')
  const tier = await win.locator('.work-status .orbit-dots').getAttribute('data-tier')
  console.log('effort tier on the loader:', tier, 'ghosts:', await win.locator('.work-status .orbit-dots > i.ghost').count())
  await frames(effort ? `work-${effort}` : 'work')
  await shot('work-background')
  if (perf) gpu('waiting on a background command, dots juggle')
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a9', text: 'The installer is built and signed.', turn: { ms: 9000, out: 200 } } })
  await send({ type: 'status', sessionId: 's1', status: 'idle' })
  // the footer of the turn that just ended plays one orbit into its settled pose; older footers stay still
  await pause(60)
  check((await win.locator('.turn-footer .orbit-dots.still.play').count()) === 1, 'only the new footer plays its flourish')
  await win.evaluate(() => document.querySelector('.orbit-dots.still.play')?.closest('.turn-footer')?.setAttribute('data-shot', ''))
  await frames(effort ? `flourish-${effort}` : 'flourish', 9, 120, '.turn-footer[data-shot] .orbit-dots')
  await pause(perf ? 1700 : 400)
  check((await win.locator('.turn-footer .orbit-dots.play').count()) === 0, 'the flourish ran once and settled')
  await win.locator('.turn-footer').first().hover()
  await pause(150)
  const replay = await win.evaluate(() => [...document.querySelectorAll('.turn-footer')][0].getAnimations({ subtree: true }).length)
  check(replay >= 3, `hovering an older footer plays the orbit again (${replay} animations)`)
  await win.mouse.move(5, 5)
  check((await win.locator('.steps.steps-open details.reasoning[open]').count()) === 1, 'the opened thought stays open, its card opens around it')
  check((await win.locator('.think-shimmer').count()) === 0, 'no sheen once the turn ended')
  check((await win.locator('.turn-footer .orbit-dots.still').count()) >= 1, 'a finished turn shows the dots at rest')
  await shot('turn-done')
  if (perf) gpu('idle after the turn')

  // ---- a turn that waits on the sessions it started
  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u3', text: 'Split it in two sessions', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await send({ type: 'status', sessionId: 's2', status: 'running' })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a10', text: 'Two sessions run; I wait for them.' } })
  await pause(4200)
  check(/^Așteaptă sesiunile pornite \(1\)/.test((await line()) || ''), `quiet with sessions running: says it waits on them (${await line()})`)
  await shot('work-sessions')
  await send({ type: 'status', sessionId: 's2', status: 'idle' })
  await send({ type: 'status', sessionId: 's1', status: 'idle' })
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
