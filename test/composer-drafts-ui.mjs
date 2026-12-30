// What was left in the message box stays with its chat: the text, the pasted and the picked files, the cursor, also while the
// chat works, and it is gone once the message is sent. Opens one window (monitor 2, no focus) and a mock Claude API.
// Env: SHOTS_DIR (screenshots), BIG=0 skips the four large pictures.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-drafts-'))
const shots = process.env.SHOTS_DIR || path.join(data, 'shots')
fs.mkdirSync(shots, { recursive: true })
const port = 8861
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], vision: true, color: '#e0a23b' }]))
fs.writeFileSync(path.join(data, 'secrets.json'), JSON.stringify({ p1: { enc: false, value: 'sk-mock' } }))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, lastProfileId: 'p1' }))
const meta = (id, title, at) => ({ id, profileId: 'p1', engine: 'claude', cwd: data, title, permissionMode: 'ask', createdAt: at, updatedAt: at })
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([meta('s1', 'Alpha chat', 2), meta('s2', 'Beta chat', 1)]))
fs.mkdirSync(path.join(data, 'transcripts'))
for (const [id, name] of [['s1', 'Alpha'], ['s2', 'Beta']]) {
  fs.writeFileSync(path.join(data, 'transcripts', `${id}.json`), JSON.stringify([{ kind: 'user', id: 'u1', text: `hello ${name}` }, { kind: 'assistant', id: 'a1', text: `Hi from ${name}.` }]))
}
const readme = path.join(data, 'notes.txt')
fs.writeFileSync(readme, 'some notes')

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const fails = []
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) fails.push(what)
}
const mock = spawn('python', ['-I', path.resolve('test/mocks/mock_anthropic.py'), String(port)], { stdio: 'ignore' })
console.log('mock pid', mock.pid)
const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const shot = async (name) => {
  await pause(500)
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(png, 'base64'))
}

