// The model works on the app for the user, in the built app on the mock model with the real Claude Code: an ordinary setting changes at
// once and is undone from the chat, a safety one waits for a click on the card, text from a file changes nothing, Jolty's own file is not
// edited by hand, and the Settings page has the switches and the history, in every theme and size. Its own data dir, home and mock
// (MOCK_PORT, default 8867), a window off screen; stops what it started. Shots go to SHOTS_DIR.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { _electron as electron } from 'playwright-core'

const port = Number(process.env.MOCK_PORT || 8867)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-access-ui-'))
const [data, home, project] = ['data', 'home', 'project'].map((d) => path.join(root, d))
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, project, shots, path.join(home, '.claude'), path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const account = (id, name) => ({ id, name, engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], vision: false, color: '#e0a23b' })
write('profiles.json', [account('mock', 'Mock')])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'en', theme: 'volt', lastProfileId: 'mock', lastCwd: project, newChatFolder: 'last', mascot: false, lowPower: 'off', learningLoop: false, askEffort: false, lastComposer: { mode: 'full' } })
fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{\n  "language": "English"\n}\n')
const log = path.join(root, 'mock.log')
const mock = spawn('python', [path.resolve('test/mocks/mock_anthropic.py'), String(port), log], { stdio: 'ignore', windowsHide: true, env: { ...process.env, LOG_ALL: '1' } })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: home, USERPROFILE: home, APPDATA: path.join(root, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
for (const k of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(k)) delete env[k]

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
const until = async (fn, what, ms = 60000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true
    await pause(100)
  }
  check(false, `timed out: ${what}`)
  return false
}
const tool = (name, args) => `RUN_MCP=mcp__jolty__${name} MCP_ARGS=${JSON.stringify(args)}`
let app, win
const box = '.composer textarea'
const idle = () => until(() => win.evaluate(() => !document.querySelector('.composer .stop-kbd')), 'turn end')
/** Sends and does not wait for the end: a card may come up. */
const post = async (text) => {
  await win.fill(box, text)
  await win.keyboard.press('Enter')
}
const say = async (text) => {
  const n = await win.locator('.msg-assistant').count()
  await post(text)
  await until(async () => (await win.locator('.msg-assistant').count()) > n, `answer to ${text.slice(0, 50)}`)
  await idle()
  await pause(300)
}
/** nothing of `sel` leaves its box or the window, and nothing scrolls sideways */
const spills = (sel) =>
  win.evaluate((s) => {
    const out = []
    for (const card of document.querySelectorAll(s)) {
      const r = card.getBoundingClientRect()
      if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`card ${r.left} ${r.right}`)
      for (const e of card.querySelectorAll('*')) {
        const q = e.getBoundingClientRect()
        if (q.width && (q.left < r.left - 1 || q.right > r.right + 1) && !e.closest('pre.chg-value')) out.push(`${e.className || e.tagName} ${Math.round(q.left)}-${Math.round(q.right)} in ${Math.round(r.left)}-${Math.round(r.right)}`)
      }
    }
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page ${document.documentElement.scrollWidth}`)
    return out
  }, sel)
/** the lowest WCAG contrast of the texts in `sel` against the fill of the theme */
const contrast = (sel) =>
  win.evaluate((s) => {
    const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number)
    const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
    const card = document.querySelector(s)
    const probe = document.createElement('i')
    probe.style.cssText = `background:var(${document.documentElement.dataset.theme === 'volt' ? '--s2' : '--glass-bar-solid'})`
    card.append(probe)
    const back = lum(rgb(getComputedStyle(probe).backgroundColor))
    probe.remove()
    return Math.min(...[...card.querySelectorAll('b, p, span, .chg-what, .chg-value, .chg-file')].filter((e) => e.textContent.trim() && !e.closest('button')).map((e) => {
      const l = lum(rgb(getComputedStyle(e).color))
      return +((Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05)).toFixed(2)
    }))
  }, sel)
const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [a, b]) => { const x = BrowserWindow.getAllWindows()[0]; x.setMinimumSize(300, 400); x.setSize(a, b) }, [w, h])
  const phone = w < 600
  await win.evaluate((p) => { document.documentElement.classList.toggle('remote', p); document.querySelector('.app')?.classList.toggle('no-sidebar', p) }, phone)
  await pause(450)
}
const everywhere = async (name, sel) => {
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await until(() => win.evaluate((t) => document.documentElement.dataset.theme === t, theme), `theme ${theme}`, 8000)
    await pause(500)
    const c = await contrast(sel)
    check(c >= 4.5, `${name}, ${theme}: contrast ${c}`)
    for (const [w, h] of [[1320, 900], [820, 620], [390, 800], [320, 568]]) {
      await size(w, h)
      const bad = await spills(sel)
      check(!bad.length, `${name}, ${theme} ${w}: fits ${bad.slice(0, 3).join('; ')}`)
      await win.locator(sel).last().scrollIntoViewIfNeeded()
      await win.screenshot({ path: path.join(shots, `${name}-${theme}-${w}.png`) })
    }
  }
  await size(1320, 900)
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }))
  await pause(400)
}

try {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 60000 })
  console.log('electron pid', app.process().pid)
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(-6000, 100); b.setSize(1320, 900) })
  win.setDefaultTimeout(30000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector(box, { timeout: 60000 })
  await pause(700)

  // ---- an ordinary setting: at once, on screen, with undo
  await say(`Make it light ${tool('jolty_settings', { action: 'set', key: 'theme', value: 'frost', reason: 'You asked for the light look.' })}`)
  check(settings().theme === 'frost', 'the theme is saved')
  check(await until(() => win.evaluate(() => document.documentElement.dataset.theme === 'frost'), 'the window follows', 8000), 'the window has the new theme without a reload')
  const line = win.locator('.chg-line').last()
  await line.locator('.chg-undo').waitFor()
  check(/Theme: .*frost/i.test(await line.innerText()), `the line in the chat: ${(await line.innerText()).replace(/\n/g, ' ')}`)
  await win.screenshot({ path: path.join(shots, 'line.png') })
  await line.locator('.chg-undo').click()
  await line.locator('.chg-undone').waitFor()
  check(settings().theme === 'volt', 'undo in the chat puts the old theme back')

  // ---- a safety setting: the card, in "No permissions" mode too; a no holds, also when asked again in the same turn
  await post(`Work freely on pages ${tool('jolty_settings', { action: 'set', key: 'siteTrust', value: 'free', reason: 'You asked for fewer questions in the browser.' })}`)
  await win.waitForSelector('.chg-ask')
  check(await win.locator('.chg-ask .btn.primary').isDisabled(), 'the yes cannot be pressed the moment the card appears')
  check(settings().siteTrust === undefined, 'nothing changed while the card waits')
  check(/How freely/.test(await win.locator('.session-item').first().innerText()), 'the list names the setting as the Settings page does')
  check((await win.locator('.chg-ask button:not([title])').count()) === 0, 'both buttons have a hint')
  await everywhere('ask', '.chg-ask')
  await win.locator('.chg-ask .btn.danger').click()
  await win.locator('.chg-ask').waitFor({ state: 'detached' })
  await idle()
  check(settings().siteTrust === undefined, 'no: it stays as it was')
  await post(`Yes, do it ${tool('jolty_settings', { action: 'set', key: 'siteTrust', value: 'free' })}`)
  await win.waitForSelector('.chg-ask .btn.primary:not([disabled])')
  await win.locator('.chg-ask .btn.primary').click()
  await until(() => settings().siteTrust === 'free', 'the click applies it', 10000)
  await idle()
  check(true, 'yes: applied')

  // ---- an engine's file
  await post(`Add the docs server ${tool('engine_config', { action: 'set', engine: 'claude', key: 'permissions.allow', value: '["Bash(npm test)"]', reason: 'So tests run without a question.' })}`)
  await win.waitForSelector('.chg-ask .chg-risk')
  check((await win.locator('.chg-ask .chg-file').innerText()).startsWith(home), 'the card names the file, in the temporary home')
  await win.screenshot({ path: path.join(shots, 'ask-engine.png') })
  await pause(900)
  await win.locator('.chg-ask .btn.primary').click()
  const engineFile = path.join(home, '.claude', 'settings.json')
  await until(() => /npm test/.test(fs.readFileSync(engineFile, 'utf8')), 'the file is changed', 10000)
  await idle()
  check(fs.readdirSync(path.dirname(engineFile)).some((f) => /^settings\.json\.bak-/.test(f)), 'a dated copy is next to it')

  // ---- its own file, by hand: refused without a question, in the freest mode
  const own = path.join(data, 'settings.json').replace(/\\/g, '/')
  const was = fs.readFileSync(own, 'utf8')
  await say(`Write it yourself RUN_WRITE WRITE_LINES=2 WRITE_TO=${own}`)
  check(fs.readFileSync(own, 'utf8') === was, "Jolty's settings file is not written by hand")
  await say(`Another file RUN_WRITE WRITE_LINES=2 WRITE_NAME=mine.txt`)
  check(fs.existsSync(path.join(project, 'mine.txt')), 'other files are written as before')

  // ---- the page in Settings, opened by the model
  await say(`Name it ${tool('jolty_app', { action: 'rename_chat', name: 'A much longer name for this conversation about the look of the app and its settings' })}`)
  await post(`Show me ${tool('jolty_app', { action: 'open', page: 'settings', tab: 'access' })}`)
  await win.waitForSelector('.acc-groups')
  await win.waitForSelector('.chg-row')
  check(true, 'the model opens the page on its tab')
  check((await win.locator('.acc-group').count()) === 11 && (await win.locator('.acc-group:not([title])').count()) === 0, 'a switch with a hint for each group')
  await everywhere('page', '.card:has(.acc-groups)')
  await everywhere('history', '.card:has(.chg-list)')
  await win.emulateMedia({ reducedMotion: 'reduce' })
  check(parseFloat(await win.locator('.chg-row-main').first().evaluate((e) => getComputedStyle(e).transitionDuration)) < 0.01, 'reduced motion: no fade')
  await win.emulateMedia({ reducedMotion: null })
  const row = win.locator('.chg-row', { hasText: 'How freely' }).last()
  await row.locator('.chg-undo').click()
  await row.locator('.chg-undone').waitFor()
  check(settings().siteTrust === undefined, 'undo in Settings takes the safety change back')
  await win.locator('.acc-group input').first().uncheck()
  await until(() => settings().modelAccess?.settings === false, 'the switch is saved', 8000)

  // ---- switched off: gone for a new chat, tools and words
  await win.keyboard.press('Control+n')
  await win.waitForSelector('.welcome')
  await pause(500)
  await say('hello there')
  const last = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).at(-1)
  check(!last.includes('jolty_settings') && last.includes('jolty_app'), 'a group that is off leaves the request of a new chat')
  check(!errors.length, `no page errors ${errors.slice(0, 2).join(' ')}`)
} catch (e) {
  check(false, String(e?.stack || e))
  await win?.screenshot({ path: path.join(shots, 'failed.png') }).catch(() => undefined)
} finally {
  await app?.close().catch(() => undefined)
  mock.kill()
  await pause(800)
  if (!process.env.KEEP) for (const d of [data, home, project, path.join(root, 'electron')]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  console.log(failed ? `${failed} failed` : 'all passed', shots)
  process.exit(failed ? 1 : 0)
}
