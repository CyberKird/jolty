// What the app costs outside a turn, with a used install's amount of data: start (new and warm code cache), what the main process
// does synchronously, opening chats, pages, sidebar search, and memory over repeated use. Synthetic data only, no engine starts.
// Needs a build. Env: BENCH_OUT_DIR (built app, default out), BENCH_LABEL, BENCH_SESSIONS=2700, BENCH_SETTINGS (json),
// BENCH_PARTS=start,use,library,leak,idle, BENCH_LIBRARY=300 (MB of conversations for the library part), BENCH_ROUNDS=5 (leak), BENCH_SECS=12 (idle), BENCH_CPUPROF=dir (main and renderer profiles of the start), BENCH_JSON=file (append)
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const E = process.env
const outDir = path.resolve(E.BENCH_OUT_DIR || 'out')
const parts = (E.BENCH_PARTS || 'start,use').split(',')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const r1 = (n) => Math.round(n * 10) / 10
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-appb-'))
const n = Number(E.BENCH_SESSIONS || 2700)
const now = Date.now()
const w = (f, v) => fs.writeFileSync(path.join(data, f), typeof v === 'string' ? v : JSON.stringify(v))
fs.mkdirSync(path.join(data, 'transcripts'))
w('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:18799', models: ['mock-model'], vision: false, color: '#e0a23b' }])
w('settings.json', { language: 'en', theme: 'volt', mascot: false, lowPower: 'off', reduceMotion: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true, lastProfileId: 'mock', ...(E.BENCH_SETTINGS ? JSON.parse(E.BENCH_SETTINGS) : {}) })
w('sessions.json', JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: `C:\\work\\project-${i % 40}`, title: `Conversation number ${i} about something`, permissionMode: 'ask', createdAt: now - i * 6e5, updatedAt: now - i * 6e5, engineSessionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, lastSnippet: 'The last answer began with these words and went on', ...(i % 5 === 4 ? { parentId: `s${i - 4}` } : {}) })), null, 2))
w('usage.jsonl', Array.from({ length: 6000 }, (_, i) => JSON.stringify({ ts: now - (6000 - i) * 9e5, profileId: 'mock', engine: 'claude', model: 'mock-model', inputTokens: 100, outputTokens: 900, cacheReadTokens: 90000, cacheWriteTokens: 1200, costUsd: 0.12, netInput: true, sessionId: `s${i % n}` })).join('\n') + '\n')
const prose = 'A paragraph with `inline code`, **bold** words and a [link](https://example.com). '.repeat(8)
const more = Number(E.BENCH_LIBRARY || 0)
const code = '```ts\n' + Array.from({ length: 30 }, (_, i) => `export function item${i}(a: number, b: string): string { return b.repeat(a) + '${i}' }`).join('\n') + '\n```'
for (let k = 0; k < 60; k++) {
  const items = []
  for (let i = 0; i < (k < 6 ? 1500 : 150); i++) {
    if (i % 12 === 0) items.push({ kind: 'user', id: `u${i}`, text: `Question ${i}` })
    items.push({ kind: 'tool', id: `t${i}`, name: 'Bash', title: `ls ${i}`, status: 'done', exitCode: 0, command: `ls ${i}`, output: `file ${i}\n`.repeat(200) })
    if (i % 3 === 0) items.push({ kind: 'assistant', id: `a${i}`, text: `## Answer ${i}\n\n${prose}\n\n${i % 9 === 0 ? code : ''}` })
  }
  w(`transcripts/s${k}.json`, items)
}
if (more) {
  // about 1 MB each: tool output, some text with links, one 300 KB picture (random bytes, so nothing about it repeats)
  const pic = 'data:image/jpeg;base64,' + Buffer.from(Array.from({ length: 230000 }, () => Math.random() * 256)).toString('base64')
  for (let k = 100; k < 100 + more; k++) {
    const items = [{ kind: 'user', id: 'p', text: `Look at https://example.com/${k}`, images: [{ name: `shot-${k}.jpg`, dataUrl: pic }] }]
    for (let i = 0; i < 130; i++) items.push({ kind: 'tool', id: `t${i}`, name: 'Bash', title: `ls ${i}`, status: 'done', exitCode: 0, command: `ls ${i}`, output: `line ${i} "of" output\n`.repeat(230) }, ...(i % 6 ? [] : [{ kind: 'assistant', id: `a${i}`, text: `Answer ${i}: ${prose}` }]))
    w(`transcripts/s${k}.json`, items)
  }
}
// starts the app with a clock around the synchronous file calls and the event loop of the main process
const wrap = path.join(data, 'wrap.cjs')
fs.writeFileSync(wrap, `
const t0 = performance.now()
const fs = require('fs')
const { monitorEventLoopDelay } = require('node:perf_hooks')
const g = globalThis
g.__sync = {}
for (const k of Object.keys(fs)) if (/Sync$/.test(k) && typeof fs[k] === 'function' && k !== 'realpathSync') {
  const f = fs[k]
  fs[k] = function (...a) { const s = performance.now(); try { return f.apply(this, a) } finally { const d = performance.now() - s; const name = typeof a[0] === 'string' ? a[0].replace(/\\\\/g, '/').split('/').slice(-2).join('/') : '-'; const e = (g.__sync[k + ' ' + name] ??= { n: 0, ms: 0 }); e.n++; e.ms += d } }
}
if (process.env.BENCH_CPUPROF) { const { Session } = require('node:inspector'); const s = (g.__insp = new Session()); s.connect(); s.post('Profiler.enable'); s.post('Profiler.setSamplingInterval', { interval: 250 }); s.post('Profiler.start') }
g.__eld = monitorEventLoopDelay({ resolution: 5 }); g.__eld.enable()
const { app, ipcMain } = require('electron')
g.__marks = {}
app.whenReady().then(() => { g.__marks.ready = performance.now() - t0 })
app.on('browser-window-created', () => { g.__marks.window ??= performance.now() - t0 })
const h = ipcMain.handle.bind(ipcMain)
g.__ipc = {}
ipcMain.handle = (ch, fn) => h(ch, async (...a) => { const s = performance.now(); let r; try { r = fn(...a) } finally { const e = (g.__ipc[ch] ??= { n: 0, syncMs: 0 }); e.n++; e.syncMs += performance.now() - s } return r })
require(${JSON.stringify(path.join(outDir, 'main/index.js'))})
g.__marks.required = performance.now() - t0
`)

