// The thinking level asked once per model, and a chat started without a project (main/projects.ts), in the built app on the mock
// model with the real Claude Code. Its own data dir, home and mock (MOCK_PORT, default 8861), a window off screen; stops what it started.
// Shots of the question, the new chat and the settings go to SHOTS_DIR, for every theme and width.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { _electron as electron } from 'playwright-core'

const port = Number(process.env.MOCK_PORT || 8861)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-effproj-'))
const data = path.join(root, 'data')
const byHand = path.join(root, 'chosen-by-hand')
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, byHand, shots, path.join(root, 'home'), path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['five', 'three', 'plain'], vision: false, color: '#e0a23b' }])
write('secrets.json', { mock: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'en', lastProfileId: 'mock', lastCwd: byHand, mascot: false, lowPower: 'off', learningLoop: false })
const MODELS = [
  { id: 'five', label: 'Five levels', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'three', label: 'Three levels', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: 'plain', label: 'No levels' }
]
const general = path.join(data, 'projects')
const log = path.join(root, 'mock.log')
const mock = spawn('python', [path.resolve('test/mocks/mock_anthropic.py'), String(port), log], { stdio: 'ignore', windowsHide: true, env: { ...process.env, LOG_ALL: '1' } })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), APPDATA: path.join(root, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
for (const k of Object.keys(env)) if (/^(ANTHROPIC|CLAUDE)/.test(k)) delete env[k]

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const json = (f) => JSON.parse(fs.readFileSync(path.join(data, f), 'utf8'))
const sessions = () => { try { return json('sessions.json').sort((a, b) => b.createdAt - a.createdAt) } catch { return [] } }
const requests = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.stream)
const until = async (fn, what, ms = 60000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true
    await pause(100)
  }
  check(false, `timed out: ${what}`)
  return false
}
let app, win, proc
const start = async () => {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 60000 })
  proc = app.process()
  console.log('electron pid', proc.pid)
  win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, ipcMain }, models) => {
    BrowserWindow.getAllWindows()[0].setPosition(-6000, 100)
    ipcMain.removeHandler('profiles:models')
    ipcMain.handle('profiles:models', () => models)
  }, MODELS)
  win.setDefaultTimeout(30000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.reload()
  await win.waitForSelector('.composer textarea')
  await pause(700)
}
const box = '.composer textarea'
const newChat = async () => {
  await win.keyboard.press('Control+n')
  await win.waitForSelector('.welcome')
  await pause(500)
}
const idle = () => until(() => win.evaluate(() => !document.querySelector('.composer .stop-kbd')), 'turn end')
const say = async (text) => {
  const n = await win.locator('.msg-assistant').count()
  await win.fill(box, text)
  await win.keyboard.press('Enter')
  await until(async () => (await win.locator('.msg-assistant').count()) > n, `answer to ${text.slice(0, 40)}`)
  await idle()
  await pause(400)
}
const pickModel = async (label) => {
  await win.locator('.picker-model .picker-btn').click()
  await win.locator('.picker-group', { hasText: 'Mock' }).locator('.picker-opt', { hasText: label }).click()
  await pause(500)
}
const use = (args) => `RUN_MCP=mcp__jolty__project_folder MCP_ARGS=${JSON.stringify(args)}`
const asking = () => win.locator('.effort-ask').count()

