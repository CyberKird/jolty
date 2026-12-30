// Contrast on the PC window, every theme: each page is photographed with its text hidden (the true background, translucent panes and
// the aurora included) and every line of text and every icon is checked against the pixels behind it (test/remote-ui-contrast.mjs).
// Prints the lowest ratios per theme and page, writes SHOTS/contrast-desktop-<LABEL>.json, and fails on any text under its minimum
// (FAILS=0 only reports). A seeded data dir of its own: the user's real Jolty is never touched.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { realContrast } from './remote-ui-contrast.mjs'
import { measurePhone } from './remote-ui-measure.mjs'

const out = path.resolve(process.env.SHOTS || 'shots-remote')
fs.mkdirSync(path.join(out, 'desktop'), { recursive: true })
const label = process.env.LABEL || 'run'
const THEMES = (process.env.THEMES || 'volt,volt-light,volt-oled,glass,frost,legacy').split(',')
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-contrast-'))
const items = [
  { kind: 'user', id: 'u1', text: 'Make the bridge deck longer' },
  { kind: 'assistant', id: 'a1', text: 'Done. The deck is now **12 m** long. See [the notes](https://example.com).\n\n```py\nbpy.data.objects["Deck"].scale.x = 1.5\n```\n\n> A quoted line\n\n| Part | Length |\n|---|---|\n| Deck | 12 m |', council: {
    answers: [
      { id: 'c1', profileId: 'p2', model: 'zai-org/glm-5', profile: 'NanoGPT', label: 'GLM 5', color: '#7aa2ff', company: 'NanoGPT', status: 'done', text: 'Make it **14 m**, see [the notes](https://example.com) and `scale.x`.', ms: 9000, usage: { in: 1200, out: 90, cached: 0, costUsd: 0.01 }, blind: 1 },
      { id: 'c2', profileId: 'p1', model: 'opus', profile: 'Tools', label: 'Opus', color: '#d97757', company: 'Anthropic', status: 'error', error: 'rate limited' }
    ],
    note: { status: 'done', by: 'c1', of: ['c1'], verdict: 'different', text: '[A] says 12 m, [B] says 14 m.' },
    pick: 'c1'
  } }
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Tools', engine: 'claude', auth: 'subscription', color: '#d97757' }, { id: 'p2', name: 'NanoGPT', engine: 'claude', auth: 'endpoint', baseUrl: 'https://nano-gpt.com/api', models: ['zai-org/glm-5'], color: '#7aa2ff' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p2', model: 'zai-org/glm-5', engine: 'claude', cwd: data, title: 'Blender bridge', permissionMode: 'ask', createdAt: 1, updatedAt: 100 }, ...Array.from({ length: 6 }, (_, i) => ({ id: `o${i}`, profileId: 'p1', engine: 'claude', cwd: data, title: `Older ${i}`, permissionMode: 'ask', createdAt: 1, updatedAt: 50 - i }))]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify(items))
// one conversation of each kind for the "Waiting for you" page
fs.writeFileSync(path.join(data, 'outcomes.json'), JSON.stringify({ outcomes: { o0: { at: 1, asks: 'Which one do you want?' }, o1: { at: 1, end: 'error', why: 'socket hang up' }, o2: { at: 1, files: 3, add: 12, del: 4, names: ['a.ts'] } }, running: {} }))
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
const report = []
try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setPosition(-6000, 100)) // off every screen
    const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  // the build stamp of a run from source is not in the app people have
  await win.addStyleTag({ content: '.dev-build { display: none !important }' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  await win.waitForTimeout(500)
  const settle = () =>
    win.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 2000))]))
  const nav = (label) => async () => {
    await win.evaluate(() => document.querySelector('.nav-more[aria-expanded="false"]')?.click())
    await win.locator('.nav-item', { hasText: label }).first().click()
    await win.waitForSelector('.page')
    await win.waitForTimeout(1000)
  }
  const screens = {
    chat: async () => {
      await win.locator('.session-item').first().click({ position: { x: 12, y: 12 } })
      await win.waitForSelector('.msg-assistant .md')
      await win.waitForTimeout(600)
    },
    'sidebar-hover': async () => {
      await win.locator('.session-item:not(.active)').first().hover()
      await win.waitForTimeout(300)
    },
    welcome: async () => {
      await win.locator('.new-chat').first().click()
      await win.waitForTimeout(800)
    },
    // the narrowest PC window with the live panel open: the model menu of a model with every thinking level (the slider at its foot)
    thinking: async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 700))
      await win.locator('.session-item').first().click({ position: { x: 12, y: 12 } })
      await win.waitForSelector('.msg-assistant .md')
      await win.locator('.picker-model .picker-btn').click()
      await win.waitForSelector('.picker-foot .es')
      // the pointer off the list, so no row's tooltip lies over the others
      await win.mouse.move(2, 2)
      await win.waitForTimeout(400)
    },
    // "Ask another model": its card is in the chat above, this is the choice, with a company named for the first time
    'council-choice': async () => {
      await win.locator('.session-item').first().click({ position: { x: 12, y: 12 } })
      await win.locator('.council-head .btn').click()
      await win.waitForSelector('.council-out')
      await win.locator('.council-opt', { hasText: /glm/i }).first().click()
      await win.waitForSelector('.council-company.fresh')
      await win.locator('.council-out summary').click()
      await win.waitForTimeout(500)
    },
    inbox: nav('Waiting for you'),
    settings: nav('Settings'),
    accounts: nav('Accounts'),
    usage: nav('Usage'),
    library: nav('Library'),
    schedules: nav('Scheduled'),
    skills: nav('Skills'),
    system: nav('System')
  }
  for (const t of THEMES) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }).then(() => window.dispatchEvent(new Event('jolty:settings'))), t)
    await win.waitForFunction((t) => document.documentElement.dataset.theme === t, t)
    await win.waitForTimeout(500)
    for (const [id, go] of Object.entries(screens)) {
      await win.keyboard.press('Escape').catch(() => undefined)
      await go()
      await settle()
      if (id !== 'thinking') await win.mouse.move(2, 300)
      if (id === 'sidebar-hover') await win.locator('.session-item:not(.active)').first().hover()
      // a hover cross-fades the time and the row buttons: measured once it has settled
      await win.waitForTimeout(400)
      // the question about the thinking level comes in once the model list is read: measured when it stands, not half faded in
      if (id === 'sidebar-hover') await win.waitForSelector('.effort-ask', { timeout: 20000 })
      await win.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.closest?.('.effort-ask')), undefined, { timeout: 5000 })
      // a hover explanation lies over the row below for as long as the pointer rests: that row is not what is read then
      await win.addStyleTag({ content: '.hover-tip { display: none !important }' })
      // the menu alone there: its shadow falls on what is half under it, which nobody reads while it is open
      const bad = await realContrast(win, id === 'thinking' ? '.picker-pop' : 'body')
      // English words where Romanian or the wrong meaning once stood
      if (id === 'accounts' && /abonament/i.test(await win.locator('.page').innerText())) bad.push('accounts: "Abonament" is not translated')
      if (id === 'council-choice' && !/^cancel$/i.test((await win.locator('.council-foot .ghost').innerText()).trim())) bad.push('council-choice: the button that closes the choice does not say Cancel')
      if (id === 'thinking') {
        const m = await win.evaluate(measurePhone)
        // the foot of the menu: no button over another, no word running out of its place
        bad.push(...m.overlap.filter((o) => o.includes('picker') || o.includes('button')), ...m.clipped.filter((c) => c.includes('spills') || c.includes('es-')))
        await win.screenshot({ path: path.join(out, 'desktop', `${t}-thinking-960.png`) })
        await win.keyboard.press('Escape')
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
        await win.waitForTimeout(400)
      }
      await win.screenshot({ path: path.join(out, 'desktop', `${t}-${id}.png`) })
      const low = bad.map((b) => Number(b.match(/ ([\d.]+) < /)?.[1])).filter(Number.isFinite)
      report.push({ theme: t, screen: id, lowest: low.length ? Math.min(...low) : null, bad })
    }
  }
  fs.writeFileSync(path.join(out, `contrast-desktop-${label}.json`), JSON.stringify(report, null, 1))
  for (const r of report) console.log(`${r.theme.padEnd(6)} ${r.screen.padEnd(14)} ${r.bad.length ? `lowest ${r.lowest}  ${r.bad.length} below:  ${r.bad.slice(0, 4).join(' | ')}` : 'ok'}`)
  if (process.env.FAILS !== '0') assert.deepEqual(report.filter((r) => r.bad.length), [], 'all text on the PC reads on every theme')
} finally {
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true })
}
