// The agents a chat starts, as cards in the conversation, in the real window: parallel ones live, one that waits for an approval, failed and
// stopped ones, a saved chat read from Claude Code's own files, a Workflow, Codex and OpenCode agents, a card out of
// sight; started sessions and questions to other models have none. Needs a build, no model and nothing of the user's (agents-ui-data.mjs).
//   THEMES=volt,glass WIDTHS=1280,390 LANG_UI=en SHOTS_DIR=<folder> node test/agents-ui.mjs
//   OUT=<other build folder> BEFORE=1: only pictures, of a build without the cards.  GIF=1: frames of the live state in SHOTS_DIR/frames
// One window, off every screen and never focused, closed by its PID at the end.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { agent, seed, tool } from './agents-ui-data.mjs'

const THEMES = (process.env.THEMES || 'volt').split(',')
const WIDTHS = (process.env.WIDTHS || '1280').split(',').map(Number)
const lang = process.env.LANG_UI || 'en'
const shots = process.env.SHOTS_DIR && path.resolve(process.env.SHOTS_DIR)
if (shots) fs.mkdirSync(shots, { recursive: true })
const before = Boolean(process.env.BEFORE)
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-agents-ui-'))
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const { finishFlow } = seed(data, { theme: THEMES[0], lang })

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const main = path.resolve(process.env.OUT || 'out', 'main/index.js')
const app = await electron.launch({ args: [main, '--no-sandbox', '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--force-device-scale-factor=1'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
// straight to the window, as main sends them; what main keeps is checked in agent-cards-test.ts and agent-engines-test.ts
const event = (...list) => app.evaluate(({ BrowserWindow }, evs) => { for (const e of evs) BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e) }, list)
let theme = THEMES[0]
let width = WIDTHS[0]
const until = (p, what) => p.then(() => check(true, `${theme} ${width}: ${what}`), () => check(false, `${theme} ${width}: ${what}`))
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  const picture = async () => Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64')), 'base64')
  const shot = async (name) => {
    if (!shots) return
    await pause(500)
    fs.writeFileSync(path.join(shots, `${name}-${theme}-${width}${lang === 'en' ? '' : `-${lang}`}.png`), await picture())
  }
  const open = async (title) => {
    await win.locator('.session-item', { hasText: title }).last().evaluate((e) => e.click())
    await win.waitForFunction((t) => document.querySelector('.chat-title')?.textContent === t, title)
    await win.waitForSelector('.msg-assistant')
    await pause(500)
  }
  const row = (id) => win.locator(`.agc-row[data-item="${id}"]`).first()
  const state = (id) => row(id).getAttribute('data-state')
  const hit = (id) => row(id).locator('.agc-hit').first()
  const bottom = () => win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
  const item = (it) => ({ type: 'item', sessionId: 'live', item: it })

  for (theme of THEMES) for (width of WIDTHS) {
    const tag = `${theme} ${width}`
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const b = BrowserWindow.getAllWindows()[0]
      b.setMinimumSize(320, 400)
      b.setPosition(-6000, 100)
      b.setContentSize(w, h)
    }, [width, width < 500 ? 844 : 860])
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.evaluate(() => location.reload()).catch(() => undefined)
    await win.waitForSelector('.brand-name', { timeout: 60000 })
    await pause(1000)
    if (width < 700) await win.evaluate(() => document.querySelector('.titlebar-btn')?.click())

    // ---- three at once, live
    const at = Date.now()
    const L1 = (note, status = 'running', output) => agent('l1', 'Read the order code for races', 'Explore', { key: 'x1', state: 'running', model: 'claude-haiku-5-5', startedAt: at - 42_000, ...note }, output, status)
    const L2 = (note, status = 'running', output) => agent('l2', 'Run the checkout tests and explain failures', 'general-purpose', { key: 'x2', state: 'running', model: 'claude-opus-5-5', startedAt: at - 40_000, ...note }, output, status)
    const L3 = (note, status = 'running', output) => agent('l3', 'Read the payment page like a customer', 'general-purpose', { key: 'x3', state: 'running', model: 'z-ai/glm-5.3-uncensored', startedAt: at - 39_000, ...note }, output, status)
    await open('Check the checkout from three sides')
    await event({ type: 'status', sessionId: 'live', status: 'running' }, item(L1({ now: 'Read src/checkout/order.ts', tools: 12, tokens: 34_100 })), item(L2({ now: '$ npm test -- checkout', tools: 5, tokens: 28_700 })), item(L3({ now: 'Open https://localhost:3000/pay', tools: 7, tokens: 19_300 })))
    await pause(400)
    await bottom()
    if (before) {
      await shot('before-parallel')
      await open('How the last checks ended')
      await shot('before-finished')
      continue
    }
    await row('l3').waitFor()
    check((await win.locator('.agc').count()) === 1 && (await win.locator('.agc > .agc-row').count()) === 3, `${tag}: agents started together are one card with a row each`)
    check((await win.locator('.steps').count()) === 1, `${tag}: the other calls keep their own card`)
    const first = await row('l1').innerText()
    if (lang === 'en') check(/Read the order code for races/.test(first) && /Explore/.test(first) && /Read src\/checkout\/order\.ts/.test(first) && /Haiku 5\.5/.test(first) && /12 steps/.test(first) && /34\.1k tokens/.test(first) && /0:4\d/.test(first), `${tag}: a row says what, who, what now, with how much (${first.replace(/\n/g, ' | ')})`)
    check((await row('l1').locator('.engine-mark.running').count()) === 1, `${tag}: the mark of a running agent is the one that works`)
    check(/uncensored/.test(await row('l3').locator('.engine-mark').getAttribute('title')) && !/uncensored/.test(await row('l1').locator('.engine-mark').getAttribute('title')), `${tag}: the mark is that of the agent's own model, with its horns`)
    // the film of a mark with horns has both on every part of it: the logo or the bolt, and the horns in their own colour
    const drawn = theme === 'legacy' ? [] : await row('l3').locator('.em-film').evaluate(async (el) => {
      const img = new Image()
      for (let i = 0; i < 50 && !el.style.backgroundImage; i++) await new Promise((r) => setTimeout(r, 100))
      img.src = el.style.backgroundImage.slice(5, -2)
      await img.decode()
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      const px = img.height
      return [0, 15, 30, 45, 55, 60, 88].map((f) => {
        const d = g.getImageData(f * px, 0, px, px).data
        const seen = new Set()
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 230) { n++; seen.add([d[i], d[i + 1], d[i + 2]].map((v) => v >> 5).join()) }
        return { f, n, colours: seen.size }
      })
    })
    check(drawn.every((x) => x.n > 12 && x.colours >= 2), `${tag}: a working mark with horns is drawn in every state (${JSON.stringify(drawn)})`)
    check((await win.locator('.agc-strip').count()) === 0, `${tag}: with the card in sight there is no line above the composer`)
    await shot('running')
    if (process.env.GIF) {
      const dir = path.join(shots, 'frames')
      fs.mkdirSync(dir, { recursive: true })
      const script = {
        12: () => L1({ now: 'Search "stock.reserve"', tools: 13, tokens: 35_000 }),
        30: () => L2({ now: '$ npm test -- checkout --reporter=dot', tools: 6, tokens: 29_900 }),
        45: () => L3({ now: 'Click "Pay now"', tools: 8, tokens: 20_100 }),
        62: () => L1({ state: 'done', endedAt: Date.now(), now: undefined, tools: 14, tokens: 36_200 }, 'done', 'Two orders can reserve the same last item: `reserve()` reads the stock before the lock.'),
        85: () => L3({ now: 'The error under the card number is cut off', tools: 9, tokens: 21_000 })
      }
      const t0 = Date.now()
      for (let i = 0; i < 110; i++) {
        if (script[i]) await event(item(script[i]()))
        fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.png`), await picture())
        await pause(Math.max(0, (i + 1) * 100 - (Date.now() - t0)))
      }
      console.log('gif frames in', Date.now() - t0, 'ms')
    }
    // one asks the user, one ends, one goes on
    await event(
      { type: 'permission', sessionId: 'live', request: { id: 'ask1', agent: 'x2', toolName: 'Bash', title: '$ npm test -- checkout --update', detail: 'npm test -- checkout --update', canAllowForSession: true } },
      item(L1({ state: 'done', endedAt: at + 26_000, now: undefined, tools: 14, tokens: 36_200 }, 'done', 'Two orders can reserve the same last item: `reserve()` reads the stock before the lock.'))
    )
    await win.waitForSelector('.permission')
    check((await state('l2')) === 'waiting' && (await state('l1')) === 'done' && (await state('l3')) === 'running', `${tag}: the agent that asks waits, the finished one is done, the third goes on`)
    check(/Two orders can reserve/.test(await row('l1').innerText()), `${tag}: a finished row says the start of its answer`)
    check(/Run the checkout tests/.test(await win.locator('.agc-asking').innerText()), `${tag}: the request says which agent asks`)
    const order = await win.locator('.agc > .agc-row').evaluateAll((els) => els.map((e) => e.dataset.item).join())
    check(order === 'l1,l2,l3', `${tag}: the rows stay in the order they were started (${order})`)
    await bottom()
    await shot('parallel')
    await event({ type: 'permissionResolved', sessionId: 'live', requestId: 'ask1' })
    // the conversation goes on below: the card leaves the screen, one line above the composer leads back
    await event(item({ kind: 'assistant', id: 'a9', text: Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}: meanwhile I read the page that lists the orders.`).join('\n\n') }))
    await pause(300)
    await bottom()
    await until(win.waitForSelector('.agc-strip'), 'agents out of sight show above the composer')
    await shot('away')
    await win.locator('.agc-strip').click()
    await until(win.waitForSelector('.agc-strip', { state: 'detached', timeout: 5000 }), 'a click goes to them')
    // a card opened while its agent works stays open when it ends
    await hit('l3').click()
    await win.waitForSelector('.agent-view')
    await event(item(L3({ state: 'done', endedAt: at + 60_000, now: undefined }, 'done', 'The page is clear, one error text is cut off.')), item(L2({ state: 'stopped', endedAt: at + 60_000, now: undefined }, 'error')), { type: 'status', sessionId: 'live', status: 'idle' })
    await win.waitForSelector('.agent-view .msg-assistant:has-text("one error text")')
    check((await state('l3')) === 'done' && (await state('l2')) === 'stopped', `${tag}: an open card follows its agent to the end`)
    await hit('l3').click()

    // ---- how they ended, from the notes kept with the chat
    await open('How the last checks ended')
    check((await state('e1')) === 'done' && (await state('e2')) === 'failed' && (await state('e3')) === 'stopped', `${tag}: done, failed and stopped are told apart after a restart`)
    await shot('finished')
    await hit('e1').click()
    await win.waitForSelector('.agc-row[data-item="e1"] .agent-view .msg-assistant')
    const answer = await row('e1').locator('.agent-view').innerText()
    check(/212 links checked/.test(answer) && !/agentId|subagent_tokens/.test(answer), `${tag}: opened with no file left, it still has the prompt and the answer, without the engine's own notes`)
    await hit('e2').click()
    await pause(300)
    await win.locator('.messages').evaluate((el) => (el.scrollTop = 0))
    await shot('expanded-kept')
    await hit('e1').click()
    await hit('e2').click()

    // ---- a chat saved before there were notes: Claude Code's files say it
    await open('Where the group list lives')
    await until(win.waitForFunction(() => /Sonnet 5\.5/.test(document.querySelector('.agc-row')?.textContent || '')), 'an old chat finds its agent by the call that started it')
    await hit('toolu_old1').click()
    await win.waitForSelector('.agent-view .agent-older')
    await pause(400)
    const shown = await win.locator('.agent-view .msg-assistant').count()
    check(shown > 0 && shown < 70, `${tag}: the activity opens on its latest part (${shown} answers)`)
    await shot('expanded')
    await win.locator('.agent-view').hover()
    for (let k = 0; k < 12; k++) await win.mouse.wheel(0, -2000)
    await win.locator('.agent-older').click()
    await until(win.waitForFunction((n) => document.querySelectorAll('.agent-view .msg-assistant').length > n, shown), 'Earlier loads the older items')
    await hit('toolu_old1').click()

    // ---- a workflow: its agents are in sight while it runs
    await open('Read the groups')
    await event({ type: 'status', sessionId: 'flow', status: 'running' }, { type: 'item', sessionId: 'flow', item: tool('w1', 'Workflow', 'Workflow', { script: "export const meta = { name: 'read-groups' }" }, 'Started wf_demo01-abc', 'done', { agent: { key: 'tw', state: 'running', background: true, startedAt: Date.now() - 90_000 } }) })
    await win.waitForSelector('.agc-flow .agc-row')
    check((await win.locator('.agc-flow .agc-row').count()) === 5 && (await win.locator('.agc-phase-head').count()) === 2, `${tag}: a running workflow shows its agents by phase`)
    check((await win.locator('.agc-flow .agc-row[data-state="failed"]').count()) === 1, `${tag}: the failed one is told apart`)
    await shot('workflow')
    if (theme === THEMES[0] && width === WIDTHS[0]) {
      finishFlow()
      await until(win.waitForFunction(() => document.querySelector('.agc-row[data-item="wf_demo01-abc/aread4"]')?.dataset.state === 'done'), 'a result in the journal turns its row done')
    }
    await event({ type: 'status', sessionId: 'flow', status: 'idle' })

    const hintless = await win.evaluate(() => [...document.querySelectorAll('.agc button')].filter((b) => !b.title && !b.hasAttribute('aria-description')).length)
    check(hintless === 0, `${tag}: every button has a hover text (${hintless} without)`)
    const wide = await win.evaluate(() => [...document.querySelectorAll('.agc *')].filter((e) => !e.closest('.em-window') && e.getBoundingClientRect().right > e.closest('.agc').getBoundingClientRect().right + 1).length)
    check(wide === 0, `${tag}: nothing runs out of a card (${wide})`)

    // ---- sessions and questions to another model are not agents: they stay steps
    await open('Ship the new login')
    check((await win.locator('.agc').count()) === 0 && (await win.locator('.steps').count()) === 1, `${tag}: started sessions and ask_model have no agent card`)

    // ---- the other engines
    await open('Codex with helpers')
    check((await win.locator('.agc > .agc-row[data-state="done"]').count()) === 2 && /Two totals on page 4/.test(await row('c1').innerText()), `${tag}: Codex agents have cards too`)
    await shot('codex')
    await open('OpenCode with a helper')
    const o1 = await row('o1').innerText()
    check(/Find the plugin registry/.test(o1) && /explore/.test(o1) && /lists them all/.test(o1), `${tag}: an OpenCode agent has a card`)
  }
} catch (err) {
  console.error(err)
  failed++
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
