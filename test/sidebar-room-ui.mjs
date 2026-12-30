// How much of the sidebar the conversations get, and that the user decides it: a busy one (all ten menu entries, three leads with working
// sessions, two accounts) at several window heights; the handles between the sections by mouse and by keyboard, kept over a restart,
// put back by a double click, and never pushing a section out in a much smaller window; Live and the usage folded and kept so.
// OUT=<other build folder>: only count and picture that build. SHOTS=<dir> keeps pictures.   (needs a build)
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-sidebar-room-'))
const shots = process.env.SHOTS
if (shots) fs.mkdirSync(shots, { recursive: true })
const tag = process.env.OUT ? 'before' : 'after'
const now = Date.now()
const W = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
W('profiles.json', [
  { id: 'p1', name: 'Claude work', engine: 'claude', auth: 'apiKey', models: ['claude-opus-5-5'], color: '#d97757' },
  { id: 'p2', name: 'Codex', engine: 'codex', auth: 'apiKey', models: ['gpt-6.2'], color: '#10a37f' }
])
const chat = (id, title, i, more = {}) => ({ id, profileId: i % 3 ? 'p1' : 'p2', engine: i % 3 ? 'claude' : 'codex', cwd: path.join(data, ['harbor-web', 'field-notes', 'invoice-tool'][i % 3]), title, permissionMode: 'ask', createdAt: now - 9e6 + i, updatedAt: now - (i + 1) * 7 * 60_000, ...(i % 2 ? {} : { lastSnippet: 'The answer in one line, as the list shows it' }), ...more })
const titles = ['Login page keeps the old session', 'Weekly notes, week 51', 'Move images to the new bucket', 'VAT rounding on credit notes', 'Why does the menu jump on Safari', 'Rewrite the interview outline', 'PDF font falls back on Linux', 'Sources for the harbor article', 'Import last year from CSV', 'Clean up the tags', 'Dark mode for the invoices', 'Search is slow on phones', 'Backup before the move', 'New footer', 'Check the contracts list', 'Translate the menu']
const leads = [['l1', 'Ship the new checkout', 2], ['l2', 'Redraw the settings page', 1], ['l3', 'Clean the old exports', 2]]
W('sessions.json', [
  ...leads.map(([id, t], i) => chat(id, t, i, { profileId: 'p1', engine: 'claude' })),
  ...leads.flatMap(([id, , n], i) => Array.from({ length: n }, (_, k) => chat(`${id}k${k}`, `Part ${k + 1} of ${id}`, i, { parentId: id, profileId: 'p1', engine: 'claude' }))),
  ...titles.map((t, i) => chat(`c${i}`, t, i + 3))
])
W('settings.json', { language: 'en', newChatFolder: 'last', lastCwd: data, theme: process.env.THEME || 'volt', mascot: false, uiScale: 100, lowPower: 'off', localModels: true })
fs.mkdirSync(path.join(data, 'transcripts'))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let app
let win
const start = async () => {
  app = await electron.launch({ args: [path.resolve(process.env.OUT || 'out', 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--force-device-scale-factor=1'], env, timeout: 60000 })
  win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await win.waitForSelector('.session-item', { timeout: 60000 })
  await win.keyboard.press('Escape')
  const send = (e) => app.evaluate(({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e), e)
  for (const [id, , n] of leads) for (let k = 0; k < n; k++) await send({ type: 'status', sessionId: `${id}k${k}`, status: 'running' })
  for (const [p, a, b] of [['p1', 38, 71], ['p2', 12, 44]]) await send({ type: 'limits', snapshot: { profileId: p, updatedAt: now, windows: [{ label: '5 ore', usedPercent: a, resetsAt: now + 7e6 }, { label: '7 zile', usedPercent: b, resetsAt: now + 2.6e8 }] } })
  await pause(900)
}
const stop = async () => {
  const proc = app.process()
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(600)
}
const size = async (h) => {
  await app.evaluate(({ BrowserWindow }, h) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 300); b.setContentSize(1440, h - 8); b.setPosition(-6000, 100) }, h)
  await win.waitForFunction((h) => Math.abs(innerHeight - h) <= 12, h, { timeout: 5000 })
  await pause(350)
}
const look = () => win.evaluate(() => {
  const box = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) } : null }
  const list = document.querySelector('.session-list').getBoundingClientRect()
  const rows = [...document.querySelectorAll('.session-list .session-item')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= list.top - 1 && r.bottom <= list.bottom + 1 }).length
  return { rows, nav: box('.nav'), live: box('.live-list'), list: box('.session-list'), meter: box('.meter'), foot: box('.account-row'), H: innerHeight }
})
/** every section is there and nothing is under the window's edge */
const whole = (m, what) => {
  for (const k of ['nav', 'live', 'list', 'meter']) assert.ok(m[k].h >= 30, `${what}: ${k} is ${m[k].h} px high`)
  assert.ok(m.list.h >= 80, `${what}: the conversations keep ${m.list.h} px`)
  assert.ok(m.foot.b <= m.H + 1, `${what}: the foot of the sidebar is in the window (${m.foot.b} of ${m.H})`)
  for (const [a, b] of [['nav', 'live'], ['live', 'list'], ['list', 'meter'], ['meter', 'foot']]) assert.ok(m[a].b <= m[b].t + 1, `${what}: ${a} ends over ${b}`)
}
try {
  await start()
  for (const open of process.env.OUT ? [true] : [false, true]) {
    if (!process.env.OUT) {
      const on = await win.locator('.nav-more').getAttribute('aria-expanded')
      if ((on === 'true') !== open) await win.locator('.nav-more').click()
    }
    for (const h of [1440, 900, 768]) {
      await size(h)
      const m = await look()
      console.log(`${tag}, window ${h} px, menu ${open ? 'with all entries' : 'short'}: ${m.rows} conversations in sight (list ${m.list.h} px, menu ${m.nav.h}, Live ${m.live.h}, usage ${m.meter.h})`)
      if (shots) await win.screenshot({ path: path.join(shots, `sidebar-${tag}-${h}${open ? '-all' : ''}.png`), clip: { x: 0, y: 0, width: 300, height: h } })
      if (!process.env.OUT) {
        whole(m, `${h} px`)
        if (h >= 900 && !open) assert.ok(m.rows >= 6, `${m.rows} rows at ${h} px`)
      }
    }
  }
  if (!process.env.OUT) {
    for (const h of [680, 600, 480, 420]) { await size(h); whole(await look(), `${h} px, nothing dragged`) }
    await size(900)
    const handle = (name) => win.locator('.resizer-y', { has: win.locator('xpath=self::*[@aria-label]') }).and(win.getByRole('separator', { name }))
    const NAMES = { nav: /Height of the menu/, live: /Height of the Live list/, meter: /usage/i }
    const drag = async (which, dy) => {
      const b = await handle(NAMES[which]).boundingBox()
      await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await win.mouse.down()
      await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 5 })
      await win.mouse.up()
      await pause(150)
    }
    for (const n of Object.values(NAMES)) assert.ok((await handle(n).getAttribute('title'))?.length > 20, 'a handle says what it does')
    // the short menu
    await win.locator('.nav-more').click()
    await pause(400)
    const a = await look()
    await drag('nav', -45)
    const n = await look()
    assert.ok(Math.abs(n.live.h - a.live.h) <= 2 && Math.abs(n.meter.h - a.meter.h) <= 2, `only the dragged line moves (${JSON.stringify(a)} ${JSON.stringify(n)})`)
    await drag('live', -30)
    const b = await look()
    assert.ok(Math.abs(b.nav.h - n.nav.h) <= 2 && Math.abs(b.meter.h - n.meter.h) <= 2, 'and again')
    assert.ok(b.nav.h < a.nav.h - 35 && b.live.h < a.live.h - 15, `the drag made them lower (${a.nav.h} ${a.live.h} to ${b.nav.h} ${b.live.h})`)
    assert.ok(b.list.h > a.list.h + 60, 'and the conversations got the room')
    whole(b, 'dragged')
    // as far as it goes, both ways
    await drag('live', 900)
    whole(await look(), 'dragged down all the way')
    await drag('live', -900)
    whole(await look(), 'dragged up all the way')
    // the keyboard
    const h0 = (await look()).live.h
    await handle(NAMES.live).focus()
    for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowDown')
    const kept = await look()
    assert.ok(kept.live.h >= h0 + 40, `the arrows change it (${h0} to ${kept.live.h})`)
    if (shots) await win.screenshot({ path: path.join(shots, 'sidebar-dragged-900.png'), clip: { x: 0, y: 0, width: 300, height: 900 } })
    // much smaller, and back: nothing vanishes, the chosen sizes return
    for (const h of [600, 480, 420]) { await size(h); whole(await look(), `${h} px after the drag`) }
    if (shots) await win.screenshot({ path: path.join(shots, 'sidebar-dragged-420.png'), clip: { x: 0, y: 0, width: 300, height: 420 } })
    await size(900)
    const back = await look()
    assert.ok(Math.abs(back.live.h - kept.live.h) <= 1 && Math.abs(back.nav.h - kept.nav.h) <= 1, 'the sizes come back with the window')
    await stop()
    await start()
    await size(900)
    const again = await look()
    assert.ok(Math.abs(again.live.h - kept.live.h) <= 1 && Math.abs(again.nav.h - kept.nav.h) <= 1, `kept after a restart (${JSON.stringify(kept)} ${JSON.stringify(again)})`)
    await handle(NAMES.nav).dblclick()
    await handle(NAMES.live).focus()
    await win.keyboard.press('Home')
    await pause(200)
    const first = await look()
    assert.ok(Math.abs(first.live.h - a.live.h) <= 1 && Math.abs(first.nav.h - a.nav.h) <= 1, 'a double click and Home bring back the first sizes')
    console.log('ok the handles: mouse, keyboard, limits, small windows, restart, reset')

    // folding
    await win.locator('.live-list .section-fold').click()
    await win.locator('.meter .section-fold').click()
    const send = (e) => app.evaluate(({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e), e)
    await send({ type: 'permission', sessionId: 'c0', request: { id: 'q', toolName: 'Bash', title: 'Run it', canAllowForSession: false } })
    await win.locator('.live-need').waitFor()
    await win.mouse.move(700, 400)
    const f = await look()
    assert.ok(f.live.h < 60 && f.meter.h < 60 && (await win.locator('.live-item').count()) === 0 && (await win.locator('.meter-row').count()) === 0, 'both fold to a line')
    assert.match(await win.locator('.meter-least').innerText(), /29%/, 'the folded usage says what runs out first')
    console.log(`folded, window 900 px: ${f.rows} conversations in sight`)
    if (shots) await win.screenshot({ path: path.join(shots, 'sidebar-folded-900.png'), clip: { x: 0, y: 0, width: 300, height: 900 } })
    await stop()
    await start()
    await size(900)
    assert.equal(await win.locator('.meter-row').count() + (await win.locator('.live-item').count()), 0, 'folded after a restart')
    console.log('ok folding')
  }
} finally {
  await stop()
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }) } catch { /* a file still held: the temp folder is cleaned later */ }
}
