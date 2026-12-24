// On a paired phone (390 px, fingers): the copy buttons of a table never cover it, an image opens full screen with pinch, pan, double
// tap, Save and Back, and a home screen app on an iPhone, which iOS lays out 47 px shorter than the screen, has no band under the
// message box. One Electron, closed at the end. SHOTS=<dir> keeps the pictures.
import fs from 'node:fs'
import path from 'node:path'
import { openPhone } from './remote-ui-phone.mjs'

// a screenshot wider than the phone's copy of it
const png = fs.readFileSync(path.resolve('shots/mascot-01-home.png'))
const image = `data:image/png;base64,${png.toString('base64')}`
const [iw, ih] = [png.readUInt32BE(16), png.readUInt32BE(20)]
const file = path.resolve('browser-extension/icon-128.png').split(path.sep).join('/')
const table = '| Part | Length of the deck | Total price |\n|---|---|--:|\n| Deck | 12 m | 1200 |\n| Rail | 24 m | 340 |'
const transcript = [
  { kind: 'user', id: 'u1', text: 'What is on this screenshot?', images: [{ dataUrl: image, name: 'Screenshot 1.png' }] },
  { kind: 'tool', id: 't1', name: 'Screenshot', title: 'Screenshot', status: 'done', images: [image] },
  { kind: 'assistant', id: 'a1', text: `Here it is:\n\n![The icon](${file})\n\nThe file: \`icon.png\`\n\nAnd the costs:\n\n${table}\n\nThat is all.` }
]

// before the page's own scripts: on request an iPhone home screen app, with or without a share sheet
const init = () => {
  if (location.hostname !== '127.0.0.1') return
  window.__shared = []
  const mode = localStorage.getItem('__phone') || ''
  if (mode.includes('share')) {
    navigator.canShare = () => true
    navigator.share = async (d) => void window.__shared.push(...d.files.map((f) => `${f.name} ${f.type} ${f.size}`))
  }
  if (!mode.includes('iphone')) return
  Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' })
  Object.defineProperty(navigator, 'standalone', { get: () => true })
  Object.defineProperty(screen, 'width', { get: () => 390 })
  Object.defineProperty(screen, 'height', { get: () => 844 })
}

const p = await openPhone({ port: 47841, prefix: 'jolty-remote-images-', transcript, files: { 'icon.png': path.resolve('browser-extension/icon-128.png') }, init, size: [390, 844], settings: { askEffort: false } }) // the question about thinking comes with the model list and would move the chat under a tap
const { phone, cdp } = p
phone.on('pageerror', (e) => check(false, `page error: ${e}`))
const failures = []
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const shot = (name, fullPage = false) => (process.env.SHOTS ? phone.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage }) : undefined)
const wait = (ms) => phone.waitForTimeout(ms)
const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
const tap = async (x, y) => {
  await touch('touchStart', [x, y])
  await touch('touchEnd')
}
const tapOn = async (sel, nth = 0) => {
  const el = phone.locator(sel).nth(nth)
  await el.scrollIntoViewIfNeeded()
  await wait(250)
  const b = await el.boundingBox()
  await tap(b.x + b.width / 2, b.y + b.height / 2)
  await wait(450)
}
const isOpen = () => phone.locator('.lightbox[data-state=open]').count()
const box = () => phone.locator('.lightbox img').evaluate((i) => {
  const r = i.getBoundingClientRect()
  return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2 }
})

