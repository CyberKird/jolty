// What Jolty consumes (CPU and private memory per process, GPU engine time) with a used install's amount of data, in three states:
// idle (a chat open, nothing runs), wait (turns running, nothing arrives: only animations) and turn (one open chat and three others
// streaming thoughts, drafts, tool calls and text). The events go through the real path (joltyTestEvent in main), no engine starts.
// Needs a build and a data template (sessions.json, transcripts/, settings.json, profiles.json): synthetic by default, or BENCH_TPL.
// Env: BENCH_OUT_DIR (built app, default out), BENCH_LABEL, BENCH_STATES=idle,wait,turn, BENCH_SECS=12, BENCH_CSS (injected style),
// BENCH_SETTINGS (json), BENCH_RANK (which transcript by size is opened), BENCH_SIZE=3840x2160 (px, default: maximized),
// BENCH_SHOT=file.png, BENCH_PROFILE=file.json (renderer CPU profile of the last state), BENCH_SOAK=40 and BENCH_SOAK_MIN=5 (memory over use), BENCH_MAIN_PROFILE=file, BENCH_TRACE=file (4 s
// timeline trace of the last state), BENCH_JSON=file (append one line)
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const E = process.env
const outDir = path.resolve(E.BENCH_OUT_DIR || 'out')
const secs = Number(E.BENCH_SECS || 12)
const states = (E.BENCH_STATES || 'idle,wait,turn').split(',')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const r1 = (n) => Math.round(n * 10) / 10
const base = E.BENCH_TPL ? path.dirname(E.BENCH_TPL) : os.tmpdir()
const data = fs.mkdtempSync(path.join(base, 'jolty-cons-'))

function synthetic(dir) {
  const n = Number(E.BENCH_SESSIONS || 2700)
  const now = Date.now()
  fs.writeFileSync(path.join(dir, 'profiles.json'), JSON.stringify([{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:18799', models: ['mock-model'], vision: false, color: '#e0a23b' }]))
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ language: 'en', theme: 'volt', mascot: false, lowPower: 'off', reduceMotion: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true, lastProfileId: 'mock' }))
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: `C:\\work\\project-${i % 40}`, title: `Conversation number ${i} about something`, permissionMode: 'ask', createdAt: now - i * 6e5, updatedAt: now - i * 6e5, lastSnippet: 'The last answer began with these words and went on', ...(i % 5 === 4 ? { parentId: `s${i - 4}` } : {}) }))))
  const prose = 'A paragraph with `inline code`, **bold** words and a [link](https://example.com). '.repeat(8)
  for (let k = 0; k < 8; k++) {
    const items = []
    for (let i = 0; i < 300 * (k + 1); i++) {
      if (i % 12 === 0) items.push({ kind: 'user', id: `u${i}`, text: `Question ${i}` })
      items.push({ kind: 'tool', id: `t${i}`, name: 'Bash', title: `ls ${i}`, status: 'done', exitCode: 0, command: `ls ${i}`, output: `file ${i}\n`.repeat(200) })
      if (i % 3 === 0) items.push({ kind: 'assistant', id: `a${i}`, text: `## Answer ${i}\n\n${prose}` })
    }
    fs.writeFileSync(path.join(dir, 'transcripts', `s${k}.json`), JSON.stringify(items))
  }
}
fs.mkdirSync(path.join(data, 'transcripts'))
if (E.BENCH_TPL) {
  for (const f of fs.readdirSync(E.BENCH_TPL)) if (f.endsWith('.json')) fs.copyFileSync(path.join(E.BENCH_TPL, f), path.join(data, f))
  // hard links: a save writes a new file and renames it over, so the template never changes
  for (const f of fs.readdirSync(path.join(E.BENCH_TPL, 'transcripts'))) fs.linkSync(path.join(E.BENCH_TPL, 'transcripts', f), path.join(data, 'transcripts', f))
} else synthetic(data)
const settings = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...settings, ...(E.BENCH_SETTINGS ? JSON.parse(E.BENCH_SETTINGS) : {}) }))
const known = new Set(JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).map((s) => s.id))
const bySize = fs.readdirSync(path.join(data, 'transcripts')).map((f) => [fs.statSync(path.join(data, 'transcripts', f)).size, f.slice(0, -5)]).filter(([, id]) => known.has(id)).sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1))
const rank = Math.min(Number(E.BENCH_RANK || 0), bySize.length - 4)
const ids = bySize.slice(rank, rank + 4).map(([, id]) => id)

