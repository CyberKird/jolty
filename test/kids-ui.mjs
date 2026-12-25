// The sessions a chat started, folded under it in the Live list and in the conversation list: closed at first, a count of what works, waits
// and is done, the waiting one in sight through its chat, the choice kept after a restart, nothing moving under the pointer.
//   THEMES=volt,glass WIDTHS=1280,390 SHOTS_DIR=<folder> node test/kids-ui.mjs      (needs a build; one window off every screen)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const THEMES = (process.env.THEMES || 'volt').split(',')
const WIDTHS = (process.env.WIDTHS || '1280').split(',').map(Number)
const shots = process.env.SHOTS_DIR && path.resolve(process.env.SHOTS_DIR)
if (shots) fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-kids-ui-'))
const dir = (n) => { const d = path.join(data, n); fs.mkdirSync(d, { recursive: true }); return d }
const [shop, notes] = [dir('harbor-shop'), dir('field-notes')]
const now = Date.now()
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
fs.mkdirSync(path.join(data, 'transcripts'))
write('profiles.json', [{ id: 'p1', name: 'Claude', engine: 'claude', auth: 'apiKey', color: '#d97757' }, { id: 'p2', name: 'Codex', engine: 'codex', auth: 'apiKey', color: '#10a37f' }])
const s = (id, title, cwd, min, more = {}) => ({ id, profileId: 'p1', engine: 'claude', model: 'claude-opus-5-5', cwd, title, permissionMode: 'ask', createdAt: now - 7_200_000 + min * 1000, updatedAt: now - min * 60_000, lastSnippet: 'Done', ...more })
const kid = (id, title, min, more = {}) => { const wt = dir(`worktrees/harbor-shop-${id}`); return s(id, title, wt, min, { parentId: 'lead', worktree: { path: wt, branch: `jolty/${id}`, base: 'x', root: shop }, ...more }) }
write('sessions.json', [s('lead', 'Ship the new checkout', shop, 1), s('solo', 'Fix the login page', shop, 2), s('plain', 'Weekly notes', notes, 3), kid('k1', 'Checkout tests', 4), kid('k2', 'Payment page', 5, { profileId: 'p2', engine: 'codex', model: 'gpt-6.2' }), kid('k3', 'Stock rules', 6), kid('k4', 'Old cleanup', 7), s('quiet', 'Plan the summer sale', notes, 8), s('q1', 'Sale banner', dir('worktrees/field-notes-q1'), 9, { parentId: 'quiet' })])
write('settings.json', { language: process.env.LANG_UI || 'en', newChatFolder: 'last', lastCwd: shop, theme: THEMES[0], mascot: false, lowPower: 'off', uiScale: 100, askEffort: false, usagePing: false })
for (const id of ['lead', 'solo', 'plain', 'k1', 'k2', 'k3', 'k4', 'quiet', 'q1']) write(`transcripts/${id}.json`, [{ kind: 'user', id: 'u', text: 'go' }, { kind: 'assistant', id: 'a', text: 'Done' }])
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--force-device-scale-factor=1'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => { console.log(ok ? 'PASS ' : 'FAIL ', what); if (!ok) failed++ }
const event = (...l) => app.evaluate(({ BrowserWindow }, evs) => { for (const e of evs) BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e) }, l)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  for (const theme of THEMES) for (const width of WIDTHS) {
    const tag = `${theme} ${width}`
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(320, 400); b.setPosition(-6000, 100); b.setContentSize(w, h) }, [width, 940])
    await win.evaluate((t) => { localStorage.removeItem('jolty.openKids'); return window.jolty.app.saveSettings({ theme: t }) }, theme)
    await win.evaluate(() => location.reload()).catch(() => undefined)
    await win.waitForSelector('.session-item')
    await win.keyboard.press('Escape')
    await pause(700)
    const shot = async (name) => { if (shots) { await pause(400); fs.writeFileSync(path.join(shots, `${name}-${theme}-${width}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64')), 'base64')) } }
    const live = win.locator('.live-list')
    const list = win.locator('.session-list')
    const titles = await list.locator('.session-group-title').allInnerTexts()
    check(!titles.some((t) => /worktrees|harbor-shop-|field-notes-/.test(t)), `${tag}: a session's own folder is no project group (${titles.join(', ')})`)
    check((await list.locator('.session-item', { hasText: 'Checkout tests' }).count()) === 0 && (await list.locator('.kids-toggle').count()) === 2, `${tag}: started sessions are folded under their chat`)
    await event(...['lead', 'k1', 'k2', 'k3'].map((id) => ({ type: 'status', sessionId: id, status: 'running' })), { type: 'status', sessionId: 'lead', status: 'idle' }, { type: 'permission', sessionId: 'k2', request: { id: 'q', toolName: 'Shell', title: '$ git push', canAllowForSession: true } }, { type: 'status', sessionId: 'k3', status: 'idle' })
    await live.locator('.kids-toggle').waitFor()
    const text = (await live.locator('.kids-toggle').innerText()).replace(/\s+/g, ' ')
    check((await live.locator('.live-item').count()) === 1 && /1 waiting/.test(text) && /1 running/.test(text) && /1 done/.test(text), `${tag}: one row in Live with what its sessions do (${text})`)
    const amber = await live.locator('.kids-wait').evaluate((e) => getComputedStyle(e).color === getComputedStyle(document.querySelector('.live-need')).color)
    check(amber, `${tag}: the waiting count has the colour of what waits for the user`)
    await shot('sessions-folded')
    // nothing comes or goes under a pointer that rests on the list; the click still finds its row
    const box = await live.locator('.kids-toggle').boundingBox()
    await win.mouse.move(box.x + 60, box.y + box.height / 2)
    await event({ type: 'status', sessionId: 'solo', status: 'running' })
    await pause(300)
    const after = await live.locator('.kids-toggle').boundingBox()
    check(after.y === box.y, `${tag}: it does not move under the pointer`)
    await win.mouse.click(box.x + 60, box.y + box.height / 2)
    await live.locator('.live-item', { hasText: 'Payment page' }).waitFor()
    check((await live.locator('.live-item').count()) === 5, `${tag}: a click opens them`)
    await list.locator('.kids-toggle').last().scrollIntoViewIfNeeded()
    await list.locator('.session-item:has-text("Ship the new checkout"), .session-item:has-text("Lead agent")').last().scrollIntoViewIfNeeded()
    await list.locator('.kids-toggle').first().click()
    await list.locator('.kid-rows .session-item').first().waitFor()
    check((await list.locator('.kid-rows .session-item').count()) === 4, `${tag}: the conversation list opens its own, all four`)
    await shot('sessions-open')
    await live.locator('.live-item', { hasText: 'Payment page' }).click()
    await win.waitForFunction(() => document.querySelector('.chat-title')?.textContent === 'Payment page')
    await win.evaluate(() => location.reload()).catch(() => undefined)
    await win.waitForSelector('.session-item')
    await pause(500)
    check((await list.locator('.kid-rows .session-item').count()) === 4, `${tag}: what was opened stays open after a restart`)
    const input = win.locator('.search input')
    await input.fill('stock')
    check((await list.locator('.session-item', { hasText: 'Stock rules' }).count()) === 1, `${tag}: a search finds a folded session`)
    await input.fill('')
    await event({ type: 'permissionResolved', sessionId: 'k2', requestId: 'q' }, ...['k1', 'k2', 'solo'].map((id) => ({ type: 'status', sessionId: id, status: 'idle' })))
  }
} catch (e) {
  console.error(e)
  failed++
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
