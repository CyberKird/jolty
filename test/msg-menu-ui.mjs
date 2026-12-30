// The menu of a chat message (right click, Shift+F10, long press) and mentions. Right click a user message and Reply: the quote
// bar shows. Right click an agent message and Mention: the chip shows. Send: the outgoing text carries the mention line and the
// quote, the chip stays on the sent bubble. While the agent runs, Undo and Edit in the menu are off with the hint. Also "@" in the
// composer, the action row at 700 px, the selection pill on the user's own bubble.
// Needs no model: the profile is local and sessions:send is replaced in the main process, so nothing runs and nothing is
// written outside the temporary data dir. One window, on the second screen, without taking focus.
// Env: THEME (volt, glass, ...), WIDTH (default 1200), LANG_UI (en), SHOTS_DIR.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-msg-menu-'))
const shots = process.env.SHOTS_DIR || data
fs.mkdirSync(shots, { recursive: true })
const theme = process.env.THEME || 'volt'
const width = Number(process.env.WIDTH || 1200)
const now = Date.now()
const t0 = new Date(now)
t0.setHours(14, 5, 0, 0)
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Menus', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: process.env.LANG_UI || 'en', newChatFolder: 'last', lastCwd: data, theme }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([
  { kind: 'user', id: 'u1', text: 'Make the header sticky on every page', at: t0.getTime() - 3600_000 },
  { kind: 'assistant', id: 'a1', text: 'Done, the header now sticks to the top.', turn: { ms: 40_000 } },
  { kind: 'user', id: 'u2', text: 'Now add a dark mode toggle next to the logo', at: t0.getTime() },
  { kind: 'assistant', id: 'a2', text: 'Added the **toggle** in the header. It remembers the choice:\n\n```ts\nlocalStorage.setItem("theme", "dark")\n```', turn: { ms: 65_000 } }
]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--no-sandbox'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  const file = path.join(shots, `${name}-${theme}-${width}.png`)
  fs.writeFileSync(file, Buffer.from(png, 'base64'))
  return file
}
const size = (w) =>
  app.evaluate(({ BrowserWindow, screen }, w) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    // position first, then size: bounds across screens of different scale shrink the window
    b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
    b.setSize(Math.min(w, d.workArea.width - 40), Math.min(900, d.workArea.height - 40))
  }, w)
const emit = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', ev), e)
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}