const out = { label: E.BENCH_LABEL || 'run', at: new Date().toISOString() }
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
let app, win, cdp
async function start() {
  const t0 = Date.now()
  app = await electron.launch({ args: ['--disable-features=CalculateNativeWinOcclusion', wrap, '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 90000 })
  win = await app.firstWindow()
  const r = { window: Date.now() - t0 }
  win.setDefaultTimeout(60000)
  cdp = await win.context().newCDPSession(win)
  await cdp.send('Performance.enable')
  if (E.BENCH_CPUPROF) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start') }
  await win.waitForSelector('.session-item')
  r.rows = Date.now() - t0
  // the page's own clock: from navigation to the first row, without what the test adds
  r.pageFcp = await win.evaluate(() => Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0))
  await pause(3500)
  if (E.BENCH_CPUPROF) {
    fs.mkdirSync(E.BENCH_CPUPROF, { recursive: true })
    fs.writeFileSync(path.join(E.BENCH_CPUPROF, 'renderer.cpuprofile'), JSON.stringify((await cdp.send('Profiler.stop')).profile))
    fs.writeFileSync(path.join(E.BENCH_CPUPROF, 'main.cpuprofile'), JSON.stringify(await app.evaluate(() => new Promise((res) => globalThis.__insp.post('Profiler.stop', (_e, x) => res(x.profile))))))
  }
  const m = await app.evaluate(({ app: a }) => ({ marks: globalThis.__marks, max: globalThis.__eld.max / 1e6, cpu: a.getAppMetrics().map((p) => [p.type, p.cpu.cumulativeCPUUsage]) }))
  r.marks = Object.fromEntries(Object.entries(m.marks).map(([k, v]) => [k, Math.round(v)]))
  r.mainMaxStallMs = Math.round(m.max)
  r.cpuMs = Object.fromEntries(['Browser', 'Tab', 'GPU'].map((t) => [t, Math.round(m.cpu.filter((x) => x[0] === t).reduce((s, x) => s + x[1], 0) * 1000)]))
  return r
}
const sync = (reset) => app.evaluate((_e, z) => { const s = globalThis.__sync, i = globalThis.__ipc; const o = { sync: Object.entries(s).map(([k, v]) => [k, v.n, Math.round(v.ms * 10) / 10]).sort((a, b) => b[2] - a[2]).slice(0, 14), syncMs: Math.round(Object.values(s).reduce((a, b) => a + b.ms, 0)), ipc: Object.entries(i).map(([k, v]) => [k, v.n, Math.round(v.syncMs * 10) / 10]).sort((a, b) => b[2] - a[2]).slice(0, 14) }; if (z) { globalThis.__sync = {}; for (const k in s) delete s[k]; globalThis.__sync = s; for (const k in i) delete i[k]; globalThis.__eld.reset() } return o }, reset)
const stall = () => app.evaluate(() => { const m = globalThis.__eld.max / 1e6; globalThis.__eld.reset(); return Math.round(m) })
const tasks = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
const cpuNow = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type === 'Utility' ? 'U:' + (p.name || p.serviceName || '').slice(0, 14) : p.type, cpu: p.cpu.cumulativeCPUUsage ?? 0, priv: (p.memory.privateBytes ?? 0) / 1024 })))
const open = (id) => app.evaluate((_e, x) => globalThis.joltyTestEvent({ type: 'focus', open: x, sessionId: x }), id)
/** main-thread time, wall time and the longest gap between frames of one action */
async function act(fn, done, settle = 700) {
  await win.evaluate(() => { const s = (window.__f = { last: performance.now(), max: 0, on: true }); const f = (t) => { s.max = Math.max(s.max, t - s.last); s.last = t; if (s.on) requestAnimationFrame(f) }; requestAnimationFrame(f) })
  const a = await tasks()
  const t0 = Date.now()
  await fn()
  await done?.()
  const wall = Date.now() - t0
  await pause(settle)
  const b = await tasks()
  const gap = await win.evaluate(() => { window.__f.on = false; return Math.round(window.__f.max) })
  const ms = (k) => Math.round((b[k] - a[k]) * 1000)
  return { wall, task: ms('TaskDuration'), script: ms('ScriptDuration'), style: ms('RecalcStyleDuration'), layout: ms('LayoutDuration'), gap }
}
/** BENCH_CPUPROF: profiles of both processes, started without a name and written with one */
async function profile(name) {
  if (!E.BENCH_CPUPROF) return
  if (!name) {
    await cdp.send('Profiler.start')
    return void (await app.evaluate(() => globalThis.__insp.post('Profiler.start')))
  }
  fs.writeFileSync(path.join(E.BENCH_CPUPROF, `renderer-${name}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile))
  fs.writeFileSync(path.join(E.BENCH_CPUPROF, `main-${name}.cpuprofile`), JSON.stringify(await app.evaluate(() => new Promise((res) => globalThis.__insp.post('Profiler.stop', (_e, x) => res(x.profile))))))
}
const med = (l) => [...l].sort((a, b) => a - b)[l.length >> 1]
const medOf = (l) => Object.fromEntries(Object.keys(l[0]).map((k) => [k, med(l.map((x) => x[k]))]))
/** GPU engine time of the app's processes, % per engine kind, over `s` seconds */
const gpu = (pids, s) => new Promise((res) => execFile('powershell', ['-NoProfile', '-Command', `$c=Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval ${s} -MaxSamples 1 -ErrorAction SilentlyContinue; $c.CounterSamples | Where-Object { ${pids.map((p) => `$_.InstanceName -like 'pid_${p}_*'`).join(' -or ')} } | ForEach-Object { $_.InstanceName + '=' + $_.CookedValue }`], { windowsHide: true }, (_e, o) => {
  let sum = 0
  for (const l of String(o).split(/\r?\n/)) { const m = l.match(/engtype_3D=(.+)/); if (m) sum += Number(m[1].replace(',', '.')) }
  res(r1(sum))
}))

try {
  out.startNew = await start()
  if (parts.includes('start')) {
    out.startSync = await sync(true)
    await app.close()
    out.startWarm = await start()
    await app.close()
    out.startWarm2 = await start()
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 920))
  if (parts.includes('use')) {
    await sync(true)
    await profile()
    const big = [], small = [], back = []
    const shown = (id) => () => win.waitForFunction((x) => document.querySelector('.messages-inner') && document.querySelector('.messages')?.textContent && (window.__sid = x), id)
    for (let k = 0; k < 5; k++) big.push(await act(() => open(`s${k}`), shown(`s${k}`), 1200))
    for (let k = 10; k < 18; k++) small.push(await act(() => open(`s${k}`), shown(`s${k}`)))
    for (let k = 0; k < 6; k++) back.push(await act(() => open(k % 2 ? 's16' : 's17'), shown('x')))
    await profile('chats')
    out.openBig = medOf(big)
    out.openSmall = medOf(small)
    out.openRecent = medOf(back)
    out.openMain = { stallMs: await stall(), ...(await sync(true)) }
    // typing in the sidebar's search
    const q = win.locator('.search input').first()
    await q.click()
    const keys = []
    for (const c of 'number 12') keys.push(await act(() => win.keyboard.press(c === ' ' ? 'Space' : c), undefined, 350))
    out.searchKey = medOf(keys)
    out.searchMax = Math.max(...keys.map((x) => x.gap))
    for (let i = 0; i < 9; i++) await win.keyboard.press('Backspace')
    await pause(800)
    // every page, first and second visit
    out.pages = {}
    for (const pass of ['first', 'again']) {
      await profile()
      for (const page of ['settings', 'usage', 'skills', 'library', 'schedules', 'accounts', 'system', 'local', 'import']) {
      const r = await act(() => app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: p }), page), undefined, 1500)
      ;(out.pages[page] ??= {})[pass] = `${r.task}/${r.gap}`
      }
      await profile('pages-' + pass)
    }
    out.pagesMain = { stallMs: await stall(), ...(await sync(true)) }
    await open('s12')
    await pause(500)
    // the usual housekeeping of a turn: status, title, limits
    const c0 = await cpuNow()
    await app.evaluate(async () => { const ev = globalThis.joltyTestEvent; for (let i = 0; i < 20; i++) { ev({ type: 'status', sessionId: 's12', status: 'running' }); ev({ type: 'delta', sessionId: 's12', itemId: 'z' + i, kind: 'assistant', delta: 'Answer ' + i + ' of the turn' }); ev({ type: 'status', sessionId: 's12', status: 'idle' }); await new Promise((r) => setTimeout(r, 100)) } })
    const c1 = await cpuNow()
    out.turnEnd = { stallMs: await stall(), mainCpuMsPerTurn: r1(((c1.find((p) => p.type === 'Browser').cpu - c0.find((p) => p.type === 'Browser').cpu) * 1000) / 20), ...(await sync(true)) }
  }
  if (parts.includes('library')) {
    // how long the page takes, and how long the main process answers nobody meanwhile (every click in Jolty waits for it)
    // the skills are read 4 s after the start and hashed the first time: not part of this
    await pause(15000)
    await stall()
    await win.evaluate(() => {
      window.__ping = { max: 0, on: true }
      const p = async () => { while (window.__ping.on) { const t = performance.now(); await window.jolty.app.version(); window.__ping.max = Math.max(window.__ping.max, performance.now() - t); await new Promise((r) => setTimeout(r, 20)) } }
      void p()
    })
    const t0 = Date.now()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: 'library' }))
    await win.waitForSelector('.lib-thumb', { timeout: 180000 })
    out.library = { firstRowsMs: Date.now() - t0 }
    await win.waitForFunction((n) => Number(document.querySelector('.lib-chip .count')?.textContent) >= n, Math.min(600, more), { timeout: 180000 })
    out.library.allMs = Date.now() - t0
    await win.waitForSelector('.lib-thumb.ready')
    out.library.firstPictureMs = Date.now() - t0
    await pause(3000)
    out.library.slowestAnswerMs = Math.round(await win.evaluate(() => { window.__ping.on = false; return window.__ping.max }))
    out.library.mainStallMs = await stall()
    out.library.readyPictures = await win.evaluate(() => document.querySelectorAll('.lib-thumb.ready').length)
  }
  if (parts.includes('leak')) {
    out.leak = []
    const sample = async (what) => {
      await cdp.send('HeapProfiler.collectGarbage')
      await pause(1200)
      const m = await tasks()
      const p = await cpuNow()
      out.leak.push({ what, heapMB: r1(m.JSHeapUsedSize / 1048576), nodes: m.Nodes, listeners: m.JSEventListeners, tab: Math.round(p.filter((x) => x.type === 'Tab').reduce((s, x) => s + x.priv, 0)), main: Math.round(p.find((x) => x.type === 'Browser').priv), gpu: Math.round(p.find((x) => x.type === 'GPU').priv) })
    }
    const page = (p) => app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: x }), p)
    const round = async () => {
      for (const p of ['settings', 'usage', 'skills', 'library', 'accounts', 'schedules', 'system']) { await page(p); await pause(350) }
      for (const k of [10, 11, 12, 13, 14, 15, 16]) { await open(`s${k}`); await pause(350) }
    }
    await round()
    await round()
    await sample('after 2 rounds')
    for (let i = 0; i < Number(E.BENCH_ROUNDS || 5) * 2; i++) { await round(); if (i % 2) await sample(`after ${i + 3} rounds`) }
  }
  if (parts.includes('idle')) {
    const secs = Number(E.BENCH_SECS || 12)
    out.idle = {}
    const themes = (E.BENCH_THEMES || 'volt,glass,frost').split(',')
    await open('s10')
    await pause(1500)
    const measure = async (name) => {
      const a = await cpuNow()
      const t0 = Date.now()
      const [g] = await Promise.all([gpu(a.map((p) => p.pid), secs), pause(secs * 1000)])
      const b = await cpuNow()
      const dt = (Date.now() - t0) / 1000
      const by = (t) => r1((b.filter((p) => p.type === t).reduce((s, p) => s + p.cpu - (a.find((x) => x.pid === p.pid)?.cpu ?? 0), 0) / dt) * 100)
      out.idle[name] = { cpu: r1(by('Browser') + by('Tab') + by('GPU')), main: by('Browser'), tab: by('Tab'), gpuProc: by('GPU'), gpu3d: g, mb: Math.round(b.reduce((s, p) => s + p.priv, 0)) }
    }
    const set = async (patch) => { await win.evaluate((p) => window.jolty.app.saveSettings(p), patch); await pause(5000) }
    for (const mascot of E.BENCH_MASCOTS === '0' ? [false] : [false, true]) for (const theme of themes) {
      await set({ theme, mascot })
      if (mascot) await pause(8000)
      await measure(`${theme}${mascot ? '+mascot' : ''} visible`)
      if (theme !== themes[0]) continue
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
      await pause(2500)
      await measure(`${theme}${mascot ? '+mascot' : ''} minimized`)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
      await pause(2500)
      await measure(`${theme}${mascot ? '+mascot' : ''} tray`)
      await app.evaluate(({ BrowserWindow }) => { const x = BrowserWindow.getAllWindows()[0]; x.restore(); x.showInactive() })
      await pause(2500)
    }
  }
} finally {
  await app?.close().catch(() => undefined)
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(JSON.stringify(out, null, 1).replace(/\[\s+("[^"]*"),\s+([\d.]+),\s+([\d.]+)\s+\]/g, '[$1, $2, $3]'))
if (E.BENCH_JSON) fs.appendFileSync(E.BENCH_JSON, JSON.stringify(out) + '\n')
