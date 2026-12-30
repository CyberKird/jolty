// Settings > Phone with a made-up Tailscale (test/fixtures/fake-tailscale.cjs): the address is lost and comes back, the QR code is there,
// what cannot be fixed alone is said with a Repair button, and the phone's side of pairing: a new link over an old key, a code typed
// by hand, "Disconnect the phones now". The real Tailscale is never asked for anything. Screenshots go to SHOTS.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const shots = path.resolve(process.env.SHOTS || 'shots-remote', 'address')
fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-address-ui-'))
const PORT = Number(process.env.REMOTE_UI_PORT) || 47937
const DNS = 'pc.tail1.ts.net'
const lang = process.env.LANG_UI || 'en'
const say = lang === 'ro' ? { fix: 'Repară', code: 'Cod nou', pair: 'Împerechează un telefon', cut: 'Deconectează telefoanele acum', back: 'Reconectează', phone: 'Telefon' } : { fix: 'Repair', code: 'New code', pair: 'Pair a phone', cut: 'Disconnect phones now', back: 'Reconnect' }
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Tools', engine: 'claude', auth: 'subscription', color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Blender bridge', permissionMode: 'ask', createdAt: 1, updatedAt: 100 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: lang, newChatFolder: 'last', lastCwd: data, theme: process.env.THEME || 'volt' }))
fs.writeFileSync(path.join(data, 'remote.json'), JSON.stringify({ enabled: true, port: PORT, devices: [] }))
const ts = path.join(data, 'fake-ts.json')
const tailscale = (s) => fs.writeFileSync(ts, JSON.stringify({ state: 'Running', dns: DNS, serve: {}, ...s }))
const changes = () => (fs.existsSync(ts + '.log') ? fs.readFileSync(ts + '.log', 'utf8').trim().split('\n') : [])
// Remote is on and Tailscale shares nothing: how the user found their PC
tailscale({ slow: 400 })

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, FAKE_TS: ts, JOLTY_TAILSCALE: path.resolve('test/fixtures/fake-tailscale.cjs') }
delete env.ELECTRON_RUN_AS_NODE
delete env.JOLTY_REMOTE_URL
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  // a check of the page every few seconds is cached for three: a changed Tailscale is seen after that
  const settle = () => win.waitForTimeout(3200)
  const status = () => win.evaluate(() => window.jolty.remote.status())
  const shot = async (name) => {
    await win.locator('.ph').scrollIntoViewIfNeeded()
    await win.waitForTimeout(700)
    await win.locator('.ph').screenshot({ path: path.join(shots, `${name}.png`) })
  }

  // 1. put back at the start, without anybody opening the panel
  for (let i = 0; i < 50 && !changes().length; i++) await win.waitForTimeout(200)
  assert.deepEqual(changes(), [`serve --bg --yes --https=443 http://127.0.0.1:${PORT}`])
  await win.locator('.nav-item', { hasText: lang === 'ro' ? 'Setări' : 'Settings' }).first().click()
  await win.waitForSelector('.ph-url')
  assert.equal((await win.locator('.ph-url code').innerText()).trim(), `https://${DNS}`)
  assert.equal(await win.locator('.ph-steps li.no').count(), 0)
  await shot('1-ready')

  // 2. lost while Jolty runs: pairing puts it back and shows the QR code
  await settle()
  tailscale({ slow: 400 })
  await win.locator('.ph button', { hasText: say.pair }).click()
  await win.waitForSelector('.ph-qr svg[role=img]')
  assert.equal(changes().length, 2)
  await shot('2-pairing')
  // the QR code is drawn whole inside its frame, on white, and nothing of the panel is cut
  const qr = await win.evaluate(() => {
    const b = document.querySelector('.ph-qr').getBoundingClientRect()
    const s = document.querySelector('.ph-qr svg').getBoundingClientRect()
    return { inside: s.left >= b.left && s.right <= b.right && s.bottom <= b.bottom, size: s.width }
  })
  assert.ok(qr.inside && qr.size >= 180, JSON.stringify(qr))

  // 3. a phone pairs with that link's code: the panel says so and folds away again
  const link = await win.evaluate(() => window.jolty.remote.pair())
  assert.equal(link.link, `https://${DNS}/#pair=${link.code}`)
  const welcome = win.waitForSelector('.ph-done', { timeout: 60000 })
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, show: true, webPreferences: { sandbox: true } })
    void w.loadURL(url)
  }, `http://127.0.0.1:${PORT}/#pair=${link.code}`)
  const phone = await opened
  phone.setDefaultTimeout(30000)
  await welcome
  await win.locator('.ph').screenshot({ path: path.join(shots, '3-joined.png') })
  await phone.waitForSelector('.titlebar-btn')
  await win.waitForSelector('.ph-done', { state: 'detached', timeout: 8000 })

  // 4. "Disconnect phones now": the phone stays off until it is asked back
  await win.locator('.ph button', { hasText: say.cut }).click()
  await phone.waitForSelector('.offline')
  await phone.waitForTimeout(2500)
  assert.equal((await status()).devices[0].online, false)
  await phone.screenshot({ path: path.join(shots, 'phone-cut-off.png') })
  await phone.locator('button', { hasText: say.back }).click()
  await phone.waitForSelector('.offline', { state: 'detached' })
  assert.equal((await status()).devices[0].online, true)

  // 5. the phone was removed at the PC, then a new QR code is scanned: nothing to type
  await win.evaluate((id) => window.jolty.remote.revoke(id), (await status()).devices[0].id)
  await phone.waitForSelector('.pair-code')
  const key = await phone.evaluate(() => (localStorage.setItem('jolty-remote-token', 'an-old-key-of-this-phone'), localStorage.getItem('jolty-remote-token')))
  assert.ok(key)
  const next = await win.evaluate(() => window.jolty.remote.pair())
  // opened in the same tab only the part after # changes: the page takes it all the same
  await phone.evaluate((c) => (location.hash = `pair=${c}`), next.code)
  await phone.waitForSelector('.titlebar-btn')
  assert.equal((await status()).devices.length, 1)

  // 6. typed by hand, the way it is read off the PC
  await win.evaluate((id) => window.jolty.remote.revoke(id), (await status()).devices[0].id)
  await phone.waitForSelector('.pair-code')
  await phone.screenshot({ path: path.join(shots, 'phone-pair.png') })
  const typed = await win.evaluate(() => window.jolty.remote.pair())
  await phone.locator('.pair-code').fill(`${typed.code.slice(0, 5)} ${typed.code.slice(5)}`.replace(/0/g, 'O'))
  await phone.locator('.pair-go').click()
  await phone.waitForSelector('.titlebar-btn')

  // 7. what Jolty does not touch by itself is said, with a way out
  await phone.evaluate(() => window.close()).catch(() => undefined)
  const states = [
    ['4-taken', { serve: { TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } } }],
    ['5-public', { serve: { AllowFunnel: { [`${DNS}:443`]: true } } }],
    ['6-off', { state: 'Stopped' }]
  ]
  for (const [name, s] of states) {
    await settle()
    const n = changes().length
    tailscale(s)
    await win.locator('.nav-item').first().click()
    await win.locator('.nav-item', { hasText: lang === 'ro' ? 'Setări' : 'Settings' }).first().click()
    await win.waitForSelector('.ph-fix.bad')
    assert.equal(changes().length, n, `${name}: nothing was changed`)
    assert.equal(await win.locator('.ph-url').count(), 0)
    assert.ok(await win.locator('.ph-steps li.no').count(), 'the steps do not claim what is not so')
    await shot(name)
  }
  // Tailscale is back: Repair brings the address
  tailscale({})
  await win.locator('.ph-fix button', { hasText: say.fix }).click()
  await win.waitForSelector('.ph-url')
  assert.equal(await win.locator('.ph-fix').count(), 0)

  // 8. off, and it stays off
  await win.locator('.ph input[type=checkbox]').first().click()
  await win.waitForSelector('.ph-steps', { state: 'detached' })
  assert.deepEqual(JSON.parse(fs.readFileSync(ts, 'utf8')).serve, {})
  await settle()
  const n = changes().length
  await status()
  await win.waitForTimeout(1500)
  assert.equal(changes().length, n)
  // on again with no phone paired: the QR code opens by itself
  for (const d of (await status()).devices) await win.evaluate((id) => window.jolty.remote.revoke(id), d.id)
  await win.locator('.nav-item').first().click()
  await win.locator('.nav-item', { hasText: lang === 'ro' ? 'Setări' : 'Settings' }).first().click()
  await win.locator('.ph input[type=checkbox]').first().click()
  await win.waitForSelector('.ph-qr svg[role=img]')
  console.log('remote address ui ok')
} catch (e) {
  for (const w of app.windows()) await w.screenshot({ path: path.join(shots, `fail-${app.windows().indexOf(w)}.png`) }).catch(() => undefined)
  throw e
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
