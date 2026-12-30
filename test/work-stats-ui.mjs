// The work section of the Usage page on a made-up history: numbers, ranges, the calendar, outside work, a narrow window, and that asking
// for it never holds the main process. SHOTS=folder saves pictures
// (with THEMES=1 the whole page in every theme and at four widths too). Nothing here is anyone's data.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-work-stats-ui-'))
const data = path.join(root, 'data')
const home = path.join(root, 'home')
const put = (p, v) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)))
const lines = (p, rows) => put(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const pick = (l) => l[Math.floor(rnd() * l.length)]
const MIN = 60_000
const now = Date.now()

put(path.join(data, 'settings.json'), { language: process.env.UI_LANG || 'ro', theme: 'volt', mascot: false, shareMcp: false, backgroundNoticeShown: true, lastProfileId: 'work' })
put(path.join(data, 'profiles.json'), [
  // a key, not a subscription: that one would read the limits of whoever is signed in on this PC
  { id: 'work', name: 'Studio', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:18799', models: ['claude-opus-5-6'], color: '#d97757' },
  { id: 'key', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:18799', models: ['deepseek/deepseek-v4.1-flash'], color: '#6c8cff' }
])
const PROJECTS = ['bakery-site', 'garden-planner', 'chess-clock', 'weather-widget', 'recipe-box', 'tiny-synth', 'map-tiles', 'invoice-tool', 'star-atlas', 'notes-cli']
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'deepseek/deepseek-v4.1-flash']
const sessions = []
const usage = []
let n = 0
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const big = (p) => `${p}_${String(++n).padStart(18, '0')}`
/** one conversation: a few answers with commands, reads and edits, as Claude Code writes them */
function conversation(start, { model, project, parent, entry = 'sdk-ts', sub }) {
  const id = uuid()
  const engineId = uuid()
  const profile = model.startsWith('claude') ? 'work' : 'key'
  const rows = []
  const row = (at, o) => rows.push({ uuid: uuid(), timestamp: new Date(at).toISOString(), entrypoint: entry, ...o })
  let at = start
  for (let a = 0, answers = 1 + Math.floor(rnd() * 5); a < answers && at < now - 20 * MIN; a++) {
    row(at, { type: 'user', message: { role: 'user', content: 'lorem ipsum' } })
    const sum = { i: 0, o: 0, r: 0, w: 0 }
    for (let k = 0, steps = 3 + Math.floor(rnd() * 22); k < steps; k++) {
      at += 8000 + rnd() * 55_000
      const u = { i: 2, o: 80 + Math.floor(rnd() * 900), r: 30_000 + Math.floor(rnd() * 90_000), w: Math.floor(rnd() * 3000) }
      for (const x in u) sum[x] += u[x]
      const tool = pick(['Bash', 'Bash', 'Bash', 'Read', 'Grep', 'Edit', 'WebFetch', 'mcp__jolty__start_session', 'mcp__figma__get_file'])
      const toolId = big('toolu')
      const last = k === steps - 1
      row(at, { type: 'assistant', message: { id: big('msg'), model, usage: { input_tokens: u.i, output_tokens: u.o, cache_read_input_tokens: u.r, cache_creation_input_tokens: u.w }, content: last ? [{ type: 'text', text: 'done' }] : [{ type: 'tool_use', id: toolId, name: tool, input: {} }] } })
      if (last) break
      at += 1000 + rnd() * 20_000
      row(at, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'ok' }] }, ...(tool === 'Edit' && { toolUseResult: { filePath: `C:\\code\\${project}\\src\\f${Math.floor(rnd() * 40)}.ts`, structuredPatch: [{ lines: Array.from({ length: 4 + Math.floor(rnd() * 40) }, (_, l) => (l % 4 ? '+a' : '-b')) }] } }) })
    }
    if (entry === 'sdk-ts') usage.push({ profileId: profile, engine: 'claude', model, inputTokens: sum.i, outputTokens: sum.o, cacheReadTokens: sum.r, cacheWriteTokens: sum.w, costUsd: profile === 'work' ? sum.o / 40_000 + sum.r / 2e6 : 0.01, ts: Math.round(at + 400) })
    at += MIN + rnd() * 25 * MIN
  }
  lines(path.join(home, '.claude/projects', project, `${engineId}.jsonl`), rows)
  if (sub) lines(path.join(home, '.claude/projects', project, engineId, 'subagents', `agent-${n}.jsonl`), [{ uuid: uuid(), timestamp: new Date(start).toISOString(), type: 'user', entrypoint: entry, message: { content: 'x' } }, { uuid: uuid(), timestamp: new Date(start + 6 * MIN).toISOString(), type: 'assistant', entrypoint: entry, message: { id: big('msg'), model, usage: { output_tokens: 500, cache_read_input_tokens: 9000 }, content: [] } }])
  sessions.push({ id, profileId: profile, engine: 'claude', cwd: `C:\\code\\${project}`, title: `Chat ${sessions.length}`, permissionMode: 'ask', createdAt: Math.round(start), updatedAt: Math.round(at), engineSessionId: engineId, ...(parent && { parentId: parent }) })
  return id
}
const DAYS = Number(process.env.SEED_DAYS || 150)
for (let d = DAYS; d >= 0; d--) {
  const day = new Date(now)
  day.setDate(day.getDate() - d)
  day.setHours(9, 0, 0, 0)
  const weekend = [0, 6].includes(day.getDay())
  const chats = d === 0 ? 3 : Math.floor(rnd() * (weekend ? 2.5 : 6) * (1.3 - d / 200))
  for (let c = 0; c < chats; c++) {
    // today's sit in the last hours, whatever the time is
    const start = d === 0 ? now - (3 - c) * 70 * MIN : day.getTime() + rnd() * 11 * 60 * MIN
    const o = { model: rnd() < 0.5 ? MODELS[0] : pick(MODELS), project: PROJECTS[Math.floor(rnd() ** 2 * PROJECTS.length)] }
    const lead = conversation(start, { ...o, sub: rnd() < 0.2 })
    if (rnd() < 0.35) for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) conversation(start + 4 * MIN + k * MIN, { ...o, parent: lead })
  }
}
// before that only the recorded lines are left
for (let d = DAYS + 40; d > DAYS; d--) for (let k = 0; k < 6; k++) usage.push({ profileId: 'gone', engine: 'claude', model: 'opus', inputTokens: 10, outputTokens: 3000, cacheReadTokens: 900_000, cacheWriteTokens: 0, costUsd: 0.4, ts: now - d * 86400_000 + k * 6 * MIN })
conversation(now - 20 * 86400_000, { model: MODELS[0], project: 'elsewhere', entry: 'cli' })
usage.sort((a, b) => a.ts - b.ts)
lines(path.join(data, 'usage.jsonl'), usage)
put(path.join(data, 'use-time.json'), { since: now - 9e9, appMs: 1, aiMs: 1, estimatedMs: 1 })
put(path.join(data, 'sessions.json'), sessions)

