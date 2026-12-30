// Films the marks of the conversations in every state (test/mark-gallery), frame by frame on a clock of its own, so the film is smooth
// whatever the PC is doing:  node test/mark-video.mjs <folder> [theme]   writes marks-<theme>.mp4 and .gif (needs ffmpeg and Chrome).
import './tmp-root.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')
const out = path.resolve(process.argv[2] || 'out-test')
const theme = process.argv[3] || 'volt'
execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'test/mark-gallery/vite.config.mjs', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' })
const dir = path.join(root, 'out-test/mark-gallery')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
const server = http.createServer((q, r) => {
  const f = path.join(dir, new URL(q.url, 'http://x').pathname)
  if (!f.startsWith(dir) || !fs.existsSync(f)) return r.writeHead(404).end()
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-marks-'))
const FPS = 30
const SCRIPT = [
  ['', 'At rest: the logo of the AI', 1.4],
  ['running', 'Working: it turns into the bolt and charges', 9.2],
  ['waiting', 'Waiting for you: it knocks, in amber', 3.8],
  ['running', 'Working again', 1.8],
  ['error', 'Stopped by an error: cut in two, still', 1.8],
  ['running', 'Working again', 1.8],
  ['done', 'Finished: a spark, and the logo is back', 2.4]
]
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 460 }, deviceScaleFactor: 2 })
  // the marks read this clock when a state begins
  await page.addInitScript(() => {
    window.__t = 0
    Object.defineProperty(document, 'timeline', { get: () => ({ currentTime: window.__t }) })
  })
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html?theme=${theme}`)
  await page.evaluate(() => document.fonts.ready)
  // nothing moves by itself: every animation waits for the steps below
  await page.addStyleTag({ content: '*,*::before,*::after{animation-play-state:paused !important}' })
  let n = 0
  for (const [state, text, seconds] of SCRIPT) {
    await page.evaluate(([s, t]) => window.put(s, t), [state, text])
    // the film is drawn: from here on time only moves by steps
    await page.waitForFunction((s) => !s || s === 'done' ? true : [...document.querySelectorAll('.em-film')].every((e) => e.dataset.play), state)
    await page.waitForTimeout(400)
    for (let i = 0; i < seconds * FPS; i++, n++) {
      await page.evaluate((step) => {
        for (const a of document.getAnimations()) {
          if (a.playState === 'finished') continue
          if (!a.effect?.target?.classList?.contains('em-film')) { a.finish?.(); continue }
          const { iterations, activeDuration, duration } = a.effect.getComputedTiming()
          a.pause()
          if (iterations === Infinity) a.currentTime = window.__t % duration
          else {
            a.__at = (a.__at ?? -step) + step
            if (a.__at >= activeDuration) a.finish()
            else a.currentTime = a.__at
          }
        }
        window.__t += step
      }, 1000 / FPS)
      await page.screenshot({ path: path.join(frames, `${String(n).padStart(5, '0')}.png`) })
    }
  }
} finally {
  await browser.close()
  server.close()
}
const mp4 = path.join(out, `marks-${theme}.mp4`)
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(frames, '%05d.png'), '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', mp4])
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=25,scale=760:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none', path.join(out, `marks-${theme}.gif`)])
fs.rmSync(frames, { recursive: true, force: true })
console.log(mp4)
