// The card of a chat stopped by a usage limit, on the PC and on a phone page, in every theme: it offers the places, one click goes on in
// the same chat, the plan for the reset shows in the sidebar and on the Scheduled page and can be cancelled. Opens two windows.
// Needs: LIMIT_FILE=<file> python test/mocks/mock_anthropic.py <port>, MOCK_ANTHROPIC=http://127.0.0.1:<port>, the same LIMIT_FILE here.
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-limit-shots-'))
fs.mkdirSync(shots, { recursive: true })
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-limit-ui-'))
const data = path.join(home, 'data')
const project = path.join(home, 'project')
fs.mkdirSync(path.join(data, 'transcripts'), { recursive: true })
fs.mkdirSync(project)
const PORT = Number(process.env.REMOTE_UI_PORT) || 47956
const url = process.env.MOCK_ANTHROPIC
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const account = (id, name, local, color) => ({ id, name, engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: url, models: ['mock-model'], local, color })
write('profiles.json', [account('a', 'Studio', true, '#d97757'), account('b', 'Personal', true, '#6aa9ff'), account('k', 'Pay per use key', false, '#b48cff')])
write('secrets.json', Object.fromEntries(['a', 'b', 'k'].map((k) => [k, { enc: false, value: `sk-${k.repeat(3)}` }])))
write('settings.json', { language: process.env.UI_LANG || 'en', lastCwd: project, lastProfileId: 'a', askEffort: false })
write('remote.json', { enabled: true, port: PORT, devices: [] })
const hour = 3600e3
const chat = (id, title, limit, at) => ({ id, profileId: 'a', engine: 'claude', cwd: project, title, titled: true, model: 'mock-model', permissionMode: 'full', createdAt: 1, updatedAt: at, ...(limit ? { limit: { at: Date.now(), profileId: 'a', window: '5 ore', ...limit } } : {}) })
write('sessions.json', [chat('s1', 'Rework the checkout page', { resetsAt: Date.now() + 2.2 * hour, asks: [{ id: 'u1' }] }, Date.now() - 6e5), chat('s2', 'Nightly report', { resetsAt: Date.now() + 5 * hour, resumeAt: Date.now() + 5 * hour }, Date.now() - 2 * hour), chat('s3', 'Stopped yesterday', { resetsAt: Date.now() - hour }, Date.now() - 26 * hour)])
write('schedules.json', [{ id: 't2', name: 'Nightly report', prompt: 'x', profileId: 'a', cwd: project, permissionMode: 'full', schedule: { kind: 'once', at: Date.now() + 5 * hour }, enabled: true, createdAt: Date.now(), resumes: 's2' }])
for (const s of ['s1', 's2', 's3']) write(`transcripts/${s}.json`, [{ kind: 'user', id: 'u1', text: 'Move the checkout to the new layout and run the tests' }, { kind: 'assistant', id: 'a1', text: 'The layout is in place. Next I run the tests.' }, { kind: 'tool', id: 't1', name: 'Bash', title: 'npm test', command: 'npm test', status: 'done', exitCode: 0 }])
fs.writeFileSync(process.env.LIMIT_FILE, '{}')

let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failed++
}
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, CLAUDE_CONFIG_DIR: path.join(home, 'claude'), JOLTY_CLAUDE_JSON: path.join(home, '.claude.json') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(home, 'electron')], env, timeout: 60000 })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
/** nothing of the card is cut off or spills out of the window */
const fits = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('.limit-strip')
    const r = card.getBoundingClientRect()
    const bad = [...card.querySelectorAll('button, b, span, p')].filter((e) => {
      const q = e.getBoundingClientRect()
      return q.width && (q.left < r.left - 1 || q.right > r.right + 1)
    })
    // the message box is whole in the window, the card between it and the header
    const box = document.querySelector('.composer').getBoundingClientRect()
    const head = document.querySelector('.chat-header').getBoundingClientRect()
    if (box.bottom > innerHeight || r.bottom > box.top || r.top < head.bottom - 1) console.log('LAYOUT', JSON.stringify({ card: [r.top, r.bottom], box: [box.top, box.bottom], head: head.bottom, main: document.querySelector('.main').getBoundingClientRect().bottom, h: innerHeight }))
    if (box.bottom > innerHeight || r.bottom > box.top || r.top < head.bottom - 1) return false
    // only a window too low for it makes it scroll
    if (card.scrollHeight > card.clientHeight + 1 && innerHeight >= 600) return false
    return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight && !bad.length && document.documentElement.scrollWidth <= innerWidth
  })