/** GPU engine time of the given processes, % per engine kind, averaged over `s` seconds (Windows counters). */
function gpu(pids, s) {
  const like = pids.map((p) => `$_.InstanceName -like 'pid_${p}_*'`).join(' -or ')
  const ps = `$c=Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -SampleInterval ${s} -MaxSamples 1 -ErrorAction SilentlyContinue; $c.CounterSamples | Where-Object { ${like} } | ForEach-Object { $_.InstanceName + '=' + $_.CookedValue }`
  return new Promise((res) => execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, (_e, out) => {
    const sum = {}
    for (const l of String(out).split(/\r?\n/)) {
      const m = l.match(/engtype_([^=]*)=(.+)/)
      if (m) sum[m[1]] = (sum[m[1]] || 0) + Number(m[2].replace(',', '.'))
    }
    res(Object.fromEntries(Object.entries(sum).filter(([, v]) => v > 0.05).map(([k, v]) => [k, r1(v)])))
  }))
}

const out = { label: E.BENCH_LABEL || 'run', at: new Date().toISOString(), openMB: r1(bySize[rank][0] / 1e6), states: {} }
let app
try {
  const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
  delete env.ELECTRON_RUN_AS_NODE
  // a covered window draws nothing: the measured one must count as visible whatever lies over it
  app = await electron.launch({ args: ['--disable-features=CalculateNativeWinOcclusion', path.join(outDir, 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 90000 })
  console.error('pid', app.process().pid)
  const win = await app.firstWindow()
  win.setDefaultTimeout(60000)
  await win.waitForSelector('.session-item')
  out.display = await app.evaluate(({ BrowserWindow, screen }, size) => {
    const w = BrowserWindow.getAllWindows()[0]
    const d = screen.getPrimaryDisplay()
    if (size) w.setBounds({ x: d.bounds.x, y: d.bounds.y, width: Math.round(size[0] / d.scaleFactor), height: Math.round(size[1] / d.scaleFactor) })
    else w.maximize()
    return { displays: screen.getAllDisplays().map((x) => `${x.size.width}x${x.size.height}@${x.displayFrequency} x${x.scaleFactor}`), window: w.getBounds() }
  }, E.BENCH_SIZE ? E.BENCH_SIZE.split('x').map(Number) : null)
  if (E.BENCH_CSS) await win.addStyleTag({ content: E.BENCH_CSS })
  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Performance.enable')
  await pause(5000)
  await win.evaluate((id) => { window.__open = id }, ids[0])
  // open it like the tray does (the row may sit past the list's cap)
  await app.evaluate(({ BrowserWindow }, id) => globalThis.joltyTestEvent({ type: 'focus', open: id, sessionId: id }), ids[0])
  await win.waitForSelector('.messages-inner')
  await pause(3000)
  out.visible = await win.evaluate(() => document.visibilityState)
  out.hz = await win.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = (t) => { n++; if (t - t0 > 1500) res(Math.round((n * 1000) / (performance.now() - t0))); else requestAnimationFrame(f) }; requestAnimationFrame(f) }))
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const procs = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type === 'Utility' ? `U:${(p.name || p.serviceName || '').slice(0, 14)}` : p.type, cpu: p.cpu.cumulativeCPUUsage ?? 0, priv: (p.memory.privateBytes ?? 0) / 1024 })))

  const drive = (on) => app.evaluate((_e, { ids: list, on: go }) => {
    const g = globalThis
    clearInterval(g.__drive)
    const emit = g.joltyTestEvent
    if (go === 'stop') { for (const id of list) emit({ type: 'status', sessionId: id, status: 'idle' }); return }
    for (const id of list) emit({ type: 'status', sessionId: id, status: 'running' })
    const steps = ['Read the code', 'Change it', 'Test it', 'Measure', 'Report'].map((text, i) => ({ text, status: i === 0 ? 'done' : i === 1 ? 'active' : 'pending' }))
    for (const id of list) emit({ type: 'plan', sessionId: id, steps })
    g.__round = g.__round || 0
    if (go === 'wait') { for (const id of list) emit({ type: 'item', sessionId: id, item: { kind: 'tool', id: `w${g.__round++}`, name: 'Bash', title: 'npm test', status: 'running', command: 'npm test' } }); return }
    // one tick every 40 ms; each chat goes round a 14 s turn: thinking, writing a file, running a command, answering
    const st = list.map((id, k) => ({ id, t: k * 3500, key: '', draft: '' }))
    const words = 'the quick change keeps the look and **saves** work, see `store.ts` for more. '
    g.__drive = setInterval(() => {
      for (const s of st) {
        const was = Math.floor(s.t / 14000)
        s.t += 40
        const round = Math.floor(s.t / 14000)
        const p = s.t % 14000
        if (round !== was || !s.key) { s.key = `${s.id.slice(0, 6)}-${g.__round++}`; s.draft = '' }
        const at = Math.floor(p / 40)
        const piece = words.slice((at * 7) % 60, ((at * 7) % 60) + 9)
        if (p < 3500) emit({ type: 'delta', sessionId: s.id, itemId: `r${s.key}`, kind: 'reasoning', delta: at % 40 === 39 ? '\n\n' : piece })
        else if (p < 6500) {
          if (at % 3 === 0) {
            s.draft += `export function item${at}(a: number, b: string): string { return b.repeat(a) }\n`
            emit({ type: 'draft', sessionId: s.id, toolId: `d${s.key}`, name: 'Write', path: 'C:\\work\\file.ts', content: s.draft, done: false })
          }
        } else if (p < 6540) {
          emit({ type: 'draft', sessionId: s.id, toolId: `d${s.key}`, name: 'Write', path: 'C:\\work\\file.ts', content: s.draft, done: true })
          emit({ type: 'item', sessionId: s.id, item: { kind: 'tool', id: `d${s.key}`, name: 'Write', title: 'file.ts', status: 'done', input: { file_path: 'C:\\work\\file.ts' }, diffs: [{ path: 'C:\\work\\file.ts', kind: 'add', diff: s.draft.split('\n').map((l) => '+' + l).join('\n') }] } })
          emit({ type: 'item', sessionId: s.id, item: { kind: 'tool', id: `c${s.key}`, name: 'Bash', title: 'npm test', status: 'running', command: 'npm test' } })
        } else if (p >= 9000 && p < 9040) {
          emit({ type: 'item', sessionId: s.id, item: { kind: 'tool', id: `c${s.key}`, name: 'Bash', title: 'npm test', status: 'done', exitCode: 0, command: 'npm test', output: `ok ${s.key} some output line\n`.repeat(300) } })
          emit({ type: 'turnOut', sessionId: s.id, out: 1000 * g.__round })
          emit({ type: 'context', sessionId: s.id, used: 90000 + g.__round * 100, window: 200000 })
        } else if (p >= 9040) emit({ type: 'delta', sessionId: s.id, itemId: `a${s.key}`, kind: 'assistant', delta: at % 50 === 49 ? '\n\n' : piece })
      }
    }, 40)
  }, { ids, on })

  for (const st of states) {
    await drive(st === 'idle' ? 'stop' : st)
    await pause(st === 'idle' ? 6000 : 4000)
    if (E.BENCH_PROFILE && st === states[states.length - 1]) {
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
      await cdp.send('Profiler.start')
      await pause(secs * 1000)
      fs.writeFileSync(E.BENCH_PROFILE, JSON.stringify((await cdp.send('Profiler.stop')).profile))
    }
    if (E.BENCH_TRACE && st === states[states.length - 1]) {
      const got = []
      cdp.on('Tracing.dataCollected', (d) => got.push(...d.value))
      await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'blink', 'cc', 'toplevel'] } })
      await pause(4000)
      const end = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
      await cdp.send('Tracing.end')
      await end
      fs.writeFileSync(E.BENCH_TRACE, JSON.stringify(got))
    }
    if (E.BENCH_MAIN_PROFILE && st === states[states.length - 1]) {
      await app.evaluate(() => {
        const { Session } = process.getBuiltinModule('node:inspector')
        const x = (globalThis.__insp = new Session())
        x.connect()
        x.post('Profiler.enable')
        x.post('Profiler.start')
      })
      await pause(secs * 1000)
      const prof = await app.evaluate(() => new Promise((res) => globalThis.__insp.post('Profiler.stop', (_e, r) => res(r.profile))))
      fs.writeFileSync(E.BENCH_MAIN_PROFILE, JSON.stringify(prof))
    }
    const a = await procs()
    const m0 = await metrics()
    const t0 = Date.now()
    const [g] = await Promise.all([gpu(a.map((p) => p.pid), secs), pause(secs * 1000)])
    const b = await procs()
    const m1 = await metrics()
    const dt = (Date.now() - t0) / 1000
    const cpu = {}
    const priv = {}
    for (const p of b) {
      const q = a.find((x) => x.pid === p.pid)
      cpu[p.type] = r1((cpu[p.type] || 0) + ((p.cpu - (q?.cpu ?? 0)) / dt) * 100)
      priv[p.type] = Math.round((priv[p.type] || 0) + p.priv)
    }
    const d = (k) => m1[k] - m0[k]
    const anims = await win.evaluate(() => { const n = {}; for (const a of document.getAnimations()) if (a.playState === 'running') { const t = a.effect?.target; const k = `${a.animationName || a.transitionProperty || 'waapi'} ${typeof t?.className === 'string' ? '.' + t.className.trim().split(/\s+/).join('.') : t?.tagName}${a.effect?.pseudoElement || ''}`; n[k] = (n[k] || 0) + 1 } return n })
    out.states[st] = { anims, cpu, cpuAll: r1(Object.values(cpu).reduce((x, y) => x + y, 0)), gpu: g, privMB: priv, privAll: Object.values(priv).reduce((x, y) => x + y, 0), main: { taskPct: r1((d('TaskDuration') / dt) * 100), scriptPct: r1((d('ScriptDuration') / dt) * 100), stylePct: r1((d('RecalcStyleDuration') / dt) * 100), layoutPct: r1((d('LayoutDuration') / dt) * 100), stylesPerS: r1(d('RecalcStyleCount') / dt), layoutsPerS: r1(d('LayoutCount') / dt), heapMB: Math.round(m1.JSHeapUsedSize / 1048576), nodes: m1.Nodes } }
  }
  if (E.BENCH_SOAK) {
    // memory over a long use: opens BENCH_SOAK chats one after the other, then goes back to the first; then BENCH_SOAK_MIN minutes of turns
    out.soak = []
    const sample = async (what) => {
      await cdp.send('HeapProfiler.collectGarbage')
      await pause(1500)
      const p = await procs()
      const m = await metrics()
      const mainHeap = await app.evaluate(() => Math.round(process.memoryUsage().heapUsed / 1048576))
      out.soak.push({ what, tab: Math.round(p.filter((x) => x.type === 'Tab').reduce((x, y) => x + y.priv, 0)), main: Math.round(p.find((x) => x.type === 'Browser').priv), gpu: Math.round(p.find((x) => x.type === 'GPU').priv), heap: Math.round(m.JSHeapUsedSize / 1048576), mainHeap, nodes: m.Nodes, listeners: m.JSEventListeners })
      console.error(JSON.stringify(out.soak[out.soak.length - 1]))
    }
    const open = async (id) => {
      await app.evaluate((_e, x) => globalThis.joltyTestEvent({ type: 'focus', open: x, sessionId: x }), id)
      await pause(900)
    }
    await drive('stop')
    await pause(3000)
    await sample('start')
    const list = bySize.slice(0, Number(E.BENCH_SOAK)).map(([, id]) => id)
    for (const [i, id] of list.entries()) {
      await open(id)
      if ((i + 1) % 10 === 0) await sample(`opened ${i + 1}`)
    }
    await open(ids[0])
    await pause(3000)
    await sample('back')
    const min = Number(E.BENCH_SOAK_MIN || 0)
    if (min) {
      await drive('turn')
      for (let k = 1; k <= 5; k++) {
        await pause((min * 60000) / 5)
        await sample(`turns ${r1((min * k) / 5)} min`)
      }
      await drive('stop')
      await pause(4000)
      await sample('end')
    }
  }
  if (E.BENCH_SHOT) await win.screenshot({ path: E.BENCH_SHOT })
  out.dom = await win.evaluate(() => ({ all: document.getElementsByTagName('*').length, rows: document.querySelectorAll('.session-item').length, msgs: document.querySelectorAll('.messages-inner *').length }))
} finally {
  await app?.close().catch(() => undefined)
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(JSON.stringify(out, null, 1))
if (E.BENCH_JSON) fs.appendFileSync(E.BENCH_JSON, JSON.stringify(out) + '\n')
