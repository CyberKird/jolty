// The chat never looks frozen while a subagent works: the real Claude Code on the mock model starts one that is busy for about a minute,
// a single 25 second command included. Once a second the test reads what the chat shows, scrolled to the end, and measures the longest
// time nothing on screen changed. Needs a build and python; starts its own mock. SHOTS_DIR: frames for a GIF, THEME.
import './tmp-root.mjs'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-agents-live-'))
const project = path.join(data, 'harbor-web')
fs.mkdirSync(path.join(project, 'tests'), { recursive: true })
const steps = [['tests/find-orders.js', 4], ['tests/checkout.js', 25], ['tests/payment-page.js', 6], ['tests/stock.js', 12], ['tests/totals.js', 5]]
for (const [f, s] of steps) fs.writeFileSync(path.join(project, f), `setTimeout(() => console.log('ok'), ${s * 1000})`)
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const port = 18000 + Math.floor(Math.random() * 9000)
const mock = spawn(process.platform === 'win32' ? 'python' : 'python3', [path.resolve('test/mocks/mock_anthropic.py'), String(port)], { stdio: 'ignore', windowsHide: true })
write('profiles.json', [{ id: 'mock', name: 'Claude', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${port}`, models: ['claude-opus-5-5'], color: '#d97757' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'en', newChatFolder: 'last', lastCwd: project, lastProfileId: 'mock', lastComposer: { mode: 'full' }, theme: process.env.THEME || 'volt', mascot: false, lowPower: 'off', uiScale: 100, learningLoop: false, usagePing: false, askEffort: false })
write('no-connectors.json', {})
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1', JOLTY_TEST_AT: '-6000,100', JOLTY_CLAUDE_JSON: path.join(data, 'no-connectors.json') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve(process.env.OUT || 'out', 'main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--force-device-scale-factor=1'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid, 'mock pid', mock.pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const frames = process.env.SHOTS_DIR && path.resolve(process.env.SHOTS_DIR)
if (frames) fs.mkdirSync(frames, { recursive: true })
let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'PASS ' : 'FAIL ', what)
  if (!ok) failed++
}
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(60000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.composer textarea')
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(-6000, 100); b.setContentSize(1280, 860) })
  await win.keyboard.press('Escape')
  const prompt = `Run the checkout checks one after the other and tell me what fails.\nBUSY=${JSON.stringify(steps.map(([f]) => `node ${f}`))}`
  await win.fill('.composer textarea', `Check the checkout with an agent. SLOW_ARGS=8 RUN_MCP=Agent MCP_ARGS=${JSON.stringify({ description: 'Run the checkout checks', subagent_type: 'general-purpose', prompt })}`)
  const sent = Date.now()
  await win.keyboard.press('Enter')
  await win.waitForSelector('.agc-row')
  const first = await win.locator('.agc-row').innerText()
  console.log(`      first card ${((Date.now() - sent) / 1000).toFixed(1)} s after the message (the start of Claude Code included): ${first.replace(/\n/g, ' | ')}`)
  const seen = []
  let last = ''
  let quiet = 0
  let longest = 0
  let still = 0
  let atEnd = true
  let wrong = 0
  const t0 = Date.now()
  let n = 0
  for (;;) {
    const s = await win.evaluate(() => {
      const row = document.querySelector('.agc-row')
      const film = row?.querySelector('.em-film')
      const m = document.querySelector('.messages')
      return { state: row?.dataset.state, text: row?.innerText || '', now: row?.querySelector('.agc-now')?.textContent, step: row?.querySelector('.agc-step')?.textContent, facts: row?.querySelector('.agc-facts')?.textContent, line: document.querySelector('.work-status-text')?.textContent, moves: Boolean(film?.getAnimations().some((a) => a.playState === 'running')), gap: m.scrollHeight - m.scrollTop - m.clientHeight }
    })
    if (s.state !== 'running') break
    if (s.text !== last) {
      longest = Math.max(longest, Date.now() - quiet || 0)
      if (!quiet) longest = 0
      quiet = Date.now()
      last = s.text
    }
    if (!s.moves) still++
    if (s.gap > 4) atEnd = false
    // the first seconds after the chat's own words belong to them
    if (/node tests/.test(s.now || '') && s.step && !/Running a subagent/.test(s.line || '')) wrong++
    if (seen.at(-1)?.now !== s.now) seen.push({ at: Math.round((Date.now() - t0) / 1000), now: s.now })
    if (n % 20 === 0) console.log(`      ${Math.round((Date.now() - t0) / 1000)} s: ${s.text.replace(/\n/g, ' | ')}  //  ${s.line}`)
    if (/tests\/checkout/.test(s.now || '') && s.step) seen.long = Math.max(seen.long || 0, Number(s.step.split(':')[1]))
    if (frames) fs.writeFileSync(path.join(frames, `f${String(n).padStart(4, '0')}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64')), 'base64'))
    n++
    await pause(Math.max(0, t0 + n * 250 - Date.now()))
    if (Date.now() - t0 > 180_000) throw new Error('the agent never ended')
  }
  const took = (Date.now() - t0) / 1000
  if (frames) for (let k = 0; k < 8; k++) { await pause(250); fs.writeFileSync(path.join(frames, `f${String(n++).padStart(4, '0')}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64')), 'base64')) }
  console.log('      steps seen:', seen.map((x) => `${x.at}s ${x.now}`).join('; '))
  const written = seen.find((x) => !/Writing its task/.test(x.now || ''))?.at ?? 0
  check(/Writing its task/.test(first) && written >= 5, `the card is there while the call is still being written (${written} s before the agent starts)`)
  check(wrong === 0, `the line above the composer says a subagent runs, all along (${wrong} looks said something else)`)
  check(took > 50, `the agent was busy for ${took.toFixed(0)} s`)
  check(longest < 2000, `the card never stood still: at most ${(longest / 1000).toFixed(1)} s without a change`)
  check(still <= 6, `its mark moved the whole time (${still} of ${n} looks without motion)`)
  check(steps.every(([f]) => seen.some((x) => x.now?.includes(f))), 'every step it took was shown')
  check((seen.long ?? 0) >= 20, `the 25 second command counted its own time (up to ${seen.long} s)`)
  check(atEnd, 'the chat stayed at its end')
  const end = await win.locator('.agc-row').innerText()
  check(/done/.test(end) && /5 steps/.test(end), `it ends with what it took (${end.replace(/\n/g, ' | ')})`)
} catch (e) {
  console.error(e)
  failed++
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  mock.kill()
  await pause(800)
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }) } catch { console.log('left behind', data) }
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
