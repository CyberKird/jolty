// A big chat resumed after its cache expired (CostlyChat.tsx), in the built app on the mock model with the real Claude Code: the card, its
// three answers, the new chat that points at the old one, and what each way sends to the model. Its own data dir, home and mock
// (MOCK_PORT, default 8871), a window off screen; stops what it started. Shots go to SHOTS_DIR.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { _electron as electron } from 'playwright-core'

const port = Number(process.env.MOCK_PORT || 8871)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-costly-'))
const data = path.join(root, 'data')
const home = path.join(root, 'home')
const proj = path.join(root, 'proj')
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, home, proj, shots, path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const file = (f) => path.join(data, f)
const json = (f) => JSON.parse(fs.readFileSync(file(f), 'utf8'))
const write = (f, v) => fs.writeFileSync(file(f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['five'], vision: true, color: '#e0a23b' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: process.env.UI_LANG || 'en', lastProfileId: 'mock', lastCwd: proj, autoProject: false, mascot: false, lowPower: 'off', learningLoop: false, askEffort: false })
const log = path.join(root, 'mock.log')
const mock = spawn('python', [path.resolve('test/mocks/mock_anthropic.py'), String(port), log], { stdio: 'ignore', windowsHide: true, env: { ...process.env, LOG_ALL: '1' } })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: home, USERPROFILE: home, APPDATA: path.join(root, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
for (const k of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(k)) delete env[k]

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const requests = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.stream)
const until = async (fn, what, ms = 60000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true
    await pause(100)
  }
  check(false, `timed out: ${what}`)
  return false
}
let app, win, proc
const start = async () => {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 60000 })
  proc = app.process()
  console.log('electron pid', proc.pid)
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setPosition(-6000, 100)
    b.setSize(1320, 860)
  })
  win.setDefaultTimeout(30000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.composer textarea', { timeout: 60000 })
  await pause(700)
}
const box = '.composer textarea'
const sig = (name) => win.screenshot({ path: path.join(shots, `${name}.png`) })
const idle = () => until(() => win.evaluate(() => !document.querySelector('.composer .stop-kbd')), 'turn end')
const answers = () => win.locator('.msg-assistant').count()
const send = async (text) => {
  const n = await answers()
  await win.fill(box, text)
  await win.keyboard.press('Enter')
  await until(async () => (await answers()) > n, `answer to ${text.slice(0, 30)}`)
  await idle()
  await pause(300)
}
const cards = () => win.locator('.costly').count()
const session = (id) => json('sessions.json').find((s) => s.id === id)
/** The chat as it is `hours` later: Jolty's own note (or none, like a chat from an older version) and Claude Code's file. */
const age = (id, hours, forget = false) => {
  const all = json('sessions.json')
  const s = all.find((x) => x.id === id)
  if (forget) delete s.ctx
  else s.ctx.at -= hours * 3600e3
  if (s.resumeAsk?.continuedAt) s.resumeAsk.continuedAt -= hours * 3600e3
  write('sessions.json', all)
  const dir = path.join(home, '.claude', 'projects')
  for (const d of fs.readdirSync(dir)) {
    const f = path.join(dir, d, `${s.engineSessionId}.jsonl`)
    if (fs.existsSync(f)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"timestamp":"([^"]+)"/g, (_, t) => `"timestamp":"${new Date(Date.parse(t) - hours * 3600e3).toISOString()}"`))
  }
}
const open = async (id) => {
  await win.locator('.session-item', { hasText: session(id).title, hasNotText: '(continued)' }).click()
  await win.waitForSelector('.msg-user')
  await pause(600)
}