try {
  await p.insets({ top: 47, bottom: 34, left: 0, right: 0 })
  await p.openChat()
  await p.drawer(false)

  // ---- the table
  for (const theme of ['volt', 'glass', 'frost']) {
    await p.theme(theme)
    await phone.locator('.tbl').scrollIntoViewIfNeeded()
    const t = await phone.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect()
      return { acts: r('.tbl-acts').bottom, table: r('.tbl table').top, seen: getComputedStyle(document.querySelector('.tbl-acts')).opacity, over: document.documentElement.scrollWidth - innerWidth }
    })
    check(t.acts <= t.table && t.seen === '1', `${theme}: the table's buttons are shown above it (${Math.round(t.acts)} <= ${Math.round(t.table)})`)
    check(t.over <= 0, `${theme}: the page is not wider than the screen`)
    await shot(`table-${theme}`)
  }

  // ---- the image preview
  await phone.locator('.msg-user .images img').first().waitFor()
  await tapOn('.msg-user .images img')
  check(await isOpen(), 'a tap on an attached image opens the preview')
  const rest = await box()
  check(Math.abs(rest.w / rest.h - iw / ih) < 0.02 && rest.w <= 390.5 && rest.h <= 844.5, `the whole image is on the screen (${Math.round(rest.w)}x${Math.round(rest.h)})`)
  await shot('viewer')
  await phone.waitForFunction((w) => document.querySelector('.lightbox img').naturalWidth === w, iw, { timeout: 5000 }).catch(() => undefined)
  check((await phone.locator('.lightbox img').evaluate((i) => i.naturalWidth)) === iw, `the picture itself is loaded, not the chat's smaller copy (${iw} px wide)`)
  // two fingers move apart to three times the distance
  await touch('touchStart', [175, 420], [215, 420])
  for (let d = 20; d <= 60; d += 5) await touch('touchMove', [195 - d, 420], [195 + d, 420])
  await touch('touchEnd')
  await wait(80)
  const pinched = await box()
  check(Math.abs(pinched.w / rest.w - 3) < 0.1, `a pinch zooms with the fingers (${(pinched.w / rest.w).toFixed(2)}x)`)
  await shot('viewer-zoomed')
  await touch('touchStart', [200, 420])
  for (let i = 1; i <= 8; i++) await touch('touchMove', [200 + i * 10, 420])
  await touch('touchEnd')
  await wait(80)
  const panned = await box()
  check(Math.abs(panned.x - pinched.x - 80) < 2, `one finger moves it (${Math.round(panned.x - pinched.x)} of 80 px)`)
  await touch('touchStart', [20, 420])
  for (let i = 1; i <= 12; i++) await touch('touchMove', [20 + i * 30, 420])
  await touch('touchEnd')
  await touch('touchStart', [20, 420])
  for (let i = 1; i <= 12; i++) await touch('touchMove', [20 + i * 30, 420])
  await touch('touchEnd')
  await wait(80)
  check(Math.abs((await box()).x) < 2, `it stops at its own edge (${Math.round((await box()).x)})`)
  check(await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar')), 'the drawer behind it stays closed')
  await tap(195, 420)
  await wait(90)
  await tap(195, 420)
  await wait(450)
  check(Math.abs((await box()).w - rest.w) < 1, 'a double tap puts it back')
  await tap(195, 420)
  await wait(90)
  await tap(195, 420)
  await wait(450)
  check(Math.abs((await box()).w / rest.w - 3) < 0.05, 'a double tap zooms in')
  check((await phone.evaluate(() => visualViewport.scale)) === 1, 'the page itself does not zoom')

  // a finger held on the image: the system's menu, not Jolty's
  await touch('touchStart', [195, 420])
  await wait(800)
  await touch('touchEnd')
  const held = await phone.locator('.lightbox img').evaluate((i) => i.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
  check(held && !(await phone.locator('.ctx').count()), 'a held finger is left to the system (Save to Photos)')

  await tapOn('.lightbox-close')
  check(!(await isOpen()), 'the X closes it')
  await wait(300)
  check((await phone.evaluate(() => history.state?.viewer)) === undefined, 'closing takes its history step back')

  await tapOn('.md .md-img img')
  check(await isOpen(), 'a Markdown image opens in the same preview')
  await phone.evaluate(() => history.back())
  await wait(500)
  check(!(await isOpen()) && (await phone.locator('.composer').count()) === 1, 'Back closes the preview and stays in the app')
  await phone.locator('.md .pic[data-state=ready]').waitFor()
  await tapOn('.md .pic')
  await phone.waitForFunction(() => document.querySelector('.lightbox img')?.naturalWidth === 128, null, { timeout: 5000 }).catch(() => undefined)
  check((await phone.locator('.lightbox img').evaluate((i) => i.naturalWidth)) === 128, 'an image file written as a path: a thumbnail that opens in the same preview')
  check((await phone.locator('.lightbox-bar button').count()) === 2, 'with only Save and Close on the phone')
  await tapOn('.lightbox-close')
  await wait(300)
  if (!(await phone.locator('.chat-image').count())) await tapOn('.tool-head, .tool-row, .tool button')
  if (await phone.locator('.chat-image').count()) {
    await tapOn('.chat-image')
    check(await isOpen(), "a tool's image opens in the preview")
    // Android and others with no share sheet: a download
    const dl = p.app.evaluate(() => new Promise((r) => globalThis.__phone.webContents.session.once('will-download', (e, item) => (e.preventDefault(), r(item.getFilename())))))
    await tapOn('.lightbox-btn')
    check(/\.png$/.test(await Promise.race([dl, wait(5000).then(() => 'nothing')])), 'Save with no share sheet downloads the image')
    await phone.keyboard.press('Escape')
    await wait(400)
  } else check(false, "the tool's image is in the chat")

  await p.nav('Library')
  await p.drawer(false)
  await phone.locator('.lib-thumb.ready').first().waitFor()
  await tapOn('.lib-thumb')
  await phone.locator('.lightbox img').waitFor()
  await wait(400)
  check(await isOpen(), 'a Library picture opens in the preview')
  await shot('viewer-library')
  await tapOn('.lightbox-close')

  // ---- a home screen app on an iPhone: the page is laid out 797 px tall on a screen of 844, under the status bar
  await phone.evaluate(() => localStorage.setItem('__phone', 'iphone share'))
  await p.resize(390, 797)
  await phone.reload()
  await phone.waitForSelector('.brand-name', { timeout: 60000 })
  await wait(1200)
  await p.insets({ top: 47, bottom: 34, left: 0, right: 0 })
  await phone.evaluate(() => window.dispatchEvent(new Event('resize')))
  await p.openChat()
  await p.drawer(false)
  // iOS paints no further than the document: what lies past its end is cut off
  const ends = () => phone.evaluate(() => {
    const b = (s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom + scrollY)
    return { doc: document.documentElement.scrollHeight, app: b('.app'), box: b('.composer'), side: b('.sidebar') }
  })
  const whole = async (label) => {
    const e = await ends()
    check(e.doc === 844 && e.app === 844 && e.side === 844, `${label}: the document, the app and the drawer are as tall as the screen (${JSON.stringify(e)})`)
    check(e.box === 844 - 34, `${label}: the message box ends right above the home bar (${e.box} of 844)`)
  }
  for (const theme of ['volt', 'glass', 'frost']) {
    await p.theme(theme)
    await whole(`home screen app, ${theme}`)
    await shot(`app-${theme}`, true)
  }
  await phone.evaluate(() => window.scrollTo(0, 47))
  await wait(200)
  check((await phone.evaluate(() => scrollY)) === 0, 'the page does not stay scrolled')
  await phone.locator('.composer textarea').focus()
  await wait(300)
  await whole('field in use, no keyboard')
  await p.resize(390, 460)
  await wait(400)
  const kb = await ends()
  check(kb.app === 460 && kb.box === 452, `keyboard up: the box sits on it (${JSON.stringify(kb)})`)
  await shot('app-keyboard')
  await phone.evaluate(() => document.activeElement.blur())
  await p.resize(390, 797)
  await wait(400)
  await whole('keyboard closed')

  await tapOn('.msg-user .images img')
  const back = await phone.locator('.lightbox').evaluate((l) => Math.round(l.getBoundingClientRect().height))
  check(back === 844, `the preview covers the whole screen (${back})`)
  await tapOn('.lightbox-btn')
  check((await phone.evaluate(() => window.__shared.join('|'))) === `Screenshot 1.png image/png ${png.length}`, `Save hands the whole file to the share sheet (${await phone.evaluate(() => window.__shared.join('|'))})`)
  // plain http on the home network: no share sheet
  await phone.evaluate(() => (navigator.share = undefined))
  await tapOn('.lightbox-btn')
  check(/Photos/.test(await phone.locator('.lightbox-hint').innerText()), 'with no share sheet an iPhone is told to hold the image')
  await shot('viewer-hint', true)
} finally {
  await p.close()
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
