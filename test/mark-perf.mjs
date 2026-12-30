// What the marks of working conversations cost (EngineMark.tsx): GPU 3D % and CPU % of a whole Jolty window with 10 conversations at work,
// first with every mark held still, then moving. One window on the second screen, not focused.  node test/mark-perf.mjs [theme]
import './tmp-root.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const theme = process.argv[2] || 'volt'
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-mark-perf-'))
const makers = [['p1', 'claude', 'claude-opus'], ['p2', 'codex', 'gpt-6.2'], ['p3', 'gemini', ''], ['p1', 'claude', 'deepseek-v4'], ['p1', 'claude', 'kimi-k3']]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([['p1', 'claude'], ['p2', 'codex'], ['p3', 'gemini']].map(([id, engine]) => ({ id, name: id, engine, auth: 'subscription', color: '#d97757' }))))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ id: `s${i}`, profileId: makers[i % 5][0], engine: makers[i % 5][1], model: makers[i % 5][2] || undefined, cwd: data, title: `Conversation ${i}`, permissionMode: 'ask', createdAt: 1, updatedAt: Date.now() - i * 60000 }))))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', lastCwd: data, theme, mascot: false, lowPower: 'off', uiScale: 100 }))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    b.setPosition(d.workArea.x + 10, d.workArea.y + 10)
    b.setSize(Math.min(1700, d.workArea.width - 20), Math.min(1000, d.workArea.height - 20))
  })
  await win.waitForSelector('.session-item', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await pause(6000)
  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Performance.enable')
  const work = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const measure = async (label) => {
    await pause(2500)
    const w0 = await work()
    await app.evaluate(({ app }) => void app.getAppMetrics())
    const pids = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => m.pid))
    const gpu = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'test/activity-gallery/gpu.ps1', '-pids', pids.join(','), '-samples', '10'], { encoding: 'utf8' }).trim()
    const m = await app.evaluate(({ app }) => app.getAppMetrics().map((x) => [x.type, x.cpu.percentCPUUsage]))
    const w1 = await work()
    const per = (k) => ((w1[k] - w0[k]) / (w1.Timestamp - w0.Timestamp)).toFixed(k === 'TaskDuration' ? 4 : 1)
    console.log(`   page: main thread busy ${per('TaskDuration')} of a second per second, ${per('RecalcStyleCount')} style passes, ${per('LayoutCount')} layouts`)
    console.log(`${label.padEnd(26)} gpu3d ${gpu.padStart(6)} %   cpu ${m.reduce((a, x) => a + x[1], 0).toFixed(2)} % of the PC   ${m.map(([t, c]) => `${t[0]}:${c.toFixed(2)}`).join(' ')}`)
  }
  await measure('idle')
  const made = await win.evaluate(() => performance.now())
  await app.evaluate(() => { for (let i = 0; i < 10; i++) globalThis.joltyTestEvent({ type: 'status', sessionId: `s${i}`, status: 'running' }) })
  await win.waitForFunction(() => document.querySelectorAll('.em-film[data-play]').length >= 10)
  console.log(`films ready after ${Math.round((await win.evaluate(() => performance.now())) - made)} ms, marks moving: ${await win.locator('.em-film').count()}`)
  const still = await win.addStyleTag({ content: '.em-film{animation:none !important;will-change:auto !important}' })
  await measure('10 at work, marks still')
  await still.evaluate((e) => e.remove())
  await measure('10 at work, marks moving')
  await win.evaluate(() => document.documentElement.classList.add('doc-hidden'))
  await measure('the same, window hidden')
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
