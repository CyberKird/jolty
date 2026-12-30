// "Waiting for you": what a night of work left is there after a restart, approvals and questions of a real engine (Claude Code on a
// mock API) are answered on the page, replies go out, everything can be looked at from a paired phone. One desktop window and one
// phone window, a data folder of its own, a fake Tailscale. SHOTS=<folder> keeps the screenshots.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-inbox-ui-'))
const shots = process.env.SHOTS || path.join(data, 'shots')
fs.mkdirSync(shots, { recursive: true })
const API = 8871
const PORT = 47951 // not 47823, the installed Jolty's own
const proj = (n) => {
  const p = path.join(data, n)
  fs.mkdirSync(p, { recursive: true })
  return p
}
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const now = Date.now()
const H = 3600e3
write('profiles.json', [
  { id: 'p1', name: 'Claude', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${API}`, models: ['mock-model'], color: '#d97757' },
  { id: 'p2', name: 'Codex', engine: 'codex', auth: 'apiKey', color: '#10a37f' }
])
write('secrets.json', { p1: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'ro', lastCwd: data, lastProfileId: 'p1', learningLoop: false })
write('remote.json', { enabled: true, port: PORT, devices: [] })
const mk = (id, title, cwd, extra = {}) => ({ id, profileId: 'p1', engine: 'claude', cwd: proj(cwd), title, titled: true, model: 'mock-model', permissionMode: 'ask', createdAt: now - 9 * H, updatedAt: now - 5 * H, ...extra })
const list = [
  mk('perm', 'Curăță build-urile vechi', 'cadence'),
  mk('ask', 'Alege baza de date', 'crm'),
  mk('dec', 'Pregătește publicarea 0.44', 'jolty', { lastSnippet: 'Totul e pregătit.' }),
  mk('lim', 'Traduce documentația', 'docs', { profileId: 'p2', engine: 'codex' }),
  mk('lim2', 'Sortează facturile', 'facturi', { limit: { at: now - 4 * H, profileId: 'p1', resetsAt: now + H } }),
  mk('cut', 'Reindexează biblioteca foto', 'poze'),
  mk('fin', 'Repară autentificarea', 'website', { lastSnippet: 'Am reparat reînnoirea tokenului și am adăugat un test pentru ea.' }),
  mk('lead', 'Raport de dimineață', 'rapoarte', { scheduled: true, lastSnippet: 'Cele două părți sunt gata și îmbinate.' }),
  mk('k1', 'Partea de vânzări', 'rapoarte', { parentId: 'lead' }),
  mk('k2', 'Partea de costuri', 'rapoarte', { parentId: 'lead' }),
  ...Array.from({ length: 200 }, (_, i) => mk(`o${i}`, `Conversație veche ${i}`, `vechi${i % 9}`, { updatedAt: now - (30 + i) * H }))
]
write('sessions.json', list)
write('outcomes.json', {
  outcomes: {
    dec: { at: now - 3 * H, asks: 'Vrei să public versiunea 0.44.0 acum sau aștept până după testul pe telefon?', files: 3, add: 41, del: 12, names: ['package.json', 'CHANGELOG.md', 'src/main/updater.ts'] },
    lim: { at: now - 4 * H, end: 'limit', why: "You've hit your usage limit. Try again at 6:00 AM." },
    lim2: { at: now - 4.5 * H, end: 'limit' },
    fin: { at: now - 2 * H, files: 7, add: 184, del: 63, names: ['src/auth/refresh.ts', 'src/auth/session.ts'] },
    lead: { at: now - 1 * H },
    k1: { at: now - 1.5 * H, files: 2, add: 20, del: 1, names: ['vanzari.md'] },
    k2: { at: now - 1.4 * H }
  },
  running: { cut: now - 5 * H }
})
fs.mkdirSync(path.join(data, 'transcripts'))
for (const s of list.slice(0, 10)) write(`transcripts/${s.id}.json`, [{ kind: 'user', id: `u-${s.id}`, text: s.title }, { kind: 'assistant', id: `a-${s.id}`, text: s.lastSnippet || 'Lucrez.' }])
const ts = path.join(data, 'fake-ts.json')
write('fake-ts.json', { state: 'Running', dns: 'pc.example.ts.net', serve: {} })

const mock = spawn('python', ['-I', path.resolve('test/mocks/mock_anthropic.py'), String(API)], { stdio: 'ignore' })
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1', FAKE_TS: ts, JOLTY_TAILSCALE: path.resolve('test/fixtures/fake-tailscale.cjs') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
console.log('electron', app.process().pid, 'mock', mock.pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (what) => console.log('ok  ', what)
const engine = (e) => app.evaluate((_, ev) => globalThis.joltyTestEvent(ev), e)
/** elements of the page wider than it, or text cut without an ellipsis */
const overflow = (page) =>
  page.evaluate(() => {
    const box = document.querySelector('.page')
    const w = box.getBoundingClientRect()
    const wide = [...box.querySelectorAll('.inbox, .inbox *')].filter((el) => {
      const r = el.getBoundingClientRect()
      // a long command scrolls inside its own box
      return r.width && (r.right > w.right + 1 || r.left < w.left - 1) && !el.parentElement.closest('.body')
    })
    return [box.scrollWidth > box.clientWidth + 1 && `page ${box.scrollWidth} > ${box.clientWidth}`, ...wide.map((el) => `${el.tagName}.${el.className}`), ...[...box.querySelectorAll('.inbox *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' && !el.closest('.body') && !el.matches('.ellipsis')).map((el) => `inside ${el.tagName}.${el.className} ${el.scrollWidth} > ${el.clientWidth}`)].filter(Boolean)
  })
try {
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.session-item', { timeout: 60000 })
  await win.keyboard.press('Escape')
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
  const shot = async (page, name) => {
    await pause(500)
    await page.screenshot({ path: path.join(shots, `${name}.png`) })
  }
  await size(1440, 900)
  const count = win.locator('.inbox-count')
  assert.equal((await count.innerText()).trim(), '4', 'a decision, two limits and a cut off chat')
  assert.match(await win.locator('.nav-item').first().innerText(), /Te așteaptă/, 'first in the list')
  ok('the night is still there after a restart, counted in the sidebar')

  await win.locator('.nav-item').first().click()
  await win.waitForSelector('.inbox-row')
  const row = (t) => win.locator('.inbox-row', { hasText: t }).first()
  assert.match(await row('Pregătește publicarea').innerText(), /Vrei să public versiunea 0\.44\.0 acum/)
  assert.match(await row('Traduce documentația').innerText(), /Limita contului a fost atinsă/)
  assert.ok(await row('Sortează facturile').locator('.limit-strip').getByText('Reia la resetare').count(), 'the ways to go on after a limit')
  assert.match(await row('Reindexează').innerText(), /Jolty s-a închis în timp ce lucra/)
  assert.match(await row('Repară autentificarea').innerText(), /7 fișiere modificate\s*\+184\s*-63/)
  assert.equal(await win.locator('.inbox-row.finished').count(), 2, 'the sessions of the lead are folded under it')
  await row('Raport de dimineață').locator('.inbox-fact').click()
  assert.equal(await row('Raport de dimineață').locator('.inbox-kid').count(), 2)
  ok('groups: decisions, stopped, finished with files, started sessions folded')

  // two real chats, on the real engine: one asks for a command, one asks a question
  const say = (id, text) => win.evaluate(([i, t]) => window.jolty.sessions.send(i, t), [id, text])
  await say('perm', 'RUN_TOOL')
  await win.waitForSelector('.inbox-ask .permission', { timeout: 60000 })
  await say('ask', `RUN_MCP=AskUserQuestion MCP_ARGS=${JSON.stringify({ questions: [{ question: 'Ce bază de date folosim?', header: 'Stocare', multiSelect: false, options: [{ label: 'SQLite', description: 'Un fișier, fără server' }, { label: 'Postgres', description: 'Server separat' }] }] })}`)
  await win.waitForSelector('.inbox-ask .question', { timeout: 60000 })
  assert.equal((await count.innerText()).trim(), '6')
  for (const theme of ['volt', 'glass', 'frost']) {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }).then(() => window.dispatchEvent(new Event('jolty:settings'))), theme)
    await pause(400)
    await win.evaluate(() => (document.querySelector('.page').scrollTop = 0))
    await shot(win, `desktop-${theme}-1`)
    await win.evaluate(() => (document.querySelector('.page').scrollTop = 1e6))
    await shot(win, `desktop-${theme}-2`)
  }
  await win.evaluate(() => window.jolty.app.saveSettings({ theme: 'volt' }).then(() => window.dispatchEvent(new Event('jolty:settings'))))
  for (const [w, h] of [[960, 600], [1180, 700], [1920, 1080], [2560, 1440]]) {
    await size(w, h)
    await pause(350)
    assert.deepEqual(await overflow(win), [], `${w}x${h}`)
    if (w === 960) await shot(win, 'desktop-960')
  }
  await size(1440, 900)
  ok('approval and question cards on the page, nothing overflows from 960 to 2560')

  // the mascot keeps off the buttons with a question on the page (its card is a dialog by role, which once froze him over the
  // cross of the bottom card and over Send)
  await win.waitForSelector('.mascot')
  const under = () =>
    win.evaluate(() => {
      const m = document.querySelector('.mascot:not(.aside) .m-hit')?.getBoundingClientRect()
      return m ? [...document.querySelectorAll('.inbox :is(button, input)')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top }).map((b) => b.className) : []
    })
  await size(1280, 800)
  for (const part of [0, 0.2, 0.35, 0.5, 1]) {
    await win.evaluate((p) => { const el = document.querySelector('.page'); el.scrollTop = (el.scrollHeight - el.clientHeight) * p }, part)
    let over = []
    for (let i = 0; i < 20; i++) {
      await pause(250)
      over = await under()
      if (i > 5 && !over.length) break
    }
    assert.deepEqual(over, [], `the mascot stands over a button, page scrolled ${part * 100} %`)
  }
  await size(1440, 900)
  ok('the mascot keeps off the buttons while a question waits')

  // number keys answer nothing until a card has the focus
  await win.evaluate(() => document.activeElement?.blur?.())
  await win.keyboard.press('2')
  assert.equal(await win.locator('.question-option[data-on]').count(), 0)
  // the phone sees the same page
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, show: true, webPreferences: { sandbox: true } })
    globalThis.__phone = w
    void w.loadURL(url)
  }, `http://127.0.0.1:${PORT}/#pair=${code}`)
  const phone = await opened
  phone.setDefaultTimeout(30000)
  await phone.waitForSelector('.brand-name', { timeout: 60000 })
  await phone.waitForSelector('.inbox-dot')
  await phone.locator('.titlebar-btn').first().click()
  await phone.locator('.nav-item', { has: phone.locator('.inbox-count') }).click()
  await phone.waitForSelector('.inbox-ask .question')
  assert.ok(await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar')), 'the drawer gets out of the way')
  await shot(phone, 'phone-1')
  await phone.evaluate(() => (document.querySelector('.page').scrollTop = 1e6))
  await shot(phone, 'phone-2')
  assert.deepEqual(await overflow(phone), [], 'phone 390')
  await app.evaluate(() => globalThis.__phone.setContentSize(320, 568))
  await pause(400)
  assert.deepEqual(await overflow(phone), [], 'phone 320')
  await app.evaluate(() => globalThis.__phone.setContentSize(390, 844))

  // answered on the phone: the real engine goes on, the card leaves the PC too
  await phone.locator('.question-option', { hasText: 'Postgres' }).click()
  await phone.locator('.question-actions .btn.primary').click()
  await win.waitForFunction(() => !document.querySelector('.inbox-ask .question'))
  await win.waitForFunction(() => document.querySelector('.inbox-row.finished .inbox-title')?.textContent === 'Alege baza de date', undefined, { timeout: 60000 })
  const said = await win.evaluate(() => window.jolty.sessions.history('ask'))
  assert.match(JSON.stringify(said), /Postgres/, 'the model got the answer')
  ok('a question answered on the phone reaches the model')

  // the approval on the PC: a double click allows one thing only
  await engine({ type: 'permission', sessionId: 'fin', request: { id: 'second', toolName: 'Bash', title: 'rm -rf /', canAllowForSession: false } })
  await win.waitForFunction(() => document.querySelectorAll('.inbox-ask .permission').length === 2)
  const proof = path.join(data, 'cadence', 'jolty-proof.txt')
  assert.ok(!fs.existsSync(proof), 'nothing ran before the yes')
  const first = win.locator('.inbox-ask', { hasText: 'Curăță build-urile' }).locator('.permission .btn.primary')
  await first.scrollIntoViewIfNeeded()
  // the cards let clicks through again a moment after the list changed
  await pause(700)
  const at = await first.boundingBox()
  const click = () => win.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await click()
  await win.waitForFunction(() => document.querySelectorAll('.inbox-ask .permission').length === 1)
  await click()
  await pause(300)
  assert.equal(await win.locator('.inbox-ask .permission[data-state="open"]').count(), 1, 'the next card did not take the second click')
  await engine({ type: 'permissionResolved', sessionId: 'fin', requestId: 'second' })
  await win.waitForFunction(() => [...document.querySelectorAll('.inbox-row.finished .inbox-title')].some((e) => e.textContent.startsWith('Curăță')), undefined, { timeout: 60000 })
  assert.ok(fs.existsSync(proof), 'the command ran after the yes')
  ok('an approval on the page runs the command, a double click never approves the next one')

  // the same key rules: no with the card of a chat that waits, from the page
  await say('perm', 'RUN_TOOL BASH_CMD=echo no > refused.txt')
  await win.waitForSelector('.inbox-ask .permission', { timeout: 60000 })
  await pause(600)
  await win.locator('.inbox-ask .permission .btn.danger').click()
  await win.waitForFunction(() => !document.querySelector('.inbox-ask'))
  await pause(1500)
  assert.ok(!fs.existsSync(path.join(data, 'cadence', 'refused.txt')))
  ok('refused is refused')

  // a reply starts the chat again, from the page
  await row('Pregătește publicarea').locator('.inbox-reply input').fill('Publică după testul pe telefon')
  await row('Pregătește publicarea').locator('.inbox-reply input').press('Enter')
  await win.waitForFunction(() => [...document.querySelectorAll('.inbox-row.finished .inbox-title')].some((e) => e.textContent.startsWith('Pregătește')), undefined, { timeout: 60000 })
  assert.match(JSON.stringify(await win.evaluate(() => window.jolty.sessions.history('dec'))), /Publică după testul pe telefon/)
  ok('a decision answered in one line')

  // opened: looked at, on every device; the files button opens the Changes too
  await row('Repară autentificarea').locator('.inbox-fact').click()
  await win.waitForFunction(() => document.querySelector('.chat-title')?.textContent === 'Repară autentificarea')
  assert.ok(await win.locator('.live:not(.closed)').count())
  await phone.waitForFunction(() => ![...document.querySelectorAll('.inbox-title')].some((e) => e.textContent.startsWith('Repară')))
  ok('an entry opens its chat and leaves the page, on the phone too')

  // a chat that ends in the open window is seen, unless nobody is at the PC
  const turn = async () => {
    await engine({ type: 'status', sessionId: 'fin', status: 'running' })
    await engine({ type: 'item', sessionId: 'fin', item: { kind: 'user', id: `u${Math.random()}`, text: 'x' } })
    await engine({ type: 'item', sessionId: 'fin', item: { kind: 'assistant', id: `a${Math.random()}`, text: 'Pot șterge ramura veche?' } })
    await engine({ type: 'status', sessionId: 'fin', status: 'idle' })
    await pause(400)
    return (await win.evaluate(() => window.jolty.sessions.outcomes())).fin
  }
  assert.equal(await turn(), undefined, 'the user watched it end')
  await app.evaluate(() => void (process.env.JOLTY_TEST_AWAY = '1'))
  assert.equal((await turn())?.asks, 'Pot șterge ramura veche?', 'nobody was there: it waits')
  await app.evaluate(() => void (process.env.JOLTY_TEST_AWAY = '0'))
  await win.locator('.messages-inner').click({ position: { x: 5, y: 5 } })
  await win.waitForFunction(async () => !(await window.jolty.sessions.outcomes()).fin)
  ok('a chat left open on the screen overnight is not taken as seen, until somebody touches it')

  await win.locator('.nav-item').first().click()
  await win.waitForSelector('.inbox-bar .btn')
  await win.locator('.inbox-row.stopped .inbox-x').first().click()
  await win.waitForFunction(() => document.querySelectorAll('.inbox-row.stopped').length === 2)
  await win.locator('.inbox-bar .btn').click()
  await win.waitForSelector('.inbox-empty')
  assert.equal(await win.locator('.inbox-count, .inbox-news').count(), 0)
  await shot(win, 'desktop-empty')
  await pause(700)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'outcomes.json'), 'utf8')), { outcomes: {}, running: {} })
  ok('mark one, mark all: empty page, empty file')
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  await app.close().catch(() => undefined)
  mock.kill()
  await pause(800)
  try {
    if (path.resolve(shots).startsWith(path.resolve(data))) console.log('shots', shots)
    else fs.rmSync(data, { recursive: true, force: true })
  } catch {
    // a file still held for a moment: it is in the temp folder
  }
}
