// An update while things run: the button asks and shows what works, "when it is done" cuts nothing and can be taken back, and
// what was open, written and not yet said is there after the restart; "restart now" and closing the window say what stops.
// One hidden window, a mock model behind the real engine and an updater that installs nothing.
// Env: SHOTS (folder), THEMES=volt,glass,frost (pictures of each), LANGUAGE (en).
import './tmp-root.mjs'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-update-'))
const shots = process.env.SHOTS
const themes = (process.env.THEMES || 'volt').split(',')
const language = process.env.LANGUAGE || 'en'
const port = 8863
const json = (name, v) => fs.writeFileSync(path.join(data, name), JSON.stringify(v))
json('profiles.json', [{ id: 'p1', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], color: '#e0a23b' }])
json('secrets.json', { p1: { enc: false, value: 'sk-mock' } })
json('settings.json', { language, theme: themes[0], mascot: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true, keepRunning: false, newChatFolder: 'last', lastCwd: data, lastProfileId: 'p1' })
const meta = (id, title, at) => ({ id, profileId: 'p1', engine: 'claude', cwd: data, title, permissionMode: 'full', createdAt: at, updatedAt: at })
json('sessions.json', [meta('s1', 'Alpha chat', 2), meta('s2', 'Beta chat', 1)])
fs.mkdirSync(path.join(data, 'transcripts'))
for (const [id, name] of [['s1', 'Alpha'], ['s2', 'Beta']]) json(`transcripts/${id}.json`, [{ kind: 'user', id: 'u1', text: `hello ${name}` }, { kind: 'assistant', id: 'a1', text: `Hi from ${name}.` }])
const notes = path.join(data, 'notes.txt')
fs.writeFileSync(notes, 'some notes')
const installed = path.join(data, 'installed.txt')

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, fn, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await pause(200)
  }
  console.log(`  waited ${ms} ms for: ${what}`)
  return false
}
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed++
}
const mock = spawn('python', ['-I', path.resolve('test/mocks/mock_anthropic.py'), String(port)], { stdio: 'ignore' })
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1', JOLTY_TEST_AT: '-20000,-20000', JOLTY_TEST_QUIT_ASK: '1' }
delete env.ELECTRON_RUN_AS_NODE

