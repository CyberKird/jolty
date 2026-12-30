// The big preview of a picture on the PC: however it is zoomed or moved (wheel, keys, double click, drag, a window that changes size)
// the picture never leaves the window, a double click zooms where it lands, and the bar's buttons stand clear of the window's own
// minimize, maximize and close, in the chat and in the Library, at every width, scale and theme. SHOTS=<dir> keeps pictures.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-viewer-'))
const shots = process.env.SHOTS
if (shots) fs.mkdirSync(shots, { recursive: true })
/** a PNG with a grid, so a picture of the test shows where one is */
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(x % 100 < 3 || y % 100 < 3 ? [240, 240, 240] : [60 + (x * 150) / w, 90, 60 + (y * 150) / h], y * (w * 3 + 1) + 1 + x * 3)
  const chunk = (type, body) => {
    const b = Buffer.concat([Buffer.from(type), body])
    const out = Buffer.alloc(body.length + 12)
    out.writeUInt32BE(body.length)
    b.copy(out, 4)
    out.writeUInt32BE(zlib.crc32(b), body.length + 8)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const file = path.join(data, 'a rather long name of a screenshot from the garden planner.png')
fs.writeFileSync(file, png(1800, 900))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Images', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, mascot: false, uiScale: 100, theme: 'volt' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([{ kind: 'user', id: 'u1', text: 'show me', images: [{ name: 'garden.png', dataUrl: `data:image/png;base64,${png(1800, 900).toString('base64')}` }] }, { kind: 'assistant', id: 'a1', text: `![Garden](<${file.split(path.sep).join('/')}>)\n\nSaved as \`${file}\`` }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: process.env.JOLTY_TEST_AT || '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  const size = async (w, h, scale = 1) => {
    await app.evaluate(({ BrowserWindow }, [w, h, scale]) => { const b = BrowserWindow.getAllWindows()[0]; b.webContents.setZoomFactor(scale); b.setContentSize(w, h); b.setPosition(-6000, 100) }, [w, h, scale])
    await pause(500)
  }
  await size(1400, 860)
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  const inChat = async () => {
    await win.locator('.md .md-img img').first().click()
    await win.waitForSelector('.lightbox img')
    await pause(500)
  }
  const close = async () => {
    await win.keyboard.press('Escape')
    await win.waitForSelector('.lightbox', { state: 'detached' })
  }
  const box = () => win.evaluate(() => { const r = document.querySelector('.lightbox img').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, W: innerWidth, H: innerHeight } })
  /** each way: the picture covers the window, or stands in its middle when it is smaller */
  const inside = async (what) => {
    await pause(120)
    const b = await box()
    const ok = (from, to, room) => (to - from >= room - 1 ? from <= 1 && to >= room - 1 : Math.abs(from + to - room) <= 2)
    assert.ok(ok(b.l, b.r, b.W) && ok(b.t, b.b, b.H), `${what}: the picture stays in the window ${JSON.stringify(b)}`)
    return b
  }
  const wheel = async (x, y, by, times) => {
    await win.mouse.move(x, y)
    for (let i = 0; i < times; i++) await win.mouse.wheel(0, by)
  }

  await inChat()
  // in at one corner, out at the opposite one: the way it was lost
  await wheel(1390, 850, -300, 8)
  await inside('wheel in at a corner')
  await wheel(10, 60, 250, 5)
  await inside('wheel out at the other corner')
  if (shots) await win.screenshot({ path: path.join(shots, 'viewer-wheel.png') })
  await win.keyboard.press('0')
  await inside('0')

  // a double click: what was under the pointer is still under it
  const flat = await box()
  const [x, y] = [flat.l + (flat.r - flat.l) * 0.4, flat.t + (flat.b - flat.t) * 0.55]
  await win.mouse.dblclick(x, y)
  const big = await inside('double click')
  assert.ok(big.r - big.l > (flat.r - flat.l) * 2.9, 'a double click zooms')
  assert.ok(Math.abs((x - big.l) / (big.r - big.l) - 0.4) < 0.01 && Math.abs((y - big.t) / (big.b - big.t) - 0.55) < 0.01, 'where it was clicked')

  // a long drag, each way
  for (const [dx, dy] of [[1300, 700], [-1300, -700], [-1300, 700]]) {
    const [sx, sy] = [dx > 0 ? 50 : 1350, dy > 0 ? 80 : 800]
    for (let i = 0; i < 2; i++) {
      await win.mouse.move(sx, sy)
      await win.mouse.down()
      await win.mouse.move(sx + dx, sy + dy, { steps: 6 })
      await win.mouse.up()
    }
    await inside(`drag ${dx} ${dy}`)
  }
  await win.keyboard.press('-')
  await inside('the minus key')
  await win.keyboard.press('+')
  await inside('the plus key')
  await size(980, 640)
  await inside('a smaller window')
  await size(1400, 860)
  await inside('a larger window')
  await win.mouse.dblclick(700, 430)
  const again = await inside('double click back')
  assert.ok(Math.abs(again.r - again.l - (flat.r - flat.l)) < 2, 'a second double click shows all of it')
  await close()
  console.log('ok the picture stays in the window')

  // the buttons and the window's own controls
  const clear = async (what) => {
    const m = await win.evaluate(() => {
      const a = navigator.windowControlsOverlay.getTitlebarAreaRect()
      const own = navigator.windowControlsOverlay.visible ? { l: a.right, b: a.bottom } : null
      const r = [...document.querySelectorAll('.lightbox-bar > *')].map((e) => { const q = e.getBoundingClientRect(); return { is: e.textContent.trim() || e.getAttribute('aria-label'), l: q.left, r: q.right, t: q.top, w: q.width } })
      return { own, r, drag: getComputedStyle(document.querySelector('.lightbox')).webkitAppRegion || getComputedStyle(document.querySelector('.lightbox')).getPropertyValue('-webkit-app-region') }
    })
    assert.ok(m.own && m.own.l < 5000, 'the window draws its own controls')
    for (const b of m.r) assert.ok(b.l >= 0 && b.w > 0 && b.r <= m.own.l, `${what}: "${b.is}" ends at ${Math.round(b.r)}, the window's controls start at ${Math.round(m.own.l)}`)
    assert.equal(m.drag, 'no-drag', 'the title bar under it does not take the clicks')
  }
  for (const theme of ['volt', 'volt-light', 'volt-oled', 'glass', 'frost', 'legacy']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.waitForFunction((t) => document.documentElement.dataset.theme === t, theme)
    for (const [w, h, scale] of [[1400, 860, 1], [960, 640, 1], [1400, 860, 1.5]]) {
      await size(w, h, scale)
      await win.locator('.md .md-img img').first().click()
      await win.waitForSelector('.lightbox img')
      await win.waitForSelector('.lightbox-bar')
      await pause(350)
      await clear(`${theme} ${w} at ${scale}`)
      if (shots && scale === 1 && w === 1400) await win.screenshot({ path: path.join(shots, `viewer-${theme}.png`) })
      await close()
    }
  }
  await size(1400, 860)
  console.log('ok the bar is clear of the window controls')

  await win.evaluate(() => document.querySelector('.nav-more[aria-expanded="false"]')?.click())
  await win.locator('.nav-item', { hasText: 'Library' }).click()
  await win.locator('.lib-thumb').first().click()
  await win.waitForSelector('.lightbox img')
  await pause(400)
  for (const [w, h] of [[1400, 860], [960, 640]]) {
    await size(w, h)
    await clear(`library ${w}`)
  }
  if (shots) await win.screenshot({ path: path.join(shots, 'viewer-library.png') })
  await win.locator('.lightbox-close').click()
  await win.waitForSelector('.lightbox', { state: 'detached' })
  console.log('ok the Library too')
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(300)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
