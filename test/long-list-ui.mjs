// A sidebar with hundreds of conversations keeps only the rows near the visible part in the page: wherever it is scrolled the visible
// part is full of rows, the whole list keeps its height, and far fewer rows are in the page than in the list. BENCH_OUT_DIR: another build.
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const out = path.resolve(process.env.BENCH_OUT_DIR || 'out')
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-long-'))
const now = Date.now()
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:1', models: ['m'], color: '#e0a23b' }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', mascot: false, lowPower: 'off', shareMcp: false, usagePing: false, backgroundNoticeShown: true }))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(Array.from({ length: 900 }, (_, i) => ({ id: `s${i}`, profileId: 'mock', engine: 'claude', cwd: `C:\w\p${i % 25}`, title: `Chat ${i}`, permissionMode: 'ask', createdAt: now - i * 6e4, updatedAt: now - i * 6e4, ...(i % 2 ? { lastSnippet: 'The last answer said this' } : {}) }))))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.join(out, 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env })
let failed = 0
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++ }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.session-item')
  await pause(1500)
  const look = (y) => win.evaluate(async (to) => {
    const l = document.querySelector('.session-list')
    l.scrollTop = to < 0 ? l.scrollHeight : to
    await new Promise((r) => setTimeout(r, 250))
    const b = l.getBoundingClientRect()
    let empty = 0
    // a gap between two groups is 14 px plus a title: anything taller without a row or a title is a hole
    let hole = 0
    for (let p = b.top + 4; p < Math.min(b.bottom, innerHeight) - 4; p += 4) {
      const hit = document.elementFromPoint(b.left + 40, p)?.closest('.session-item, .session-group-title, .session-more')
      hole = hit ? 0 : hole + 4
      empty = Math.max(empty, hole)
    }
    return { empty, height: l.scrollHeight, rows: document.querySelectorAll('.session-item').length, top: Math.round(l.scrollTop) }
  }, y)
  const first = await look(0)
  let worst = 0
  for (let y = 0; y < first.height; y += 2300) worst = Math.max(worst, (await look(y)).empty)
  const end = await look(-1)
  const back = await look(0)
  check(worst <= 32 && end.empty <= 32, `no holes while scrolling (largest ${worst} px)`)
  check(Math.abs(end.height - first.height) < 400 && Math.abs(back.height - first.height) < 400, `the list keeps its height ${first.height} ${end.height} ${back.height}`)
  check(back.rows < 200, `rows in the page: ${back.rows} of 900`)
  await win.fill('.search input', 'Chat 87')
  await pause(300)
  check((await win.locator('.session-item').count()) === 11, 'the search finds rows that were not drawn')
} finally {
  await app.close().catch(() => undefined)
  await pause(300)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exit(failed ? 1 : 0)