let app, win, proc
/** one run of Jolty, with a new version downloaded; the "installer" writes a file and ends the app, as the real one does */
async function open() {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
  proc = app.process()
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: -20000, y: -20000, width: 1300, height: 900 }))
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await app.evaluate(({ app: a }, file) => {
    const load = process.getBuiltinModule('node:module').createRequire(a.getAppPath() + '/out/main/index.js')
    const { autoUpdater } = load('electron-updater')
    // no real installer can start from here, whichever way the app ends
    autoUpdater.doInstall = () => false
    a.once('quit', () => process.getBuiltinModule('node:fs').writeFileSync(file + '.onquit', String(autoUpdater.autoInstallOnAppQuit)))
    autoUpdater.quitAndInstall = () => {
      process.getBuiltinModule('node:fs').appendFileSync(file, 'x')
      a.exit(0)
    }
    autoUpdater.emit('update-downloaded', { version: '9.9.9' })
  }, installed)
  await win.waitForSelector('.update-pill')
}
const chat = async (title) => {
  await win.locator('.session-item', { hasText: title }).first().click()
  await win.waitForFunction((t) => document.querySelector('.chat-title')?.textContent === t, title)
}
const box = () => win.locator('.composer textarea')
const say = async (title, text) => {
  await chat(title)
  await box().fill(text)
  await box().press('Enter')
  await until(`${title} to work`, async () => (await holds()).some((h) => h.title === title))
}
const installs = () => (fs.existsSync(installed) ? fs.readFileSync(installed, 'utf8').length : 0)
const exited = (ms) => until('Jolty to close', () => proc.exitCode !== null, ms)
const transcript = (id) => JSON.parse(fs.readFileSync(path.join(data, 'transcripts', `${id}.json`), 'utf8'))
const status = () => win.evaluate(() => window.jolty.updates.status())
const holds = () => win.evaluate(() => window.jolty.updates.holds())
/** processes whose command line has the mark, by the system and not by Jolty */
const alive = (mark) => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '${mark}' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { $_.ProcessId }) -join ' '`], { encoding: 'utf8' }).trim()
const shot = async (name) => {
  if (!shots) return
  for (const theme of themes)
    for (const [size, width] of [['wide', 1300], ['narrow', 620]]) {
      await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setBounds({ x: -20000, y: -20000, width: w, height: 760 }), width)
      await pause(900)
      await win.screenshot({ path: path.join(shots, `${name}-${theme}-${size}.png`) })
    }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: -20000, y: -20000, width: 1300, height: 900 }))
  await pause(300)
}
const dialog = async () => {
  await win.locator('.update-pill').click()
  await win.waitForSelector('.upd-modal')
}

try {
  // ---- when it is done
  await open()
  await dialog()
  check((await win.locator('.upd-holds').count()) === 0 && (await win.locator('.upd-actions .btn').count()) === 2, 'nothing runs: a plain question')
  await shot('free')
  await win.keyboard.press('Escape')
  await until('the dialog to close', async () => !(await win.locator('.upd-modal').count()), 3000)
  await say('Alpha chat', 'RUN_STREAM=2400 long answer please')
  await say('Beta chat', 'RUN_MCP=Bash MCP_ARGS={"command":"sleep 21","description":"slow build","run_in_background":true}')
  await until('the background command', async () => (await holds()).some((h) => h.kind === 'background'), 90000)
  await box().fill('half a sentence')
  await win.locator('input[type=file]').setInputFiles(notes)
  await win.waitForSelector('.attachment-file')
  await dialog()
  const rows = await win.locator('.upd-holds li').allTextContents()
  check(rows.length === 2 && rows.some((r) => r.startsWith('Alpha chat')) && rows.some((r) => r.startsWith('Beta chat')), `the dialog names what works: ${JSON.stringify(rows)}`)
  await shot('busy')
  await win.locator('.upd-actions .primary').click()
  await win.waitForSelector('.update-pill.waits')
  await shot('waits')
  await win.locator('.update-pill').click()
  await win.locator('.upd-actions .primary').click()
  check(await until('the wait to end', async () => !(await status()).waiting, 3000), 'the wait can be taken back')
  await dialog()
  await win.locator('.upd-actions .primary').click()
  check(await until('the countdown', async () => Boolean((await status()).waiting?.at), 120000), 'the countdown starts when everything is quiet')
  const text = transcript('s1').findLast((i) => i.kind === 'assistant').text
  check(text.includes('Part 2388'), 'the long answer was not cut')
  await win.waitForSelector('.upd-bar')
  await shot('countdown')
  // another message during the countdown: it waits again
  await say('Alpha chat', 'RUN_STREAM=300 one more thing')
  check(await until('the countdown to go', async () => !(await status()).waiting?.at, 8000), 'a new message takes the countdown away')
  await chat('Beta chat')
  check(await exited(120000), 'then it restarts by itself')
  check(installs() === 1, `the installer started once (${installs()})`)

  // ---- after the restart
  await open()
  await win.waitForFunction(() => document.querySelector('.chat-title')?.textContent === 'Beta chat', undefined, { timeout: 10000 }).catch(() => undefined)
  check((await win.locator('.chat-title').textContent()) === 'Beta chat', 'the chat that was open is open')
  check((await box().inputValue()) === 'half a sentence' && (await win.locator('.attachment-file').count()) === 1, 'the unsent text and its file are back')
  check(!transcript('s1').some((i) => i.kind === 'notice') && !transcript('s2').some((i) => i.kind === 'notice'), 'nothing was cut, so nothing is said in the chats')

  // ---- now, with an answer under way and a command that would outlive it
  const mark = `jolty-update-${process.pid}`
  await box().fill(`RUN_MCP=Bash MCP_ARGS={"command":"node -e 'setTimeout(()=>{},300000)' ${mark}","description":"server","run_in_background":true}`)
  await box().press('Enter')
  await until('the background command', async () => (await holds()).some((h) => h.kind === 'background'), 90000)
  check(alive(mark) !== '', 'the command of the model runs')
  if (process.env.DBG) console.log(execFileSync('powershell', ['-NoProfile', '-Command', `$a=Get-CimInstance Win32_Process; $n=@(${alive(mark).split(' ').join(',')}); while($n.Count){ $m=@(); foreach($i in $n){ $q=$a | ? ProcessId -eq $i; if($q){ '{0} <- {1} {2}' -f $q.ProcessId,$q.ParentProcessId,$q.Name; $m+=$q.ParentProcessId } else { "$i gone" } }; $n=$m | select -Unique }`], { encoding: 'utf8' }), 'jolty', proc.pid)
  await say('Alpha chat', 'RUN_STREAM=3000 a very long answer')
  // the first words are there: from here on there is an answer to cut
  await until('the answer', () => win.evaluate(() => document.body.innerText.includes('Part 0')), 90000)
  await pause(1500)
  await dialog()
  await win.locator('.upd-actions .btn').nth(1).click()
  check(await exited(45000), 'restart now does not wait')
  check(installs() === 2, `the installer started once more (${installs()})`)
  const left = alive(mark)
  check(left === '', `nothing the models started is left running (${left || 'none'})`)
  for (const pid of left.split(' ').filter(Boolean)) spawn('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' })

  // ---- closing the window
  await open()
  // written a moment after the start
  const notices = () => transcript('s1').filter((i) => i.kind === 'notice')
  await until('the notice', () => notices().length > 0, 8000)
  const said = notices()
  check(said.length === 1 && said[0].level === 'warn', `the chat that was cut says so, once ${JSON.stringify(said)}`)
  check(transcript('s1').some((i) => i.kind === 'assistant' && i.text.includes('Part 0') && !i.text.includes('Part 2988')), 'and keeps what was written')
  await say('Alpha chat', 'RUN_STREAM=800 again')
  await until('the answer', async () => (await holds()).some((h) => h.kind === 'working'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await win.waitForSelector('.upd-modal')
  await shot('quit')
  await win.locator('.upd-actions .btn').first().click()
  await pause(500)
  check(proc.exitCode === null && !(await win.locator('.upd-modal').count()), 'closing the window asks first, and can be taken back')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await win.waitForSelector('.upd-modal')
  await win.locator('.upd-actions .primary').click()
  check(await until('the wait', async () => (await status()).waiting?.mode === 'quit', 3000), 'it closes when the work is done')
  check(await exited(120000), 'and it did')
  check(transcript('s1').findLast((i) => i.kind === 'assistant').text.includes('Part 792'), 'with the answer whole')

  // ---- closing twice without an answer, while something works
  await open()
  await say('Alpha chat', 'RUN_STREAM=3000 once more')
  const close = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => undefined)
  await close()
  await win.waitForSelector('.upd-modal')
  await pause(3500)
  await close()
  check(await exited(45000), 'closing a second time closes')
  check(fs.readFileSync(installed + '.onquit', 'utf8') === 'false', 'but installs nothing over work')
} catch (e) {
  console.log('FAIL', e.stack || e.message)
  failed++
} finally {
  if (proc && proc.exitCode === null) {
    await Promise.race([app.close().catch(() => undefined), pause(10000)])
    if (proc.exitCode === null) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
  }
  mock.kill()
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(failed ? `${failed} failed` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
