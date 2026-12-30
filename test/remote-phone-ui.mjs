// The phone's own settings (name, notifications, the test of its line), the same things at the PC, the card with the QR code in a chat, the
// home screen app that starts without a second code, a tapped notification, and the warning at the PC. The real app with a made-up
// Tailscale; the browser's push service is played by the page, and what the PC would send goes to a file. Screenshots go to SHOTS.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { measurePhone } from './remote-ui-measure.mjs'

const shots = path.resolve(process.env.SHOTS || 'shots-remote', 'phone-own')
fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-phone-ui-'))
const PORT = Number(process.env.REMOTE_UI_PORT) || 47941
const DNS = 'pc.tail1.ts.net'
const lang = process.env.LANG_UI || 'en'
const theme = process.env.THEME || 'volt'
const ro = lang === 'ro'
const T = ro
  ? { settings: 'Setări', name: 'Schimbă numele', test: 'Testează conexiunea', probe: 'Trimite una de probă', quiet: 'Oprește notificările', show: 'Arată codul QR' }
  : { settings: 'Settings', name: 'Change the name', test: 'Test the connection', probe: 'Send a test one', quiet: 'Turn off notifications', show: 'Show the QR code' }
const chat = (id, title, more = {}) => ({ id, profileId: 'p1', engine: 'claude', cwd: data, title, permissionMode: 'ask', createdAt: 1, updatedAt: 100, ...more })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'p1', name: 'Tools', engine: 'claude', auth: 'subscription', color: '#d97757' }])
write('sessions.json', [chat('s1', 'Blender bridge'), chat('s2', 'Tax letter'), chat('s3', 'Screen helper', { computer: true })])
write('settings.json', { language: lang, lastCwd: data, theme })
write('remote.json', { enabled: true, port: PORT, devices: [] })
fs.mkdirSync(path.join(data, 'transcripts'))
for (const id of ['s1', 's2', 's3']) write(`transcripts/${id}.json`, [{ kind: 'user', id: 'u1', text: `Hello ${id}` }, { kind: 'assistant', id: 'a1', text: `Answer in ${id}` }])
const ts = path.join(data, 'fake-ts.json')
const tailscale = (s) => fs.writeFileSync(ts, JSON.stringify({ state: 'Running', dns: DNS, serve: {}, ...s }))
tailscale({})
const pushLog = path.join(data, 'pushed.txt')
const pushed = () => (fs.existsSync(pushLog) ? fs.readFileSync(pushLog, 'utf8').trim().split('\n') : [])

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, FAKE_TS: ts, JOLTY_TAILSCALE: path.resolve('test/fixtures/fake-tailscale.cjs'), JOLTY_PUSH_LOG: pushLog }
delete env.ELECTRON_RUN_AS_NODE
delete env.JOLTY_REMOTE_URL
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })

