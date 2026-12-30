// The glass sphere of the context (Liquid.tsx) in pictures and in numbers, from the dev gallery (test/activity-gallery), off every screen.
//   node test/orb-shots.mjs shots   [LOOKS=crystal] [THEMES=...] [DSF=1.5] [SHOTS=out-test/orb]   real size and close up
//   node test/orb-shots.mjs film    [THEMES=volt]   frames of a level that jumps from 23 to 77 percent, 30 a second
//   node test/orb-shots.mjs perf                    what it costs at rest and while a conversation works
import './tmp-root.mjs'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const mode = process.argv[2] || 'shots'
const list = (v, d) => (process.env[v] || d).split(',')
const themes = list('THEMES', 'volt,volt-light,volt-oled,glass,frost,legacy')
const shots = path.resolve(process.env.SHOTS || path.join(root, 'out-test/orb'))
fs.mkdirSync(shots, { recursive: true })
if (!process.env.NOBUILD) execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'test/activity-gallery/vite.config.mjs', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' })
const dir = path.join(root, 'out-test/activity-gallery')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const page = `http://127.0.0.1:${server.address().port}/index.html?state=orbs`
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-orb-'))
const env = { ...process.env, DSF: process.env.DSF || '1.5' }
delete env.ELECTRON_RUN_AS_NODE
const run = (extra) =>
  new Promise((resolve, reject) => {
    const p = spawn(path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(root, 'test/activity-gallery/shot-main.cjs'), '--user-data-dir=' + userData], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    const kill = setTimeout(() => p.kill(), 300_000)
    p.on('exit', (c) => (clearTimeout(kill), c === 0 ? resolve(out) : reject(new Error(`electron exit ${c}\n${out}`))))
  })
try {
  if (mode === 'shots') {
    const jobs = list('LOOKS', 'crystal').flatMap((l) => themes.map((t) => ({ url: `${page}&theme=${t}&look=${l}`, w: 610, h: 194, out: path.join(shots, `${l}-${t}.png`), wait: 700, js: process.env.JS })))
    jobs[0].wait = 2500
    const said = await run({ JOBS: JSON.stringify(jobs) })
    if (process.env.JS) console.log(said)
  } else if (mode === 'film') {
    for (const t of themes) {
      const out = path.join(shots, `film-${t}`)
      fs.mkdirSync(out, { recursive: true })
      await run({ FILM: JSON.stringify({ url: `${page}&theme=${t}&one=23&work=1&size=${process.env.SIZE || 150}`, w: 200, h: 200, out, steps: [[0.4, 77], [3.0, 40]], seconds: 5 }) })
    }
  } else {
    for (const [label, q] of [['empty page', '&state=blank'], ['at rest', '&one=55&size=26'], ['at work', '&one=55&size=26&work=1']]) {
      const u = label === 'empty page' ? page.replace('state=orbs', 'state=blank') : page + q
      console.log((await run({ PERF: JSON.stringify({ label, url: `${u}&theme=volt`, w: 400, h: 300, seconds: 10 }) })).trim())
    }
  }
} finally {
  server.close()
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
