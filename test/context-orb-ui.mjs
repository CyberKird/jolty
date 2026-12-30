// The context sphere of the header and the hover explanations of the page (npm run test:context-orb-ui): the card, the menu by mouse and by
// keys, the autocompact settings it writes, what it says on an engine that cannot be told, and tips that replace the system's without
// getting in the way of a click. SHOTS_DIR=dir takes pictures in every theme (DSF=1.5 for the scale). One window, off every screen.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const shots = process.env.SHOTS_DIR && path.resolve(process.env.SHOTS_DIR)
if (shots) fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-orb-ui-'))
const w = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const now = Date.now()
fs.mkdirSync(path.join(data, 'transcripts'))
w('profiles.json', [
  { id: 'c', name: 'Claude', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['m'], color: '#d97757' },
  { id: 'x', name: 'Codex', engine: 'codex', auth: 'apiKey', models: ['gpt'], color: '#10a37f' },
  { id: 'o', name: 'OpenCode', engine: 'opencode', auth: 'existing', color: '#e8a13c' }
])
w('settings.json', { language: 'en', theme: 'volt', uiScale: 100, mascot: false, lowPower: 'off', reduceMotion: false, usagePing: false, backgroundNoticeShown: true, costlyChats: false, lastProfileId: 'c' })
const chats = [['s1', 'c', 'claude', 'Speed up the export', 550_000, 1_000_000], ['s2', 'x', 'codex', 'Codex chat', 90_000, 258_400], ['s3', 'o', 'opencode', 'OpenCode chat', 180_000, 200_000]]
w('sessions.json', chats.map(([id, profileId, engine, title, used, size], i) => ({ id, profileId, engine, cwd: 'C:\\work\\one', title, permissionMode: 'ask', createdAt: now - i * 1e6, updatedAt: now - i * 1e6, ctx: { used, window: size } })))
for (const [id] of chats) w(`transcripts/${id}.json`, [{ kind: 'user', id: 'u', text: 'The yearly export takes 14 seconds. Can you make it fast?' }, { kind: 'assistant', id: 'a', text: 'It is down to 1.8 seconds: the rows are streamed now, one page at a time.' }])

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--force-device-scale-factor=${process.env.DSF || 1}`], env, timeout: 60000 })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
let done = 0
const ok = (v, what) => (assert.ok(v, what), done++)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(-6000, 100); b.setContentSize(1280, 800) })
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.session-item')
  await win.keyboard.press('Escape')
  await pause(600)
  const openChat = async (title) => {
    await win.locator('.session-item', { hasText: title }).first().click()
    await win.waitForFunction((t) => document.querySelector('.chat-title')?.textContent?.includes(t), title)
    await win.waitForSelector('.context-meter canvas')
    await pause(500)
  }
  const meter = win.locator('.context-meter')
  const tip = win.locator('.hover-tip')
  const row = (name) => win.locator('.ctx .ctx-item', { hasText: name })
  const away = async () => { await win.mouse.move(700, 600); await pause(150) }
  const until = async (f, what) => { for (let i = 0; i < 60; i++) { if (await f()) return done++; await pause(100) } assert.fail(what) }

  // ---- the sphere and its card
  await openChat('Speed up')
  ok((await meter.innerText()).includes('55%'), 'the number stands beside it')
  ok(await win.evaluate(() => { const c = document.querySelector('.context-meter canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 200; return n > c.width * c.height * 0.25 }), 'the sphere is drawn')
  await meter.hover()
  await tip.waitFor()
  await until(async () => (await tip.innerText()).includes('recommends for the model'), 'the card tells the autocompact threshold')
  ok(/550k of 1M tokens/.test(await tip.innerText()), 'and the numbers')
  await away()
  ok(!(await tip.count()), 'it goes with the pointer')

  // ---- the menu, by mouse
  await meter.click({ button: 'right' })
  await win.waitForSelector('.ctx')
  await pause(300)
  ok((await row('Autocompact').first().getAttribute('aria-checked')) === 'true', 'autocompact is on by default')
  ok((await row('Recommended threshold').getAttribute('aria-checked')) === 'true', 'with the recommended threshold')
  ok(!('autoCompact' in saved()) && !('autoCompactWindow' in saved()), 'and nothing written for it')
  ok((await win.locator('.ctx [role=menuitemradio]').count()) === 5, 'four sizes beside it')
  await row('200k').click()
  await until(() => saved().autoCompactWindow === 200_000, 'a threshold is saved')
  await until(async () => (await row('200k').getAttribute('aria-checked')) === 'true', 'and marked, with the menu still open')
  for (const name of ['Compact now', 'Autocompact', 'Recommended threshold', '100k', '1M']) {
    await row(name).first().hover()
    await tip.waitFor()
    await until(async () => (await tip.innerText()).length > 30, `${name} is explained`)
    await pause(200)
    const [a, b] = [await tip.boundingBox(), await win.locator('.ctx').boundingBox()]
    assert.ok(a.x >= b.x + b.width || a.x + a.width <= b.x, `the explanation of ${name} lies beside the menu, not over it: ${JSON.stringify([a, b, await tip.innerText()])}`)
  }
  await row('Autocompact').first().click()
  await until(() => saved().autoCompact === false, 'the box turns it off')
  await until(async () => (await row('200k').getAttribute('aria-disabled')) === 'true', 'and the thresholds with it')
  await row('Autocompact').first().click()
  await until(() => saved().autoCompact === true, 'and on again')
  await row('Recommended threshold').click()
  await until(() => !saved().autoCompactWindow, 'the recommended one is "not set", the engine decides')
  // ---- a threshold of this chat alone
  const chat = (id) => JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).find((x) => x.id === id)
  await row('500k').click()
  await until(() => saved().autoCompactWindow === 500_000, 'a general threshold')
  await row('Own threshold').click()
  await until(() => chat('s1').autoCompactWindow === 500_000, 'the box starts from the one it had')
  await until(async () => (await row('Own threshold').getAttribute('aria-checked')) === 'true', 'ticked')
  await row('100k').click()
  await until(() => chat('s1').autoCompactWindow === 100_000 && saved().autoCompactWindow === 500_000, 'another one: only here')
  if (shots) {
    for (const theme of ['volt', 'glass', 'frost']) {
      await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
      await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
      await pause(500)
      await win.screenshot({ path: path.join(shots, `own-${theme}.png`), clip: { x: 520, y: 0, width: 420, height: 440 } })
    }
    await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }))
    await win.evaluate(() => (document.documentElement.dataset.theme = 'volt'))
  }
  await row('Recommended threshold').click()
  await until(() => chat('s1').autoCompactWindow === 'auto', 'the recommended one, for this chat')
  await row('Own threshold').click()
  await until(() => chat('s1').autoCompactWindow === undefined, 'unticked: the general one again')
  await until(async () => (await row('500k').getAttribute('aria-checked')) === 'true', 'which was not touched')
  await row('Recommended threshold').click()
  await until(() => !saved().autoCompactWindow, 'and back')
  await win.keyboard.press('Escape')
  await win.waitForSelector('.ctx', { state: 'detached' })

  // ---- by keys
  await away()
  await meter.focus()
  await win.keyboard.press('Shift+F10')
  await win.waitForSelector('.ctx-item.on')
  await win.keyboard.press('ArrowDown')
  await win.waitForFunction(() => document.querySelector('.ctx-item.on')?.textContent.includes('Autocompact'))
  await pause(100)
  await win.keyboard.press('Space')
  await until(() => saved().autoCompact === false, 'Space ticks a row')
  ok((await win.locator('.ctx-item.on').innerText()).includes('Autocompact'), 'and stays on it')
  await win.keyboard.press('Enter')
  await until(() => saved().autoCompact === true, 'so does Enter')
  await win.keyboard.press('Escape')
  await pause(300)

  // ---- a held finger
  await win.evaluate(() => {
    const m = document.querySelector('.context-meter'), r = m.getBoundingClientRect()
    m.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }))
    m.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: r.x + 9, clientY: r.y + 9 }))
  })
  await win.waitForSelector('.ctx')
  await pause(500)
  ok(!(await tip.count()), 'a finger brings the menu and no tip')
  await win.keyboard.press('Escape')
  await pause(900)
  await win.evaluate(() => {
    const m = document.querySelector('.context-meter')
    for (const t of ['pointerdown', 'pointerup']) m.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerType: 'touch' }))
    m.click()
  })
  await win.waitForSelector('.ctx')
  done++ // a tap asks too, it does not compact at once
  await win.keyboard.press('Escape')
  await pause(300)
  // the header of a phone keeps the sphere, and everything in it fits
  await win.keyboard.press('Control+b')
  await win.evaluate(() => document.documentElement.classList.add('remote'))
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(320, 400); b.setContentSize(360, 780) })
  await pause(700)
  if (shots) await win.screenshot({ path: path.join(shots, 'phone.png') })
  ok(await win.evaluate(() => { const r = document.querySelector('.context-meter').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.context-meter') }), 'a phone shows the sphere, with nothing over it')
  const round = await meter.locator('canvas').boundingBox()
  ok(Math.abs(round.width - round.height) < 0.5, `round there too: ${JSON.stringify(round)}`)
  const inside = await meter.boundingBox()
  ok(inside.x >= 0 && inside.x + inside.width <= 360, 'inside its narrow header')
  await win.evaluate(() => document.documentElement.classList.remove('remote'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
  await win.keyboard.press('Control+b')
  await pause(700)

  // ---- engines that cannot be told
  await openChat('Codex chat')
  await meter.click({ button: 'right' })
  await win.waitForSelector('.ctx')
  ok((await row('Autocompact').first().getAttribute('aria-disabled')) === 'true' && (await row('Autocompact').first().getAttribute('aria-checked')) === 'true', 'Codex: always on')
  await row('Autocompact').first().hover()
  await until(async () => (await tip.count()) && (await tip.innerText()).includes('no option to turn it off'), 'and why')
  ok((await row('100k').getAttribute('aria-disabled')) === null && !(await row('500k').count()), 'its threshold can be chosen, inside its window')
  await win.keyboard.press('Escape')
  await openChat('OpenCode chat')
  await meter.click({ button: 'right' })
  await win.waitForSelector('.ctx')
  await row('Autocompact').first().hover()
  await until(async () => (await tip.count()) && (await tip.innerText()).includes('manages its own context'), 'OpenCode: not available, with the reason')
  ok((await win.locator('.ctx [role=menuitemradio]:not([aria-disabled])').count()) === 0, 'nothing to choose there')
  await win.keyboard.press('Escape')
  await openChat('Speed up')

  // ---- the explanations of the whole page
  const btn = win.locator('.chat-header button[title]').first()
  const el = await btn.elementHandle()
  const title = await el.getAttribute('title')
  const name = () => el.evaluate((e) => e.getAttribute('aria-label') || e.getAttribute('aria-description') || e.textContent)
  await el.hover()
  await tip.waitFor()
  ok((await tip.innerText()).trim() === title.trim(), 'a title shows in the page\'s own tip')
  ok((await el.getAttribute('title')) === null && (await name()), 'the system has nothing to show, a screen reader still has the name')
  ok((await win.evaluate(() => getComputedStyle(document.querySelector('.hover-tip')).pointerEvents)) === 'none', 'it takes no clicks')
  await win.mouse.down()
  await pause(100)
  ok(!(await tip.count()), 'a press puts it away')
  await away()
  await win.mouse.up()
  ok((await el.getAttribute('title')) === title, 'the title is back when the pointer has left')
  // a title the page changes while it shows, one inside another, and a button that is off
  await win.evaluate(() => {
    const d = document.createElement('div')
    d.id = 'probe'
    d.title = 'outer'
    d.style.cssText = 'position:fixed;left:600px;top:400px;z-index:9999;padding:20px;background:#444'
    d.innerHTML = '<button id="in" title="inner">x</button> <button id="off" disabled title="why it is off">y</button> <button id="none">z</button>'
    document.body.append(d)
  })
  await win.hover('#in')
  await until(async () => (await tip.count()) && (await tip.innerText()) === 'inner', 'the inner one')
  ok((await win.evaluate(() => document.querySelector('#probe').title)) === '', 'the outer one is not left to the system')
  await win.evaluate(() => (document.querySelector('#in').title = 'changed'))
  await until(async () => (await tip.innerText()) === 'changed', 'follows a new title')
  await win.hover('#off', { force: true })
  await until(async () => (await tip.count()) && (await tip.innerText()) === 'why it is off', 'a button that is off says why')
  await win.hover('#none')
  await until(async () => (await tip.count()) && (await tip.innerText()) === 'outer', 'what has none shows the one around it')
  await win.evaluate(() => document.querySelector('#probe').remove())
  await until(async () => !(await tip.count()), 'gone with its element')
  // in the corners it stays inside the window
  await win.evaluate(() => { for (const [i, c] of ['left:0;top:0', 'right:0;top:0', 'left:0;bottom:0', 'right:0;bottom:0'].entries()) { const b = document.createElement('button'); b.className = 'corner'; b.id = `k${i}`; b.title = 'A long explanation that would hang out of the window if nothing kept it inside. '.repeat(3); b.style.cssText = `position:fixed;z-index:9999;width:20px;height:20px;${c}`; document.body.append(b) } })
  for (let i = 0; i < 4; i++) {
    await win.hover(`#k${i}`)
    await tip.waitFor()
    await pause(250)
    const b = await tip.boundingBox()
    const [iw, ih] = await win.evaluate(() => [innerWidth, innerHeight])
    ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= iw && b.y + b.height <= ih, `corner ${i}: ${JSON.stringify([b, iw, ih])}`)
    await away()
  }
  await win.evaluate(() => document.querySelectorAll('.corner').forEach((b) => b.remove()))
  // by keys
  await win.evaluate(() => document.querySelector('.chat-title').focus?.())
  await win.keyboard.press('Tab')
  for (let i = 0; i < 40 && !(await win.evaluate(() => document.activeElement?.title)); i++) await win.keyboard.press('Tab')
  await tip.waitFor()
  ok(await tip.innerText(), 'keyboard focus shows it too')
  await away()

  if (shots) {
    for (const theme of ['volt', 'volt-light', 'volt-oled', 'glass', 'frost', 'legacy']) {
      await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
      await win.evaluate(() => location.reload()).catch(() => undefined)
      await win.waitForSelector('.session-item')
      await pause(900)
      await openChat('Speed up')
      await away()
      const snap = async (n, clip) => win.screenshot({ path: path.join(shots, `${theme}-${n}.png`), clip })
      const m = await meter.boundingBox()
      const x = Math.max(0, Math.min(1280 - 620, m.x - 330))
      await snap('header', { x, y: 0, width: 620, height: 130 })
      await meter.hover()
      await tip.waitFor()
      await pause(1900)
      await snap('card', { x, y: 0, width: 620, height: 290 })
      await away()
      await meter.click({ button: 'right' })
      await win.waitForSelector('.ctx')
      await pause(400)
      await row('Autocompact').first().hover()
      await tip.waitFor()
      await pause(500)
      await snap('menu', { x: 1280 - 780, y: 0, width: 780, height: 420 })
      await win.keyboard.press('Escape')
      await away()
      await win.locator('.chat-header button[title]').first().hover()
      await tip.waitFor()
      await pause(300)
      await snap('tip', { x: 1280 - 780, y: 0, width: 780, height: 160 })
      await away()
    }
  }
  console.log(`context sphere and tips: ${done} checks passed`)
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