// off every screen from its first moment, and an error ends the run instead of opening a dialog on the desktop
const main = path.join(root, 'main.cjs')
put(main, `const { app, dialog } = require('electron')
const end = (e) => { console.error(e); app.exit(1) }
process.on('uncaughtException', end); process.on('unhandledRejection', end)
dialog.showErrorBox = (t, c) => end(t + ': ' + c)
app.on('browser-window-created', (_e, w) => { w.setPosition(-6000, 100); w.webContents.setBackgroundThrottling(false) })
require(${JSON.stringify(path.resolve('out/main/index.js'))})`)
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_STATS_HOME: home }
delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await electron.launch({ args: [main, '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 90000 })
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  const errors = []
  // a page switch whose animation a resize cuts off is Chromium's own notice
  win.on('pageerror', (e) => /Transition was (aborted|skipped)/.test(String(e)) || errors.push(String(e)))
  await win.waitForSelector('.session-item')
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 400); b.setSize(w, h); b.setPosition(-6000, 100) }, [w, h])
  await size(1440, 1000)
  const shot = async (name, scroll = 0) => {
    if (!process.env.SHOTS) return
    fs.mkdirSync(process.env.SHOTS, { recursive: true })
    await win.evaluate((y) => { document.querySelector('.page').scrollTop = y }, scroll)
    await win.waitForTimeout(700)
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
    fs.writeFileSync(path.join(process.env.SHOTS, `${name}.png`), Buffer.from(png, 'base64'))
  }

  // how long the main process is held while the first reading runs
  await app.evaluate(() => {
    globalThis.held = 0
    let last = performance.now()
    globalThis.beat = setInterval(() => { const t = performance.now(); globalThis.held = Math.max(globalThis.held, t - last - 10); last = t }, 10)
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: 'usage' }))
  await win.waitForSelector('.work-hero')
  const work = (range, outside = false) => win.evaluate(([r, o]) => window.jolty.usage.work(r, o), [range, outside])
  let s
  for (let i = 0; i < 300; i++) {
    s = await work('all')
    if (s.updatedAt) break
    await win.waitForTimeout(200)
  }
  assert.ok(s.updatedAt, 'the first reading ended')
  const held = await app.evaluate(() => (clearInterval(globalThis.beat), globalThis.held))
  console.log(`ok first reading; the main process was held at most ${Math.round(held)} ms`)
  assert.ok(held < 250, `held ${held} ms`)

  const sum = (f) => usage.reduce((a, u) => a + f(u), 0)
  assert.equal(s.total.turns, usage.length)
  assert.ok(s.total.tokens.output >= sum((u) => u.outputTokens))
  assert.equal(s.total.recordedTurns, 240)
  assert.equal(s.outside.chats, 1)
  assert.ok((await work('all', true)).total.turns > s.total.turns)
  await assert.rejects(work('drop table'), /Bad range/)
  console.log('ok totals equal the made-up history')

  // the page itself: each range, each measure
  await win.getByRole('button', { name: /^(30 de zile|30 days)$/i }).click()
  await win.waitForFunction(() => document.querySelectorAll('.work-bar').length > 10)
  assert.equal(await win.locator('.work-cal-days i').count() > 364, true)
  await shot('01-30-days')
  await shot('02-30-days-lower', 760)
  await win.evaluate(() => { document.querySelector('.page').scrollTop = 420 })
  await win.locator('.work-bars .bar-hit').nth(20).hover()
  await win.locator('.work-bars .tooltip').waitFor()
  await shot('03-hover-day', 420)
  await win.locator('.work-cal-days i[data-level="4"]').last().hover()
  await win.locator('.work-cal .tooltip').waitFor()
  await shot('03-hover-calendar', 420)
  await win.mouse.move(5, 5)
  await win.getByRole('button', { name: /^(Tot|All)$/i }).first().click()
  await win.waitForFunction(() => document.querySelectorAll('.work-bar').length > 20)
  await shot('04-all')
  await shot('05-all-tables', 1100)
  await win.locator('.work-how summary').click()
  await shot('06-how-it-is-counted', await win.evaluate(() => document.querySelector('.work-kinds').offsetTop - 160))
  await win.getByRole('button', { name: /^(Azi|Today)$/i }).click()
  await win.waitForFunction(() => !document.querySelector('.work-bars'))
  await shot('07-today')
  await win.getByRole('button', { name: /^(30 de zile|30 days)$/i }).click()
  // while the pointer is on one its title is lent to the tip (Tooltip.tsx)
  await win.mouse.move(2, 400)
  await win.waitForTimeout(200)
  for (const b of await win.locator('.work button, .work label').all()) assert.ok(await b.getAttribute('title'), 'every control says what it does on hover')
  for (const theme of ['glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.waitForTimeout(900)
    await shot(`08-${theme}`)
  }
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }))
  await size(720, 900)
  await win.waitForTimeout(600)
  const wide = await win.evaluate(() => { const p = document.querySelector('.page'); return p.scrollWidth - p.clientWidth })
  assert.ok(wide <= 1, `the page scrolls sideways by ${wide} px in a narrow window`)
  await shot('09-narrow')
  await shot('10-narrow-lower', 900)
  // every theme, the whole page: nothing cut or outside, and every word can be read on what is behind it
  for (const theme of ['volt', 'volt-light', 'volt-oled', 'glass', 'frost', 'legacy']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.waitForFunction((t) => document.documentElement.dataset.theme === t, theme)
    for (const w of [1920, 1280, 900, 390]) {
      // a phone's width: the list of conversations is a drawer there, closed
      if ((w < 500) !== (await win.locator('.app.no-sidebar').count()) > 0) await win.locator('.titlebar-btn').first().evaluate((e) => e.click())
      await win.setViewportSize({ width: w, height: w < 500 ? 5200 : 3300 })
      await win.evaluate(() => { document.querySelector('.page').scrollTop = 0 })
      await sleep(500)
      const bad = await win.evaluate(() => {
        const page = document.querySelector('.page')
        const out = []
        if (page.scrollWidth - page.clientWidth > 1) { const right = page.getBoundingClientRect().right; const el = [...page.querySelectorAll('*')].find((e) => !e.closest('.work-cal-scroll, .work-table') && e.getBoundingClientRect().right > right + 1); out.push(`sideways ${page.scrollWidth - page.clientWidth} by ${el?.className || el?.tagName}`) }
        for (const el of document.querySelectorAll('.work :is(.k, .v, .sub, h2, p, button, label)')) if (el.scrollWidth - el.clientWidth > 1 && getComputedStyle(el).display !== 'inline') out.push(`cut: ${el.className || el.tagName} "${el.textContent.slice(0, 40)}"`)
        return out
      })
      if (process.env.SHOTS && process.env.THEMES) await win.screenshot({ path: path.join(process.env.SHOTS, `usage-${theme}-${w}.png`) })
      assert.deepEqual(bad, [], `${theme} at ${w} px`)
    }
    const logos = await win.locator('.work-name .ai-logo').count()
    assert.equal(logos > 0, theme !== 'legacy', `${theme}: the maker's logo beside a model`)
  }
  assert.deepEqual(errors, [])
  console.log('ok page: ranges, tooltips, calendar, themes, narrow window')
} finally {
  await app?.close().catch(() => undefined)
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
