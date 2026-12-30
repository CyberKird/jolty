// "Ask another model" in the built app, on a local server that plays two vendors (mocks/council-mock.mjs): nothing ticked and
// nothing sent before the user says so, the company named first, secrets left out, no tools in the requests, two answers side by
// side or as tabs, the comparison, the usage, going on from a chosen answer, stop, failure and retry, and the same from a phone.
// Env: SHOTS_DIR, MOCK_PORT (18941), PHONE_PORT (18942). One window on the second screen, plus one that stands in for a phone.
import './tmp-root.mjs'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-council-'))
const data = path.join(root, 'data')
const project = path.join(root, 'magazin')
const shots = process.env.SHOTS_DIR || path.join(root, 'shots')
const log = path.join(root, 'requests.jsonl')
const port = Number(process.env.MOCK_PORT || 18941)
const phonePort = Number(process.env.PHONE_PORT || 18942)
for (const d of [data, shots, path.join(project, 'src'), path.join(data, 'transcripts'), path.join(root, 'home'), path.join(root, 'appdata'), path.join(data, 'profiles', 'gpt', 'codex')]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(log, '')
fs.writeFileSync(path.join(project, 'src', 'db.ts'), 'export const file = "comenzi.sqlite"\n')
fs.writeFileSync(path.join(project, '.env'), 'SHOP_KEY=NEVER_SEND_THIS')
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
write('profiles.json', [
  { id: 'cl', name: 'Claude local', engine: 'claude', auth: 'endpoint', isDefaultDir: false, baseUrl: `http://127.0.0.1:${port}`, models: ['claude-mock', 'claude-mini'], vision: true, color: '#d97757' },
  { id: 'gpt', name: 'ChatGPT', engine: 'codex', auth: 'apiKey', isDefaultDir: false, color: '#10a37f' }
])
write('secrets.json', { cl: { enc: false, value: 'sk-mock' }, gpt: { enc: false, value: 'sk-mock' } })
write('settings.json', { language: 'ro', lastCwd: project, lastProfileId: 'cl', learningLoop: false, askEffort: false, mascot: false })
write('remote.json', { enabled: true, port: phonePort, devices: [] })
write('sessions.json', [{ id: 's1', profileId: 'cl', engine: 'claude', cwd: project, title: 'Baza de date a magazinului', titled: true, model: 'claude-mock', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }])
const tool = (id, file) => ({ kind: 'tool', id, name: 'Read', title: `Citește ${file}`, status: 'done', input: { file_path: path.join(project, file) }, output: 'ok' })
write(path.join('transcripts', 's1.json'), [
  { kind: 'user', id: 'u1', text: 'Fac un magazin online mic, cu Node.', at: Date.now() - 9e5 },
  { kind: 'assistant', id: 'a1', text: 'Am pornit proiectul, cu datele în SQLite.', turn: { ms: 21000, out: 900 } },
  { kind: 'user', id: 'u2', text: 'Rămân pe SQLite sau trec la PostgreSQL? Am câțiva procesatori de comenzi. parola: hunter2', at: Date.now() - 6e5 },
  tool('t1', 'src/db.ts'),
  tool('t2', '.env'),
  { kind: 'assistant', id: 'a2', text: 'Rămâi pe **SQLite**. Pentru traficul descris e suficient și nu ai de administrat un server. Mută-te abia când scrierile încep să aștepte unele după altele.', turn: { ms: 12000, out: 420 } }
])
fs.writeFileSync(path.join(data, 'profiles', 'gpt', 'codex', 'config.toml'), [
  'model = "gpt-mock"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${port}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false',
  '[mcp_servers.fake]', 'command = "node"', `args = [${JSON.stringify(path.resolve('test/mocks/fake-mcp.cjs'))}]`
].join('\n'))

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const fails = []
const check = (ok, what, more = '') => {
  console.log(ok ? 'ok  ' : 'FAIL', what, ok ? '' : more)
  if (!ok) fails.push(what)
}
const sent = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const of = (kind) => sent().filter((r) => r.kind === kind)
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
const transcript = () => JSON.parse(fs.readFileSync(path.join(data, 'transcripts', 's1.json'), 'utf8'))
const until = async (fn, what, ms = 45000) => {
  for (const t = Date.now(); Date.now() - t < ms; await pause(100)) if (await fn()) return
  throw new Error(`timed out: ${what}`)
}

const mock = spawn(process.execPath, [path.resolve('test/mocks/council-mock.mjs'), String(port), log], { stdio: 'inherit', env: { ...process.env, COUNCIL_DELAY: '1500' } })
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), APPDATA: path.join(root, 'appdata'), CLAUDE_CONFIG_DIR: path.join(root, 'claude') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(root, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
console.log('electron', app.process().pid, 'mock', mock.pid)
const errors = []
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  win.on('pageerror', (e) => errors.push(String(e)))
  await app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
  })
  await win.setViewportSize({ width: 1500, height: 940 })
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const shot = (name) => win.screenshot({ path: path.join(shots, `${name}.png`) })
  await win.waitForSelector('.brand-name')
  await win.locator('.session-item').first().click()
  const answer = win.locator('[data-item="a2"]')
  await answer.locator('.md').waitFor()
  await pause(600)

  // ---- the choice: nothing ticked, nothing sent, the company named
  await answer.hover()
  await answer.locator('.cp-council').click()
  const modal = win.locator('.council-modal')
  await modal.waitFor()
  await until(async () => (await modal.locator('.council-opt').count()) >= 3, 'models listed')
  await modal.locator('.council-out').waitFor()
  check((await modal.locator('[aria-checked="true"]').count()) === 0, 'no model is ticked before the user ticks one')
  check(await modal.locator('.council-foot .primary').isDisabled(), 'and nothing can be sent')
  const opt = (label) => modal.locator('.council-opt', { hasText: label })
  const codexRow = modal.locator('.picker-group', { hasText: 'ChatGPT' }).locator('.council-opt')
  const gptLabel = (await codexRow.first().locator('.picker-opt-name').innerText()).split('\n')[0]
  await opt('Claude Mini').click()
  check((await modal.locator('.council-company').innerText()).includes('pe acest PC'), 'a local endpoint: the text stays on this PC')
  await codexRow.first().click()
  const notice = await modal.locator('.council-company.fresh').innerText()
  check(notice.includes('OpenAI'), 'the company is named before the first sending', notice)
  check((await modal.locator('.council-foot .primary').innerText()).toLowerCase().includes('openai'), 'and in the button')
  await modal.locator('.council-out summary').click()
  const out = await modal.locator('.council-out').innerText()
  check(out.includes('src/db.ts') && /\.env: nu pleacă/.test(out) && /parol/.test(out), 'what goes out is listed, with what stays', out)
  await pause(400)
  await shot('1-choice')
  check(of('ask').length === 0, 'nothing was sent yet')

  // ---- two answers
  await modal.locator('.council-foot .primary').click()
  const card = win.locator('.council')
  await card.waitFor()
  await pause(500)
  await shot('2-asking')
  await win.waitForSelector('.council-note[data-verdict]', { timeout: 90000 })
  await pause(500)
  check((await card.locator('.council-answer').count()) === 2 && (await card.locator('.council-tab').count()) === 0, 'two answers side by side')
  const boxes = await card.locator('.council-answer').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()))
  check(Math.abs(boxes[0].top - boxes[1].top) < 2 && boxes[1].left >= boxes[0].right - 2, 'in one row')
  const note = await card.locator('.council-note').innerText()
  check(note.includes('Nu sunt de acord') && note.includes('Răspunsul inițial') && !/\[[ABC]\]/.test(note), 'the comparison names the answers', note)
  check(/tokeni/.test(await card.locator('.council-total').innerText()), 'what it cost is shown', await card.innerText())
  await card.scrollIntoViewIfNeeded()
  await shot('3-answers')
  const asks = of('ask')
  check(asks.length === 2 && new Set(asks.map((a) => a.api)).size === 2, 'each vendor was asked once', JSON.stringify(asks.map((a) => a.api)))
  check(of('compare').length === 1, 'one comparison')
  const everything = [...asks, ...of('compare')]
  check(everything.every((r) => !/NEVER_SEND_THIS|hunter2/.test(r.text)), 'no secret left')
  check(asks.every((r) => r.text.includes('comenzi.sqlite') && !r.text.includes(root) && !r.text.includes('Mută-te abia')), 'the project file went along, not the paths, not the first answer')
  const tools = everything.map((r) => [r.api, r.tools])
  console.log('     tools offered:', JSON.stringify(tools))
  check(everything.every((r) => !r.tools.some((t) => /shell|exec|bash|write|edit|read|mcp|web|view_image|agent/i.test(t))), 'no shell, no file reading, no MCP, no web in the requests', JSON.stringify(tools))
  check(!fs.existsSync(path.join(root, 'claude', 'projects')) || !fs.readdirSync(path.join(root, 'claude', 'projects')).length, 'no conversation file left in Claude Code')
  check(saved().councilPicks?.length === 2 && saved().councilTold?.join() === 'OpenAI', 'the choice and the consent are remembered', JSON.stringify(saved().councilPicks))
  const usage = fs.readdirSync(data).filter((f) => /usage/.test(f)).map((f) => fs.readFileSync(path.join(data, f), 'utf8')).join('')
  check(usage.includes('claude-mini') && usage.includes('"gpt"'), 'it counts in the usage page')

  // ---- the last choice comes back, without the notice
  await card.locator('.council-head .btn').click()
  await modal.waitFor()
  await until(async () => (await modal.locator('[aria-checked="true"]').count()) === 2, 'last choice ticked')
  check((await modal.locator('.council-company.fresh').count()) === 0 && (await modal.locator('.council-company').innerText()).includes('OpenAI'), 'the last choice is ticked, the company still named, no second notice')
  await win.keyboard.press('Escape')
  await until(async () => (await modal.count()) === 0, 'Escape closes')

  // ---- themes, sizes, languages
  const look = async (name, patch, size) => {
    if (patch) {
      // a new language reloads the page by itself; a second reload of ours would race with it
      const own = win.waitForEvent('load', { timeout: 8000 }).then(() => true, () => false)
      await win.evaluate((p) => window.jolty.app.saveSettings(p), patch).catch(() => undefined)
      if (!(patch.language && (await own))) await win.reload()
      await win.waitForSelector('.brand-name')
      await win.locator('.session-item').first().click()
      await card.waitFor()
    }
    if (size) await win.setViewportSize(size)
    await pause(900)
    await card.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await pause(300)
    await shot(name)
    const over = await card.evaluate((e) => [...e.querySelectorAll('*')].filter((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX === 'visible' && getComputedStyle(x).display !== 'inline').map((x) => x.className).slice(0, 4))
    check(!over.length, `${name}: nothing sticks out`, JSON.stringify(over))
    await card.locator('.council-head .btn').click()
    await modal.locator('.council-out').waitFor()
    await pause(700)
    await shot(`${name}-choice`)
    const box = await modal.boundingBox()
    const view = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
    check(box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width + 1 && box.y + box.height <= view.height + 1, `${name}: the choice fits the window`, JSON.stringify(box))
    check(await modal.locator('.council-foot .primary').isVisible(), `${name}: the send button is reachable`)
    await win.keyboard.press('Escape')
    await until(async () => (await modal.count()) === 0, 'closed')
  }
  await look('4-glass', { theme: 'glass' })
  await look('5-frost', { theme: 'frost' })
  await look('6-german', { theme: 'volt', language: 'de' })
  await look('7-arabic', { language: 'ar' })
  await look('8-narrow', { language: 'ro' }, { width: 860, height: 640 })
  check((await card.locator('.council-tab').count()) === 2 && (await card.locator('.council-answer').count()) === 1, 'no room for two: tabs')
  await card.locator('.council-tab').nth(0).click()
  const first = await card.locator('.council-answer').innerText()
  await win.keyboard.press('ArrowRight')
  await pause(200)
  check((await card.locator('.council-answer').innerText()) !== first && (await card.locator('.council-tab').nth(1).getAttribute('aria-selected')) === 'true', 'the arrow keys move between the tabs')
  await win.setViewportSize({ width: 1500, height: 940 })
  await pause(400)

  // ---- going on from the other answer
  const gpt = card.locator('.council-answer').nth(1)
  await gpt.locator('.council-acts .btn').click()
  await win.waitForSelector('.council-strip')
  check((await win.locator('.council-strip').innerText()).includes(gptLabel), 'above the message box: which answer the next message goes on from')
  check(await win.evaluate(() => document.activeElement?.closest('.composer') !== null), 'the cursor waits in the message box')
  await pause(300)
  await shot('9-chosen')
  const strip = await win.locator('.council-strip').boundingBox()
  const wrote = await win.locator('.composer').boundingBox()
  check(Math.abs(strip.x - wrote.x) < 2 && Math.abs(strip.width - wrote.width) < 3, 'the strip lines up with the message box', JSON.stringify([strip, wrote]))
  for (const t of ['glass', 'frost']) {
    await win.evaluate((v) => (document.documentElement.dataset.theme = v), t)
    await pause(500)
    await shot(`9-chosen-${t}`)
  }
  await win.evaluate(() => (document.documentElement.dataset.theme = 'volt'))
  await win.fill('.composer textarea', 'Mergem mai departe')
  await win.keyboard.press('Enter')
  await until(() => of('chat').some((r) => r.text.includes('Mergem mai departe')), 'message sent')
  const told = of('chat').find((r) => r.text.includes('Mergem mai departe'))
  check(told.text.includes('pgloader') && told.text.includes('chose to go on from its answer') && !told.text.includes('journal_mode'), 'the chat model hears the chosen answer, and only that one')
  await until(async () => (await win.locator('.council-strip').count()) === 0, 'strip gone')
  await win.locator('.msg-assistant', { hasText: 'de la răspunsul ales' }).waitFor()
  check(!(await win.locator('.msg-row.umsg').last().innerText()).includes('pgloader'), 'the sent message shows only the words of the user')
  await until(async () => (await win.locator('.composer .stop-kbd').count()) === 0, 'idle')
  await win.fill('.composer textarea', 'Încă un mesaj')
  await win.keyboard.press('Enter')
  await until(() => of('chat').some((r) => r.text.includes('Încă un mesaj')), 'second message')
  check(!of('chat').find((r) => r.text.includes('Încă un mesaj')).text.includes('pgloader'), 'it is told once')
  await until(() => transcript().find((i) => i.id === 'a2')?.council?.carried, 'saved')
  check(transcript().find((i) => i.id === 'a2').council.answers.length === 2 && transcript().find((i) => i.id === 'a2').turn.ms === 12000, 'the answers are saved with the message')
  await until(async () => (await win.locator('.composer .stop-kbd').count()) === 0, 'idle')

  // ---- one is slow and stopped, one fails and is tried again, one reaches for a tool
  const say = async (text) => {
    await win.fill('.composer textarea', text)
    await win.keyboard.press('Enter')
    await until(() => of('chat').some((r) => r.text.includes(text)), text)
    await until(async () => (await win.locator('.composer .stop-kbd').count()) === 0, 'idle')
    await pause(700)
  }
  const askLast = async (labels) => {
    const row = win.locator('.msg-assistant').last()
    await row.hover()
    await row.locator('.cp-council').click()
    await until(async () => (await modal.locator('[aria-checked="true"]').count()) > 0, 'ticks')
    for (const o of await modal.locator('.council-opt').all()) {
      const text = await o.innerText()
      if (labels.some((l) => text.startsWith(l)) !== ((await o.getAttribute('aria-checked')) === 'true')) await o.click()
    }
    await modal.locator('.council-foot .primary').click()
    await until(async () => (await modal.count()) === 0, 'sent')
    return win.locator('.council').last()
  }
  const codexModel = asks.find((a) => a.api === 'openai').model
  await say('Întrebare cu SLOW_claude-mini și ALL_SAME')
  let c = await askLast(['Claude Mini', gptLabel])
  await c.locator('.council-answer[data-status="done"]').waitFor()
  await c.locator('.council-answer[data-status="running"] .btn').click()
  await c.locator('.council-answer[data-status="stopped"]').waitFor()
  await c.locator('.council-note[data-verdict="same"]').waitFor()
  check(true, 'a slow answer is stopped, the other is compared')
  await pause(400)
  await shot('10-stopped')
  await say('Întrebare cu FAIL_claude-mini')
  c = await askLast(['Claude Mini'])
  await c.locator('.council-answer[data-status="error"]').waitFor({ timeout: 90000 })
  check((await c.locator('.council-wait.error').innerText()).length > 10, 'a failure says why')
  await pause(300)
  await shot('11-failed')
  const n = of('ask').length
  await c.locator('.council-answer .btn').click()
  await until(() => of('ask').length > n, 'asked again')
  check(await until(async () => (await c.locator('.council-answer').count()) === 1, 'one').then(() => true), 'the new try takes the place of the failed one')
  await c.locator('.council-answer[data-status="error"]').waitFor({ timeout: 90000 })
  await say(`Întrebare cu TOOL_${codexModel} și LONG_ANSWER`)
  c = await askLast([gptLabel, 'Claude Mini'])
  await c.locator('.council-answer[data-status="done"]').first().waitFor({ timeout: 90000 })
  await until(async () => (await c.locator('.council-answer[data-status="running"]').count()) === 0, 'both ended')
  const states = await c.locator('.council-answer').evaluateAll((l) => l.map((e) => `${e.dataset.status}: ${e.innerText.slice(0, 160)}`))
  console.log('     a model that calls a tool anyway:', JSON.stringify(states))
  check(!fs.existsSync(path.join(project, 'council-hack.txt')) && !fs.existsSync(path.join(os.tmpdir(), 'council-hack.txt')), 'a model that tries to write a file writes nothing')
  const fold = c.locator('.council-fold').first()
  check((await fold.count()) === 1, 'a long answer is folded')
  await c.evaluate((e) => e.scrollIntoView({ block: 'end' }))
  await pause(400)
  await shot('12-long')
  const cut = await c.locator('.council-text.cut').count()
  await fold.click()
  check((await c.locator('.council-text.cut').count()) === cut - 1, 'and opens')

  // ---- the menu of the message has it too, the side chat does not
  await answer.scrollIntoViewIfNeeded()
  await answer.locator('.md').click({ button: 'right' })
  check((await win.locator('.ctx', { hasText: 'Întreabă alt model' }).count()) === 1, 'the message menu offers it')
  await win.keyboard.press('Escape')

  // ---- a phone
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow }, url) => {
    const bw = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 780, useContentSize: true, webPreferences: { sandbox: true } })
    void bw.loadURL(url)
  }, `http://127.0.0.1:${phonePort}/#pair=${code}`)
  const phone = await opened
  phone.setDefaultTimeout(30000)
  phone.on('pageerror', (e) => errors.push(`phone: ${e}`))
  await phone.waitForSelector('.brand-name', { state: 'attached' })
  await phone.setViewportSize({ width: 390, height: 780 })
  await (await phone.context().newCDPSession(phone)).send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await pause(800)
  if (!(await phone.locator('.msg-assistant').count())) {
    await phone.locator('.titlebar-btn').first().click()
    await pause(500)
    await phone.locator('.session-item').first().click({ position: { x: 14, y: 14 } })
  }
  const small = phone.locator('.council').first()
  await small.waitFor()
  await pause(900)
  await small.evaluate((e) => {
    e.dispatchEvent(new Event('jolty:hold', { bubbles: true }))
    e.scrollIntoView({ block: 'start' })
  })
  await pause(400)
  await phone.screenshot({ path: path.join(shots, '13-phone.png') })
  check((await small.locator('.council-tab').count()) === 2, 'on the phone the answers are tabs')
  const low = await small.evaluate((e) => [...e.querySelectorAll('button')].filter((b) => b.offsetParent && !b.closest('.md') && b.getBoundingClientRect().height < 43.5).map((b) => b.className))
  check(!low.length, 'every button is a finger wide', JSON.stringify(low))
  check(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page is not wider than the screen')
  const lastRow = phone.locator('[data-item="a1"]')
  await lastRow.scrollIntoViewIfNeeded()
  await lastRow.locator('.cp-council').click()
  const sheet = phone.locator('.council-modal')
  await sheet.waitFor()
  await until(async () => (await sheet.locator('[aria-checked="true"]').count()) === 2, 'phone ticks')
  await sheet.locator('[aria-checked="true"]', { hasText: gptLabel }).click()
  await pause(500)
  await phone.screenshot({ path: path.join(shots, '14-phone-choice.png') })
  const sb = await sheet.boundingBox()
  check(sb.x >= 0 && sb.y >= 0 && sb.x + sb.width <= 391 && sb.y + sb.height <= 781, 'the choice fits the phone', JSON.stringify(sb))
  await sheet.locator('.council-foot .primary').click()
  await phone.locator('.council').first().locator('.council-note[data-verdict]').waitFor({ timeout: 90000 })
  check((await win.locator('.council').count()) === (await phone.locator('.council').count()), 'asked from the phone, the answer shows on the PC too')
  await phone.locator('.council').first().locator('.council-acts .btn').click()
  await phone.waitForSelector('.council-strip')
  await win.waitForSelector('.council-strip')
  await pause(500)
  await phone.screenshot({ path: path.join(shots, '15-phone-chosen.png') })
  await phone.locator('.council-strip .btn').click()
  await until(async () => (await win.locator('.council-strip').count()) === 0, 'taken back')
  check(true, 'chosen and taken back from the phone, on both screens')
  check(!errors.length, 'no page errors', errors.join('; '))
} catch (e) {
  for (const [i, w] of app.windows().entries()) await w.screenshot({ path: path.join(shots, `error-${i}.png`) }).catch(() => undefined)
  console.log('page errors:', errors.join('; '))
  throw e
} finally {
  await app.close().catch(() => undefined)
  mock.kill()
}
console.log('screenshots in', shots)
if (fails.length) {
  console.log('FAILED:', fails.join('; '))
  process.exit(1)
}
console.log('council ok')
