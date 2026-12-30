// How much work the page does while a long answer streams, for a build of the app (BENCH_OUT_DIR, "out" unless set): plain text, and text
// that names image files. Compare two builds by running it for each: BENCH_OUT_DIR=out-base node test/path-images-bench.mjs
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const out = process.env.BENCH_OUT_DIR || 'out'
// BENCH_KINDS=text measures plain text alone: thumbnails left by an earlier answer weigh on the next one's layout
const kinds = (process.env.BENCH_KINDS || 'text,images').split(',')
const rounds = Number(process.env.BENCH_ROUNDS || 3)
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pathimg-bench-'))
const project = path.join(base, 'project')
fs.mkdirSync(path.join(base, 'transcripts'))
fs.mkdirSync(project)
for (let i = 0; i < 12; i++) fs.copyFileSync(`shots/mascot-0${(i % 6) + 1}-${['home', 'typing', 'permission', 'cheer', 'held', 'dropped'][i % 6]}.png`, path.join(project, `F${i}.png`))
fs.writeFileSync(path.join(base, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(base, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: project, title: 'Bench', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(base, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: project, mascot: false }))
fs.writeFileSync(path.join(base, 'transcripts', 's1.json'), JSON.stringify([{ kind: 'user', id: 'u1', text: 'go' }]))

const words = 'The quick change keeps the look and **saves** work, see `store.ts` and `src/main/index.ts` for more of it. '
/** about 40,000 characters, in pieces of ~66 as a model sends them */
const answer = (images) => {
  let s = ''
  for (let i = 0; i < 60; i++) s += `## Part ${i}\n\n${words.repeat(5)}\n\n${images && i % 5 === 0 ? `Saved to ${path.join(project, `F${i / 5}.png`)}\n\n` : ''}${i % 10 === 3 ? '```ts\nexport const a = 1\n```\n\n' : ''}- one\n- two\n\n`
  return s.match(/[\s\S]{1,66}/g)
}
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: base }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve(out, 'main/index.js'), '--user-data-dir=' + path.join(base, 'electron')], env, timeout: 60000 })
try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 3880, y: 40, width: 1280, height: 720 }))
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await pause(4000)
  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Performance.enable')
  const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  await win.evaluate(() => {
    window.__lt = []
    new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask' })
  })
  const got = {}
  for (let r = 0; r <= rounds; r++) {
    for (const kind of kinds) {
      const id = `${kind}${r}`
      const m0 = await read()
      await win.evaluate(() => (window.__lt.length = 0))
      await app.evaluate(
        (_, { id, parts }) =>
          new Promise((done) => {
            const emit = globalThis.joltyTestEvent
            emit({ type: 'status', sessionId: 's1', status: 'running' })
            emit({ type: 'item', sessionId: 's1', item: { kind: 'user', id: `u${id}`, text: 'go' } })
            let i = 0
            const t = setInterval(() => {
              if (i < parts.length) return emit({ type: 'delta', sessionId: 's1', itemId: id, kind: 'assistant', delta: parts[i++] })
              clearInterval(t)
              emit({ type: 'status', sessionId: 's1', status: 'idle' })
              done()
            }, 16)
          }),
        { id, parts: answer(kind === 'images') }
      )
      await pause(1500)
      const m1 = await read()
      const lt = await win.evaluate(() => window.__lt.slice())
      // the first round warms everything up
      if (r) (got[kind] ??= []).push({ task: m1.TaskDuration - m0.TaskDuration, script: m1.ScriptDuration - m0.ScriptDuration, layout: m1.LayoutDuration - m0.LayoutDuration + m1.RecalcStyleDuration - m0.RecalcStyleDuration, longest: Math.max(0, ...lt), long: lt.length })
      if (kind === 'images' && r === rounds) console.log('thumbnails shown', await win.locator('.pic[data-state=ready]').count())
    }
  }
  const mid = (l) => [...l].sort((x, y) => x - y)[Math.floor(l.length / 2)]
  for (const [kind, l] of Object.entries(got)) console.log(`${out} ${kind}: busy ${mid(l.map((x) => x.task)).toFixed(2)} s, script ${mid(l.map((x) => x.script)).toFixed(2)} s, layout+style ${mid(l.map((x) => x.layout)).toFixed(2)} s, long tasks ${mid(l.map((x) => x.long))}, longest ${Math.round(mid(l.map((x) => x.longest)))} ms`)
} finally {
  const proc = app.process()
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 })
}