try {
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 3840 + 40, y: 40, width: 1300, height: 900 }))
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')

  const open = async (title) => {
    await win.locator('.session-item', { hasText: title }).first().click()
    await win.waitForFunction((t) => document.querySelector('.chat-title')?.textContent === t, title)
  }
  const box = win.locator('.composer textarea')
  /** a picture the page draws itself: noise does not compress, so the picture stays big after Jolty re-encodes it */
  const paste = async (w, h, name) => {
    const before = await win.locator('.attachment-image').count()
    await win.locator('.composer').evaluate(async (el, a) => {
      const c = document.createElement('canvas')
      c.width = a.w
      c.height = a.h
      const ctx = c.getContext('2d')
      const img = ctx.createImageData(a.w, a.h)
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = (Math.random() * 256) | 0
        img.data[i + 1] = (Math.random() * 256) | 0
        img.data[i + 2] = (Math.random() * 256) | 0
        img.data[i + 3] = 255
      }
      ctx.putImageData(img, 0, 0)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      const clip = new DataTransfer()
      clip.items.add(new File([blob], a.name, { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true }))
    }, { w, h, name })
    await win.waitForFunction((n) => document.querySelectorAll('.attachment-image').length > n, before, { timeout: 60000 })
  }
  const state = () =>
    win.evaluate(() => ({
      text: document.querySelector('.composer textarea').value,
      images: [...document.querySelectorAll('.attachment-image img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, len: i.src.length })),
      files: [...document.querySelectorAll('.attachment-file')].map((f) => f.textContent.trim()),
      start: document.querySelector('.composer textarea').selectionStart
    }))

  // ---- chat A: text with a line break, a pasted picture, a picked file, the cursor in the middle
  await open('Alpha chat')
  await box.fill('first line of A\nsecond line of A')
  await paste(64, 48, 'small.png')
  await win.locator('input[type=file]').setInputFiles(readme)
  await win.waitForSelector('.attachment-file')
  await box.evaluate((el) => {
    el.focus()
    el.setSelectionRange(8, 8)
  })
  await pause(300)
  await shot('1-chat-a-before')

  // ---- B: its own box, nothing of A's
  await open('Beta chat')
  await pause(300)
  let s = await state()
  check(s.text === '' && s.images.length === 0 && s.files.length === 0, 'chat B starts with an empty box, nothing of A leaks in')
  await box.fill('B draft text')
  await shot('2-chat-b')

  // ---- back to A: all of it is there
  await open('Alpha chat')
  await win.waitForSelector('.attachment-image img', { timeout: 5000 }).catch(() => undefined)
  await pause(300)
  s = await state()
  check(s.text === 'first line of A\nsecond line of A', `A: the text is back (${JSON.stringify(s.text)})`)
  check(s.images.length === 1 && s.images[0].ok, 'A: the pasted picture is back and decodes')
  check(s.files.length === 1 && s.files[0].includes('notes.txt'), `A: the picked file chip is back (${s.files})`)
  check(s.start === 8, `A: the cursor is where it was (${s.start})`)
  await shot('3-chat-a-back')

  // the lightbox of a restored picture still opens and closes
  await win.locator('.attachment-image img').click()
  await win.waitForSelector('.lightbox')
  await win.keyboard.press('Escape')
  await win.waitForFunction(() => !document.querySelector('.lightbox'))
  check(true, 'A: the restored picture opens in the lightbox and closes')
  // removing a file drops it from the draft for good
  await win.locator('.attachment-file button').click()
  await open('Beta chat')
  await open('Alpha chat')
  s = await state()
  check(s.files.length === 0 && s.images.length === 1, 'A: a removed file stays removed after a switch')

  await open('Beta chat')
  s = await state()
  check(s.text === 'B draft text', `B: its own draft is back (${JSON.stringify(s.text)})`)

  // ---- four large pictures: the switch must not lag
  if (process.env.BIG !== '0') {
    await open('Alpha chat')
    const sizes = []
    for (let i = 0; i < 4; i++) {
      await paste(1700, 1700, `big${i}.png`)
      await pause(200)
    }
    const total = await win.evaluate(() => [...document.querySelectorAll('.attachment-image img')].reduce((n, i) => n + i.src.length, 0))
    console.log(`pictures in A: ${(await state()).images.length}, ${(total / 1e6).toFixed(1)} MB of data URLs`)
    const times = []
    for (let i = 0; i < 5; i++) {
      await open('Beta chat')
      await pause(250)
      const t = await win.evaluate(
        (title) =>
          new Promise((resolve) => {
            const t0 = performance.now()
            const rows = [...document.querySelectorAll('.session-item')]
            rows.find((r) => r.textContent.includes(title)).click()
            const tick = () => {
              const imgs = [...document.querySelectorAll('.attachment-image img')]
              if (imgs.length === 5 && imgs.every((x) => x.complete && x.naturalWidth > 0)) resolve(performance.now() - t0)
              else requestAnimationFrame(tick)
            }
            tick()
          }),
        'Alpha chat'
      )
      times.push(Math.round(t))
    }
    console.log('switch to A with 5 pictures, ms until all are drawn:', times.join(' '))
    sizes.push(...times)
    check(Math.max(...times) < 1500, `the switch with 4 large pictures stays quick (max ${Math.max(...times)} ms)`)
    await shot('4-chat-a-big')
    // typing with the pictures in the box is not slowed by them
    const typed = await win.evaluate(async () => {
      const ta = document.querySelector('.composer textarea')
      ta.focus()
      const t0 = performance.now()
      for (let i = 0; i < 20; i++) {
        document.execCommand('insertText', false, 'x')
        await new Promise((r) => requestAnimationFrame(r))
      }
      return (performance.now() - t0) / 20
    })
    console.log(`one key with 5 pictures in the box: ${typed.toFixed(1)} ms (a frame included)`)
    check(typed < 60, `typing with big pictures in the box stays smooth (${typed.toFixed(1)} ms per key)`)
  }

  // ---- a chat that works keeps its draft too, and a message sent while it works is not mixed with the draft
  await open('Beta chat')
  await box.fill('RUN_STREAM=400 long answer please')
  await box.press('Enter')
  await win.waitForSelector('.work-status')
  await box.fill('next thing for B')
  await paste(64, 48, 'while-running.png')
  await open('Alpha chat')
  await pause(300)
  await open('Beta chat')
  await pause(300)
  s = await state()
  check(s.text === 'next thing for B' && s.images.length === 1, `B keeps its draft while it runs (${JSON.stringify(s.text)}, ${s.images.length} picture)`)
  check((await win.locator('.work-status').count()) === 1, 'B is still running after the round trip')
  await shot('5-chat-b-running')
  await win.waitForFunction(() => !document.querySelector('.work-status'), undefined, { timeout: 90000 })

  // ---- sending clears it
  await open('Alpha chat')
  await win.waitForSelector('.attachment-image img')
  await box.fill('send this from A')
  await box.press('Enter')
  await pause(500)
  s = await state()
  check(s.text === '' && s.images.length === 0 && s.files.length === 0, 'A: sending empties the box')
  await open('Beta chat')
  await open('Alpha chat')
  await pause(300)
  s = await state()
  check(s.text === '' && s.images.length === 0, 'A: after the send nothing comes back on a switch')
  check(await win.evaluate(() => localStorage.getItem('jolty:draft:s1') === null), 'A: no text draft is left in the storage')
  await shot('6-chat-a-sent')
} catch (e) {
  console.log('FAIL', e.stack || e.message)
  fails.push(e.message)
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  mock.kill()
}
if (fails.length) {
  console.log(`${fails.length} failed`)
  process.exit(1)
}
console.log('all ok; screenshots in', shots)
