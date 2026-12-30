// Clicks sent against clicks that arrive, while many conversations work at once: a used install's list (2900 conversations in 420
// folders), LIVE of them streaming and ending turns through the real path (joltyTestEvent), the page's processor slowed by THROTTLE.
// A click is what a person does: the pointer aims at what is there, goes down, and comes up 100 ms later. It counts as arrived when the
// element it was aimed at (by name, not by node) gets the click. Also: event loop stalls of the main process and long tasks of the page.
// Needs a build. Env: BENCH_OUT_DIR, BENCH_LABEL, CLICKS=120, LIVE=10, THROTTLE=4, THEME=volt, CORES=1 (the whole app on so many processor cores, like a PC that is busy elsewhere; 0: all), GAP=350 (ms between clicks), CPUPROF=dir, BENCH_JSON=file
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const E = process.env
const N = Number(E.CLICKS || 120), LIVE = Number(E.LIVE || 10), THROTTLE = Number(E.THROTTLE || 4), GAP = Number(E.GAP || 350)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-clicks-'))
const w = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v, null, 2))
const now = Date.now()
fs.mkdirSync(path.join(data, 'transcripts'))
w('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['m'], color: '#e0a23b' }])
w('settings.json', { language: 'en', theme: E.THEME || 'volt', mascot: false, lowPower: 'off', reduceMotion: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true, lastProfileId: 'mock' })
w('sessions.json', Array.from({ length: 2900 }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: `C:\\work\\project-${i % 420}`, title: `Conversation ${i} about something`, permissionMode: 'ask', createdAt: now - i * 6e5, updatedAt: now - i * 6e5, engineSessionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, lastSnippet: 'The last answer began with these words and went on' })))
fs.writeFileSync(path.join(data, 'usage.jsonl'), Array.from({ length: 7000 }, (_, i) => JSON.stringify({ ts: now - (7000 - i) * 4e5, profileId: 'mock', engine: 'claude', model: 'm', inputTokens: 100, outputTokens: 900, cacheReadTokens: 90000, cacheWriteTokens: 1200, costUsd: 0.12, netInput: true, sessionId: `s${i % 2900}`, pad: 'x'.repeat(60) })).join('\n') + '\n')
const prose = 'A paragraph with `inline code`, **bold** words and a [link](https://example.com). '.repeat(8)
for (let k = 0; k < 40; k++) {
  const items = []
  for (let i = 0; i < (k < LIVE ? 900 : 150); i++) {
    if (i % 12 === 0) items.push({ kind: 'user', id: `u${i}`, text: `Question ${i}` })
    items.push({ kind: 'tool', id: `t${i}`, name: 'Bash', title: `ls ${i}`, status: 'done', exitCode: 0, command: `ls ${i}`, output: `file ${i}\n`.repeat(300) })
    if (i % 3 === 0) items.push({ kind: 'assistant', id: `a${i}`, text: `## Answer ${i}\n\n${prose}` })
  }
  fs.writeFileSync(path.join(data, 'transcripts', `s${k}.json`), JSON.stringify(items))
}
const wrap = path.join(data, 'wrap.cjs')
fs.writeFileSync(wrap, `
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { console.error(ev, e); if (ev === 'uncaughtException') process.exit(1) })
const g = globalThis
g.__stalls = []
let last = performance.now()
setInterval(() => { const t = performance.now(); if (t - last > 30) g.__stalls.push(Math.round(t - last - 5)); last = t }, 5)
require(${JSON.stringify(path.join(path.resolve(E.BENCH_OUT_DIR || 'out'), 'main/index.js'))})
`)
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [wrap, '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 90000 })
const out = { label: E.BENCH_LABEL || 'run', live: LIVE, throttle: THROTTLE }
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60000)
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(-6000, 100); b.setSize(1500, 1300) })
  await win.waitForSelector('.session-item')
  await win.keyboard.press('Escape')
  const cdp = await win.context().newCDPSession(win)
  await win.evaluate(() => {
    const g = window
    g.__got = []
    g.__long = []
    // what a person would say they clicked: the conversation or the button, wherever its node is now
    g.__name = (el) => {
      const x = el?.closest?.('.live-item, .session-item, .nav-item, .new-chat')
      if (!x) return `(${el?.tagName?.toLowerCase()}${typeof el?.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''})`
      return x.matches('.live-item, .session-item') ? `chat ${/Conversation (\d+)/.exec(x.textContent)?.[1]}` : x.textContent.trim()
    }
    for (const t of ['pointerdown', 'pointerup', 'click']) addEventListener(t, (e) => g.__got.push({ t, name: g.__name(e.target), at: Date.now() }), true)
    new PerformanceObserver((l) => l.getEntries().forEach((x) => g.__long.push(Math.round(x.duration)))).observe({ type: 'longtask' })
  })
  await app.evaluate((_e, n) => {
    const emit = globalThis.joltyTestEvent
    const words = 'the quick change keeps the look and **saves** work, see `store.ts` for more. '
    const st = Array.from({ length: n }, (_, k) => ({ id: `s${k}`, t: k * 1100, turn: 0, on: false }))
    globalThis.__drive = setInterval(() => {
      for (const s of st) {
        s.t += 40
        const p = s.t % 11000, at = Math.floor(p / 40), key = `${s.id}-${s.turn}`
        if (p < 40 && s.on) { s.on = false; s.turn++; emit({ type: 'status', sessionId: s.id, status: 'idle' }); continue }
        if (!s.on && p >= 600) {
          s.on = true
          emit({ type: 'status', sessionId: s.id, status: 'running' })
          emit({ type: 'plan', sessionId: s.id, steps: ['Read', 'Change', 'Test'].map((text, i) => ({ text, status: i === 0 ? 'active' : 'pending' })) })
        }
        if (!s.on) continue
        if (at % 60 === 30) emit({ type: 'item', sessionId: s.id, item: { kind: 'tool', id: `c${key}-${at}`, name: 'Bash', title: 'npm test', status: 'done', exitCode: 0, command: 'npm test', output: `ok ${key} line\n`.repeat(300) } })
        else emit({ type: 'delta', sessionId: s.id, itemId: `a${key}-${Math.floor(at / 60)}`, kind: at % 120 < 30 ? 'reasoning' : 'assistant', delta: at % 50 === 49 ? '\n\n' : words.slice((at * 7) % 60, ((at * 7) % 60) + 9) })
      }
    }, 40)
  }, LIVE)
  await app.evaluate(() => globalThis.joltyTestEvent({ type: 'focus', open: 's0', sessionId: 's0' }))
  if (Number(E.CORES)) {
    const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => p.pid))
    execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Id ${pids.join(',')} | ForEach-Object { $_.ProcessorAffinity = ${2 ** Number(E.CORES) - 1} }`], { windowsHide: true })
    out.cores = Number(E.CORES)
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
  await pause(12000)
  if (E.CPUPROF) {
    fs.mkdirSync(E.CPUPROF, { recursive: true })
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.start')
    await app.evaluate(() => { const { Session } = process.getBuiltinModule('node:inspector'); const x = (globalThis.__insp = new Session()); x.connect(); x.post('Profiler.enable'); x.post('Profiler.start') })
  }
  await app.evaluate(() => { globalThis.__stalls.length = 0 })
  await win.evaluate(() => { window.__long.length = 0 })
  const kinds = ['.live-item', '.session-item', '.nav-item', '.live-item', '.new-chat', '.session-item']
  const rows = []
  const t00 = Date.now()
  // stops by itself: a run cut off from outside would leave its window open
  for (let i = 0; i < N && Date.now() - t00 < Number(E.MAX || 150) * 1000; i++) {
    const s0 = Date.now()
    // the hand comes over the sidebar while the eye looks for the row
    for (let k = 0; k < 4; k++) { void cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 40 + k * 12, y: 300 + k * 20 }); await pause(50) }
    const aim = await win.evaluate(({ sel, i }) => {
      // seen by the eye: inside the window and its scrolling box, whatever would take the click right now
      const list = [...document.querySelectorAll(sel)].filter((x) => {
        const r = x.getBoundingClientRect(), box = (x.closest('.session-list, .live-list, .nav') ?? document.body).getBoundingClientRect()
        return r.height && r.top >= Math.max(0, box.top) && r.bottom <= Math.min(innerHeight, box.bottom)
      })
      const x = list[(i * 7) % list.length]
      if (!x) return null
      const r = x.getBoundingClientRect()
      return { cover: document.documentElement.classList.contains('vt-page'), name: window.__name(x), top: r.top, tops: Object.fromEntries([...document.querySelectorAll('.live-list, .session-list, .meter, .session-group')].slice(0, 5).map((e) => { const b = e.getBoundingClientRect(); return [e.className, [Math.round(b.top), Math.round(b.height)]] })), x: r.x + 60, y: r.y + r.height / 2 }
    }, { sel: kinds[i % kinds.length], i })
    if (!aim) { (out.noAim ??= {})[kinds[i % kinds.length]] = (out.noAim[kinds[i % kinds.length]] || 0) + 1; await pause(100); continue }
    // the hand needs a moment between seeing the row and pressing
    const at = { x: aim.x, y: aim.y, button: 'left', clickCount: 1 }
    const from = await win.evaluate(() => window.__got.length)
    void cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await pause(80)
    const t0 = Date.now()
    const a = cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at })
    await pause(100)
    const b = cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at })
    await Promise.all([a, b])
    const got = await win.evaluate((k) => window.__got.slice(k), from)
    const click = got.find((x) => x.t === 'click')
    const down = got.find((x) => x.t === 'pointerdown')
    rows.push({ cover: aim.cover, kind: kinds[i % kinds.length], want: aim.name, got: click?.name, down: down?.name, downMs: down ? down.at - t0 : -1, upMs: click ? click.at - t0 - 100 : -1 })
    if (E.VERBOSE && click?.name !== aim.name) console.error('LOST', JSON.stringify({ aim, got: click?.name, now: await win.evaluate(() => Object.fromEntries([...document.querySelectorAll('.live-list, .session-list, .meter, .session-group')].slice(0, 5).map((e) => { const b = e.getBoundingClientRect(); return [e.className, [Math.round(b.top), Math.round(b.height)]] }))) }))
    if (E.VERBOSE) console.error(i, kinds[i % kinds.length], Date.now() - s0, JSON.stringify(await win.evaluate(() => ({ rows: document.querySelectorAll('.session-item').length, all: document.getElementsByTagName('*').length, msgs: document.querySelectorAll('.messages-inner > *').length, main: document.querySelector('.page') ? 'page' : document.querySelector('.chat-header')?.textContent.slice(0, 22), long: window.__long.length, q: window.__got.length, anim: document.getAnimations().length }))))
    await pause(GAP)
  }
  if (E.SHOT) await win.screenshot({ path: E.SHOT })
  out.secs = Math.round((Date.now() - t00) / 1000)
  if (E.CPUPROF) {
    fs.writeFileSync(path.join(E.CPUPROF, 'renderer.cpuprofile'), JSON.stringify((await cdp.send('Profiler.stop')).profile))
    fs.writeFileSync(path.join(E.CPUPROF, 'main.cpuprofile'), JSON.stringify(await app.evaluate(() => new Promise((res) => globalThis.__insp.post('Profiler.stop', (_e, x) => res(x.profile))))))
  }
  const q = (l, p) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))]
  const lost = rows.filter((r) => r.got !== r.want)
  const why = {}
  for (const r of lost) { const k = `${r.kind}: down on ${r.down === r.want ? 'it' : r.down?.replace(/\d+/, 'N')}, click on ${r.got === undefined ? 'nothing' : r.got.replace(/\d+/, 'N')}`; why[k] = (why[k] || 0) + 1 }
  const stalls = await app.evaluate(() => globalThis.__stalls), long = await win.evaluate(() => window.__long)
  Object.assign(out, {
    clicks: rows.length, duringFade: rows.filter((r) => r.cover).length, lost: lost.length, why,
    downMs: { p50: q(rows.map((r) => r.downMs), 0.5), p95: q(rows.map((r) => r.downMs), 0.95), max: Math.max(...rows.map((r) => r.downMs)) },
    main: { stalls: stalls.length, sum: stalls.reduce((a, b) => a + b, 0), p95: q(stalls, 0.95), max: Math.max(0, ...stalls) },
    page: { long: long.length, sum: long.reduce((a, b) => a + b, 0), p95: q(long, 0.95), max: Math.max(0, ...long) }
  })
} finally {
  await app.close().catch(() => undefined)
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(JSON.stringify(out, null, 1))
if (E.BENCH_JSON) fs.appendFileSync(E.BENCH_JSON, JSON.stringify(out) + '\n')
