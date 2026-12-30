// The UI polish pieces in a real window: a damaged chat list comes back from its last good copy and the window says so once,
// Settings > Updates and about shows Delete all data and the Diagnostics card (each button says on hover what it does), Copy
// diagnostics puts a cleaned report on the clipboard, and the error card of a part that stopped fits the theme. Per theme
// (THEME=volt|glass|frost, CALM=1 for Reduce motion, LANG_UI=en|ro) at the widths in WIDTHS; screenshots taken by the window itself go to SHOTS_DIR.
// One window on screen 2, shown without focus. Needs no model and never presses Delete (that asks Windows and restarts).
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const THEME = process.env.THEME || 'volt'
const LANG = process.env.LANG_UI || 'en'
const WIDTHS = (process.env.WIDTHS || '1300,900').split(',').map(Number)
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ui-polish-'))
const shots = process.env.SHOTS_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ui-polish-shots-'))
fs.mkdirSync(shots, { recursive: true })

const CALM = process.env.CALM === '1'
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
// the last good chat list is the .bak; sessions.json itself was cut short by a crash
const good = [{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Recovered chat', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]
fs.writeFileSync(path.join(data, 'sessions.json.bak'), JSON.stringify(good))
fs.writeFileSync(path.join(data, 'sessions.json'), '[{"id":"s1","tit')
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: LANG, newChatFolder: 'last', lastCwd: data, theme: THEME, reduceMotion: CALM, mascot: false, lowPower: 'off' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([{ kind: 'user', id: 'u1', text: 'Hello' }, { kind: 'assistant', id: 'a1', text: 'Hi' }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
console.log('electron pid', app.process().pid)
let failed = 0
let width = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${THEME}${CALM ? ' calm' : ''} ${LANG} ${width}] ${what}`)
  if (!ok) failed++
}
const shot = async (name) => {
  await pause(150)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  fs.writeFileSync(path.join(shots, `${THEME}${CALM ? '-calm' : ''}-${LANG}-${width}-${name}.png`), Buffer.from(png, 'base64'))
}
const place = (w) =>
  app.evaluate(({ BrowserWindow, screen }, ww) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    b.setMinimumSize(320, 400)
    // moving between screens of different scale rescales the window: move first, then size
    b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
    b.setSize(Math.min(ww, d.workArea.width - 40), Math.min(900, d.workArea.height - 40))
  }, w)

try {
  const win = await app.firstWindow()
  await place(WIDTHS[0])
  win.setDefaultTimeout(20000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  width = WIDTHS[0]

  // 1. the damaged list: the chat is back and one toast says what happened
  const toast = await win.locator('.toast-stack').innerText({ timeout: 10000 }).catch(() => '')
  check(/sessions\.json/.test(toast), `the window says which file was damaged (${JSON.stringify(toast.slice(0, 120))})`)
  check(await win.locator('.session-item', { hasText: 'Recovered chat' }).count() === 1, 'the chat list came back from the last good copy')
  check(fs.readdirSync(data).some((f) => f.startsWith('sessions.json.damaged-')), 'the damaged file is kept aside')
  await shot('toast')
  await win.keyboard.press('Escape')

  for (const w of WIDTHS) {
    width = w
    await place(w)
    await pause(400)
    // 2. Settings > Updates and about
    await win.locator('.nav-item', { hasText: LANG === 'ro' ? 'Setări' : 'Settings' }).first().click()
    await win.getByRole('tab', { name: LANG === 'ro' ? 'Actualizări și despre' : 'Updates and about' }).click()
    const wipe = win.locator('.btn.danger', { has: win.locator('svg') }).last()
    await wipe.waitFor()
    const diag = win.locator('.card', { hasText: LANG === 'ro' ? 'Diagnostic' : 'Diagnostics' }).last()
    const buttons = [wipe, ...(await diag.locator('button').all())]
    check(buttons.length === 3, 'Delete all data and the two diagnostics buttons are there')
    for (const b of buttons) {
      const tip = (await b.getAttribute('title')) || ''
      check(tip.length > 10 && (LANG === 'ro' || !/[ăâîșț]/i.test(tip)), `"${(await b.innerText()).trim()}" says on hover: ${tip}`)
    }
    // nothing in the two cards runs past its edge
    const spill = await win.evaluate(() =>
      [...document.querySelectorAll('.page .card')].flatMap((card) => {
        const box = card.getBoundingClientRect()
        return [...card.querySelectorAll('button, b, span')].filter((el) => {
          const r = el.getBoundingClientRect()
          return r.width && (r.right > box.right + 1 || r.left < box.left - 1)
        }).map((el) => el.textContent.trim().slice(0, 40))
      })
    )
    check(spill.length === 0, `nothing spills out of a card (${spill.join(' | ')})`)
    await diag.scrollIntoViewIfNeeded()
    await wipe.hover()
    await shot('settings-about')

    // 3. Copy diagnostics: a cleaned report on the clipboard
    // the user's own clipboard is put back afterwards
    const before = await app.evaluate(({ clipboard }) => clipboard.readText())
    await diag.locator('button').first().click()
    await pause(500)
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), before)
    check(/Jolty/.test(clip) && clip.includes(`Screen`) && !clip.includes(os.userInfo().username + path.sep), `the report is on the clipboard, without the user's home path (${clip.split('\n').length} lines)`)

    // 4. the error card of a part that stopped, as PageBoundary draws it, in this theme (the markup is the component's)
    await win.evaluate(() => {
      const main = document.querySelector('.main')
      const box = document.createElement('div')
      box.className = 'qa-fault'
      // PageBoundary draws the card instead of the page: the page is hidden while the card is shown
      for (const el of main.children) el.dataset.qaHidden = el.style.display || 'show'
      for (const el of main.children) el.style.display = 'none'
      box.style.cssText = 'height:100%'
      box.innerHTML = '<div class="page-fault" role="alert"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/></svg><b>This part stopped because of an error.</b><span class="muted small page-fault-detail">Cannot read properties of undefined (reading \'map\')</span><button class="btn">Try again</button></div>'
      main.append(box)
    })
    const fault = await win.locator('.qa-fault .page-fault').evaluate((el) => {
      const b = el.querySelector('.btn').getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return { centred: Math.abs(b.left + b.width / 2 - (r.left + r.width / 2)) < 2, icon: getComputedStyle(el.querySelector('svg')).color }
    })
    check(fault.centred, `the error card is centred, icon colour ${fault.icon}`)
    await shot('error-card')
    await win.evaluate(() => {
      document.querySelector('.qa-fault')?.remove()
      for (const el of document.querySelectorAll('[data-qa-hidden]')) {
        el.style.display = el.dataset.qaHidden === 'show' ? '' : el.dataset.qaHidden
        delete el.dataset.qaHidden
      }
    })
  }
} catch (err) {
  console.log('FAIL ', err.message)
  failed++
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failed ? `${failed} failed` : 'all passed', '| shots:', shots)
process.exit(failed ? 1 : 0)
