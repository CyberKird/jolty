// The routes of the activity board computed in activity-geometry.ts against the browser's own measure of the same paths, in Electron.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const { ROUTES, sample } = await import(pathToFileURL(path.resolve('out-test/activity-geometry.mjs')).href)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-routes-'))
fs.writeFileSync(path.join(dir, 'main.cjs'), "const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('about:blank'))")
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.join(dir, 'main.cjs'), '--user-data-dir=' + path.join(dir, 'e')], env })
try {
  const win = await app.firstWindow()
  let worst = 0
  for (const [id, d] of Object.entries(ROUTES)) {
    const mine = sample(d)
    const theirs = await win.evaluate(({ d, n }) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      p.setAttribute('d', d)
      const len = p.getTotalLength()
      return { len, pts: Array.from({ length: n }, (_, i) => { const q = p.getPointAtLength((len * i) / (n - 1)); return { x: q.x, y: q.y } }) }
    }, { d, n: mine.pts.length })
    assert.ok(Math.abs(mine.len - theirs.len) < 0.05, `${id} length ${mine.len} ${theirs.len}`)
    for (const [i, q] of theirs.pts.entries()) worst = Math.max(worst, Math.hypot(q.x - mine.pts[i].x, q.y - mine.pts[i].y))
  }
  assert.ok(worst < 0.02, `furthest point ${worst}`)
  console.log(`ok ${Object.keys(ROUTES).length} routes, furthest point ${worst.toFixed(4)} units away`)
} finally {
  await app.close()
  await new Promise((r) => setTimeout(r, 300))
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
