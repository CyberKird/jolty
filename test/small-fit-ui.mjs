// Small things that must fit, in every theme (Volt and Glass are dark, Frost is light): a folded card says when a step in it failed,
// the working line keeps clear of the chat that scrolls under it, the backup card's status line stands apart from its buttons, and on a
// phone the date under the user's own message is whole. The desktop window and a paired phone's page (320, 390 and 430 px).
//   THEMES=volt,glass,frost LANG_UI=ro REMOTE_UI_PORT=47943 SHOTS=<folder> node test/small-fit-ui.mjs
// Needs no model: the chat is on disk and events go straight to the windows.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const THEMES = (process.env.THEMES || 'volt,volt-light,volt-oled,glass,frost,legacy').split(',')
const lang = process.env.LANG_UI || 'ro'
const PORT = Number(process.env.REMOTE_UI_PORT) || 47943
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-small-fit-'))
const shots = process.env.SHOTS || data
fs.mkdirSync(shots, { recursive: true })
const now = Date.now()
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v))
const tool = (id, name, input, status = 'done') => ({ kind: 'tool', id, name, title: id, status, input, output: status === 'error' ? 'Exit code 1' : 'ok' })
write('profiles.json', [{ id: 'p1', name: 'Claude', engine: 'claude', auth: 'subscription', color: '#d97757' }])
write('sessions.json', [{ id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Small things', permissionMode: 'ask', createdAt: 1, updatedAt: now }])
write('settings.json', { language: lang, newChatFolder: 'last', lastCwd: data, lastProfileId: 'p1', theme: THEMES[0], mascot: false })
write('remote.json', { enabled: true, port: PORT, devices: [] })
fs.mkdirSync(path.join(data, 'transcripts'))
write('transcripts/s1.json', [
  // the longest dates: another day, another year
  { kind: 'user', id: 'u0', text: 'Ok', at: now - 400 * 86400_000 },
  { kind: 'assistant', id: 'a0', text: 'Started. '.repeat(60) },
  { kind: 'user', id: 'u1', text: 'Make the header sticky', at: now - 3 * 86400_000 },
  tool('t1', 'Read', { file_path: 'src/header.tsx' }),
  tool('t2', 'Bash', { command: 'npm run lint' }, 'error'),
  tool('t3', 'Bash', { command: 'npm run lint -- --fix' }),
  { kind: 'assistant', id: 'a1', text: 'The first lint failed, the second passed.' },
  tool('t4', 'Bash', { command: 'npm test' }, 'error'),
  { kind: 'assistant', id: 'a2', text: 'The tests do not start here.' },
  tool('t5', 'Read', { file_path: 'src/footer.tsx' }),
  { kind: 'assistant', id: 'a3', text: 'The footer sits under the content. '.repeat(30), turn: { ms: 41_000, out: 1310 } }
])

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_BACKUP_HOME: path.join(data, 'home') }
delete env.ELECTRON_RUN_AS_NODE
delete env.JOLTY_REMOTE_URL
fs.mkdirSync(path.join(data, 'home'))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
// the hub's own way out: the window and the phone both get it
const send = (e) => app.evaluate((_e, ev) => globalThis.joltyTestEvent(ev), e)

/** the text of a message the working line's own words stand on, with nothing opaque between them */
const underLine = () => {
  const line = document.querySelector('.work-status')
  if (!line) return 'no working line'
  const b = line.getBoundingClientRect()
  // the first thing painted under the line that hides what is below it (a fill of its own), or a piece of the chat
  const alpha = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); const p = m ? m[1].split(/[ ,/]+/) : []; return p.length > 3 ? Number(p[3]) : m ? 1 : 0 }
  for (let x = b.left + 2; x < b.right; x += 12) {
    for (const el of document.elementsFromPoint(x, b.top + b.height / 2)) {
      if (el.closest('.messages')) {
        if (el.matches('.messages, .messages-inner')) continue
        return `${el.className || el.tagName} at ${Math.round(x)}`
      }
      const s = getComputedStyle(el)
      if (alpha(s.backgroundColor) > 0.85) break
    }
  }
  return ''
}
/** each date under a message of the user's: inside its row (the row cuts what leaves it) and apart from the buttons */
const dates = () => [...document.querySelectorAll('.umsg-time')].flatMap((t) => {
  const r = t.getBoundingClientRect()
  const row = t.closest('.msg-row').getBoundingClientRect()
  const next = [...t.closest('.umsg-acts').querySelectorAll('button')].map((b) => b.getBoundingClientRect())
  const bad = []
  if (r.left < row.left - 0.5 || r.right > row.right + 0.5) bad.push(`"${t.dataset.t}" leaves its row by ${Math.round(Math.max(row.left - r.left, r.right - row.right))} px`)
  if (t.scrollWidth > t.clientWidth + 1) bad.push(`"${t.dataset.t}" is cut`)
  if (next.some((n) => n.left < r.right - 1 && n.right > r.left + 1 && n.top < r.bottom - 1 && n.bottom > r.top + 1)) bad.push(`"${t.dataset.t}" is on a button`)
  if (new Set(next.map((n) => Math.round(n.top))).size > 1) bad.push(`the buttons under "${t.dataset.t}" are on two lines`)
  for (const n of next) if (n.left < row.left - 0.5 || n.right > row.right + 0.5) bad.push('a button leaves the row')
  return bad
})
/** what a card on a page does not hold (and an icon in a button squeezed to a speck): it passes the card's edge and no scroller of its own keeps it */
const outOfCard = () => [...document.querySelectorAll('.page .card')].flatMap((card) => {
  const c = card.getBoundingClientRect()
  return [...card.querySelectorAll('*')].flatMap((e) => {
    const r = e.getBoundingClientRect()
    if (e.matches('button svg[width]') && r.width > 0 && r.width < Number(e.getAttribute('width')) - 2) return [`the icon of "${e.closest('button').textContent.trim() || e.getAttribute('class')}" is squeezed to ${Math.round(r.width)} px`]
    if (r.width < 2 || r.height < 2 || (r.right <= c.right + 0.5 && r.left >= c.left - 0.5)) return []
    for (let p = e.parentElement; p && p !== card; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return []
    return [`${e.tagName.toLowerCase()}.${e.getAttribute('class') || ''} "${(e.textContent || '').trim().slice(0, 24)}" by ${Math.round(Math.max(r.right - c.right, c.left - r.left))} px`]
  })
}).slice(0, 4)

try {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setPosition(-6000, 100)) // off every screen
    const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await app.evaluate(({ BrowserWindow }) => { globalThis.__main = BrowserWindow.getAllWindows()[0] })
  /** the content of a window at this size (off every monitor Windows adds its frame again: asked for once more) */
  const fit = (which, w, h) => app.evaluate((_e, [which, w, h]) => {
    const b = globalThis[which]
    b.setMinimumSize(200, 200)
    b.setContentSize(w, h)
    const [a, c] = b.getContentSize()
    if (a !== w || c !== h) b.setContentSize(2 * w - a, 2 * h - c)
  }, [which, w, h])
  const size = async (w, h) => {
    await fit('__main', w, h)
    await win.waitForFunction((w) => Math.abs(innerWidth - w) < 2, w)
  }
  const shot = async (page, name) => {
    await pause(350)
    await page.screenshot({ path: path.join(shots, `${name}.png`), scale: 'css' }).catch((e) => console.log('no shot', name, String(e).split('\n')[0]))
  }
  const setTheme = async (t) => {
    await win.evaluate((theme) => window.jolty.app.saveSettings({ theme }), t)
    await win.evaluate(() => window.dispatchEvent(new Event('jolty:settings')))
    for (const p of [win, phone]) if (p) await p.waitForFunction((t) => (document.documentElement.dataset.theme || 'volt') === t, t)
    await pause(400)
  }
  let phone
  await size(1200, 860)
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant')

  // the phone: paired, as the browser of an iPhone
  const { code } = await win.evaluate(() => window.jolty.remote.pair())
  const opened = app.waitForEvent('window')
  await app.evaluate(({ BrowserWindow, session }) => {
    const ses = session.fromPartition('phone')
    ses.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1')
    const w = new BrowserWindow({ x: -6000, y: 100, width: 390, height: 844, useContentSize: true, show: true, webPreferences: { sandbox: true, session: ses } })
    globalThis.__phone = w
    void w.loadURL('about:blank')
  })
  phone = await opened
  phone.setDefaultTimeout(30000)
  await phone.goto(`http://127.0.0.1:${PORT}/#pair=${code}`)
  await phone.waitForSelector('.app')
  await pause(1500)
  if (!(await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar')))) await phone.locator('.session-item').first().click()
  else if (!(await phone.locator('.messages').count())) {
    await phone.locator('.titlebar-btn').first().click()
    await pause(400)
    await phone.locator('.session-item').first().click()
  }
  await phone.waitForSelector('.umsg-time')
  const phoneSize = async (w, h) => {
    await fit('__phone', w, h)
    await phone.waitForFunction((w) => Math.abs(innerWidth - w) < 2, w)
    await pause(400)
  }

  // a tap on the conversation already open brings it back from behind the drawer
  if (await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar'))) await phone.locator('.titlebar-btn').first().click()
  await pause(500)
  await phone.locator('.session-item.active').first().click({ position: { x: 14, y: 12 } })
  await pause(500)
  check(await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar')), 'phone: a tap on the conversation already open closes the drawer')

  // a backup that has run once, in a folder of this test
  const store = path.join(data, 'storage')
  fs.mkdirSync(store)
  await win.evaluate(async (dir) => {
    await window.jolty.backup.setConfig('folder', { path: dir })
    await window.jolty.backup.connect('folder')
    await window.jolty.backup.setPassword('folder', 'parola-de-test-lunga')
    await window.jolty.backup.run('folder').catch(() => undefined)
  }, store)

  for (const t of THEMES) {
    await setTheme(t)
    // ---- 1. a folded card with a failed step
    const marks = await win.evaluate(() => [...document.querySelectorAll('.steps')].map((s) => ({
      done: Boolean(s.querySelector('.steps-done')),
      failed: Boolean(s.querySelector('.steps-failed')),
      said: (s.querySelector('.steps-head').textContent || '')
    })))
    check(marks.length === 3 && marks[0].failed && !marks[0].done, `${t}: a folded card with one failed step of three does not show the check (${JSON.stringify(marks[0])})`)
    check(marks[1]?.failed && !marks[1].done, `${t}: nor does the card of one call that failed`)
    check(marks[2]?.done && !marks[2].failed, `${t}: a card whose steps all went well keeps the check`)
    await win.evaluate(() => document.querySelector('.steps').scrollIntoView({ block: 'center' }))
    await shot(win, `1-failed-card-${t}`)

    // ---- 2. the working line and the approval, the chat not at its end
    const request = { id: 'r1', toolName: 'Bash', title: 'Bash', detail: 'npm run dist -- --win nsis --x64', canAllowForSession: true }
    await send({ type: 'status', sessionId: 's1', status: 'running' })
    await send({ type: 'permission', sessionId: 's1', request })
    for (const [page, who, sizes] of [[win, 'window', [[1200, 860], [480, 700], [320, 640]]], [phone, 'phone', [[320, 568], [390, 844], [430, 932]]]]) {
      for (const [w, h] of sizes) {
        if (page === win) await size(w, h)
        else await phoneSize(w, h)
        await pause(600)
        const seen = new Set()
        const box = page.locator('.messages')
        await page.waitForSelector('.permission', { timeout: 5000 })
        const top = await box.evaluate((e) => e.scrollHeight - e.clientHeight)
        for (let up = 0; up <= 260; up += 13) {
          await box.evaluate((e, y) => { e.scrollTop = y }, Math.max(0, top - up))
          await pause(30)
          const on = await page.evaluate(underLine)
          if (on) seen.add(on)
          if (up === 117) await shot(page, `2-line-${who}-${w}-${t}`)
        }
        check(seen.size === 0, `${t} ${who} ${w}: the working line is on nothing of the chat ${seen.size ? '(' + [...seen].slice(0, 3).join('; ') + ')' : ''}`)
      }
    }
    await send({ type: 'permissionResolved', sessionId: 's1', requestId: 'r1' })
    await send({ type: 'status', sessionId: 's1', status: 'idle' })

    // the strips and cards on the box lie over the chat in Glass and Frost: each has a fill that hides the lines under it
    if (t === 'glass' || t === 'frost') {
      const thin = await win.evaluate(() => {
        const wrap = document.querySelector('.composer-wrap')
        return ['tasks', 'compact-strip', 'costly', 'composer-notice', 'verification-strip', 'council-strip'].filter((c) => {
          const el = wrap.insertBefore(document.createElement('div'), wrap.firstChild)
          el.className = c
          const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).backgroundColor)
          el.remove()
          const p = m[1].split(',')
          return p.length > 3 && Number(p[3]) < 0.85
        })
      })
      check(thin.length === 0, `${t}: nothing on the message box lets the chat show through its words ${thin.join(', ')}`)
    }

    // ---- 3. the backup card
    await win.evaluate(() => localStorage.setItem('jolty.settingsTab', 'account'))
    for (const w of [1200, 700, 420]) {
      await size(1200, 860)
      if (w === 1200) await win.locator('.account-chip').click()
      const head = win.locator('.backup-head', { hasText: 'Folder' })
      await head.waitFor()
      if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
      await win.locator('.backup-status').first().waitFor()
      await size(w, 860)
      await pause(500)
      const gaps = await win.evaluate(() => {
        const s = document.querySelector('.backup-status')
        s.scrollIntoView({ block: 'center' })
        const range = document.createRange()
        range.selectNodeContents(s)
        const a = range.getBoundingClientRect()
        const card = s.closest('.card')
        const near = [...card.querySelectorAll('.btn, .backup-auto')].map((b) => { const r = b.getBoundingClientRect(); return { r, gap: Math.max(r.top - a.bottom, a.top - r.bottom, r.left - a.right, a.left - r.right), n: b.textContent.trim().slice(0, 20) } })
        near.sort((x, y) => x.gap - y.gap)
        return { gap: Math.round(near[0].gap * 10) / 10, n: near[0].n, h: a.height }
      })
      check(gaps.gap >= 8, `${t} ${w}: the backup's status line stands ${gaps.gap} px from "${gaps.n}"`)
      await shot(win, `3-backup-${w}-${t}`)
    }
    await size(1200, 860)
    await win.locator('.session-item').first().click()
    await win.waitForSelector('.messages')

    // ---- 4. the date under the user's own message, on a phone
    for (const w of [280, 320, 390, 430]) {
      await phoneSize(w, 844)
      for (const id of ['u0', 'u1']) {
        await phone.evaluate((id) => document.querySelector(`.msg-row[data-item="${id}"]`).scrollIntoView({ block: 'center' }), id)
        await pause(150)
      }
      const bad = await phone.evaluate(dates)
      check(bad.length === 0, `${t} phone ${w}: the dates are whole ${bad.join('; ')}`)
      await shot(phone, `4-date-${w}-${t}`)
    }

    // ---- 5. every card of Settings on a phone holds what is in it (the install steps of the browser card ran out of it)
    const drawer = async () => {
      if (await phone.evaluate(() => document.querySelector('.app').classList.contains('no-sidebar'))) await phone.locator('.titlebar-btn').first().click()
      await pause(400)
    }
    await drawer()
    await phone.locator('.nav-item:has(.lucide-settings), .nav-item:has(.lucide-cog)').first().click()
    await phone.locator('.page-tab').first().waitFor()
    const tabs = await phone.locator('.page-tab').count()
    for (let i = 0; i < tabs; i++) {
      await phone.locator('.page-tab').nth(i).click()
      await pause(900)
      for (const w of [320, 390, 430]) {
        await phoneSize(w, 844)
        const out = await phone.evaluate(outOfCard)
        check(out.length === 0, `${t} phone ${w}, settings tab ${i + 1}: nothing runs out of its card ${out.join('; ')}`)
        const guide = phone.locator('.guide-steps')
        if (await guide.count()) {
          await guide.first().evaluate((e) => e.scrollIntoView({ block: 'center' }))
          await shot(phone, `5-browser-card-${w}-${t}`)
        }
      }
    }
    // the same card in the window, as narrow as a phone too (without the phone's own rules for code)
    await win.evaluate(() => localStorage.setItem('jolty.settingsTab', 'browser'))
    await win.locator('.nav-item:has(.lucide-settings), .nav-item:has(.lucide-cog)').first().click()
    await win.locator('.page-tab:has(.lucide-globe)').click()
    await win.waitForSelector('.guide-steps code')
    for (const w of [390, 700, 960]) {
      await size(w, 860)
      await pause(400)
      const bad = await win.evaluate(() => {
        const list = document.querySelector('.guide-steps')
        list.scrollIntoView({ block: 'center' })
        const c = list.getBoundingClientRect()
        const past = [...list.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > c.right + 0.5).map((e) => `${e.tagName.toLowerCase()} by ${Math.round(e.getBoundingClientRect().right - c.right)} px`)
        const icon = list.querySelector('code + button svg').getBoundingClientRect().width
        const card = list.closest('.card').getBoundingClientRect()
        if (c.right > card.right) past.push(`the list leaves the card by ${Math.round(c.right - card.right)} px`)
        return icon < 12 ? [...past, `the copy mark is squeezed to ${Math.round(icon)} px`] : past
      })
      check(bad.length === 0, `${t} window ${w}: the install steps stay in the browser card ${bad.join('; ')}`)
      await shot(win, `5-browser-card-window-${w}-${t}`)
    }
    await size(1200, 860)
    await win.locator('.session-item').first().click()
    await win.waitForSelector('.messages')
    await drawer()
    await phone.locator('.session-item').first().click({ position: { x: 14, y: 12 } })
    await phone.waitForSelector('.umsg-time')
  }
} catch (e) {
  console.error(e)
  failed++
  await app.windows()[0]?.screenshot({ path: path.join(shots, 'error.png') }).catch(() => undefined)
} finally {
  await app.close().catch(() => undefined)
  if (proc.exitCode === null) proc.kill()
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
