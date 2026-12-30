// Nothing leaves its box around the conversation, whatever is switched on, in every language and theme. A turn runs, every switch is on, and
// the chat's column goes through all its widths (a few px at a time, not a handful of window sizes: a Romanian label pushed Stop out of the
// message box only between two of them). Then the real windows, with the side panels open and closed. Checked: the message box's
// controls stay inside it, on top of nothing, with the model's name readable; the header keeps its title and shows a chip whole or not at
// all; no rounded corner bites the letters of a text box. LANGS, THEMES (comma lists) and STEP (px) narrow it; SHOTS keeps pictures.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const LANGS = (process.env.LANGS || 'ro,en,de,fr,es,it,pt-BR,ja,ko,hi,ar,id').split(',')
const THEMES = (process.env.THEMES || 'volt,volt-light,volt-oled,glass,frost,legacy').split(',')
const STEP = Number(process.env.STEP || 12)
const shots = process.env.SHOTS
if (shots) fs.mkdirSync(shots, { recursive: true })
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-overflow-'))
const cwd = path.join(data, 'Cursor joltarise website')
fs.mkdirSync(cwd)
fs.mkdirSync(path.join(data, 'transcripts'))
const W = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const MODELS = {
  opus: [{ id: 'opus', label: 'Opus 5.5', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high' }],
  long: [{ id: 'x/long', label: 'pqhaz/DeepSeek-V4.1-Flash-1017-abliterated-heretic-Q4_K_M', isDefault: true, efforts: ['low', 'high'] }]
}
W('profiles.json', [
  { id: 'opus', name: 'Claude (main account)', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['opus'], color: '#6c8cff' },
  { id: 'long', name: 'NanoGPT', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['x/long'], color: '#38b2c2' }
])
const chat = (id, o) => ({ id, engine: 'claude', cwd, title: 'Resuming the training plan of the whole winter', permissionMode: 'full', computer: true, browser: true, createdAt: 1, updatedAt: 9, ...o })
W('sessions.json', [chat('s1', { profileId: 'opus', model: 'opus', effort: 'max' }), chat('s2', { profileId: 'long', model: 'x/long', effort: 'high', updatedAt: 5 })])
const items = [
  { kind: 'user', id: 'u', text: 'Go on' },
  { kind: 'tool', id: 't', name: 'Edit', title: 'Edit a.ts', status: 'done', input: { file_path: 'a.ts' }, diffs: [{ path: 'a.ts', kind: 'update', diff: '@@ -1 +1 @@\n-a\n+b' }] },
  { kind: 'reasoning', id: 'r', text: "I'm moving on to the technique guide now, writing each exercise's setup and movement cues in Romanian, starting with the push-day chest presses and" }
]
for (const id of ['s1', 's2']) W(`transcripts/${id}.json`, items)
W('settings.json', { language: LANGS[0], lastCwd: cwd, lastProfileId: 'opus', mascot: false, backgroundNoticeShown: true, showMachine: true, machineLabel: 'WORKSTATION' })

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const found = new Map()
let looked = 0
const note = (where, list) => {
  looked++
  for (const what of list) {
    const key = what.replace(/-?\d+(\.\d+)?/g, '#')
    if (!found.has(key)) found.set(key, { where: [], what })
    found.get(key).where.push(where)
  }
}

/** Runs in the page: what is wrong with the message box and the header as they stand now. */
const inspect = () => {
  const bad = []
  const R = (e) => e.getBoundingClientRect()
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.className).trim().replace(/\s+/g, ' ').slice(0, 28)
  const seen = (e) => { const r = R(e); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  const overlaps = (list, where) => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [R(list[i]), R(list[j])]
      if (list[i].contains(list[j]) || list[j].contains(list[i])) continue
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push(`${where}: "${name(list[i])}" on top of "${name(list[j])}"`)
    }
  }
  const box = document.querySelector('.composer')
  const inside = (e, r, where) => { const q = R(e); if (q.left < r.left - 1 || q.right > r.right + 1 || q.top < r.top - 1 || q.bottom > r.bottom + 1) bad.push(`${where}: "${name(e)}" outside (${Math.round(q.left - r.left)}..${Math.round(q.right - r.left)} of ${Math.round(r.width)})`) }
  const controls = [...box.querySelectorAll('.composer-bar button')].filter((e) => seen(e) && !e.closest('.picker-pop'))
  for (const e of controls) inside(e, R(box), 'message box')
  overlaps(controls, 'message box')
  const label = box.querySelector('.picker-model .ellipsis')
  if (label.clientWidth + 1 < Math.min(label.scrollWidth, 64)) bad.push(`message box: the model reads ${label.clientWidth} px of ${label.scrollWidth} ("${label.textContent.slice(0, 12)}")`)
  for (const e of box.querySelectorAll('.picker-mode .ellipsis, .chrome-toggle')) if (e.scrollWidth > e.clientWidth + 2) bad.push(`message box: "${name(e)}" cut`)
  const fresh = document.querySelector('.sidebar .new-chat')
  if (fresh && R(fresh).width && R(fresh).height < 30) bad.push(`sidebar: the new conversation button is ${Math.round(R(fresh).height)} px tall`)
  const head = document.querySelector('.main > .chat-header')
  const h = R(head)
  const buttons = [...head.querySelectorAll('button')].filter((e) => seen(e) && !e.closest('.panel'))
  for (const e of buttons) inside(e, h, 'header')
  const title = head.querySelector('.chat-title')
  overlaps([title, ...buttons], 'header')
  if (title.clientWidth + 1 < Math.min(title.scrollWidth, 110)) bad.push(`header: the title has ${title.clientWidth} px`)
  for (const row of head.querySelectorAll('.hdr-chips, .mini-limits')) for (const e of row.children) {
    const [a, b] = [R(e), R(row)]
    const hidden = a.top >= b.bottom - 1 || b.width < 1
    if (!hidden && (a.right > b.right + 1 || a.left < b.left - 1)) bad.push(`header: "${name(e)}" cut to ${Math.round(b.right - a.left)} px of ${Math.round(a.width)}`)
    if (!hidden && a.width < 30 && e.scrollWidth > e.clientWidth + 1) bad.push(`header: "${name(e)}" squeezed to ${Math.round(a.width)} px`)
  }
  return bad
}

