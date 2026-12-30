// Pictures of the same screens in a theme, to judge a change of look: a rich seeded chat (markdown, tools, a plan, changes), the running
// state, a permission, a question, the welcome screen, the pages, the pickers and a dialog, at several window widths.
// INJECT=file.css adds a sheet to the page (to compare fonts or colours before they are built in).
//   THEMES=volt,glass,frost WIDTHS=1920,1280,900,390 SHOTS_DIR=dir ONLY=chat,settings node test/theme-shots.mjs   (needs a build)
// MARKS=1 DSF=3: only the sidebar, close up, with a conversation of every engine and every state.
// One window, off every screen and never focused, with its own data folder. Pictures are the window's own (capturePage).
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const THEMES = (process.env.THEMES || 'volt').split(',')
const WIDTHS = (process.env.WIDTHS || '1280').split(',').map(Number)
const LANG = process.env.LANG_UI || 'en'
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean)
const shots = path.resolve(process.env.SHOTS_DIR || 'out-test/theme-shots')
fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-theme-shots-'))
const now = Date.now()
const dirs = ['harbor-web', 'field-notes', 'invoice-tool'].map((n) => {
  const d = path.join(data, n)
  fs.mkdirSync(d)
  return d
})

const tool = (id, name, title, input, output, status = 'done') => ({ kind: 'tool', id, name, title, status, input, output })
const answer = [
  'The export finished in **1.8 s**, down from 14. Three things made the difference:',
  '',
  '### What changed',
  '',
  '1. `rows.ts` streams the query instead of loading every invoice first.',
  '2. The PDF font is read once and shared by all pages.',
  '3. Totals come from the database, so nothing is summed twice.',
  '',
  '> Old exports stay readable. The file format did not change, only the way it is written.',
  '',
  '```ts',
  'export async function* invoiceRows(db: Db, year: number) {',
  '  // one page at a time keeps memory flat',
  '  for (let page = 0; ; page++) {',
  '    const rows = await db.invoices({ year, page, size: 200 })',
  '    if (!rows.length) return',
  '    yield* rows',
  '  }',
  '}',
  '```',
  '',
  '| Year | Invoices | Before | After |',
  '|---|---|---|---|',
  '| 2024 | 1,204 | 6.1 s | 0.9 s |',
  '| 2025 | 3,871 | 14.0 s | 1.8 s |',
  '',
  'The [benchmark script](https://example.com) is in `scripts/bench.ts`, run it with your own year.'
].join('\n')
const items = [
  { kind: 'user', id: 'u1', text: 'The yearly invoice export takes 14 seconds. Can you find out why and make it fast?', at: now - 46 * 60_000 },
  { kind: 'reasoning', id: 'r0', text: 'The export loads every row before it writes the first page.' },
  { kind: 'assistant', id: 'a0', text: 'I will measure it first, then change one thing at a time.' },
  tool('t1', 'Read', 'src/export/rows.ts', { file_path: 'src/export/rows.ts' }, 'ok'),
  tool('t2', 'Grep', 'invoiceRows', { pattern: 'invoiceRows' }, 'src/export/rows.ts\nsrc/export/pdf.ts'),
  tool('t3', 'Edit', 'src/export/rows.ts', { file_path: 'src/export/rows.ts', old_string: 'const all = await db.invoices({ year })\nreturn all', new_string: 'for (let page = 0; ; page++) {\n  const rows = await db.invoices({ year, page })\n  if (!rows.length) return\n  yield* rows\n}' }, 'ok'),
  tool('t4', 'Write', 'scripts/bench.ts', { file_path: 'scripts/bench.ts', content: 'const start = performance.now()\nawait exportYear(2025)\nconsole.log(performance.now() - start)' }, 'ok'),
  { ...tool('t5', 'Bash', '$ npm run bench -- 2025', { command: 'npm run bench -- 2025' }, '> bench\n> tsx scripts/bench.ts 2025\n\nexport 2025: 3871 invoices in 1.8 s\npeak memory 62 MB'), command: 'npm run bench -- 2025' },
  { kind: 'assistant', id: 'a1', text: answer, turn: { ms: 148_000, out: 3920 } },
  { kind: 'user', id: 'u2', text: 'Great. Add a test for an empty year and run the whole suite.', at: now - 3 * 60_000 },
  tool('t6', 'Read', 'test/export.test.ts', { file_path: 'test/export.test.ts' }, 'ok'),
  { ...tool('t7', 'Bash', '$ npm test', { command: 'npm test' }, '1 failing: empty year writes no page', 'error'), command: 'npm test' },
  { kind: 'assistant', id: 'a2', text: 'An empty year wrote a file with no pages. I am adding a first page that says so, then running the suite again.' }
]
const titles = [
  ['Speed up the invoice export', 0, 3], ['Login page keeps the old session', 0, 40], ['Move images to the new bucket', 0, 180], ['Why does the menu jump on Safari', 0, 60 * 26],
  ['Weekly notes, week 51', 1, 95], ['Rewrite the interview outline', 1, 60 * 30], ['Sources for the harbor article', 1, 60 * 52], ['Clean up the tags', 1, 60 * 90],
  ['VAT rounding on credit notes', 2, 60 * 5], ['PDF font falls back on Linux', 2, 60 * 75], ['Import last year from CSV', 2, 60 * 140]
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([
  { id: 'p1', name: 'Claude work', engine: 'claude', auth: 'apiKey', models: ['claude-opus', 'claude-sonnet'], color: '#d97757' },
  { id: 'p2', name: 'Codex', engine: 'codex', auth: 'apiKey', models: ['gpt-codex'], color: '#10a37f' }
]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(titles.map(([title, d, min], i) => ({ id: `s${i + 1}`, profileId: i % 3 === 2 ? 'p2' : 'p1', engine: i % 3 === 2 ? 'codex' : 'claude', cwd: dirs[d], title, permissionMode: 'ask', createdAt: now - (min + 60) * 60_000, updatedAt: now - min * 60_000, ...(i === 6 ? { pinned: true } : {}), ...(i < 6 ? { lastSnippet: ['Running the whole suite', 'The cookie is cleared before the redirect now', 'Copied 1,204 files, 0 failed', 'It was the sticky header', 'Added the three open questions', 'Shorter, and it starts with the harbor'][i] } : {}) }))))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: LANG, newChatFolder: 'last', lastCwd: dirs[0], theme: THEMES[0], mascot: false, lowPower: 'off', uiScale: 100, askEffort: false, lastProfileId: 'p1' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify(items))

