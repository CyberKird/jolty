// Two cards of Settings in the built app: the user's instructions for every conversation, and where models may save files from the browser.
// Its own data dir and home, a window off screen, the folder dialog answered by the test. Shots of both cards in every theme go to SHOTS_DIR.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-instr-ui-')))
const [data, home, folder] = ['data', 'home', 'Reports of 2026'].map((d) => path.join(root, d))
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
for (const d of [data, folder, shots, path.join(home, '.claude'), path.join(root, 'appdata')]) fs.mkdirSync(d, { recursive: true })
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: 'http://127.0.0.1:9', models: ['mock-model'], vision: false, color: '#e0a23b' }])
write('settings.json', { language: 'ro', theme: 'volt', lastProfileId: 'mock', lastCwd: root, newChatFolder: 'last', mascot: false, lowPower: 'off', quickKey: '' })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), HOME: home, USERPROFILE: home, APPDATA: path.join(root, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
let app
try {
  app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron')], env, timeout: 60000 })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const b = BrowserWindow.getAllWindows()[0]
    b.setPosition(-6000, 100)
    b.setSize(1320, 900)
    dialog.showErrorBox = (t, c) => console.error(t, c)
    globalThis.picks = []
    dialog.showOpenDialog = async () => {
      const p = globalThis.picks.shift()
      return p ? { canceled: false, filePaths: [p] } : { canceled: true, filePaths: [] }
    }
  })
  win.setDefaultTimeout(20000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await win.waitForSelector('.composer textarea', { timeout: 60000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'openPage', page: 'settings' }))
  await win.locator('.page-title').waitFor()
  const openTab = async (name) => {
    await win.locator('[role=tab]', { hasText: name }).click()
    await pause(400)
  }

  // ---- instructions
  await openTab('Modele și sesiuni')
  const rules = win.locator('.card', { has: win.locator('b', { hasText: 'Instrucțiuni pentru toate conversațiile' }) })
  const box = rules.locator('textarea')
  const save = rules.locator('button.primary')
  check((await box.inputValue()) === '' && settings().globalInstructions === undefined, 'empty by default')
  check(await save.isDisabled(), 'nothing to save yet')
  await box.fill('Răspunde scurt.\nRulează testele înainte să spui că e gata.')
  check(/^58 din 8000/.test(await rules.locator('span.muted').last().innerText()), `the counter (${await rules.locator('span.muted').last().innerText()})`)
  check(settings().globalInstructions === undefined, 'typing alone saves nothing')
  await save.click()
  await pause(400)
  check(settings().globalInstructions === 'Răspunde scurt.\nRulează testele înainte să spui că e gata.', 'saved, with its line breaks')
  check(await save.isDisabled(), 'and nothing is left to save')
  await box.fill('altceva')
  await rules.locator('button.ghost').click()
  check((await box.inputValue()).startsWith('Răspunde scurt'), 'Cancel brings the saved text back')
  await win.evaluate(() => window.jolty.app.saveSettings({ globalInstructions: 'x\u202ey\u0000' + 'z'.repeat(9000) }))
  await pause(400)
  check(settings().globalInstructions.length <= 8000 && !/[\u0000\u202e]/.test(settings().globalInstructions), 'cleaned and cut on the way in, whoever sends it')
  check((await box.inputValue()).startsWith('xyzz'), 'the card follows a change made elsewhere')
  await box.fill('')
  await save.click()
  await pause(400)
  check(!('globalInstructions' in settings()), 'emptied: gone')
  await box.fill('Răspunde scurt, în română.\nRulează testele înainte să spui că e gata.\nNu folosi liniuțe lungi.')
  await save.click()
  await pause(400)

  // ---- files from the browser
  await openTab('Browser și computer')
  const files = win.locator('.card', { has: win.locator('b', { hasText: 'Fișiere salvate din browser' }) })
  const add = files.locator('button', { hasText: 'Adaugă un folder' })
  const pick = async (p) => {
    await app.evaluate((_e, x) => void globalThis.picks.push(x), p)
    await add.click()
    await pause(400)
  }
  check(!(await files.locator('input[type=checkbox]').isChecked()), 'programs and scripts are off by default')
  await win.evaluate((d) => window.jolty.app.saveSettings({ saveFolders: [d] }), folder)
  check(settings().saveFolders === undefined, 'the page cannot approve a folder by itself')
  await add.click()
  await pause(300)
  check(!settings().saveFolders?.length, 'the dialog closed without a choice: nothing')
  for (const p of [path.parse(root).root, home, '\\\\server\\share']) {
    await pick(p)
    check(!settings().saveFolders?.length, `refused: ${p}`)
  }
  await pick(folder)
  check(settings().saveFolders?.join() === folder && (await files.locator('.pic-folder').count()) === 1, 'a folder picked in the dialog is on the list')
  await pick(folder.toUpperCase())
  check(settings().saveFolders.length === 1, 'the same folder is not there twice')
  await files.locator('input[type=checkbox]').click()
  await pause(300)
  check(settings().saveExecutables === true, 'the switch is saved')
  await files.locator('input[type=checkbox]').click()
  await pause(300)
  check(settings().saveExecutables === false, 'and taken back')

  // ---- every theme and size
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await pause(600)
    for (const [w, h] of [[1320, 900], [820, 620], [390, 800]]) {
      await app.evaluate(({ BrowserWindow }, [a, b]) => {
        const x = BrowserWindow.getAllWindows()[0]
        x.setMinimumSize(300, 400)
        x.setSize(a, b)
      }, [w, h])
      await win.evaluate((p) => document.querySelector('.app')?.classList.toggle('no-sidebar', p), w < 600)
      for (const [tab, card, name] of [['Modele și sesiuni', rules, 'instructions'], ['Browser și computer', files, 'files']]) {
        await openTab(tab)
        const bad = await card.evaluate((c) => {
          const r = c.getBoundingClientRect()
          return [...c.querySelectorAll('*')].filter((e) => { const q = e.getBoundingClientRect(); return q.width && (q.left < r.left - 1 || q.right > r.right + 1) }).map((e) => `${e.tagName}.${e.className}`)
        })
        check(!bad.length, `${name}, ${theme} ${w}: fits ${bad.slice(0, 3)}`)
        await card.evaluate((c) => c.scrollIntoView({ block: 'center' }))
        await pause(250)
        await win.screenshot({ path: path.join(shots, `${name}-${theme}-${w}.png`) })
      }
    }
  }
  check(!errors.length, `no page errors ${errors.slice(0, 2)}`)
  console.log(failed ? `${failed} FAILED` : 'ALL OK', shots)
} catch (e) {
  failed++
  console.error(e)
} finally {
  await app?.close().catch(() => undefined)
  await pause(500)
  if (process.env.SHOTS_DIR) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 })
}
process.exit(failed ? 1 : 0)
