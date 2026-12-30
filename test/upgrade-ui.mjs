// A new version on the data of an older one: OLD=<out folder of that build> writes it (menu order, settings, a theme by name, usage),
// then this build opens it. The menu order, the settings and the recorded usage survive, "volt" is the new Volt, and the window answers
// while the history is counted for the first time.   OLD=../jolty-0.44/out node test/upgrade-ui.mjs
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

assert.ok(process.env.OLD, 'OLD=<out folder of the older build>')
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-upgrade-'))
const W = (f, v) => fs.writeFileSync(path.join(data, f), typeof v === 'string' ? v : JSON.stringify(v))
const now = Date.now()
W('profiles.json', [{ id: 'p1', name: 'Work', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['claude-opus-5-5'], color: '#d97757' }])
W('sessions.json', Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, profileId: 'p1', engine: 'claude', cwd: path.join(data, `p${i % 12}`), title: `Chat ${i}`, permissionMode: 'ask', createdAt: now - i * 9e6, updatedAt: now - i * 9e6, ...(i === 5 ? { pinned: true } : {}) })))
W('settings.json', { language: 'en', theme: 'volt', mascot: false, uiScale: 100, sessionSubtitles: false, autoUpdate: false })
const usage = Array.from({ length: 12000 }, (_, i) => JSON.stringify({ profileId: 'p1', engine: 'claude', model: 'opus', inputTokens: 5, outputTokens: 700, cacheReadTokens: 40000 + i, cacheWriteTokens: 10, costUsd: 0.1, ts: now - 200 * 86400_000 + i * 1_400_000 })).join('\n') + '\n'
W('usage.jsonl', usage)
W('use-time.json', { since: now - 9e9, appMs: 5e8, aiMs: 3e8, estimatedMs: 1e8 })
fs.mkdirSync(path.join(data, 'transcripts'))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const run = async (out, work) => {
  const t0 = performance.now()
  const app = await electron.launch({ args: [path.resolve(out, 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
  const proc = app.process()
  try {
    const win = await app.firstWindow()
    win.setDefaultTimeout(20000)
    await win.waitForSelector('.session-item', { timeout: 60000 })
    await work(win, app, Math.round(performance.now() - t0))
  } finally {
    await Promise.race([app.close().catch(() => undefined), pause(10000)])
    if (proc.exitCode === null) proc.kill()
    await pause(600)
  }
}
const names = (win) => win.locator('.nav-item').allInnerTexts().then((t) => t.map((x) => x.replace(/\d+$/, '').trim()))
try {
  let order
  await run(process.env.OLD, async (win, _app, ms) => {
    console.log(`old build: list after ${ms} ms, theme ${await win.evaluate(() => document.documentElement.dataset.theme)}`)
    // Settings to the top, then System check above it
    for (const label of ['Settings', 'System check']) {
      await win.locator('.nav-item', { hasText: label }).focus()
      for (let i = 0; i < 12; i++) await win.keyboard.press('Alt+ArrowUp')
    }
    order = await names(win)
    await pause(500)
  })
  const settings = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
  await run('out', async (win, app, ms) => {
    console.log(`new build: list after ${ms} ms`)
    assert.deepEqual(await win.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.ui]), ['volt', 'new'], '"volt" is the new Volt')
    await win.keyboard.press('Escape')
    await win.evaluate(() => document.querySelector('.nav-more[aria-expanded="false"]')?.click())
    const seen = await names(win)
    const daily = ['Waiting for you', 'Scheduled', 'Skills', 'Settings']
    const kept = order.filter((x) => seen.includes(x))
    assert.deepEqual(seen, [...kept.filter((x) => daily.includes(x)), ...kept.filter((x) => !daily.includes(x))], 'the menu keeps the order the user gave it, in both parts')
    const after = await win.evaluate(() => window.jolty.app.settings())
    for (const k of Object.keys(settings)) assert.deepEqual(after[k], settings[k], `setting ${k}`)
    // the first count, with the window measured meanwhile
    await app.evaluate(() => { globalThis.held = 0; let last = performance.now(); globalThis.beat = setInterval(() => { const t = performance.now(); globalThis.held = Math.max(globalThis.held, t - last - 10); last = t }, 10) })
    await win.evaluate(() => { window.__slow = 0; let last = performance.now(); const f = (t) => { window.__slow = Math.max(window.__slow, t - last); last = t; requestAnimationFrame(f) }; requestAnimationFrame(f) })
    await win.locator('.nav-item', { hasText: 'Usage' }).click()
    await win.waitForSelector('.work-hero')
    let s
    for (let i = 0; i < 200 && !s?.updatedAt; i++) {
      s = await win.evaluate(() => window.jolty.usage.work('all', false))
      await pause(150)
    }
    assert.ok(s.updatedAt, 'the first count ended')
    assert.equal(s.total.turns, 12000, 'every recorded answer is there')
    const held = await app.evaluate(() => globalThis.held)
    console.log(`first count: main process held at most ${Math.round(held)} ms, longest frame ${Math.round(await win.evaluate(() => window.__slow))} ms`)
    assert.ok(held < 250, `held ${held}`)
  })
  assert.ok(fs.readFileSync(path.join(data, 'usage.jsonl'), 'utf8').startsWith(usage), 'the old file is as it was')
  // a theme that is chosen stays after a restart, before the first paint too
  await run('out', async (win) => {
    await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt-light' }))
    await win.waitForFunction(() => document.documentElement.dataset.theme === 'volt-light')
    await pause(400)
  })
  await run('out', async (win) => {
    assert.equal(await win.evaluate(() => document.documentElement.dataset.theme), 'volt-light', 'the theme stays after a restart')
    assert.equal((await win.evaluate(() => window.jolty.usage.work('all', false))).total.turns, 12000, 'nothing is counted twice')
  })
  console.log('upgrade ok')
} finally {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