/** WCAG contrast of the card's texts against its own fill */
const contrast = (page) =>
  page.evaluate(() => {
    const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 4).map(Number)
    const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
    const card = document.querySelector('.limit-strip')
    const probe = document.createElement('i')
    probe.style.cssText = `background:var(${document.documentElement.dataset.theme === 'volt' ? '--s2' : '--glass-bar-solid'})`
    card.append(probe)
    const back = lum(rgb(getComputedStyle(probe).backgroundColor))
    probe.remove()
    return Math.min(...[...card.querySelectorAll('.limit-words b, .limit-words span, .limit-note, .limit-row small, .limit-row > span')].map((e) => {
      const l = lum(rgb(getComputedStyle(e).color))
      return +((Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05)).toFixed(2)
    }))
  })
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  win.on('console', (m) => m.text().startsWith('LAYOUT') && console.log(m.text().replace('LAYOUT', 'FAIL at')))
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  // agents installed on this PC get a profile by themselves: a test never talks to a real one
  const strangers = await win.evaluate(async () => {
    for (const p of await window.jolty.profiles.list()) if (!['a', 'b', 'k'].includes(p.id)) await window.jolty.profiles.remove(p.id)
    return (await window.jolty.profiles.list()).length - 3
  })
  if (strangers) throw new Error('a real account is in the test')
  const open = async (page, title) => {
    await page.locator('.session-item', { hasText: title }).first().click()
    await page.waitForSelector('.limit-strip')
  }
  await open(win, 'Rework the checkout')
  await win.waitForSelector('.limit-go')
  const words = await win.locator('.limit-strip').innerText()
  check(/Studio/.test(words) && /Personal/i.test(await win.locator('.limit-go').innerText()), 'the card names the account that ran out and the one to go on with')
  await win.locator('.limit-more').click()
  await pause(500)
  check(/Pay per use key/.test(await win.locator('.limit-list').innerText()), 'the paid key is in the list, not on the button')
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await pause(500)
    const c = await contrast(win)
    check(c >= 4.5, `${theme}: contrast ${c}`)
    for (const [w, h] of [[1400, 900], [1024, 640], [820, 620], [760, 480]]) {
      await win.setViewportSize({ width: w, height: h })
      await pause(350)
      check(await fits(win), `${theme}: the open card fits ${w}x${h}`)
      await win.screenshot({ path: path.join(shots, `card-${theme}-${w}.png`) })
    }
    await win.setViewportSize({ width: 1400, height: 900 })
  }
  await win.locator('.limit-more').click()

  const opened = app.waitForEvent('window')
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  await app.evaluate(({ BrowserWindow }, u) => void new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, webPreferences: { sandbox: true } }).loadURL(u), `http://127.0.0.1:${PORT}/#pair=${code}`)
  const phone = await opened
  phone.setDefaultTimeout(30000)
  await phone.waitForSelector('.brand-name', { timeout: 60000 })
  await phone.locator('.titlebar-btn').first().click()
  await open(phone, 'Rework the checkout')
  await phone.waitForSelector('.limit-go')
  for (const [w, h] of [[390, 844], [320, 568]]) {
    await phone.setViewportSize({ width: w, height: h })
    await pause(500)
    check(await fits(phone), `phone: the card fits ${w}x${h}`)
    await phone.screenshot({ path: path.join(shots, `phone-${w}.png`) })
  }
  await phone.locator('.limit-more').click()
  await pause(500)
  check(await fits(phone), 'phone: the open card fits 320x568')
  await phone.screenshot({ path: path.join(shots, 'phone-320-open.png') })

  // the plan for the reset, made on the phone, seen on the PC
  await phone.locator('.limit-actions button', { hasText: 'Resume at the reset' }).click()
  await win.waitForSelector('.limit-strip.planned')
  await pause(700)
  await win.screenshot({ path: path.join(shots, 'planned.png') })
  check(/resumes/i.test(await win.locator('.session-item', { hasText: 'Rework the checkout' }).first().innerText()), 'the sidebar says it resumes')
  await win.click('.nav-item:has-text("Scheduled")')
  await win.waitForFunction(() => document.querySelectorAll('.page .card').length >= 2)
  await win.screenshot({ path: path.join(shots, 'scheduled.png') })
  await win.locator('.page .card', { hasText: 'Rework the checkout' }).getByText('Cancel the resume').click()
  await phone.waitForFunction(() => document.querySelector('.limit-strip') && !document.querySelector('.limit-strip.planned'))
  check(true, 'cancelled on the PC, the phone shows it')

  // one click: the same chat goes on
  await open(win, 'Rework the checkout')
  await win.locator('.limit-go').click()
  await win.waitForFunction(() => /Gata:/.test(document.querySelector('.messages')?.textContent || ''), undefined, { timeout: 60000 })
  await win.waitForFunction(() => !document.querySelector('.limit-strip'))
  await pause(500)
  await win.screenshot({ path: path.join(shots, 'gone-on.png') })
  const now = await win.evaluate(() => window.jolty.sessions.list())
  check(now.length === 3 && now.find((s) => s.id === 's1').profileId === 'b', 'the same chat, on the other account, and no new one')
  await phone.waitForFunction(() => !document.querySelector('.limit-strip'))
  check(true, 'the card left the phone too')

  // a real stop: the engine says it
  fs.writeFileSync(process.env.LIMIT_FILE, JSON.stringify({ 'sk-bbb': 'all' }))
  await win.fill('.composer textarea', 'and now the footer')
  await win.keyboard.press('Enter')
  await win.waitForSelector('.limit-strip', { timeout: 60000 })
  await win.waitForSelector('.limit-go')
  await pause(500)
  await win.screenshot({ path: path.join(shots, 'real-stop.png') })
  check(/Studio/i.test(await win.locator('.limit-go').innerText()), 'a stop reported by Claude Code brings the card')

  await open(win, 'Stopped yesterday')
  await win.waitForSelector('.limit-go')
  await win.screenshot({ path: path.join(shots, 'after-reset.png') })
  check((await win.locator('.limit-strip .btn.primary').innerText()).toLowerCase().includes('continue here'), 'past the reset, the same account comes first')
  await win.locator('.limit-close').click()
  await win.waitForFunction(() => !document.querySelector('.limit-strip'))
  check(true, 'the card can be closed')

  await win.click('.nav-item:has-text("Settings")')
  await win.getByText('Models and sessions', { exact: true }).first().click()
  const card = win.locator('.card', { hasText: 'When an account reaches its limit' })
  await card.locator('input[type=checkbox]').first().check()
  await pause(600)
  await card.scrollIntoViewIfNeeded()
  await win.screenshot({ path: path.join(shots, 'settings.png') })
  const st = await win.evaluate(() => window.jolty.app.settings())
  check(st.limitAuto === true && !st.limitAutoProfiles?.length, 'on, with no other company allowed until ticked')
  check((await card.locator('input[type=checkbox]').count()) === 3, 'a paid key cannot be ticked')
} catch (e) {
  console.log('FAIL', e.message)
  failed++
} finally {
  await app.close()
}
console.log(failed ? `${failed} failed` : 'all passed', 'shots:', shots)
process.exit(failed ? 1 : 0)