/** a phone: its own storage, an iPhone's name, in Safari or as the home screen app, reached through Tailscale Serve */
async function phoneWindow(part, home) {
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow, session }, [part]) => {
    const ses = session.fromPartition(part)
    ses.webRequest.onBeforeSendHeaders((d, cb) => cb({ requestHeaders: { ...d.requestHeaders, 'X-Forwarded-For': '100.64.0.7' } }))
    ses.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1')
    const w = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, show: true, webPreferences: { sandbox: true, session: ses } })
    ;(globalThis.__phones ??= {})[part] = w
    void w.loadURL('about:blank')
  }, [part])
  const page = await opened
  page.setDefaultTimeout(30000)
  await page.addInitScript((home) => {
    Object.defineProperty(navigator, 'standalone', { get: () => home })
    // the browser's side of push: the permission and the subscription, as Safari gives them
    let state = localStorage.getItem('fake-perm') || 'default'
    Object.defineProperty(Notification, 'permission', { get: () => state })
    Notification.requestPermission = async () => {
      state = window.__answer || 'granted'
      localStorage.setItem('fake-perm', state)
      return state
    }
    const enc = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer
    let sub = null
    const make = (key) => ({
      endpoint: 'https://web.push.apple.com/fake',
      options: { applicationServerKey: key },
      getKey: (k) => enc(k === 'auth' ? 'BTBZMqHH6r4Tts7J_aSIgg' : 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
      unsubscribe: async () => ((sub = null), true)
    })
    PushManager.prototype.getSubscription = async () => sub
    PushManager.prototype.subscribe = async (o) => (sub = make(o.applicationServerKey.buffer))
  }, home)
  return page
}
const size = async (part, page, w, h) => {
  await app.evaluate((_e, [part, w, h]) => globalThis.__phones[part].setContentSize(w, h), [part, w, h])
  // a window off the screens comes out a few pixels off: asked again with the difference
  await page.waitForTimeout(250)
  const [a, b] = await page.evaluate(() => [innerWidth, innerHeight])
  if (a !== w || b !== h) await app.evaluate((_e, [part, w, h]) => globalThis.__phones[part].setContentSize(w, h), [part, 2 * w - a, 2 * h - b])
  await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [w, h], { timeout: 5000 })
  await page.waitForTimeout(350)
}
const settingsOnPhone = async (page) => {
  if (await page.evaluate(() => document.querySelector('.app')?.classList.contains('no-sidebar'))) await page.locator('.titlebar-btn').first().click()
  await page.waitForTimeout(350)
  await page.locator('.nav-item', { hasText: T.settings }).first().click()
  await page.waitForSelector('.phone-mine')
  await page.waitForTimeout(500)
}