/** Runs in the page: the big panes end where the window ends, and what is in them is not cut by its edges. */
const panes = () => {
  const bad = []
  for (const q of ['.titlebar', '.sidebar', '.main', '.live:not(.closed)', '.side-chat', '.composer', '.side-chat textarea', '.live:not(.closed) .counters', '.live:not(.closed) .state-name', '.actgraph', '.tasks-bar']) {
    const e = document.querySelector(q)
    if (!e) continue
    const r = e.getBoundingClientRect()
    if (r.width && (r.right > innerWidth + 1 || r.left < -1 || r.bottom > innerHeight + 1 || r.top < -1)) bad.push(`window: ${q} ends at ${Math.round(r.right)}x${Math.round(r.bottom)} of ${innerWidth}x${innerHeight}`)
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(`window: the page is ${document.documentElement.scrollWidth} px wide in ${innerWidth}`)
  return bad
}

/** Runs in the page: letters that stand in the cut corner of a box that hides what is outside it. */
const bitten = () => {
  const bad = []
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e)
    if (s.overflowX === 'visible' || !parseFloat(s.borderTopLeftRadius) || !e.innerText?.trim() || e.closest('svg, .mascot, button, input, textarea')) continue
    const b = e.getBoundingClientRect()
    if (b.width < 40 || b.height < 12) continue
    const max = Math.min(b.width, b.height) / 2
    const r = Math.min(max, s.borderTopLeftRadius.endsWith('%') ? max : parseFloat(s.borderTopLeftRadius))
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    let worst = 0
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      // (the build stamp of a run from source is not in the app people have)
      if (!n.textContent.trim() || n.parentElement.closest('pre, button, .dev-build')) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const q of range.getClientRects()) {
        // the letters themselves, not the line's height
        const [t, m] = [q.top + q.height * 0.25, q.bottom - q.height * 0.25]
        if (q.width < 3 || m < b.top || t > b.bottom || q.left > b.right) continue
        for (const [x, y] of [[q.left - b.left, t - b.top], [q.left - b.left, b.bottom - m], [b.right - q.right, t - b.top], [b.right - q.right, b.bottom - m]]) {
          if (x < 0 || y < 0 || x >= r || y >= r) continue
          worst = Math.max(worst, Math.hypot(r - x, r - y) - r)
        }
      }
    }
    if (worst > 0.7) bad.push(`rounded corner bites the text of .${String(e.className).trim().replace(/\s+/g, '.')} by ${worst.toFixed(1)} px`)
  }
  return [...new Set(bad)]
}

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setPosition(-6000, 100)) // off every screen
    const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await app.evaluate(({ ipcMain }, M) => {
    const put = (ch, f) => (ipcMain.removeHandler(ch), ipcMain.handle(ch, f))
    put('profiles:models', (_e, id) => M[id])
    put('sessions:send', () => undefined)
    put('voice:status', () => ({ engine: true, model: true, live: false, sizeMB: 574 }))
    put('voice:transcribe', () => '')
  }, MODELS)
  const tell = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', ev), e)
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.unmaximize(); b.setMinimumSize(400, 400); b.setContentSize(w, h) }, [w, h])
  const frame = () => win.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const theme = async (t) => {
    await win.evaluate((t) => window.jolty.app.saveSettings({ theme: t }), t)
    await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
    await win.waitForFunction((t) => document.documentElement.dataset.theme === t, t)
  }
  const open = async (n) => {
    await win.locator('.session-item').nth(n).click()
    await win.waitForSelector('.chat-title')
    const id = n ? 's2' : 's1'
    await tell({ type: 'context', sessionId: id, used: 20000, window: 200000 })
    await tell({ type: 'limits', snapshot: { profileId: n ? 'long' : 'opus', updatedAt: Date.now(), windows: [{ label: '5 ore', usedPercent: 9 }, { label: '7 zile', usedPercent: 13 }] } }).catch(() => undefined)
    await pause(300)
    return id
  }
  const run = (id, on) => tell({ type: 'status', sessionId: id, status: on ? 'running' : 'idle' })
  const box = win.locator('.composer textarea').first()
  /** the chat's column, a few px at a time, from under the 480 px that are always left to it */
  const sweep = async (where) => {
    const out = await win.evaluate(async ([src, step]) => {
      const inspect = new Function(`return (${src})()`)
      const main = document.querySelector('.main')
      const all = []
      for (let w = 460; w <= 1240; w += step) {
        main.style.cssText = `width:${w}px;min-width:${w}px;justify-self:start`
        // the header's narrow form follows on the next frame
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        all.push([w, inspect()])
      }
      main.style.cssText = ''
      return all
    }, [inspect.toString(), STEP])
    for (const [w, bad] of out) note(`${where} ${w}px`, bad)
  }

  for (const lang of LANGS) {
    await win.evaluate((l) => window.jolty.app.saveSettings({ language: l }), lang)
    await win.evaluate(() => location.reload()).catch(() => undefined)
    await win.waitForSelector('.brand-name', { timeout: 60000 })
    await win.waitForTimeout(700)
    await size(1900, 900)
    for (const n of [0, 1]) {
      const id = await open(n)
      // every look of the box: waiting, a turn that runs, one that runs while something is written, a dictation
      for (const t of n ? THEMES.slice(0, 1) : THEMES) {
        await theme(t)
        const at = `${lang} ${t}${n ? ' long model' : ''}`
        await run(id, false)
        await box.fill('')
        await sweep(`${at} idle`)
        await run(id, true)
        await win.waitForSelector('.send-btn.has-kbd')
        await sweep(`${at} running`)
        await box.fill('one more thing')
        await sweep(`${at} running+text`)
        if (t === THEMES[0]) {
          await box.fill('')
          await win.locator('.composer .btn.voice').click()
          await win.waitForSelector('.composer .btn.voice.rec')
          await sweep(`${at} running+dictating`)
          await win.keyboard.press('Escape')
          await win.waitForSelector('.composer .btn.voice.idle')
        }
      }
    }
    // real windows: the default one, the smallest, a small laptop, a friend's; both side panels, and the side chat
    const id = await open(0)
    await run(id, true)
    for (const t of THEMES) {
      await theme(t)
      for (const [w, h] of [[960, 600], [1090, 710], [1181, 720], [1320, 860], [1440, 900], [1600, 1045], [1920, 1080]]) {
        await size(w, h)
        for (const side of [true, false]) {
          await win.evaluate((on) => { const b = document.querySelector('.main > .chat-header > button:last-child'); if (Boolean(document.querySelector('.live:not(.closed)')) !== on) b.click() }, side)
          await pause(450)
          await frame()
          const at = `${lang} ${t} ${w}x${h} live ${side ? 'open' : 'closed'}`
          note(at, await win.evaluate(inspect))
          note(at, await win.evaluate(panes))
          if (side || w === 1320) note(at, await win.evaluate(bitten))
          if (shots && lang === LANGS[0]) await win.screenshot({ path: path.join(shots, `${t}-${w}-${side ? 'live' : 'wide'}.png`) })
        }
        if (w >= 1320) {
          // the side chat beside the conversation, then the Live panel open as well (by the keyboard: the open panel lies over its own button)
          await win.keyboard.press('Control+Shift+S')
          await win.waitForSelector('.side-chat')
          for (const both of [false, true]) {
            if (both) await win.evaluate(() => document.querySelector('.main > .chat-header > button:last-child').click())
            // only one of the two stays where both do not fit: then the last one opened, and the chat keeps its room
            await pause(450)
            const at = `${lang} ${t} ${w}x${h} side chat${both ? ' and live' : ''}`
            note(at, await win.evaluate(inspect))
            note(at, await win.evaluate(panes))
            if (shots && lang === LANGS[0]) await win.screenshot({ path: path.join(shots, `${t}-${w}-side${both ? '-live' : ''}.png`) })
          }
          if (await win.locator('.side-chat[data-state=open]').count()) await win.keyboard.press('Control+Shift+S')
          await win.waitForSelector('.side-chat', { state: 'detached' })
          await pause(200)
        }
      }
    }
    await run(id, false)
    console.log(`${lang}: ${looked} looks so far, ${found.size} kinds of trouble`)
  }
} finally {
  for (const { what, where } of found.values()) console.log(`FAIL ${what}\n     ${where.length} times: ${where.slice(0, 3).join(' | ')}`)
  await app.close().catch(() => undefined)
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
assert.equal(found.size, 0, 'everything stays in its box')
console.log(`all ${looked} looks clean`)