try {
  const win = await app.firstWindow()
  // what the composer sends is recorded here instead of reaching an engine
  await app.evaluate(({ ipcMain }) => {
    globalThis.sent = []
    ipcMain.removeHandler('sessions:send')
    ipcMain.handle('sessions:send', (_e, id, text) => {
      globalThis.sent.push({ id, text })
    })
  })
  await size(width)
  win.setDefaultTimeout(20000)
  // the window has no OS focus (it must not take it): emulate it, for :focus-visible and the keyboard
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  const row = (id) => win.locator(`[data-item="${id}"]`)
  await row('a2').locator('.md').waitFor()
  await pause(400)
  const menu = win.locator('.ctx')
  const labels = async () => (await menu.locator('.ctx-item').allInnerTexts()).map((s) => s.trim())
  const item = (name) => menu.locator('.ctx-item', { hasText: name }).first()

  // 1. right click the user's own message: Reply, Mention, side chat, copy, select, fork, undo, edit
  await row('u2').locator('.message-text').click({ button: 'right', position: { x: 30, y: 8 } })
  await menu.waitFor()
  await pause(250)
  const userItems = await labels()
  console.log('user menu:', userItems.join(' | '))
  for (const want of ['Reply to this message', 'Mention this message', 'Ask in the side chat', 'Copy message', 'Select all', 'Branch from here', 'Go back to this message', 'Edit and resend'])
    check(userItems.some((l) => l.startsWith(want)), `user menu has "${want}"`)
  check((await menu.getAttribute('role')) === 'menu' && (await menu.locator('[role="menuitem"]').count()) === userItems.length, 'menu and items carry their roles')
  await shot('menu-user')
  await item('Reply to this message').click()
  await win.locator('.quote-bar').waitFor()
  check((await win.locator('.quote-bar .quote-text').innerText()).includes('dark mode toggle'), 'Reply on a user message puts it in the quote bar')

  // 2. right click an agent message: Mention, then the chip shows above the composer
  await row('a2').locator('.md p').first().click({ button: 'right', position: { x: 20, y: 6 } })
  await menu.waitFor()
  await pause(250)
  const agentItems = await labels()
  console.log('agent menu:', agentItems.join(' | '))
  for (const want of ['Reply to this message', 'Mention this message', 'Copy message', 'Copy as Markdown', 'Copy last code block'])
    check(agentItems.some((l) => l.startsWith(want)), `agent menu has "${want}"`)
  check(!agentItems.some((l) => l.startsWith('Edit and resend')), 'no edit on an agent message')
  await shot('menu-agent')
  await item('Mention this message').click()
  const chip = win.locator('.ref-bar .ref-chip')
  await chip.waitFor()
  check((await chip.innerText()).includes('Added the toggle'), 'Mention puts a chip above the composer with the excerpt')
  check(/\d{1,2}:\d{2}/.test(await chip.locator('.ref-who').innerText()), 'the chip of an answer that closed a turn has its time')
  await pause(300)
  await shot('composer-reply-mention')

  // 3. "@" lists the chat's messages after the files; Enter on one adds a second chip and types nothing
  const ta = win.locator('.composer textarea')
  await ta.fill('@sticky')
  await ta.press('End')
  await win.locator('.mention[data-msg]').first().waitFor()
  check((await win.locator('.mention[data-msg]').first().innerText()).includes('Make the header sticky'), '"@" finds a message of the chat by its words')
  await shot('at-list')
  await win.locator('.mention[data-msg]').first().click()
  await pause(150)
  check((await win.locator('.ref-bar .ref-chip').count()) === 2, 'picking it adds a second chip')
  check((await ta.inputValue()) === '', 'and leaves no "@" text behind')
  // the chip can be taken off again
  await win.locator('.ref-bar .ref-chip').nth(1).locator('button').click()
  check((await win.locator('.ref-bar .ref-chip').count()) === 1, 'a chip comes off with its x')

  // 4. send: the mention line, then the quote, then the text; the bars empty; the chip stays on the sent bubble
  await ta.fill('Make it remember per device')
  await ta.press('Enter')
  await win.waitForFunction(() => document.querySelectorAll('.ref-bar').length === 0 && document.querySelectorAll('.quote-bar').length === 0)
  const sent = await app.evaluate(() => globalThis.sent)
  check(sent.length === 1, 'one message went out')
  const text = sent[0]?.text || ''
  console.log('sent text:\n' + text)
  check(/^Regarding your reply at \d{1,2}:\d{2}: “Added the toggle in the header\. It remembers the choice: localStorage\.setItem\("theme", "dark"\)”\n\n> Now add a dark mode toggle next to the logo\n\nMake it remember per device$/.test(text), 'the outgoing text is mention line, quote, text')
  // the engine echoes the user's message into the transcript; the renderer already shows the chat as running
  await emit({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'sent1', text, at: Date.now() } })
  await row('sent1').locator('.ref-sent .ref-chip').waitFor()
  check((await row('sent1').locator('.message-text').innerText()) === 'Make it remember per device', 'the bubble shows only the words written')
  check((await row('sent1').locator('.msg-quote').innerText()).includes('dark mode toggle'), 'the quote shows above them')
  await pause(300)
  await shot('sent-bubble')

  // 5. while it runs: Undo and Edit are in the menu but off, with the same hint as the row
  await row('u1').locator('.message-text').click({ button: 'right', position: { x: 20, y: 6 } })
  await menu.waitFor()
  for (const name of ['Go back to this message', 'Edit and resend']) {
    const it = item(name)
    check((await it.getAttribute('aria-disabled')) === 'true', `"${name}" is off while the agent runs`)
    check(/finishes|Stop/.test((await it.getAttribute('title')) || ''), `"${name}" says why`)
  }
  check((await item('Branch from here').getAttribute('aria-disabled')) === null, 'Branch stays on')
  await pause(250)
  await shot('menu-running')
  await item('Edit and resend').click({ force: true })
  await pause(200)
  check((await row('u1').locator('.umsg-edit').count()) === 0, 'a click on the off Edit does nothing')
  await win.keyboard.press('Escape')
  await pause(250)
  check((await menu.count()) === 0, 'Esc closes the menu')
  await emit({ type: 'status', sessionId: 's1', status: 'idle' })
  await pause(200)

  // 6. keyboard: Shift+F10 on a focused message opens the menu with the first item on, arrows move, Esc closes, focus stays
  await row('a1').evaluate((el) => el.focus())
  await win.keyboard.press('Shift+F10')
  await menu.waitFor()
  await pause(100)
  const on = () => menu.locator('.ctx-item.on').innerText()
  const first = await on()
  await win.keyboard.press('ArrowDown')
  check((await on()) !== first, 'ArrowDown moves the highlight')
  await win.keyboard.press('Escape')
  await pause(250)
  check((await menu.count()) === 0 && (await win.evaluate(() => document.activeElement?.getAttribute('data-item'))) === 'a1', 'Esc closes it and the message keeps the focus')
  await row('a1').evaluate((el) => el.focus())
  await win.keyboard.press('ContextMenu')
  await menu.waitFor()
  check(true, 'the Menu key opens it too')
  await win.keyboard.press('Escape')
  await pause(250)

  // 7. a selection inside the user's bubble: the pill shows, and the menu replies to and copies just the selection
  // the chat follows its end: scrolled up with the wheel first, or the first message is above the window
  await win.locator('.messages').evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true }))
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
  })
  await pause(300)
  const box = await row('u1').locator('.message-text').boundingBox()
  await win.mouse.move(box.x + 4, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + Math.min(box.width - 4, 120), box.y + box.height / 2, { steps: 6 })
  await win.mouse.up()
  await pause(400)
  check((await win.locator('.sel-popup').count()) === 1, 'selecting text in the user\'s own bubble shows the pill')
  await shot('selection-user')
  await row('u1').locator('.message-text').click({ button: 'right', position: { x: 30, y: box.height / 2 } })
  await menu.waitFor()
  const selItems = await labels()
  console.log("selection menu:", selItems.join(" | "), "· selected:", JSON.stringify(await win.evaluate(() => String(window.getSelection()))))
  check(selItems[0] === 'Copy' && selItems.includes('Reply to the selection'), 'with a selection: Copy first, then Reply to the selection')
  await item('Reply to the selection').click()
  await pause(150)
  const q = await win.locator('.quote-bar .quote-text').innerText()
  check(q.length > 0 && q.length < 'Make the header sticky on every page'.length, `the quote is the selection only ("${q}")`)
  await win.locator('.quote-bar button').click()

  // 8. a long press on a touch screen opens the same menu
  await row('a1').locator('.md').evaluate((el) => {
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: r.left + 10, clientY: r.top + 8 }))
  })
  await pause(750)
  check((await menu.count()) === 1, 'a long press opens the menu')
  await row('a1').locator('.md').evaluate((el) => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })))
  await win.keyboard.press('Escape')
  await pause(250)

  // 9. the action rows: Reply and Mention on the user's own message, Mention under the agent's; 700 px wide with the sidebar open
  for (const w of [width, 700]) {
    // the window stops at 960 px (minWidth): narrower layouts are emulated on the page
    if (w !== width) await (await win.context().newCDPSession(win)).send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 0, mobile: false })
    await pause(500)
    await row('u2').hover()
    await pause(300)
    const acts = row('u2').locator('.umsg-acts')
    const labelsRow = await acts.locator('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))
    check(labelsRow[0] === 'Reply to this message' && labelsRow[1] === 'Mention this message', `the row starts with Reply and Mention (${w} px)`)
    check((await acts.locator('button').evaluateAll((bs) => bs.every((b) => b.title))) === true, 'every button has a hover hint')
    const r = await acts.boundingBox()
    const m = await win.locator('.messages').boundingBox()
    check(r.height <= 26 && r.x >= m.x && r.x + r.width <= m.x + m.width, `the row stays on one line inside the chat at ${w} px (${Math.round(r.width)} px wide)`)
    check(await win.locator('.sidebar').isVisible(), `the sidebar is open (${w} px)`)
    await shot(`row-user-${w}`)
    await row('a2').hover()
    await pause(300)
    check((await row('a2').locator('.msgbar .cp-mention').count()) === 1, `the agent's row has Mention (${w} px)`)
    await shot(`row-agent-${w}`)
  }

  console.log(failed ? `${failed} FAILED` : 'all passed', '· screenshots in', shots)
} catch (e) {
  console.log('FAIL', e.stack || e.message)
  failed++
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  process.exitCode = failed ? 1 : 0
}