try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  const status = () => win.evaluate(() => window.jolty.remote.status())
  const openSettings = async () => {
    await win.locator('.nav-item').first().click()
    await win.locator('.nav-item', { hasText: T.settings }).first().click()
    await win.waitForSelector('.ph-url')
  }
  const shot = async (name, sel = '.ph') => {
    await win.locator(sel).first().scrollIntoViewIfNeeded()
    await win.waitForTimeout(600)
    await win.locator(sel).first().screenshot({ path: path.join(shots, `${name}.png`) })
  }
  await openSettings()
  const base = `http://127.0.0.1:${PORT}`

  // 1. a phone pairs in Safari; the PC offers to name it right there
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  await win.locator('.ph .ph-actions button').first().click()
  await win.waitForSelector('.ph-code')
  const live = (await win.locator('.ph-code').innerText()).replace(/\s/g, '')
  assert.notEqual(live, code)
  const safari = await phoneWindow('safari', false)
  await safari.goto(`${base}/#pair=${live}`)
  await win.waitForSelector('.ph-done')
  await win.locator('.ph-done .ph-mini').click()
  await win.locator('.ph-done .ph-name-box').fill('Pocket')
  await win.waitForTimeout(6000)
  assert.equal(await win.locator('.ph-done').count(), 1, 'it waits while the name is written')
  await shot('pc-1-joined')
  await win.locator('.ph-done .ph-name-box').press('Enter')
  await win.waitForFunction(() => [...document.querySelectorAll('.ph-device b')].some((b) => b.textContent === 'Pocket'))
  await win.waitForSelector('.ph-done', { state: 'detached', timeout: 9000 })

  // 2. Safari on an iPhone cannot have notifications: the card says where they work, and the hint carries a ticket for the app
  await safari.waitForSelector('.install-hint')
  const href = await safari.waitForFunction(() => /\?app=([\w-]{43})$/.exec(document.querySelector('link[rel=manifest]').getAttribute('href'))?.[0]).then((h) => h.jsonValue())
  await safari.waitForTimeout(400)
  await safari.screenshot({ path: path.join(shots, 'phone-1-hint.png') })
  await settingsOnPhone(safari)
  assert.equal(await safari.locator('.phone-mine-row input').isDisabled(), true)
  assert.equal(await safari.locator('.phone-mine-why').count(), 1)
  await safari.locator('.phone-mine').screenshot({ path: path.join(shots, 'phone-2-safari.png') })
  const manifest = await safari.evaluate((h) => fetch(`/manifest.webmanifest${h}`).then((r) => r.json()), href)
  assert.match(manifest.start_url, /^\/#app=/)

  // 3. the app on the home screen: other storage, no key, no code asked for
  const home = await phoneWindow('home', true)
  await home.goto(base + manifest.start_url)
  await home.waitForSelector('.titlebar-btn')
  assert.equal(await home.locator('.pair-code').count(), 0)
  assert.equal(await home.evaluate(() => location.hash), '', 'the ticket does not stay in the address')
  await win.waitForFunction(() => document.querySelectorAll('.ph-device').length === 2)
  assert.deepEqual((await status()).devices.map((d) => d.name), ['Pocket', 'Pocket (app)'])
  // opened again from its icon, with the ticket long used: it has its own key
  await home.goto('about:blank')
  await home.goto(base + manifest.start_url)
  await home.waitForSelector('.titlebar-btn')

  // 4. notifications: off at first, on with a tap, a test one, seen at the PC
  await settingsOnPhone(home)
  const box = home.locator('.phone-mine-row input')
  assert.equal(await box.isChecked(), false)
  await home.evaluate(() => (window.__answer = 'denied'))
  await box.click()
  await home.waitForSelector('.phone-mine-why')
  await home.locator('.phone-mine').screenshot({ path: path.join(shots, 'phone-3-blocked.png') })
  await home.evaluate(() => localStorage.removeItem('fake-perm'))
  await home.reload()
  await home.waitForSelector('.titlebar-btn')
  await settingsOnPhone(home)
  await box.click()
  await home.waitForSelector('.phone-mine-quiet')
  assert.equal(await box.isChecked(), true)
  await home.locator('button', { hasText: T.probe }).click()
  await home.waitForSelector('.phone-mine-note:not(.ph-error)')
  assert.equal(pushed().length, 1)
  await home.locator('.phone-mine button', { hasText: T.test }).click()
  await home.waitForSelector('.phone-mine .ph-line')
  assert.match(await home.locator('.phone-mine .ph-line').innerText(), /fra/)
  for (const [w, h] of [[320, 568], [390, 844], [844, 390]]) {
    await size('home', home, w, h)
    await home.locator('.phone-mine').scrollIntoViewIfNeeded()
    await home.waitForTimeout(200)
    const m = await home.evaluate(measurePhone)
    assert.deepEqual({ scroll: m.scroll, edge: m.edge, small: m.small, overlap: m.overlap }, { scroll: [], edge: [], small: [], overlap: [] }, `${w}x${h}`)
    await home.screenshot({ path: path.join(shots, `phone-4-on-${w}.png`) })
  }
  await size('home', home, 390, 844)
  // the choice and the subscription are there after the page is opened again
  await home.reload()
  await home.waitForSelector('.titlebar-btn')
  await win.waitForSelector('.ph-bell')

  // 5. at the PC: the line of a phone, its name, its notifications off
  const row = win.locator('.ph-device', { hasText: '(app)' })
  tailscale({ serve: JSON.parse(fs.readFileSync(ts, 'utf8')).serve, via: '192.168.1.20:41641' })
  await row.locator('button', { hasText: T.test }).click()
  await row.locator('.ph-line').waitFor()
  assert.match(await row.locator('.ph-line').innerText(), ro ? /directă/ : /Direct/)
  await shot('pc-2-devices')
  await row.locator('button', { hasText: T.quiet }).click()
  await win.waitForSelector('.ph-bell', { state: 'detached' })
  await home.evaluate(() => window.dispatchEvent(new Event('jolty:refresh')))
  await home.waitForFunction(() => localStorage.getItem('jolty-push') === null)

  // 6. a tapped notification, with the page open: its chat, without loading the page again
  await home.evaluate(() => (window.__same = true))
  await home.evaluate(() => (location.hash = 'chat=s2'))
  await home.waitForFunction(() => /Answer in s2/.test(document.querySelector('.messages')?.textContent || ''))
  assert.equal(await home.evaluate(() => window.__same && location.hash === ''), true)
  // and closed: the link of the notification
  await home.goto('about:blank')
  await home.goto(`${base}/#chat=s1`)
  await home.waitForFunction(() => /Answer in s1/.test(document.querySelector('.messages')?.textContent || ''))

  // 7. the card in a chat: the code is on the PC's screen and nowhere else
  const event = (e) => app.evaluate((_e, ev) => globalThis.joltyTestEvent(ev), e)
  const card = () => event({ type: 'item', sessionId: 's1', item: { kind: 'notice', id: `phone-link-${Date.now()}`, text: 'Jolty', level: 'info', card: 'phone' } })
  await win.locator('.session-item', { hasText: 'Blender bridge' }).first().click()
  await win.waitForFunction(() => /Answer in s1/.test(document.querySelector('.messages')?.textContent || ''))
  // a model with eyes works: the card waits
  await event({ type: 'status', sessionId: 's3', status: 'running' })
  await card()
  await win.waitForSelector('.phone-card')
  await win.waitForTimeout(800)
  assert.equal(await win.locator('.phone-card .ph-code').count(), 0)
  await shot('pc-3-card-waits', '.phone-card')
  await event({ type: 'status', sessionId: 's3', status: 'idle' })
  await win.waitForSelector('.phone-card .ph-qr svg[role=img]')
  const shown = (await win.locator('.phone-card .ph-code').innerText()).replace(/\s/g, '')
  assert.match(shown, /^[0-9A-F]{10}$/)
  await win.waitForTimeout(900)
  await shot('pc-4-card', '.phone-card')
  // the conversation as it is saved, everything else Jolty keeps, and the phone's copy of the chat
  await win.waitForTimeout(2500)
  const holds = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === 'electron' ? [] : f.isDirectory() ? holds(path.join(dir, f.name)) : f.isFile() && fs.readFileSync(path.join(dir, f.name), 'latin1').includes(shown) ? [f.name] : []))
  assert.deepEqual(holds(data), [], 'the code is in no file')
  assert.match(fs.readFileSync(path.join(data, 'transcripts', 's1.json'), 'utf8'), /phone-link-/)
  await home.waitForSelector('.phone-card')
  assert.equal((await home.evaluate(() => document.documentElement.outerHTML)).includes(shown), false)
  assert.equal(await home.locator('.phone-card button').count(), 0)
  await home.locator('.phone-card').screenshot({ path: path.join(shots, 'phone-5-card.png') })
  // narrow window: nothing of the card is cut
  const cut = await win.evaluate(() => {
    const c = document.querySelector('.phone-card')
    return c.scrollWidth > c.clientWidth + 1
  })
  assert.equal(cut, false)
  // the window loaded again: the card is still in the chat (asked for a moment ago, so it shows a new code; later it waits for a press)
  await win.reload()
  await win.waitForSelector('.brand-name')
  await win.locator('.session-item', { hasText: 'Blender bridge' }).first().click()
  await win.waitForSelector('.phone-card')

  // 8. phones cannot get here any more: said once, and marked on Settings until it is over
  const tell = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows().find((w) => /index\.html/.test(w.webContents.getURL())).webContents.send('jolty:event', ev), { type: 'phoneTrouble', port: PORT, first: true, ...e })
  await tell({ problem: { kind: 'off' } })
  await win.waitForSelector('.toast .toast-action')
  await win.waitForSelector('.nav-item .nav-alert')
  await win.waitForTimeout(400)
  await win.screenshot({ path: path.join(shots, 'pc-5-trouble.png') })
  await win.locator('.toast .toast-action').click()
  await win.waitForSelector('.page .card.ph')
  await tell({ problem: undefined })
  await win.waitForSelector('.nav-item .nav-alert', { state: 'detached' })

  // 9. the phone is removed: its app goes with it
  await win.waitForSelector('.ph-device')
  await win.locator('.ph-device').first().locator('button').last().click()
  await home.waitForSelector('.pair-code')
  assert.equal((await status()).devices.length, 0)
  console.log('remote phone ui ok')
} catch (e) {
  for (const w of app.windows()) await w.screenshot({ path: path.join(shots, `fail-${app.windows().indexOf(w)}.png`) }).catch(() => undefined)
  throw e
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
