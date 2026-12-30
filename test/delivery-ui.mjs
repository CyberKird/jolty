// From Enter to the answer, and a compaction, as the user sees them: the desktop window and a paired phone, in one Electron with a seeded
// data dir. No model runs: the main process's handlers for sending are replaced, and the phone's messages are caught on its own line.
//   SHOTS=<folder> node test/delivery-ui.mjs      (after npm run build)
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openPhone } from './remote-ui-phone.mjs'

const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-delivery-shots-'))
fs.mkdirSync(shots, { recursive: true })
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

// the phone's socket, so the line can be cut and what is sent over it seen
const init = () => {
  const Real = window.WebSocket
  window.__sent = []
  window.__cut = false
  class Ws extends Real {
    constructor(...a) {
      super(...a)
      window.__ws = this
      if (window.__cut) setTimeout(() => this.close(), 0)
    }
    send(t) {
      if (typeof t === 'string' && t.includes('"sessions:send"')) return void window.__sent.push(JSON.parse(t))
      super.send(t)
    }
  }
  window.WebSocket = Ws
}

const transcript = [
  { kind: 'user', id: 'u1', text: 'Salut' },
  { kind: 'assistant', id: 'a1', text: Array.from({ length: 60 }, (_, i) => `Rândul ${i + 1} al răspunsului.`).join('\n\n') }
]
const t = await openPhone({ port: 47931, prefix: 'jolty-delivery-', lang: 'ro', transcript, init })
console.log('electron pid', t.app.process().pid)
const { app, win, phone } = t
const tell = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows().find((w) => w !== globalThis.__phone).webContents.send('jolty:event', ev), e)
const shot = async (name, bw = 'win') => {
  // a window behind another draws about once a second
  await pause(1500)
  const png = await app.evaluate(async ({ BrowserWindow }, bw) => (await (bw === 'phone' ? globalThis.__phone : BrowserWindow.getAllWindows().find((w) => w !== globalThis.__phone)).capturePage()).toPNG().toString('base64'), bw)
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(png, 'base64'))
}
const line = (page) => page.locator('.delivery').last()
const view = async (page) => ((await page.locator('.delivery').count()) ? line(page).getAttribute('data-view') : null)

