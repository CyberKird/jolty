// Image files a chat mentions by path, in the real window with a seeded data folder: a thumbnail under the line for PNG, JPG, WEBP and GIF, a
// grid for eight, one for a path written twice; nothing for a missing file, a huge one, a server path, a symlink or a junction out of the
// folder; the hover preview, the one lightbox (copy path, show in folder, Escape), cards of tools that read an image, the setting.
//   SHOTS_DIR=<folder> keeps pictures at 1280x720 and 3840x2160 in every theme. No model and no network. One window, never focused.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'
import { GIF, JPG, PNG, WEBP } from './path-images-files.mjs'

// not named jolty-...: the app's own temp folders are allowed, and "outside" must be outside
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pathimg-ui-')))
const data = path.join(base, 'data')
const project = path.join(base, 'My project')
const outside = path.join(base, 'elsewhere')
for (const d of [path.join(data, 'transcripts'), path.join(project, '.shots', 'set_one_a'), outside]) fs.mkdirSync(d, { recursive: true })
const file = (p, b) => (fs.writeFileSync(p, b), p)
const png = file(path.join(project, '.shots', 'my_map_1.png'), fs.readFileSync('shots/mascot-01-home.png'))
file(path.join(project, 'photo.jpg'), JPG)
file(path.join(project, 'art.webp'), WEBP)
file(path.join(project, 'loop.gif'), GIF)
file(path.join(project, 'fake.png'), Buffer.from('<svg onload="alert(1)"></svg>'))
const huge = file(path.join(project, 'huge.png'), PNG)
fs.truncateSync(huge, 30 * 1024 * 1024 + 1)
const priv = file(path.join(outside, 'private.png'), PNG)
fs.symlinkSync(outside, path.join(project, 'junction'), 'junction')
let symlink = true
try {
  fs.symlinkSync(priv, path.join(project, 'link.png'), 'file')
} catch {
  symlink = false
}
const shots = ['01-home', '02-typing', '03-permission', '04-cheer', '05-held', '06-dropped']
const eight = Array.from({ length: 8 }, (_, i) => file(path.join(project, '.shots', 'set_one_a', `F${i + 1}.png`), i === 6 ? fs.readFileSync('build/icon.png') : i === 7 ? JPG : fs.readFileSync(`shots/mascot-${shots[i]}.png`)))