// every engine once at rest, then the states
const MARKS = process.env.MARKS === '1'
const markRows = [
  ['Kimi, abliterated', 'p8', 'yetalabs/kimi-k3.1-pro-abliterated'], ['GLM, uncensored', 'p8', 'z-ai/glm-5.3-uncensored'], ['DeepSeek, uncensored', 'p8', 'deepseek/deepseek-v4.1-flash-1214-uncensored'], ['Muse Ember on OpenCode', 'p4', 'opencode/muse-ember-1.1-free'], ['Hy4 on OpenCode', 'p4', 'opencode/hy4-flash-free'], ['Big Pickle on OpenCode', 'p4', 'opencode/big-pickle'],
  ['Claude', 'p1', 'claude-opus-5-5'], ['OpenAI', 'p2', 'gpt-6.2'], ['Codex, automatic model', 'p2'], ['Gemini', 'p3'], ['OpenCode', 'p4'], ['Hermes', 'p5'], ['DeepSeek', 'p7', 'deepseek-flash'],
  ['Kimi on NanoGPT', 'p8', 'moonshotai/kimi-k3'], ['GLM on NanoGPT', 'p8', 'zai-org/glm-5.2'], ['MiMo', 'p8', 'xiaomi/mimo-v2.5-pro'], ['Qwen, local', 'p6', 'qwen3:32b'], ['Gemma, local', 'p6', 'gemma4:27b'], ['Llama, local', 'p6', 'llama4:70b'], ['Mistral', 'p8', 'mistralai/devstral-3'],
  ['Grok', 'p8', 'x-ai/grok-5'], ['MiniMax', 'p8', 'minimax/minimax-m3'], ['Ollama, unknown model', 'p6', 'my-finetune:latest'], ['OpenRouter, automatic', 'p9', 'auto'], ['NanoGPT, automatic', 'p8', 'auto-model'],
  ['Running: Claude', 'p1'], ['Running: OpenAI', 'p2', 'gpt-6.2'], ['Waiting: Gemini', 'p3'], ['Error: DeepSeek', 'p7', 'deepseek-flash'], ['Finished: Claude', 'p1'], ['Lead with sessions', 'p1'], ['Started: Kimi', 'p8', 'moonshotai/kimi-k3'],
 
  ['Running: GLM, uncensored', 'p8', 'z-ai/glm-5.3-uncensored'], ['Waiting: Kimi, abliterated', 'p8', 'yetalabs/kimi-k3.1-pro-abliterated'], ['Error: DeepSeek, uncensored', 'p8', 'deepseek/deepseek-v4.1-flash-1214-uncensored']
]
const mark = (title) => `s${markRows.findIndex((r) => r[0].startsWith(title)) + 1}`
if (MARKS) {
  const eng = [['p1', 'Claude work', 'claude', 'subscription'], ['p2', 'Codex', 'codex', 'subscription'], ['p3', 'Gemini', 'gemini', 'subscription'], ['p4', 'OpenCode', 'opencode', 'existing'], ['p5', 'Hermes', 'hermes', 'existing'], ['p6', 'Ollama', 'claude', 'endpoint', 'http://127.0.0.1:9'], ['p7', 'DeepSeek', 'claude', 'endpoint', 'https://api.deepseek.com/anthropic'], ['p8', 'NanoGPT', 'claude', 'endpoint', 'https://api.nano-gpt.com/api'], ['p9', 'OpenRouter', 'claude', 'endpoint', 'https://openrouter.ai/api']]
  const colors = ['#d97757', '#10a37f', '#6f8cff', '#e8a13c', '#7a7cf0', '#8fb8a8', '#5b8def', '#c77dff', '#94a3b8']
  fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify(eng.map(([id, name, engine, auth, baseUrl], i) => ({ id, name, engine, auth, color: colors[i], ...(baseUrl ? { baseUrl, local: id === 'p6' } : {}) }))))
  fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(markRows.map(([title, p, model], i) => ({ id: `s${i + 1}`, profileId: p, engine: eng.find((e) => e[0] === p)[2], ...(model ? { model } : {}), cwd: dirs[i < 25 ? 0 : 1], title, permissionMode: 'ask', createdAt: 1, updatedAt: now - (i + 2) * 60_000, ...(title.startsWith('Started') ? { parentId: mark('Lead') } : {}) }))))
}

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
// off every screen from the first moment
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', `--force-device-scale-factor=${process.env.DSF || 1}`, ...(process.env.EXTRA_ARGS || '').split(' ').filter(Boolean)], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const engine = (e) => app.evaluate((_, ev) => globalThis.joltyTestEvent(ev), e)

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setPosition(-6000, 100))
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  for (const theme of THEMES) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    for (const w of WIDTHS) {
      const h = Number(process.env.HEIGHT) || (w >= 1900 ? 1040 : w < 500 ? 844 : 860)
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const b = BrowserWindow.getAllWindows()[0]
        b.setMinimumSize(320, 400)
        b.setPosition(-6000, 100)
        b.setContentSize(w, h)
      }, [w, h])
      await win.evaluate(() => { localStorage.setItem('jolty.navMore', '0'); localStorage.setItem('jolty.settingsTab', 'general'); location.reload() }).catch(() => undefined)
      await win.waitForSelector('.brand-name', { timeout: 60000 })
      if (process.env.INJECT) await win.addStyleTag({ path: path.resolve(process.env.INJECT) })
      await pause(1500)
      if (MARKS) {
        for (const t of ['Running: Claude', 'Running: OpenAI', 'Running: GLM', 'Finished', 'Started']) await engine({ type: 'status', sessionId: mark(t), status: 'running' })
        await engine({ type: 'permission', sessionId: mark('Waiting'), request: { id: 'q', toolName: 'Bash', title: 'Run a command', canAllowForSession: false } })
        await engine({ type: 'permission', sessionId: mark('Waiting: Kimi'), request: { id: 'q2', toolName: 'Bash', title: 'Run a command', canAllowForSession: false } })
        await engine({ type: 'status', sessionId: mark('Error'), status: 'error' })
        await engine({ type: 'status', sessionId: mark('Error: DeepSeek, uncensored'), status: 'error' })
        await pause(400)
        await engine({ type: 'status', sessionId: mark('Finished'), status: 'idle' })
        await win.evaluate(() => { document.querySelector('.nav').style.display = 'none'; document.querySelector('.meter').style.display = 'none'; document.querySelector('.session-list').scrollTop = 0; document.querySelector('.live-list').style.maxHeight = 'none' })
        await pause(700)
        const side = await win.evaluate(() => { const q = document.querySelector('.sidebar').getBoundingClientRect(); return { x: 0, y: 36, width: Math.round(q.width), height: innerHeight - 90 } })
        const png = await app.evaluate(async ({ BrowserWindow }, rect) => (await BrowserWindow.getAllWindows()[0].capturePage(rect)).toPNG().toString('base64'), side)
        fs.writeFileSync(path.join(shots, `${theme}-marks.png`), Buffer.from(png, 'base64'))
        continue
      }
      const shot = async (name) => {
        await pause(450)
        const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
        fs.writeFileSync(path.join(shots, `${theme}-${w}-${name}.png`), Buffer.from(png, 'base64'))
      }
      const step = async (name, run) => {
        if (ONLY.length && !ONLY.includes(name)) return
        try {
          await run()
        } catch (e) {
          console.log(`SKIP ${theme} ${w} ${name}: ${String(e).split('\n')[0]}`)
          await win.keyboard.press('Escape').catch(() => undefined)
        }
      }
      const go = async (label) => (await win.evaluate(() => document.querySelector('.nav-more[aria-expanded="false"]')?.click()), win).locator('.nav-item', { hasText: label }).first().evaluate((e) => e.click())
      const narrow = w < 500
      if (narrow) await win.evaluate(() => document.querySelector('.titlebar-btn')?.click())
      const openChat = () => win.locator('.session-item', { hasText: 'Speed up the invoice' }).last().evaluate((e) => e.click())
      await step('welcome', async () => { await win.evaluate(() => document.querySelector('.new-chat')?.click()); await win.waitForSelector('.welcome'); await shot('welcome') })
      await openChat()
      await win.waitForSelector('.msg-assistant[data-item="a1"]')
      await engine({ type: 'context', sessionId: 's1', used: 84_000, window: 200_000 })
      await engine({ type: 'limits', snapshot: { profileId: 'p1', updatedAt: now, windows: [{ label: '5 ore', usedPercent: 38, resetsAt: now + 7_400_000 }, { label: '7 zile', usedPercent: 71, resetsAt: now + 260_000_000 }] } }).catch(() => undefined)
      await step('chat', async () => {
        await win.locator('.messages').evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { deltaY: -900, bubbles: true })); el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
        await shot('chat')
      })
      await step('answer', async () => { await win.locator('.msg-assistant[data-item="a1"] pre').first().evaluate((e) => e.scrollIntoView({ block: 'center' })); await shot('answer') })
      await step('tools', async () => {
        for (const s of await win.locator('.steps-head').all()) await s.evaluate((e) => e.getAttribute('aria-expanded') !== 'true' && e.click())
        await pause(300)
        await win.locator('.tool-head').nth(2).evaluate((e) => e.click())
        await win.locator('.steps').first().evaluate((e) => e.scrollIntoView({ block: 'start' }))
        await shot('tools')
        for (const s of await win.locator('.steps-head').all()) await s.evaluate((e) => e.getAttribute('aria-expanded') === 'true' && e.click())
      })
      await step('running', async () => {
        await engine({ type: 'status', sessionId: 's1', status: 'running' })
        await engine({ type: 'plan', sessionId: 's1', steps: [{ text: 'Reproduce the empty year', status: 'done' }, { text: 'Writing a first page that says there is nothing', status: 'active' }, { text: 'Run the whole suite', status: 'pending' }] })
        await engine({ type: 'turnOut', sessionId: 's1', out: 1240 })
        await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
        await pause(900)
        await shot('running')
        await win.locator('.tasks-bar').click({ timeout: 3000 })
        await shot('tasks')
        await win.locator('.tasks-bar').click()
      })
      await step('permission', async () => {
        await engine({ type: 'permission', sessionId: 's1', request: { id: 'q1', toolName: 'Bash', title: 'Run a command', command: 'npm test -- --coverage', input: { command: 'npm test -- --coverage' } } })
        await win.waitForSelector('.permission')
        await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
        await shot('permission')
        await win.locator('.nav-item', { hasText: 'Waiting' }).evaluate((e) => e.click())
        await win.waitForSelector('.inbox')
        await shot('inbox')
        await openChat()
        await engine({ type: 'permissionResolved', sessionId: 's1', requestId: 'q1' })
      })
      await engine({ type: 'status', sessionId: 's1', status: 'idle' })
      await step('used', async () => { await win.locator('.ln-sum').evaluate((e) => e.click()); await win.waitForSelector('.ln-pop'); await win.locator('.meter-row').first().evaluate((e) => e.click()); await shot('used'); await win.keyboard.press('Escape'); await win.locator('.meter-row').first().evaluate((e) => e.click()) })
      await step('live', async () => { await win.locator('.live-tab').nth(1).evaluate((e) => e.click()); await shot('live') })
      await step('picker', async () => { await win.locator('.picker-model .picker-btn').first().evaluate((e) => e.click()); await win.waitForSelector('.picker-pop'); await shot('picker'); await win.keyboard.press('Escape') })
      await step('menu', async () => { await win.locator('.session-item').nth(2).evaluate((e) => e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 420 }))); await win.waitForSelector('.ctx'); await shot('menu'); await win.keyboard.press('Escape') })
      for (const [name, label] of [['accounts', 'Accounts'], ['usage', 'Usage'], ['library', 'Library'], ['schedules', 'Scheduled'], ['skills', 'Skills'], ['system', 'System check'], ['settings', 'Settings']]) await step(name, async () => { await go(label); await pause(1200); await shot(name) })
      await step('themes', async () => { await go('Settings'); await win.waitForSelector('.theme-sel'); await win.locator('.theme-sel').evaluate((e) => e.click()); await win.waitForSelector('.sel-pop'); await shot('themes'); await win.keyboard.press('Escape') })
      await step('news', async () => { await go('Settings'); await win.getByRole('tab', { name: 'Updates and about' }).evaluate((e) => e.click()); await win.locator('.page').getByRole('button', { name: /new/i }).first().evaluate((e) => e.click()); await win.waitForSelector('.wn', { timeout: 2500 }); await pause(700); await shot('news'); await win.keyboard.press('Escape') })
      await step('dialog', async () => { await go('Accounts'); await pause(800); await win.locator('.page .btn.primary').first().evaluate((e) => e.click()); await win.waitForSelector('.modal'); await shot('dialog'); await win.keyboard.press('Escape') })
      console.log('done', theme, w)
    }
  }
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  try { fs.rmSync(data, { recursive: true, force: true }) } catch { /* a file still held: the temp folder is cleaned later */ }
}
