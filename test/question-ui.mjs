// The question card: options with pictures are tiles with their picture, one click chooses, the magnifier and V show one large without
// choosing it, the arrows step between them; previews to read stand beside the list; the card scrolls inside, folds to a line and never
// takes the whole conversation; a double click sends. THEMES=volt,glass WIDTHS=1280,390 SHOTS=<dir>   (needs a build, no model)
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { _electron as electron } from 'playwright-core'

const THEMES = (process.env.THEMES || 'volt').split(',')
const WIDTHS = (process.env.WIDTHS || '1280').split(',').map(Number)
const shots = process.env.SHOTS
if (shots) fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-question-'))
/** a made-up poster: a ground, a disc and bars, so the options look different */
function poster(name, [r, g, b], side) {
  const [w, h] = [900, 600]
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const disc = (x - (side ? 640 : 260)) ** 2 + (y - 250) ** 2 < 150 ** 2
    const bar = y > 470 && y < 520 && x > 80 && x < (side ? 700 : 460)
    raw.set(disc ? [250, 244, 226] : bar ? [20, 20, 20] : [r - y / 12, g - y / 12, b - y / 12].map((v) => Math.max(0, v)), y * (w * 3 + 1) + 1 + x * 3)
  }
  const chunk = (type, body) => { const t = Buffer.concat([Buffer.from(type), body]); const o = Buffer.alloc(body.length + 12); o.writeUInt32BE(body.length); t.copy(o, 4); o.writeUInt32BE(zlib.crc32(t), body.length + 8); return o }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8)
  const file = path.join(data, name)
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
  return file
}
const pics = [poster('poster a.png', [214, 92, 60], false), poster('poster-b.png', [58, 110, 190], true), poster('poster-c.png', [84, 150, 96], false)]
const W = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
W('profiles.json', [{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }])
W('sessions.json', [{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Poster for the fair', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }])
W('settings.json', { language: 'en', newChatFolder: 'last', lastCwd: data, mascot: false, uiScale: 100, theme: THEMES[0], lowPower: 'off' })
fs.mkdirSync(path.join(data, 'transcripts'))
W('transcripts/s1.json', [{ kind: 'user', id: 'u1', text: 'Draw three posters for the book fair and let me pick one.' }, { kind: 'assistant', id: 'a1', text: Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1} about how the posters were made and what each one tries to say.`).join('\n\n') }])
const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_TEST_AT: '-6000,100' }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--window-position=-6000,100', '--force-device-scale-factor=1'], env, timeout: 60000 })
const proc = app.process()
const send = (e) => app.evaluate(({ BrowserWindow }, e) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', e), e)
const PICS = { question: 'Which poster goes to print?', header: 'Poster', options: [{ label: 'Sunrise (recommended)', description: 'Warm, reads from far away', image: pics[0] }, { label: 'Harbor', description: 'Calm, with room for a sponsor', image: pics[1] }, { label: 'Orchard', image: pics[2].split(path.sep).join('/') }] }
const TEXTS = { question: 'How should the page be laid out?', options: [{ label: 'Two columns', description: 'Text beside the picture', preview: '+--------+--------+\n| text   | photo  |\n|        |        |\n+--------+--------+' }, { label: 'One column', preview: '### Heading\n\n- picture first\n- then the text' }], multiSelect: false }
let n = 0
const ask = async (questions) => {
  const id = `q${++n}`
  await send({ type: 'permission', sessionId: 's1', request: { id, toolName: 'AskUserQuestion', title: questions[0].question, canAllowForSession: false, questions } })
  return id
}
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(15000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  // what the card answers, without an engine
  await app.evaluate(({ ipcMain, BrowserWindow }) => { globalThis.answers = []; globalThis.sent = []; ipcMain.removeHandler('sessions:send'); ipcMain.handle('sessions:send', (_e, ...a) => { globalThis.sent.push(a) }); ipcMain.removeHandler('sessions:respond'); ipcMain.handle('sessions:respond', (_e, ...a) => { globalThis.answers.push(a); BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', { type: 'permissionResolved', sessionId: a[0], requestId: a[1] }) }) })
  const answers = () => app.evaluate(() => globalThis.answers.splice(0))
  const shot = async (name) => { if (shots) { await pause(450); await win.screenshot({ path: path.join(shots, `${name}.png`) }) } }
  for (const theme of THEMES) for (const w of WIDTHS) {
    const tag = `${theme}-${w}`
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), theme)
    await win.waitForFunction((t) => document.documentElement.dataset.theme === t, theme)
    await app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(300, 400); b.setContentSize(w, w < 500 ? 844 : 860); b.setPosition(-6000, 100) }, w)
    if ((w < 500) !== ((await win.locator('.app.no-sidebar').count()) > 0)) await win.locator('.titlebar-btn').first().evaluate((e) => e.click())
    await win.locator('.session-item').first().evaluate((e) => e.click())
    await win.waitForSelector('.msg-assistant')
    let id = await ask([PICS])
    await win.waitForFunction(() => document.querySelectorAll('.question-thumb img').length === 3)
    await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await pause(400)
    const m = await win.evaluate(() => {
      const c = document.querySelector('.permission.question').getBoundingClientRect()
      const box = document.querySelector('.messages')
      return { h: c.height, room: box.clientHeight, scrolls: box.scrollHeight > box.clientHeight, wide: document.querySelector('.question-scroll').scrollWidth - document.querySelector('.question-scroll').clientWidth }
    })
    assert.ok(m.h < 0.85 * 860 && m.scrolls && m.wide <= 1, `${tag}: the card leaves the conversation in reach ${JSON.stringify(m)}`)
    await shot(`question-pictures-${tag}`)
    const on = () => win.locator('.question-option[data-on] .question-label').allInnerTexts()
    // the magnifier looks, it does not choose
    await win.locator('.question-zoom').nth(1).click()
    await win.waitForSelector('.lightbox img')
    assert.deepEqual(await on(), [], `${tag}: looking does not choose`)
    assert.match(await win.locator('.lightbox-bar').innerText(), /Harbor/)
    await win.keyboard.press('ArrowRight')
    await win.waitForFunction(() => /Orchard/.test(document.querySelector('.lightbox-bar').textContent))
    await win.keyboard.press('ArrowLeft')
    await win.waitForFunction(() => /Harbor/.test(document.querySelector('.lightbox-bar').textContent) && document.querySelector('.lightbox img'))
    await shot(`question-large-${tag}`)
    // side by side: they zoom and move as one
    await win.keyboard.press('c')
    await win.waitForFunction(() => document.querySelectorAll('.stage-pane img').length === 2)
    await win.keyboard.press('1')
    await win.waitForFunction(() => document.querySelectorAll('.stage-pane img').length === 3)
    const pane = await win.locator('.stage-pane').first().boundingBox()
    await win.mouse.move(pane.x + pane.width * 0.3, pane.y + pane.height * 0.4)
    for (let i = 0; i < 4; i++) await win.mouse.wheel(0, -300)
    await pause(150)
    const moved = await win.locator('.stage-pane img').evaluateAll((l) => l.map((e) => e.style.transform))
    assert.ok(new Set(moved).size === 1 && !/scale\(1\)/.test(moved[0]), `${tag}: one zoom for all (${moved})`)
    await shot(`question-compare-${tag}`)
    await win.keyboard.press('0')
    await win.keyboard.press('r')
    await win.keyboard.press('b')
    await pause(150)
    const full = await win.evaluate(() => ({ w: document.querySelector('.stage-pane img').offsetWidth * devicePixelRatio, light: getComputedStyle(document.querySelector('.stage-pane')).backgroundColor }))
    assert.ok(Math.abs(full.w - 900) <= 1 && /24\d, 24\d/.test(full.light), `${tag}: actual size on a light ground ${JSON.stringify(full)}`)
    await shot(`question-real-${tag}`)
    await win.keyboard.press('r')
    await win.keyboard.press('b')
    // back to one at a time: the first of those shown
    await win.keyboard.press('c')
    await win.keyboard.press('2')
    await win.waitForFunction(() => document.querySelectorAll('.stage-pane').length === 1 && /Harbor/.test(document.querySelector('.lightbox-bar').textContent))
    await win.locator('.question-choose').click()
    await win.waitForSelector('.lightbox', { state: 'detached' })
    assert.deepEqual(await on(), ['Harbor'], `${tag}: chosen from the large view`)
    // one click on the picture chooses; V opens, Escape closes and nothing is answered
    await win.locator('.question-thumb').first().click()
    assert.deepEqual((await on()).map((x) => x.replace(/\s+/g, ' ')), ['Sunrise Recommended'])
    await win.keyboard.press('v')
    await win.waitForSelector('.lightbox img')
    await win.keyboard.press('Escape')
    await win.waitForSelector('.lightbox', { state: 'detached' })
    assert.deepEqual((await on()).map((x) => x.replace(/\s+/g, ' ')), ['Sunrise Recommended'], `${tag}: keys of the large view stay in it`)
    assert.deepEqual(await answers(), [])
    // folded to a line, and back with the choice kept
    await win.locator('.question-head').click()
    assert.ok((await win.locator('.permission.question').boundingBox()).height < 70, `${tag}: folded`)
    await shot(`question-folded-${tag}`)
    await win.locator('.question-head').click()
    assert.deepEqual((await on()).map((x) => x.replace(/\s+/g, ' ')), ['Sunrise Recommended'])
    await win.evaluate(() => document.activeElement?.blur())
    await win.keyboard.press('3')
    // with an answer the numbers begin with the first question again
    await win.locator('.question-actions .btn.primary').click()
    await win.waitForSelector('.permission.question', { state: 'detached' })
    let a = await answers()
    assert.equal(a[0][1], id)
    assert.equal(a[0][3]['Which poster goes to print?'], 'Orchard')
    // a double click is the choice and the send
    id = await ask([PICS])
    await win.waitForSelector('.question-thumb img')
    await win.locator('.question-option').nth(1).dblclick()
    await win.waitForSelector('.permission.question', { state: 'detached' })
    a = await answers()
    assert.deepEqual([a.length, a[0][1], a[0][3]['Which poster goes to print?']], [1, id, 'Harbor'], `${tag}: a double click sends once`)
    // something to read
    id = await ask([TEXTS, { question: 'Tell the printer today?', options: [{ label: 'Yes' }, { label: 'No' }] }])
    await win.waitForFunction(() => [...document.querySelectorAll('.question-side, .question-under')].some((e) => e.offsetHeight > 20))
    await win.locator('.question-tile').nth(1).hover()
    if (w > 900) assert.match(await win.locator('.question-side').innerText(), /picture first/, `${tag}: the preview of the option under the pointer`)
    await shot(`question-previews-${tag}`)
    await win.keyboard.press('1')
    await win.keyboard.press('2')
    await win.keyboard.press('Enter')
    await win.waitForSelector('.permission.question', { state: 'detached' })
    a = await answers()
    assert.deepEqual(a[0][3], { 'How should the page be laid out?': 'Two columns', 'Tell the printer today?': 'No' }, `${tag}: number keys and Enter`)
    // a word on the choice goes with it
    id = await ask([PICS])
    await win.waitForSelector('.question-thumb img')
    assert.equal(await win.locator('.question-note').count(), 0, `${tag}: nothing extra before a choice`)
    await win.locator('.question-option').first().click()
    await win.locator('.question-note').fill('but smaller')
    await shot(`question-note-${tag}`)
    await win.keyboard.press('Enter')
    await win.waitForSelector('.permission.question', { state: 'detached' })
    assert.match((await answers())[0][3]['Which poster goes to print?'], /^Sunrise \(recommended\)\nNote from the user about this choice: but smaller$/)
    // the short facts, and what stays in the conversation
    const FACTS = { ...PICS, options: [{ ...PICS.options[0], pros: ['reads from far', 'two inks'], cons: ['no room for a sponsor'], cost: '40 EUR, one day', why: 'The fair is outdoors.' }, { ...PICS.options[1], pros: ['calm'], cost: '55 EUR, two days' }, PICS.options[2]] }
    id = await ask([FACTS])
    await win.waitForSelector('.question-facts')
    assert.match(await win.locator('.question-tile').first().innerText(), /Sunrise\s*Recommended[\s\S]*outdoors[\s\S]*two inks[\s\S]*sponsor[\s\S]*40 EUR/, tag)
    await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
    const cut = await win.locator('.question-tile').evaluateAll((l) => l.filter((t) => [...t.querySelectorAll('.question-facts > span')].some((e) => e.getBoundingClientRect().right > t.getBoundingClientRect().right + 1)).length)
    assert.equal(cut, 0, `${tag}: no point runs out of its tile`)
    await shot(`question-facts-${tag}`)
    await win.locator('.question-actions .btn', { hasText: 'You decide' }).click()
    await win.waitForSelector('.permission.question', { state: 'detached' })
    await answers()
    await send({ type: 'item', sessionId: 's1', item: { kind: 'notice', id: `asked-${tag}`, text: 'x', level: 'info', card: 'asked', asked: { questions: [PICS], answers: { [PICS.question]: 'Harbor\nNote from the user about this choice: a little darker' } } } })
    const asked = win.locator('.asked').last()
    await asked.locator('img').waitFor()
    await asked.scrollIntoViewIfNeeded()
    await pause(250)
    assert.match(await asked.innerText(), /Which poster goes to print\?\s*You chose:\s*Harbor\s+a little darker/, tag)
    await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await shot(`question-asked-${tag}`)
    await asked.locator('.btn').click()
    await win.locator('.permission.question .question-option').nth(2).click()
    assert.equal(await win.locator('.question-actions .btn', { hasText: 'Explain' }).count(), 0, 'only another choice')
    await win.locator('.question-actions .btn.primary').click()
    await win.waitForSelector('.permission.question', { state: 'detached' })
    const sent = await app.evaluate(() => globalThis.sent.splice(0))
    assert.deepEqual(sent.map((x) => x.slice(0, 2)), [['s1', 'I changed my mind. For the question "Which poster goes to print?" I now choose: Orchard']], tag)
    // no choice yet: explain, and other ones with the reason; an answered question keeps its answer
    const YES = { question: 'Tell the printer today?', options: [{ label: 'Yes' }, { label: 'No' }] }
    await ask([YES, PICS])
    await win.locator('.question-option', { hasText: 'Yes' }).click()
    await win.locator('.question-actions .btn', { hasText: 'Explain' }).click()
    await win.waitForSelector('.permission.question', { state: 'detached' })
    a = (await answers())[0]
    assert.equal(a[2], 'allow')
    assert.equal(a[3]['Tell the printer today?'], 'Yes')
    assert.match(a[3]['Which poster goes to print?'], /explain the options more simply/)
    await ask([PICS])
    await win.locator('.question-actions .btn', { hasText: 'Other options' }).click()
    await win.locator('.question-why input').fill('too bright')
    await shot(`question-others-${tag}`)
    await win.keyboard.press('Enter')
    await win.waitForSelector('.permission.question', { state: 'detached' })
    assert.match((await answers())[0][3]['Which poster goes to print?'], /wants other options.*too bright$/)
    console.log('ok', tag)
  }
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }) } catch { /* a file still held: the temp folder is cleaned later */ }
}