try {
  await start()
  // ---- the first chat ever: no project chosen, no level chosen
  check(/picks or creates the project/.test(await win.locator('.welcome .context').innerText()), 'the new chat is on the automatic project, though a folder was chosen before')
  check(!fs.existsSync(general), 'the general folder is not made before a chat needs it')
  check((await asking()) === 1, 'the level is asked')
  check((await win.locator('.ea-chip').allInnerTexts()).join().toLowerCase() === 'auto,low,medium,high,xhigh,max', 'one button per level, and auto')
  check((await win.locator('.ea-chip:not([title]), .ea-chip[title=""], .cwd-btn:not([title])').count()) === 0, 'every button has a hint')

  const sig = async (name) => win.screenshot({ path: path.join(shots, `${name}.png`) })
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await pause(500)
    for (const w of [1320, 700, 390, 320]) {
      const phone = w < 600
      await app.evaluate(({ BrowserWindow }, ww) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 400); b.setSize(ww, 800) }, w)
      await win.evaluate((p) => { document.documentElement.classList.toggle('remote', p); document.querySelector('.app')?.classList.toggle('no-sidebar', p) }, phone)
      await pause(500)
      await sig(`ask-${theme}-${w}`)
      const bad = await win.evaluate(() => {
        const c = document.querySelector('.composer').getBoundingClientRect()
        const out = [...document.querySelectorAll('.ea-chip, .ea-text')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < c.left || r.right > c.right + 0.5 || r.bottom > innerHeight })
        return out.length
      })
      check(bad === 0, `${theme} ${w}: the question fits the box`)
      check(await win.evaluate(() => { const b = document.querySelector('.ea-text b'); return b.scrollWidth <= b.clientWidth }), `${theme} ${w}: the question is not cut`)
      if (phone) check(await win.evaluate(() => [...document.querySelectorAll('.ea-chip')].every((e) => e.getBoundingClientRect().height >= 43)), `${theme} ${w}: finger-sized buttons`)
    }
  }
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }))
  await win.evaluate(() => { document.documentElement.classList.remove('remote'); document.querySelector('.app')?.classList.remove('no-sidebar') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 860))
  await pause(500)

  const first = `Make a recipe site ${use({ name: 'recipe-site', create: true })}`
  await win.fill(box, first)
  await win.keyboard.press('Enter')
  await pause(400)
  check(sessions().length === 0 && (await win.inputValue(box)) === first, 'Enter without a level keeps the message in the box')
  check(await win.evaluate(() => document.activeElement?.classList.contains('ea-chip')), 'the levels have the keyboard')
  await sig('ask-held')
  await win.keyboard.press('Escape')
  check(await win.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'Escape goes back to the text')
  await win.keyboard.press('Enter')
  await pause(200)
  await win.locator('.ea-chip[data-level="high"]').click()
  await until(async () => (await win.locator('.msg-assistant').count()) > 0, 'the message goes out with the click')
  await idle()
  await pause(500)
  let s = sessions()[0]
  const recipe = path.join(general, 'recipe-site')
  check(s.effort === 'high' && json('settings.json').modelEfforts?.['claude:five'] === 'high', `it runs on the chosen level and it is remembered (${s.effort})`)
  check(requests().some((r) => r.output_config?.effort === 'high'), 'the model was asked with that level')
  check(s.cwd === recipe && s.engineCwd === general && fs.existsSync(recipe), `the chat moved to the project it made (${s.cwd})`)
  check((await win.locator('.session-group-title').allInnerTexts()).some((t) => /recipe-site/i.test(t)), 'the sidebar groups it under the project')
  check(/recipe-site/.test(await win.locator('.chat-header .meta-chip').first().innerText()), 'the header shows the project')
  const intro = requests().find((r) => r.all_text.includes('Make a recipe site'))
  check(intro.all_text.includes('works in the general folder'), 'the model was told how to pick a project')
  check(!(await win.locator('.msg-user').first().innerText()).includes('general folder'), 'the note is not shown in the chat')
  await sig('chat-in-project')

  // ---- the same chat goes on, writes in the project without a question, and survives a restart
  const page = path.join(recipe, 'page.txt')
  await say(`RUN_WRITE WRITE_TO=${page.replaceAll('\\', '/')} WRITE_LINES=3`)
  check(fs.existsSync(page), 'it writes in the project, no permission card')
  check((await asking()) === 0, 'the level is not asked again')
  await app.close()
  await start()
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-user')
  await say('hello again')
  check(requests().at(-1).all_text.includes('Make a recipe site'), 'after a restart the engine still has the conversation')
  s = sessions()[0]

  // fork and undo work on the engine's own files, which stayed in the general folder
  const msgs = json(`transcripts/${s.id}.json`).filter((i) => i.kind === 'user')
  const prev = await win.evaluate(([id, item]) => window.jolty.sessions.branchPreview(id, item), [s.id, msgs[1].id])
  check(prev.exact && prev.restorable === 1, `undo knows the file of that message (${JSON.stringify(prev)})`)
  const fork = await win.evaluate(([id, item]) => window.jolty.sessions.forkAt(id, item), [s.id, msgs[2].id])
  check(fork.exact && fork.meta.cwd === recipe && fork.meta.engineCwd === general, 'a fork is exact and stays in the project')
  const undone = await win.evaluate(([id, item]) => window.jolty.sessions.undoTo(id, item, true), [s.id, msgs[1].id])
  check(undone.exact && !fs.existsSync(page), 'undo takes the file back')
  await win.evaluate((id) => window.jolty.sessions.remove(id), fork.meta.id)

  // ---- a new chat opens on the last model and level, without asking; the next request finds the project
  await newChat()
  check((await asking()) === 0 && /high/i.test(await win.locator('.picker-model .picker-effort').innerText()), 'a new chat opens on the chosen level, nothing asked')
  await say(`Another page ${use({ name: 'Recipe-Site' })}`)
  check(sessions()[0].cwd === recipe && sessions().length === 2, 'an existing project is found whatever the case')
  check(requests().at(-1).all_text.includes('"recipe-site"'), 'the model saw the existing projects')
  await newChat()
  await say(`Clash ${use({ name: 'recipe-site', create: true })}`)
  check(sessions()[0].cwd === general && requests().at(-1).all_text.includes('exists already'), 'a taken name is refused, with the reason')
  await say(`RUN_WRITE WRITE_TO=${path.join(recipe, 'b.txt').replaceAll('\\', '/')} WRITE_LINES=2`)
  check(sessions()[0].cwd === recipe, 'a model that only edits in one project lands there when the turn ends')

  // ---- other models
  await newChat()
  await pickModel('Three levels')
  check((await asking()) === 1 && (await win.locator('.ea-chip').count()) === 3 && (await win.locator('.ea-chip.on').innerText()).toLowerCase() === 'medium', 'another model asks once, on its own default')
  await win.locator('.ea-chip[data-level="low"]').click()
  await pause(300)
  check((await asking()) === 0 && (await win.locator('.msg-user').count()) === 0, 'answering before writing sends nothing')
  await pickModel('No levels')
  check((await asking()) === 0, 'a model without levels asks nothing')
  await pickModel('Five levels')
  check((await asking()) === 0 && /high/i.test(await win.locator('.picker-model .picker-effort').innerText()), 'back on the first model, its level comes back')
  await pickModel('Three levels')
  check(/low/i.test(await win.locator('.picker-model .picker-effort').innerText()), 'and the second keeps its own')

  // ---- a folder chosen by hand works as before
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, byHand)
  await win.locator('.cwd-btn').click()
  await pause(400)
  check(/chosen-by-hand/.test(await win.locator('.welcome .context').innerText()), 'one click and the dialog still choose a folder')
  await sig('folder-by-hand')
  await win.locator('.nav-item', { hasText: 'Settings' }).click()
  await win.waitForSelector('.settings-pane')
  await newChat()
  check(/chosen-by-hand/.test(await win.locator('.welcome .context').innerText()), 'the choice stays with the chat being written through a look at another page')
  await say('plain question')
  s = sessions()[0]
  check(s.cwd === byHand && s.engineCwd === undefined, 'the chat works in the chosen folder')
  check(s.model === 'three' && s.effort === 'low', 'on the model and level last used')
  check(!requests().at(-1).all_text.includes('general folder'), 'and hears nothing about projects')
  await newChat()
  check(/picks or creates/.test(await win.locator('.welcome .context').innerText()), 'the next new chat is automatic again')
  await win.locator('.cwd-btn').click()
  await pause(300)
  await win.locator('.auto-cwd').click()
  await pause(300)
  check(json('settings.json').lastCwd === byHand && /picks or creates/.test(await win.locator('.welcome .context').innerText()), 'back to automatic is one click, and the last folder is not forgotten')
  await win.evaluate(() => window.jolty.app.saveSettings({ newChatFolder: 'last' }))
  await pause(400)
  check(/chosen-by-hand/.test(await win.locator('.welcome .context').innerText()) && (await win.locator('.auto-cwd').count()) === 1, 'set to the last folder: new chats open on it, as before')
  await win.evaluate(() => window.jolty.app.saveSettings({ newChatFolder: 'auto' }))
  await pause(400)

  // ---- sessions nobody watches never wait for an answer
  await win.evaluate(() => window.jolty.app.saveSettings({ modelEfforts: {} }))
  await pause(300)
  check((await asking()) === 1, 'with the choices gone it asks again')
  const lead = await win.evaluate((cwd) => window.jolty.sessions.start({ profileId: 'mock', cwd, model: 'plain', permissionMode: 'full' }), byHand)
  const before = sessions().length
  await win.evaluate(([id, text]) => window.jolty.sessions.send(id, text), [lead.id, 'RUN_MCP=mcp__jolty__start_session MCP_ARGS={"title":"kid","brief":"say hi","model":"five"}'])
  await until(() => sessions().length > before, 'the started session')
  await until(() => requests().some((r) => r.all_text.includes('You have one job')), 'the started session reaches the model')
  const last = json('settings.json')
  check(last.lastModels.mock.model === 'plain', `what a model starts is not "last used" (${last.lastModels.mock.model})`)

  // ---- the switches in Settings
  await win.evaluate(() => window.jolty.app.saveSettings({ askEffort: false, autoProject: false }))
  await newChat()
  check((await asking()) === 0, 'asking switched off: nothing asked')
  check(/chosen-by-hand/.test(await win.locator('.welcome .context').innerText()) && (await win.locator('.auto-cwd').count()) === 0, 'automatic project switched off: the last folder, as before')
  const no = await win.evaluate(() => window.jolty.sessions.start({ profileId: 'mock', cwd: '', autoProject: true, permissionMode: 'autoEdit' }).then(() => '', (e) => String(e)))
  check(no !== '', 'and the main process holds to it')
  await win.evaluate(() => window.jolty.app.saveSettings({ askEffort: true, autoProject: true }))
  await win.locator('.nav-item', { hasText: 'Settings' }).click()
  await win.locator('[role=tab]', { hasText: /models/i }).click()
  await pause(500)
  await sig('settings')
  check((await win.locator('.settings-pane').innerText()).includes(general), 'Settings shows where the general folder is')
  await win.locator('.settings-pane button', { hasText: 'Change folder' }).click()
  await pause(400)
  check((await win.evaluate(() => window.jolty.app.projectsFolder())) === byHand, 'the folder can be changed')
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['C:\\'] }) })
  await win.locator('.settings-pane button', { hasText: 'Change folder' }).click()
  await pause(400)
  check((await win.evaluate(() => window.jolty.app.projectsFolder())) === byHand, 'a whole drive is refused')
} catch (e) {
  failed++
  console.log('ERROR', e)
  await win?.screenshot({ path: path.join(shots, 'error.png') }).catch(() => undefined)
} finally {
  await Promise.race([app?.close().catch(() => undefined), pause(10000)])
  if (proc && proc.exitCode === null) proc.kill()
  mock.kill()
}
console.log(failed ? `${failed} FAILED` : 'all passed', '| shots in', shots, '| run in', root)
process.exitCode = failed ? 1 : 0