const a = (id, text) => ({ kind: 'assistant', id, text })
const u = (id) => ({ kind: 'user', id, text: `question ${id}` })
const items = [
  u('u1'), a('one', `The map is ready: ${png}\n\nIt shows the whole area, with the names of the streets.`),
  u('u2'), a('kinds', 'Four formats: `photo.jpg` and `./art.webp`, then [the loop](loop.gif).'),
  u('u3'), a('none', [`Missing: ${path.join(project, 'nope.png')}`, `Huge: ${huge}`, `Outside: ${priv}`, `Server: \\\\localhost\\share\\a.png`, 'Junction: `junction\\private.png`', symlink ? 'Symlink: `link.png`' : 'Symlink: not made', 'Web: https://example.invalid/a.png'].join('\n\n')),
  u('u4'), a('fake', 'Not an image: `fake.png`'),
  u('u5'), a('twice', `First ${png} here.\n\nAgain \`${png.replaceAll('\\', '/')}\` and in lower case \`${png.toLowerCase()}\`.`),
  u('u6'), a('md', `Embedded:\n\n![The weapon map](<${png}>)\n\n![Private](<${priv}>)\n\nThe map again: ${png}`),
  u('u7'), { kind: 'tool', id: 't1', name: 'Read', title: 'Read', status: 'done', input: { file_path: png }, output: 'image', images: [`data:image/png;base64,${fs.readFileSync(png).toString('base64')}`] }, a('after1', 'I looked at the picture.'),
  u('u8'), { kind: 'tool', id: 't2', name: 'Read', title: 'Read', status: 'done', input: { file_path: path.join(project, 'photo.jpg') }, output: 'image' }, { kind: 'tool', id: 't3', name: 'Read', title: 'Read', status: 'done', input: { file_path: priv }, output: 'image' }, a('after2', 'And these.'),
  u('u9'), a('eight', `The eight versions are done:\n\n${eight.map((p) => `- ${p}`).join('\n')}\n\nTell me which one you like.`)
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: project, title: 'Images', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: project, mascot: false, theme: 'volt' }))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify(items))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
console.log('electron pid', app.process().pid)
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  await app.evaluate(({ BrowserWindow, shell }) => {
    globalThis.__revealed = []
    shell.showItemInFolder = (p) => void globalThis.__revealed.push(p)
    BrowserWindow.getAllWindows()[0].setBounds({ x: 3880, y: 40, width: 1280, height: 720 })
  })
  await win.setViewportSize({ width: 1280, height: 720 })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  const msg = (id) => win.locator(`.msg-assistant[data-item="${id}"]`)
  const labels = (loc) => loc.locator('.pic-name').evaluateAll((l) => l.map((x) => x.dataset.t))
  const settle = async (loc) => {
    // a scroll made by a script is not the reader's, and the chat would go back to its end: the event says someone reads here
    await win.evaluate(() => document.querySelector('.messages').dispatchEvent(new Event('jolty:hold')))
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await pause(700)
  }

  // ---- eight in one message (the chat opens at its end)
  await msg('eight').locator('.pic[data-state=ready]').nth(7).waitFor()
  assert.deepEqual(await labels(msg('eight')), eight.map((p) => path.basename(p)))
  check(true, 'eight paths: a grid of eight, in text order, each with its name')
  check((await msg('eight').locator('.pics').count()) === 1, 'one grid, not one per line')
  const big = await msg('eight').locator('.pic').evaluateAll((l) => l.map((x) => x.querySelector('img').getBoundingClientRect()).map((r) => Math.max(r.width, r.height)))
  check(big.every((n) => n <= 241), `no thumbnail is over 240 px (${Math.max(...big)})`)
  check(/Tell me/.test(await msg('eight').evaluate((m) => m.querySelector('.md-pics').nextElementSibling.textContent)), 'the grid is under the list that names them, above the text after it')
  const thumbSize = await msg('eight').locator('img').first().evaluate((i) => Math.max(i.naturalWidth, i.naturalHeight))
  check(thumbSize <= 480, `the page holds small copies, not the files (${thumbSize} px)`)

  // ---- one path, under its line; a folder with a dot and a name with underscores keep their characters
  await settle(msg('one'))
  await msg('one').locator('.pic[data-state=ready]').waitFor()
  check((await msg('one').locator('.md p').first().textContent()).endsWith(png), 'the path is shown as it was written')
  check((await msg('one').evaluate((m) => m.querySelector('.md-pics').previousElementSibling === m.querySelector('.md p'))) === true, 'the thumbnail is right under the line with the path')
  await settle(msg('kinds'))
  await msg('kinds').locator('.pic[data-state=ready]').nth(2).waitFor()
  assert.deepEqual(await labels(msg('kinds')), ['photo.jpg', 'art.webp', 'loop.gif'])
  check(true, 'JPG, WEBP and GIF, from inline code and a link, relative to the project folder')

  // ---- what stays text
  await settle(msg('none'))
  await pause(800)
  check((await msg('none').locator('.pic').count()) === 0, `missing, over 30 MB, outside, server path, junction${symlink ? ', symlink' : ' (symlink not testable here)'} and web address: no preview, only text`)
  await settle(msg('fake'))
  await pause(500)
  check((await msg('fake').locator('.pic').count()) === 0, 'a file that only claims to be an image stays text')
  await settle(msg('twice'))
  await msg('twice').locator('.pic[data-state=ready]').waitFor()
  check((await msg('twice').locator('.pic').count()) === 1, 'the same file written three ways: one thumbnail')
  for (const p of [priv, '\\\\localhost\\share\\a.png', 'junction\\private.png']) check(await win.evaluate((x) => window.jolty.app.pathImage('s1', x).then(() => false, () => true), p), `the main process refuses ${path.basename(p)} asked directly`)
  await win.evaluate((dir) => window.jolty.app.saveSettings({ imageFolders: [dir] }), outside)
  check(await win.evaluate((x) => window.jolty.app.pathImage('s1', x).then(() => false, () => true), priv), 'the page cannot approve a folder by itself')

  // ---- Markdown images: large and from anywhere on the PC, as before
  await settle(msg('md'))
  await msg('md').locator('.md-img img').nth(1).waitFor()
  await pause(500)
  const md = await msg('md').locator('.md-img img').evaluateAll((l) => l.map((i) => ({ alt: i.alt, w: i.naturalWidth, shown: i.clientWidth })))
  check(md[0].w === PNGW(png) && md[0].shown > 400, `a Markdown image is shown large, from the file itself (${JSON.stringify(md[0])})`)
  check(md[1].alt === 'Private' && md[1].w === 64, 'a Markdown image outside every allowed folder is shown')
  check((await msg('md').locator('.pic').count()) === 0, 'the path of an image embedded above it adds no thumbnail')
  await msg('md').locator('.md-img img').nth(1).click()
  await win.locator('.lightbox img').waitFor()
  check((await win.locator('.lightbox-btn', { hasText: 'Copy path' }).count()) === 1, 'it opens in the same lightbox, with its path')
  await win.keyboard.press('Escape')
  await pause(500)

  // ---- hover, click, lightbox
  await settle(msg('one'))
  const tile = msg('one').locator('.pic')
  await tile.hover()
  await win.locator('.pic-peek').waitFor()
  await pause(600)
  const peek = await win.evaluate(() => {
    const r = document.querySelector('.pic-peek').getBoundingClientRect()
    const i = document.querySelector('.pic-peek img')
    const t = document.querySelector('.msg-assistant[data-item="one"] .pic').getBoundingClientRect()
    return { w: i.clientWidth, h: i.clientHeight, natural: i.naturalWidth, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, over: !(r.right <= t.left || r.left >= t.right || r.bottom <= t.top || r.top >= t.bottom) }
  })
  check(Math.max(peek.w, peek.h) <= 720 && peek.w > 260 && peek.inside && !peek.over, `hover: a bigger preview, in the window, beside the thumbnail (${JSON.stringify(peek)})`)
  await tile.click()
  await win.locator('.lightbox img').waitFor()
  await pause(300)
  check((await win.locator('.pic-peek[data-state=open]').count()) === 0, 'the hover preview is gone behind the lightbox')
  check((await win.locator('.lightbox img').evaluate((i) => i.naturalWidth)) === PNGW(png), 'the lightbox shows the file itself')
  const hints = await win.locator('.lightbox-bar button').evaluateAll((l) => l.every((b) => b.title))
  check(hints, 'every button of the lightbox has a hint')
  await win.mouse.move(640, 360)
  await win.mouse.wheel(0, -500)
  await pause(200)
  check((await win.locator('.lightbox img[data-zoomed]').count()) === 1, 'the wheel zooms')
  await win.evaluate(() => (window.__copied = undefined))
  await app.evaluate(({ clipboard }) => {
    globalThis.__was = clipboard.writeText
    clipboard.writeText = (t) => void (globalThis.__clip = t)
  })
  await win.locator('.lightbox-btn', { hasText: 'Copy path' }).click()
  await pause(200)
  const clip = await app.evaluate(() => globalThis.__clip)
  check(clip === png, `"Copy path" copies the path (${clip})`)
  await win.locator('.lightbox-btn', { hasText: 'Show in folder' }).click()
  await pause(200)
  check((await app.evaluate(() => globalThis.__revealed.at(-1))) === png, '"Show in folder" shows the file')
  await win.keyboard.press('Escape')
  await pause(500)
  check((await win.locator('.lightbox').count()) === 0, 'Escape closes it')

  // ---- cards of tools
  await settle(msg('after1'))
  const card = win.locator('.steps[data-item="t1"]')
  await card.locator('.pic[data-state=ready]').waitFor()
  check(true, 'the card of a tool that read an image shows it')
  const second = win.locator('.steps[data-item="t2"]')
  await settle(second)
  await second.locator('.pic[data-state=ready]').waitFor()
  assert.deepEqual(await labels(second), ['photo.jpg'])
  check(true, 'read from the file when the tool kept no picture; one outside the folders stays text')
  await card.locator('.steps-head').click()
  await pause(500)
  check((await card.locator('.pic').count()) === 1, 'opened, the thumbnail is on its own step')
  await card.locator('.steps-head').click()

  // ---- while an answer streams: nothing moves twice, the picture is not loaded again
  const emit = (e) => app.evaluate((_, ev) => globalThis.joltyTestEvent(ev), e)
  await emit({ type: 'status', sessionId: 's1', status: 'running' })
  await emit({ type: 'item', sessionId: 's1', item: u('u10') })
  // a picture the tool gives back is in the chat while it is open (it is not kept on disk), wherever the file is
  await emit({ type: 'item', sessionId: 's1', item: { kind: 'tool', id: 't9', name: 'Read', title: 'Read', status: 'done', input: { file_path: priv }, output: 'image', images: [`data:image/png;base64,${PNG.toString('base64')}`] } })
  await emit({ type: 'item', sessionId: 's1', item: a('live', '') })
  const say = (delta) => emit({ type: 'delta', sessionId: 's1', itemId: 'live', kind: 'assistant', delta })
  await say(`Here: ${png}\n\nThe text goes on `)
  await say('for a while, long enough to be a sentence of its own. ')
  await settle(msg('live'))
  await msg('live').locator('.pic[data-state=ready]').waitFor()
  await msg('live').locator('.pic img').evaluate((i) => {
    window.__img = i
    window.__moves = []
    window.__loads = 0
    i.addEventListener('load', () => window.__loads++)
  })
  const top = () => msg('live').evaluate((m) => m.querySelector('.pic').getBoundingClientRect().top - m.querySelector('.md p').getBoundingClientRect().top)
  const before = await top()
  for (let i = 0; i < 30; i++) await say(`More words ${i}${i % 6 === 5 ? '.\n\n' : ' '}`)
  await pause(400)
  check(await win.evaluate(() => window.__img.isConnected && window.__loads === 0 && document.querySelector('.msg-assistant[data-item="live"] .pic img') === window.__img), 'the thumbnail stays the same element while the answer grows')
  check(Math.abs((await top()) - before) < 1, 'and stays in its place')
  await emit({ type: 'status', sessionId: 's1', status: 'idle' })
  const given = win.locator('.steps[data-item="t9"]')
  await settle(given)
  check((await given.locator('.pic[data-state=ready]').count()) === 1, 'a picture the tool gave back is on its card')
  await given.locator('.steps-head').click()
  await pause(400)
  await given.locator('.tool-head').click()
  await pause(500)
  check((await given.locator('.tool-images img').count()) === 1, 'and its step still opens to the picture, as before')

  // ---- a folder the user approves (the PC's dialog, answered here), then the switch
  await app.evaluate(({ dialog }, dir) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })), outside)
  await win.evaluate(() => window.jolty.app.addImageFolder())
  await settle(msg('none'))
  await msg('none').locator('.pic[data-state=ready]').first().waitFor()
  check((await labels(msg('none'))).every((n) => n === 'private.png'), 'an approved folder: its image shows, in the chat already open')
  await win.evaluate((d) => window.jolty.app.removeImageFolder(d), outside)
  await pause(900)
  check((await msg('none').locator('.pic').count()) === 0, 'taken back: text again')
  await win.evaluate(() => window.jolty.app.saveSettings({ imagePreview: false }))
  await pause(700)
  check((await msg('one').locator('.pic').count()) === 0 && (await msg('md').locator('.md-img img').count()) === 2, 'the setting off: paths are text, a Markdown image still shows')
  await win.evaluate(() => window.jolty.app.saveSettings({ imagePreview: true }))
  await pause(500)
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`)

  // ---- pictures of it
  if (process.env.SHOTS_DIR) {
    const dir = process.env.SHOTS_DIR
    fs.mkdirSync(dir, { recursive: true })
    for (const [w, h] of [[1280, 720], [3840, 2160]]) {
      await win.setViewportSize({ width: w, height: h })
      for (const theme of ['volt', 'glass', 'frost']) {
        await win.evaluate((t) => {
          if (t === 'volt') delete document.documentElement.dataset.theme
          else document.documentElement.dataset.theme = t
        }, theme)
        const shot = async (name) => {
          await pause(700)
          await win.screenshot({ path: path.join(dir, `${name}-${theme}-${w}x${h}.png`) })
        }
        await win.mouse.move(5, 5)
        await msg('eight').evaluate((m) => m.scrollIntoView({ block: 'end' }))
        await shot('grid')
        await msg('eight').locator('.pic').nth(1).hover()
        await win.locator('.pic-peek').waitFor()
        await shot('hover')
        await msg('eight').locator('.pic').nth(1).click()
        await win.locator('.lightbox img').waitFor()
        await shot('lightbox')
        await win.keyboard.press('Escape')
        await pause(300)
        await card.evaluate((m) => m.scrollIntoView({ block: 'center' }))
        await shot('cards')
      }
    }
    await win.setViewportSize({ width: 1280, height: 720 })
    await win.evaluate(() => delete document.documentElement.dataset.theme)
    await win.evaluate(() => window.jolty.app.addImageFolder())
    await win.locator('.sidebar [title*="Settings"], .sidebar :text-is("Settings")').first().click()
    const row = win.locator('.card', { hasText: 'Preview images from paths' })
    await row.scrollIntoViewIfNeeded()
    await pause(500)
    await win.screenshot({ path: path.join(dir, 'settings-volt-1280x720.png') })
    console.log('shots', dir)
  }
} catch (e) {
  console.log(String(e))
  failed++
  // what the chat held when it went wrong
  const page = app.windows()[0]
  console.log(await page?.evaluate(() => [...document.querySelectorAll('.msg-assistant')].map((m) => `${m.dataset.item}: ${m.querySelector('.md').innerHTML.slice(0, 700)}`).join('\n')).catch(() => ''))
  await page?.screenshot({ path: path.join(process.env.SHOTS_DIR || os.tmpdir(), 'path-images-failed.png') }).catch(() => undefined)
} finally {
  const proc = app.process()
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  try {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 })
  } catch {
    // Chromium lets go of its files a moment later
  }
}
function PNGW(p) {
  return fs.readFileSync(p).readUInt32BE(16)
}
console.log(failed ? `\n${failed} failed` : '\nall passed')
process.exit(failed ? 1 : 0)