try {
  await start()
  // ---- a big conversation, really in Claude Code's file
  await send(`Build the checkout page. ${'alpha beta gamma delta. '.repeat(2500)}`)
  for (let i = 0; i < 4; i++) await send(`Step ${i}. ${'more words about the step. '.repeat(2200)}`)
  await send('RUN_TODO')
  await send('RUN_WRITE WRITE_LINES=5 WRITE_NAME=checkout.txt')
  await send('CACHED=155000 the last thing said')
  const old = json('sessions.json')[0].id
  let s = session(old)
  check(s.ctx?.ttl === 3600e3 && s.ctx.used > 155000, `the size and the cache lifetime are kept with the chat (${JSON.stringify(s.ctx)})`)
  await win.fill(box, 'one more')
  await pause(300)
  check((await cards()) === 0 && (await win.locator('.context-meter.cold').count()) === 0, 'nothing is said while the cache is alive')
  await win.fill(box, '')
  await app.close()

  // ---- a day later, a chat from a version that did not keep the size
  age(old, 26, true)
  await start()
  await open(old)
  await until(() => win.locator('.context-meter.cold').count(), 'the quiet mark in the header')
  check((await cards()) === 0, 'only looking at the chat shows no card')
  await win.locator('.context-meter').hover()
  await pause(600)
  await sig('header-hint')
  await win.locator(box).click()
  await win.keyboard.type('Now do the emails')
  check((await cards()) === 1, 'the card comes with the first words')
  check(/155k tokens/.test(await win.locator('.costly').innerText()) && /26 hours/.test(await win.locator('.costly').innerText()), 'it says the size and the pause')
  check((await win.locator('.costly button:not([title])').count()) === 0, 'every button has a hint')
  await pause(400)

  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await pause(500)
    for (const w of [1320, 700, 390, 320]) {
      const phone = w < 600
      await app.evaluate(({ BrowserWindow }, ww) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 400); b.setSize(ww, 800) }, w)
      await win.evaluate((p) => { document.documentElement.classList.toggle('remote', p); document.querySelector('.app')?.classList.toggle('no-sidebar', p) }, phone)
      await pause(500)
      await sig(`card-${theme}-${w}`)
      const bad = await win.evaluate(() => {
        const c = document.querySelector('.costly').getBoundingClientRect()
        const b = document.querySelector('.composer').getBoundingClientRect()
        const inside = [...document.querySelectorAll('.costly button, .costly-text')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right + 0.5 && r.bottom <= c.bottom })
        return { inside, screen: c.left >= 0 && c.right <= innerWidth + 0.5 && c.top >= 0, above: c.bottom <= b.top, clear: [...document.querySelectorAll('.tasks')].every((e) => e.getBoundingClientRect().top >= c.bottom + 4), width: Math.abs(c.width - b.width) < 1.5, tall: c.height / innerHeight }
      })
      check(bad.inside && bad.clear && bad.screen && bad.above && bad.width && bad.tall < 0.5, `${theme} ${w}: the card fits above the box ${JSON.stringify(bad)}`)
      if (phone) check(await win.evaluate(() => [...document.querySelectorAll('.costly button')].every((e) => e.getBoundingClientRect().height >= 43)), `${theme} ${w}: finger-sized buttons`)
    }
  }
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }))
  await win.evaluate(() => { document.documentElement.classList.remove('remote'); document.querySelector('.app')?.classList.remove('no-sidebar') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 860))
  await pause(500)

  // ---- a new chat before anything was sent: the text and the picture move into its box
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await win.locator('.composer input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png })
  await win.waitForSelector('.attachment')
  const before = requests().length
  const oldText = fs.readFileSync(file(`transcripts/${old}.json`), 'utf8')
  await win.locator('.costly .btn.primary').click()
  await win.waitForSelector('.earlier-chat')
  await pause(500)
  check((await win.inputValue(box)) === 'Now do the emails' && (await win.locator('.attachment').count()) === 1, 'the text and the picture are in the new box')
  check(requests().length === before, 'no model was asked anything')
  check((await cards()) === 0, 'the new chat has no card')
  const fresh = json('sessions.json').find((x) => x.refFrom === old)
  s = session(old)
  check(fresh && fresh.cwd === s.cwd && fresh.model === s.model && fresh.permissionMode === s.permissionMode, 'same project, model and mode')
  await sig('new-chat')
  await win.locator('.earlier-chat button').click()
  await until(async () => (await win.locator('.earlier-chat').count()) === 0, 'back to the old chat')
  await pause(500)
  check((await win.inputValue(box)) === '', 'the old box is empty: the message moved, it was not copied')
  await win.locator('.session-item', { hasText: fresh.title }).first().click()
  await win.waitForSelector('.earlier-chat')
  await pause(400)
  await win.locator(box).click()
  await win.keyboard.press('Enter')
  await until(async () => (await answers()) > 0, 'the answer in the new chat')
  await idle()
  const first = requests().slice(before).find((r) => r.all_text.includes('Now do the emails'))
  check(first?.has_image, 'the picture went with it')
  for (const part of ['This chat goes on from an earlier one', 'Build the checkout page', 'checkout.txt', 'Rulez build-ul', `references${path.sep}${old}.md`, 'the last thing said']) check(first?.all_text.includes(part), `the brief has: ${part}`)
  check(!(await win.locator('.msg-user').first().innerText()).includes('earlier one'), 'the chat shows only the words of the user')
  const ref = fs.readFileSync(file(`references/${old}.md`), 'utf8')
  check(ref.includes('Step 3.') && ref.includes('Build the checkout page'), 'the whole old chat is in the file')
  check(fs.readFileSync(file(`transcripts/${old}.json`), 'utf8') === oldText, 'the old chat is untouched')
  await send('and a second one')
  check(!requests().at(-1).last.includes('earlier one'), 'the brief goes once')

  // ---- the old chat: Enter holds, a second Enter goes on there, and the pause is not asked about again
  await win.locator('.session-item', { hasText: s.title, hasNotText: '(continued)' }).click()
  await until(async () => (await win.locator('.earlier-chat').count()) === 0, 'the old chat again')
  await pause(500)
  await win.locator(box).click()
  await win.keyboard.type('Go on here')
  const n = requests().length
  await win.keyboard.press('Enter')
  await pause(700)
  check(requests().length === n && (await win.inputValue(box)) === 'Go on here' && (await win.locator('.costly.held').count()) === 1, 'the first Enter keeps the message and points at the card')
  await sig('card-held')
  const m = await answers()
  await win.keyboard.press('Enter')
  await until(async () => (await answers()) > m, 'the second Enter sends it here')
  await idle()
  await pause(400)
  const on = requests().slice(n).find((r) => r.all_text.includes('Go on here'))
  check(on?.all_text.includes('Step 3.'), 'the old chat went on with all it had')
  console.log(`MEASURED characters of messages sent: going on ${on.msg_chars}, new chat ${first.msg_chars} (${(100 * first.msg_chars / on.msg_chars).toFixed(1)}%)`)
  check(first.msg_chars < on.msg_chars / 4, 'the new chat reads much less')
  await win.locator(box).click()
  await win.keyboard.type('x')
  check((await cards()) === 0, 'warm again: no card')
  await win.fill(box, '')
  await send('CACHED=155000 again')
  await app.close()

  // ---- a held message sent through the new chat, then muting
  age(old, 3)
  await start()
  await open(old)
  await win.locator(box).click()
  await win.keyboard.type('Held then moved')
  await win.keyboard.press('Enter')
  await pause(200)
  await win.locator('.costly .btn.primary').click()
  await until(async () => (await win.locator('.earlier-chat').count()) === 1 && (await answers()) > 0, 'a held message is sent in the new chat')
  await idle()
  check(requests().at(-1).all_text.includes('Held then moved') && requests().at(-1).msg_chars < on.msg_chars / 4, 'with the brief, not the history')
  await win.locator('.session-item', { hasText: s.title, hasNotText: '(continued)' }).click()
  await until(async () => (await win.locator('.earlier-chat').count()) === 0, 'old chat')
  await pause(400)
  await win.locator(box).click()
  await win.keyboard.type('y')
  check((await cards()) === 1, 'the old chat still asks')
  await win.locator('.costly .btn.ghost').click()
  await pause(300)
  check((await cards()) === 0 && (await win.inputValue(box)) === 'y' && session(old).resumeAsk?.muted === true, 'muted for this chat, the text stays')
  check((await win.locator('.context-meter.cold').count()) === 1, 'the quiet mark stays')

  // ---- the setting
  await win.evaluate(() => window.jolty.app.saveSettings({ costlyChats: false }))
  await pause(400)
  check((await win.locator('.context-meter.cold').count()) === 0, 'off: the mark goes at once')
  await win.evaluate(() => window.jolty.app.saveSettings({ costlyChats: true }))
  await win.locator('.nav-item', { hasText: 'Settings' }).first().click()
  await pause(700)
  await win.locator('.page-tab', { hasText: 'Models and sessions' }).click()
  await pause(500)
  const row = win.getByText('Ask before expensive messages')
  await row.scrollIntoViewIfNeeded()
  await pause(300)
  check((await row.count()) === 1, 'Settings has the switch')
  await sig('settings')
} catch (err) {
  check(false, `stopped: ${err?.stack || err}`)
  await sig('failure').catch(() => undefined)
} finally {
  await app?.close().catch(() => undefined)
  try { proc?.kill() } catch { /* gone */ }
  mock.kill()
  await pause(800)
  if (!failed && !process.env.KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  else console.log('kept', root)
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