try {
  await app.evaluate(({ ipcMain }) => {
    globalThis.__calls = []
    for (const ch of ['sessions:send', 'sessions:interrupt', 'sessions:compact', 'sessions:start']) ipcMain.removeHandler(ch)
    ipcMain.handle('sessions:send', (_e, ...a) => new Promise((resolve, reject) => globalThis.__calls.push({ a, resolve, reject })))
    ipcMain.handle('sessions:interrupt', () => void (globalThis.__stopped = (globalThis.__stopped || 0) + 1))
    ipcMain.handle('sessions:compact', () => undefined)
    ipcMain.handle('sessions:start', (_e, input) => new Promise((r) => (globalThis.__start = () => r((globalThis.__new = { id: 'n1', profileId: input.profileId, engine: 'claude', cwd: input.cwd, title: 'Conversație nouă', permissionMode: 'ask', createdAt: Date.now(), updatedAt: Date.now() })))))
  })
  const calls = () => app.evaluate(() => globalThis.__calls.map((c) => c.a))
  const settle = (how, why) => app.evaluate((_e, [how, why]) => { const c = globalThis.__calls.at(-1); how === 'ok' ? c.resolve() : c.reject(new Error(why)) }, [how, why])
  // the main process does not know the conversation this test starts: its list has it all the same
  const list = await win.evaluate(() => window.jolty.sessions.list())
  await app.evaluate(({ ipcMain }, list) => {
    ipcMain.removeHandler('sessions:list')
    ipcMain.handle('sessions:list', () => [...(globalThis.__new ? [globalThis.__new] : []), ...list])
  }, list)
  // the mascot loads its 3D model in the first seconds: what is timed here is the message
  // and a new model asks once how much it should think, which would hold the message back (effort-project-ui.mjs tests that)
  await win.evaluate(() => window.jolty.app.saveSettings({ mascot: false, askEffort: false }))
  await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(700)
  const box = win.locator('.composer textarea').first()

  // ---- desktop: on its way, with the main process saying nothing at all
  await box.fill('Verifică build-ul')
  const took = await win.evaluate(async () => {
    const t0 = performance.now()
    document.querySelector('.composer textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
    // watched, not asked for on each frame: a window behind another draws only once a second
    if (!document.querySelector('.delivery')) await new Promise((r) => new MutationObserver((_l, o) => document.querySelector('.delivery') && (o.disconnect(), r())).observe(document.body, { childList: true, subtree: true }))
    return Math.round(performance.now() - t0)
  })
  check(took < 5000 && (await view(win)) === 'sending', `the message and "Se trimite" are in the page ${took} ms after Enter, with the main process not answering at all (this window sits behind the phone's: Chromium slows it down)`)
  check((await win.locator('.msg-user').last().textContent()).includes('Verifică build-ul'), 'the message is in the conversation')
  await shot('desktop-1-sending')
  const id = (await calls()).at(-1)[4]
  await tell({ type: 'item', sessionId: 's1', item: { kind: 'user', id, text: 'Verifică build-ul', at: Date.now() } })
  await tell({ type: 'delivery', sessionId: 's1', itemId: id, state: 'received' })
  await settle('ok')
  await pause(200)
  check((await view(win)) === 'received' && (await win.locator('.msg-user').count()) === 2, 'confirmed: the same message, once, "Primit"')
  await shot('desktop-2-received')
  await tell({ type: 'delivery', sessionId: 's1', itemId: id, state: 'read' })
  await pause(150)
  check((await view(win)) === 'read', 'then with the model')
  await tell({ type: 'item', sessionId: 's1', item: { kind: 'tool', id: 't1', name: 'Bash', title: '$ npm run build', status: 'running', input: { command: 'npm run build' } } })
  await pause(150)
  check((await view(win)) === null, 'the line leaves when the answer starts')

  // ---- written while it works: the line stays under the steps that follow
  await box.fill('Și testele')
  await box.press('Enter')
  await pause(100)
  const mid = (await calls()).at(-1)[4]
  await tell({ type: 'item', sessionId: 's1', item: { kind: 'user', id: mid, text: 'Și testele', at: Date.now() } })
  await tell({ type: 'delivery', sessionId: 's1', itemId: mid, state: 'queued' })
  await settle('ok')
  await tell({ type: 'item', sessionId: 's1', item: { kind: 'tool', id: 't2', name: 'Read', title: 'Citește a.ts', status: 'running', input: { file_path: 'C:/a.ts' } } })
  await pause(200)
  check((await view(win)) === 'queued', 'a message in the middle of a turn keeps its line while the steps go on')
  await shot('desktop-3-queued')

  // ---- compaction
  await tell({ type: 'compacting', sessionId: 's1', active: true, before: 184000 })
  await pause(1300)
  check((await view(win)) === 'compacting', 'and says it is read after the compaction when one starts')
  await tell({ type: 'compacting', sessionId: 's1', active: true, chars: 25251 })
  await pause(300)
  const words = await win.locator('.compact-strip').innerText()
  check(/184(\.0)?k tokeni/.test(words) && /25(,|\.)?\d?k caractere/.test(words) && !/%/.test(words), `the card says the time, the size and what is written, no percentage (${words.replace(/\n/g, ' ')})`)
  check(/\d+ s/.test(words), 'its clock runs')
  check(Boolean(await win.locator('.compact-stop').getAttribute('title')), 'its Stop button has a hint')
  check(await box.isEditable(), 'the box takes text meanwhile')
  check(/Compactează/.test(await win.locator('.work-status-text').innerText()), 'the working line says the same')
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((x) => window.jolty.app.saveSettings({ theme: x }), theme)
    await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
    await win.waitForFunction((x) => document.documentElement.dataset.theme === x, theme)
    await shot(`desktop-4-compacting-${theme}`)
  }
  const fits = async (w, h) => {
    await win.setViewportSize({ width: w, height: h })
    await pause(400)
    return win.evaluate(() => {
      const r = document.querySelector('.compact-strip').getBoundingClientRect()
      const m = document.querySelector('.composer').getBoundingClientRect()
      const d = document.querySelector('.delivery').getBoundingClientRect()
      return r.left >= m.left - 1 && r.right <= m.right + 1 && r.bottom <= m.top + 1 && d.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
    })
  }
  for (const [w, h] of [[900, 620], [1280, 860], [2560, 1300]]) check(await fits(w, h), `card and line fit at ${w}x${h}`)
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.locator('.compact-stop').click()
  check((await app.evaluate(() => globalThis.__stopped)) === 1, 'Stop on the card stops it')
  await tell({ type: 'compacting', sessionId: 's1', active: false, stopped: true })
  await pause(300)
  check(/oprită/.test(await win.locator('.compact-strip').innerText()), 'and it says it was stopped, not that it failed')

  // ---- not delivered
  await box.fill('Ceva important')
  await box.press('Enter')
  await pause(100)
  const lost = (await calls()).at(-1)[4]
  await settle('no', 'discul nu răspunde')
  await pause(300)
  check((await view(win)) === 'failed' && (await win.locator('.delivery-why').textContent()).includes('discul nu răspunde'), 'one that did not go says so, with the reason')
  check((await line(win).locator('button').evaluateAll((b) => b.every((x) => x.title || x.getAttribute('data-tip') || x.getAttribute('aria-label')))), 'every button on it has a hint')
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((x) => window.jolty.app.saveSettings({ theme: x }), theme)
    await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
    await win.waitForFunction((x) => document.documentElement.dataset.theme === x, theme)
    await shot(`desktop-5-failed-${theme}`)
  }
  await win.reload()
  await win.waitForSelector('.brand-name')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.delivery')
  check((await view(win)) === 'failed' && (await win.locator('.msg-user').last().textContent()).includes('Ceva important'), 'it is still there after the window was opened again')
  await win.locator('.delivery .pending-steer').click()
  await pause(150)
  check((await view(win)) === 'sending' && (await calls()).at(-1)[4] === lost, 'sent again under the same id')
  await settle('no', 'x')
  await pause(200)
  await line(win).locator('.pending-act').first().click()
  await pause(200)
  check((await win.locator('.composer textarea').first().inputValue()) === 'Ceva important' && (await view(win)) === null, 'or put back in the box')
  await win.locator('.composer textarea').first().fill('')

  // ---- a new conversation: shown before the conversation exists
  await win.locator('.new-chat').first().click()
  await win.waitForSelector('.welcome')
  await win.locator('.composer textarea').first().fill('Primul mesaj')
  await win.locator('.composer textarea').first().press('Enter')
  await pause(150)
  check((await view(win)) === 'starting' && (await win.locator('.msg-user').textContent()).includes('Primul mesaj'), 'the first message of a new conversation shows while it is being started')
  await shot('desktop-6-starting')
  await app.evaluate(() => globalThis.__start())
  await win.waitForSelector('.chat-title')
  await pause(400)
  const after = [await view(win), await win.locator('.msg-user').count(), (await calls()).at(-1)[1]]
  check(after.join() === 'sending,1,Primul mesaj', `and goes on in the conversation, once (${after})`)

  // ---- the phone, with no line to the PC
  await t.openChat()
  await phone.evaluate(() => {
    window.__cut = true
    window.__ws.close()
  })
  await pause(300)
  await phone.locator('.composer textarea').fill('De pe telefon')
  await phone.locator('.composer .send-btn.primary').click()
  await pause(300)
  check((await view(phone)) === 'offline' && (await phone.locator('.msg-user').last().textContent()).includes('De pe telefon'), 'phone without a line: the message shows at once and says what it waits for')
  await shot('phone-1-offline', 'phone')
  check((await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), 'nothing runs off the phone screen')
  await phone.evaluate(() => (window.__cut = false))
  await phone.waitForFunction(() => window.__sent.length === 1, undefined, { timeout: 15000 })
  await phone.waitForFunction(() => document.querySelector('.delivery')?.dataset.view === 'sending')
  const frame = await phone.evaluate(() => window.__sent[0])
  check(typeof frame.args[4] === 'string' && Boolean(frame.k), 'the line is back: it goes by itself, once, with its id')
  await phone.evaluate((f) => {
    const say = (m) => window.__ws.onmessage({ data: JSON.stringify(m) })
    say({ t: 'ev', channel: 'jolty:event', data: { type: 'status', sessionId: 's1', status: 'running' } })
    say({ t: 'ev', channel: 'jolty:event', data: { type: 'item', sessionId: 's1', item: { kind: 'user', id: f.args[4], text: f.args[1], at: Date.now() } } })
    say({ t: 'ev', channel: 'jolty:event', data: { type: 'delivery', sessionId: 's1', itemId: f.args[4], state: 'received' } })
    say({ t: 'ev', channel: 'jolty:event', data: { type: 'compacting', sessionId: 's1', active: true, before: 184000, ageMs: 65000 } })
    say({ t: 'res', id: f.id, ok: true, value: null })
  }, frame)
  await pause(400)
  check((await view(phone)) === 'compacting' && /1 min/.test(await phone.locator('.compact-strip').innerText()), 'the phone shows the compaction with its real time')
  await shot('phone-2-compacting', 'phone')
  await t.resize(320, 640)
  check(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.compact-strip').getBoundingClientRect().right <= innerWidth), 'and it fits a 320 px phone')
  await shot('phone-3-small', 'phone')
} catch (e) {
  check(false, e.stack || String(e))
} finally {
  await t.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED', shots)
process.exit(failed ? 1 : 0)
