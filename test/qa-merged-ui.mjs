// One scenario for the four pieces that live in the conversation together: the task list in the flow and the strip above the
// composer, the footer under a finished turn, the action row under the user's messages, and the pill over selected text.
// A chat with three turns (the last one running), a task list that changes across two turns, a long answer with markdown and code.
// Per theme (THEME=volt|glass|frost, LANG_UI=en|ro) it walks three widths (1300, 900, phone 390) and writes screenshots taken by the
// window itself (capturePage: Playwright's are offset under the interface zoom) to SHOTS_DIR. It checks geometry (no shift on hover,
// pill clear of the selection and of the action row, nothing clipped), keyboard, find, the streamed answer (pinned to the end, long
// tasks counted), and the end of the turn (footer stamped by the main process, marks agree). Needs no model, one window on screen 2.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const THEME = process.env.THEME || 'volt'
const LANG = process.env.LANG_UI || 'en'
const WIDTHS = (process.env.WIDTHS || '1300,900,390').split(',').map(Number)
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-qa-merged-'))
const shots = process.env.SHOTS_DIR || data
fs.mkdirSync(shots, { recursive: true })
const now = Date.now()

const todo = (id, list) => ({ kind: 'tool', id, name: 'TodoWrite', title: 'Plan', status: 'done', input: { todos: list.map(([content, status]) => ({ content, status, activeForm: content.replace(/^(\w+)/, '$1ing') })) }, output: 'ok' })
const tool = (id, name, title) => ({ kind: 'tool', id, name, title, status: 'done', input: { file_path: title }, output: 'ok' })
const long = [
  'The auth module is split in three now. **What changed:**',
  '',
  '1. `session.ts` holds the cookie logic, with a *sliding* expiry of 30 minutes.',
  '2. `tokens.ts` signs and checks the JWT; the secret comes from `AUTH_SECRET` only.',
  '3. `guard.ts` is the one middleware every route goes through.',
  '',
  '```ts',
  'export function guard(req: Request): User | undefined {',
  '  const raw = req.headers.get("cookie")?.match(/sid=([^;]+)/)?.[1]',
  '  return raw ? verify(raw, process.env.AUTH_SECRET!) : undefined // a long comment so the line has to scroll inside its own box',
  '}',
  '```',
  '',
  '| File | Lines | Tests |',
  '|---|---|---|',
  '| session.ts | 84 | 6 |',
  '| tokens.ts | 51 | 4 |',
  '',
  '> Old sessions stay valid until they expire, nobody is logged out by the deploy.',
  '',
  'Next I would add tests for the expiry edge and the missing secret.'
].join('\n')
const items = [
  { kind: 'user', id: 'u1', text: 'Split the auth module into session, tokens and a single guard', at: now - 2 * 86400_000 },
  todo('p1', [['Read the auth module', 'in_progress'], ['Split session and tokens', 'pending'], ['Write the guard', 'pending']]),
  tool('r1', 'Read', 'src/auth/index.ts'),
  tool('r2', 'Grep', 'cookie'),
  tool('e1', 'Edit', 'src/auth/session.ts'),
  tool('e2', 'Write', 'src/auth/tokens.ts'),
  todo('p2', [['Read the auth module', 'completed'], ['Split session and tokens', 'completed'], ['Write the guard', 'completed']]),
  { kind: 'assistant', id: 'a1', text: long, turn: { ms: 83_400, out: 2715 } },
  { kind: 'user', id: 'u2', text: 'Good. Now add the tests you mentioned, and run them', at: now - 12 * 60_000 },
  todo('p3', [['Test the sliding expiry', 'completed'], ['Test a missing AUTH_SECRET', 'in_progress'], ['Run the whole suite', 'pending']]),
  tool('w1', 'Write', 'test/session.test.ts'),
  { kind: 'assistant', id: 'a2', text: 'The expiry test passes. Now the missing secret:' }
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
// s2 has no task list: its "Working" line stays a line of its own above the composer
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([
  { id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Auth split', permissionMode: 'ask', createdAt: 1, updatedAt: 2 },
  { id: 's2', profileId: 'p1', engine: 'claude', cwd: data, title: 'Quick question', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }
]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: LANG, newChatFolder: 'last', lastCwd: data, theme: THEME, mascot: false, lowPower: process.env.LOWPOWER || 'off', reduceMotion: process.env.REDUCE === '1' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify(items))
fs.writeFileSync(path.join(data, 'transcripts', 's2.json'), JSON.stringify([{ kind: 'user', id: 'q1', text: 'What does guard.ts return?', at: now - 60_000 }, { kind: 'assistant', id: 'b1', text: 'The user, or undefined' }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${THEME} ${LANG} ${width}] ${what}`)
  if (!ok) failed++
}
let width = 0
const tag = () => `${THEME}-${LANG}-${width}`
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  fs.writeFileSync(path.join(shots, `${tag()}-${name}.png`), Buffer.from(png, 'base64'))
}
// through the main process, as an engine would: it saves, stamps the turn and forwards to the window
const engine = (e) => app.evaluate((_, ev) => globalThis.joltyTestEvent(ev), e)

try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  // the window never takes the focus from the user, so the page is told it has it (:focus-visible, Tab)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant[data-item="a1"]')
  await engine({ type: 'status', sessionId: 's1', status: 'running' })
  await engine({ type: 'plan', sessionId: 's1', steps: [{ text: 'Test the sliding expiry', status: 'done' }, { text: 'Testing a missing AUTH_SECRET', status: 'active' }, { text: 'Run the whole suite', status: 'pending' }] })
  await engine({ type: 'turnOut', sessionId: 's1', out: 2715 })
  await pause(500)
  // the strip's clock: what it shows, that it ticks on its own and that no separate "Working" line is left
  const clockState = () =>
    win.evaluate(() => {
      const bar = document.querySelector('.tasks-bar')
      const tok = document.querySelector('.tasks-clock-tokens')
      return {
        clock: document.querySelector('.tasks-clock')?.textContent,
        label: document.querySelector('.tasks-clock > .sr-only[role="status"]') ? 'status' : null,
        tokens: tok ? getComputedStyle(tok).display !== 'none' : false,
        row: document.querySelectorAll('.work-status-row').length,
        overflow: bar ? bar.scrollWidth - bar.clientWidth : -1
      }
    })

  // strings of the new pieces in the language chosen: a Romanian source text left in English means a missing key
  const roLeft = async () =>
    win.evaluate(() => {
      const out = []
      for (const el of document.querySelectorAll('.plan-inline, .turn-footer, .umsg-acts, .umsg-acts *, .tasks, .tasks *, .sel-popup, .sel-popup *, .umsg-edit, .umsg-edit *, .umsg-confirm, .umsg-confirm *'))
        for (const s of [el.getAttribute('title'), el.getAttribute('aria-label'), el.children.length ? '' : el.textContent])
          if (s && /[ăâîșțĂÂÎȘȚ]|\b(?:sarcin|gata|Întreabă|Citează|Copiază|Ramură|Revino|Editează|Renunță|Trimite)\b/i.test(s)) out.push(s.slice(0, 60))
      return [...new Set(out)]
    })

  for (const w of WIDTHS) {
    width = w
    const phone = w < 600
    // on the second screen (the user works on the first one); bounds are in DIPs, so take its origin from Electron
    const placed = await app.evaluate(({ BrowserWindow, screen }, [ww, h]) => {
      const b = BrowserWindow.getAllWindows()[0]
      const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
      b.setMinimumSize(320, 400)
      // moving between screens of different scale rescales the window: move first, then size
      b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
      b.setSize(Math.min(ww, d.workArea.width - 40), Math.min(h, d.workArea.height - 40))
      return { bounds: b.getBounds(), content: b.getContentBounds(), scale: d.scaleFactor, zoom: b.webContents.getZoomFactor() }
    }, [w, phone ? 844 : 900])
    console.log('  window', JSON.stringify(placed))
    // the phone layout is the page in a paired phone's browser (html.remote + a narrow screen); here the desktop window stands in for it
    await win.evaluate((p) => document.documentElement.classList.toggle('remote', p), phone)
    if (phone) await win.evaluate(() => document.querySelector('.app')?.classList.add('no-sidebar'))
    await pause(700)
    const box = win.locator('.messages')
    await box.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await pause(400)
    await shot('1-running-bottom')
    const c1 = await clockState()
    check(/\d+ s/.test(c1.clock || '') && Boolean(c1.label), `the clock is in the strip ("${c1.clock}", label "${c1.label}")`)
    check(c1.row === 0, 'no separate "Working" line while the strip shows the clock')
    check(c1.overflow <= 0, `the strip does not overflow (${c1.overflow})`)
    check(phone ? !c1.tokens : c1.tokens, `tokens ${c1.tokens ? 'shown' : 'dropped'} at ${w} px`)
    await pause(1100)
    const c2 = await clockState()
    check(c2.clock !== c1.clock, `the clock ticks (${c1.clock} -> ${c2.clock})`)

    // inline list and strip agree while running
    await win.evaluate(() => document.querySelectorAll('.pi-lead[aria-expanded="false"]').forEach((b) => b.click()))
    const inline = await win.evaluate(() => {
      const lists = [...document.querySelectorAll('.plan-inline')]
      const last = lists[lists.length - 1]
      return { count: lists.length, lead: last?.querySelector('.pi-lead')?.textContent, spin: last?.querySelectorAll('.pi-spin').length, todo: last?.querySelectorAll('.pi-todo').length, done: last?.querySelectorAll('.pi-done').length }
    })
    check(inline.count === 2, `two lists in the flow, one per turn (${inline.count})`)
    check(inline.spin === 1 && inline.todo === 1 && inline.done === 1, `live list marks: spin ${inline.spin}, todo ${inline.todo}, done ${inline.done}`)
    const strip = win.locator('.tasks-bar')
    check((await strip.count()) === 1, 'the strip above the composer is there')
    const chev = async () => win.evaluate(() => getComputedStyle(document.querySelector('.tasks-chev')).transform)
    const closedT = await chev()
    await strip.click()
    await pause(450)
    const openT = await chev()
    check(closedT !== openT, `the chevron turns when the strip opens (${closedT} -> ${openT})`)
    const stripMarks = await win.evaluate(() => ({ spin: document.querySelectorAll('.tasks-list .pi-spin').length, todo: document.querySelectorAll('.tasks-list .pi-todo').length, done: document.querySelectorAll('.tasks-list .pi-done').length }))
    check(stripMarks.spin === 1 && stripMarks.todo === 1 && stripMarks.done === 1, `strip marks agree with the inline list ${JSON.stringify(stripMarks)}`)
    await shot('2-strip-open')
    await strip.click()
    await pause(400)

    // first turn: the footer, and the steps group opened (the Plan rows in it)
    const a1 = win.locator('.msg-assistant[data-item="a1"]')
    await a1.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await pause(300)
    check((await a1.locator('.turn-footer').count()) === 1, 'the finished turn has its footer')
    const ft = await a1.locator('.turn-footer-text').textContent()
    check(/1 min|83|tok/.test(ft || ''), `footer text: "${ft}"`)
    // nothing new is clipped by its box (first letter, last icon)
    const clip = await win.evaluate(() => {
      const bad = []
      for (const el of document.querySelectorAll('.plan-inline, .pi-lead, .pi-step, .turn-footer, .umsg-acts, .tasks-bar')) {
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        // a block of the flow is painted inside its own box (content-visibility), so a rounded one loses its corners
        if (el.parentElement?.classList.contains('messages-inner') && parseFloat(cs.borderTopLeftRadius) > 0) bad.push(`${el.className}: radius ${cs.borderTopLeftRadius}`)
        if (el.scrollWidth > el.clientWidth + 1 && cs.overflow !== 'visible' && !el.classList.contains('turn-footer')) bad.push(`${el.className}: overflow ${el.scrollWidth}>${el.clientWidth}`)
        if (r.width === 0 && el.isConnected && el.offsetParent) bad.push(`${el.className}: zero width`)
      }
      return bad
    })
    check(clip.length === 0, `no new box is rounded or overflowing ${JSON.stringify(clip)}`)
    await shot('3-turn1-footer')
    await win.locator('.steps-head').first().evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await win.locator('.steps-head').first().evaluate((e) => e.click())
    await pause(500)
    const planRows = await win.evaluate(() => [...document.querySelectorAll('.steps .tool')].map((t) => t.textContent?.trim().slice(0, 40)))
    console.log('  steps rows:', JSON.stringify(planRows))
    await win.locator('.steps-head').first().evaluate((e) => e.scrollIntoView({ block: 'start' }))
    await pause(200)
    await shot('4-steps-open')
    await win.locator('.steps-head').first().evaluate((e) => e.click())
    await pause(400)

    // hover on a user message: the action row shows, nothing moves
    const u2 = win.locator('.msg-row[data-item="u2"]')
    await u2.evaluate((e) => e.scrollIntoView({ block: 'center' }))
    await win.mouse.move(2, 2)
    await pause(250)
    const rects = () => win.evaluate(() => [...document.querySelectorAll('.messages-inner > *')].map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10).join(','))
    const before = await rects()
    await u2.locator('.msg-user').hover()
    await pause(300)
    check(before === (await rects()), 'hovering a user message moves nothing')
    const op = await u2.locator('.umsg-acts').evaluate((e) => getComputedStyle(e).opacity)
    check(phone || op === '1', `the action row shows on hover (opacity ${op})`)
    // footer vs action row vs list: no overlap between the blocks of the flow
    const overlap = await win.evaluate(() => {
      const els = [...document.querySelectorAll('.turn-footer, .umsg-acts, .plan-inline, .msg-user, .msg-assistant .md')]
      const bad = []
      for (let i = 0; i < els.length; i++)
        for (let j = i + 1; j < els.length; j++) {
          if (els[i].contains(els[j]) || els[j].contains(els[i])) continue
          const a = els[i].getBoundingClientRect()
          const b = els[j].getBoundingClientRect()
          const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          if (ix > 1 && iy > 1) bad.push(`${els[i].className} x ${els[j].className} (${Math.round(iy)}px)`)
        }
      return bad
    })
    check(overlap.length === 0, `no two blocks overlap ${JSON.stringify(overlap)}`)
    const gaps = await win.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect()
      const f = r('.msg-assistant[data-item="a1"] .turn-footer')
      const u = r('.msg-row[data-item="u2"] .msg-user')
      const acts = r('.msg-row[data-item="u2"] .umsg-acts')
      const lists = [...document.querySelectorAll('.plan-inline')].map((e) => e.getBoundingClientRect())
      const a2 = r('.msg-row[data-item="u2"]')
      return { footerToNextUser: u && f ? Math.round(u.top - f.bottom) : null, actsToList: acts && lists[1] ? Math.round(lists[1].top - acts.bottom) : null, list0ToFooter: lists[0] && f ? Math.round(lists[0].top - f.bottom) : null, rowBottom: a2 ? Math.round(a2.bottom) : null }
    })
    console.log('  gaps:', JSON.stringify(gaps))
    await shot('5-hover-u2')

    // keyboard: Tab reaches the action buttons of a message, the row shows while focused
    await u2.locator('.msg-user').click()
    let reached = ''
    for (let k = 0; k < 40 && !reached; k++) {
      await win.keyboard.press('Tab')
      reached = await win.evaluate(() => (document.activeElement?.closest('.umsg-acts') ? document.activeElement.getAttribute('aria-label') : ''))
    }
    check(Boolean(reached), `Tab reaches the action row ("${reached}")`)
    const fv = await win.evaluate(() => {
      const a = document.activeElement
      const row = a?.closest('.umsg-acts')
      return { visible: row ? getComputedStyle(row).opacity : '0', ring: a ? getComputedStyle(a).outlineStyle + ' ' + getComputedStyle(a).borderColor : '' }
    })
    check(fv.visible === '1', `the row shows while a button has focus (${JSON.stringify(fv)})`)
    await shot('6-tab-focus')

    // the pill over a selection in a long answer: above it, clear of the text and of any action row
    const pick = async (sel, from, len) =>
      win.evaluate(([s, f, l]) => {
        window.getSelection().removeAllRanges()
        const root = document.querySelector(s)
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        let n = walker.nextNode()
        while (n && n.textContent.trim().length < f + l) n = walker.nextNode()
        const r = document.createRange()
        r.setStart(n, f)
        r.setEnd(n, f + l)
        window.getSelection().addRange(r)
        r.startContainer.parentElement.scrollIntoView({ block: 'center' })
      }, [sel, from, len])
    const pillGeo = () =>
      win.evaluate(() => {
        const p = document.querySelector('.sel-popup')?.getBoundingClientRect()
        const s = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).getBoundingClientRect() : null
        const hit = (a, b) => a && b && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0
        const acts = [...document.querySelectorAll('.umsg-acts')].filter((e) => getComputedStyle(e).opacity !== '0').map((e) => e.getBoundingClientRect())
        const box = document.querySelector('.messages').getBoundingClientRect()
        return p ? { coversSel: Boolean(hit(p, s)), coversActs: acts.some((a) => hit(p, a)), inside: p.left >= box.left && p.right <= box.right && p.top >= box.top && p.bottom <= box.bottom } : null
      })
    await pick('.msg-assistant[data-item="a1"] .md', 4, 18)
    await pause(500)
    const g1 = await pillGeo()
    check(Boolean(g1) && !g1.coversSel && g1.inside, `pill on the answer: shown, clear of the selection, inside the chat ${JSON.stringify(g1)}`)
    await shot('7-pill-answer')
    // calm modes: nothing of the four moves (low power also stops the spinner and the clock's dot)
    if (process.env.LOWPOWER === 'on' || process.env.REDUCE === '1') {
      const calm = await win.evaluate(() => {
        const cs = (s) => (document.querySelector(s) ? getComputedStyle(document.querySelector(s)) : null)
        return { pill: cs('.sel-popup')?.animationName, chev: cs('.tasks-chev')?.transitionDuration, spin: cs('.plan-inline .pi-spin')?.animationName, dot: cs('.tasks-clock .work-clock-dot')?.animationName }
      })
      const lp = process.env.LOWPOWER === 'on'
      check(calm.pill === 'none' && parseFloat(calm.chev) < 0.01 && (!lp || (calm.spin === 'none' && calm.dot === 'none')), `calm mode stops the motion ${JSON.stringify(calm)}`)
    }
    await win.keyboard.press('Escape')
    await pause(250)
    check((await win.locator('.sel-popup').count()) === 0, 'Esc closes the pill')
    // in a user bubble: the pill and that message's action row
    await u2.locator('.msg-user').hover()
    await pick('.msg-row[data-item="u2"] .message-text', 0, 10)
    await pause(500)
    const g2 = await pillGeo()
    check(Boolean(g2) && !g2.coversSel && !g2.coversActs, `pill on a user message: clear of the text and the action row ${JSON.stringify(g2)}`)
    await shot('8-pill-user')
    await win.evaluate(() => window.getSelection().removeAllRanges())
    await pause(200)

    // the editor in place, Esc closes it (Edit is locked while running: end the hold by checking the hint instead)
    const edit = u2.locator('.umsg-acts button[aria-pressed]')
    check((await edit.getAttribute('aria-disabled')) === 'true', 'Edit is held while the turn runs')

    // find sees the messages and not the time labels
    await win.keyboard.press('Control+f')
    await win.locator('.find-input').fill('guard')
    await win.keyboard.press('Enter')
    await pause(700)
    const hits = await win.evaluate(() => [...(CSS.highlights.get('find-all') ?? [])].length)
    check(hits >= 3, `find highlights the hits (${hits})`)
    await shot('9-find')
    await win.keyboard.press('Escape')
    await pause(300)
    const lost = await roLeft()
    check(LANG === 'ro' || lost.length === 0, `no Romanian text left in ${LANG}: ${JSON.stringify(lost)}`)
  }

  // the streamed answer on the last width: stays at the end, the plan moves, few long tasks
  await win.evaluate(() => {
    window.__long = 0
    window.__pinned = []
    new PerformanceObserver((l) => (window.__long += l.getEntries().length)).observe({ type: 'longtask', buffered: false })
  })
  await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await pause(300)
  for (let k = 0; k < 80; k++) {
    await engine({ type: 'delta', sessionId: 's1', itemId: 'a2', kind: 'assistant', delta: k % 9 === 8 ? '\n\n' : ` word${k} and some more text` })
    if (k === 40) await engine({ type: 'plan', sessionId: 's1', steps: [{ text: 'Test the sliding expiry', status: 'done' }, { text: 'Test a missing AUTH_SECRET', status: 'done' }, { text: 'Running the whole suite', status: 'active' }] })
    await pause(40)
    if (k % 10 === 9)
      await win.evaluate(() => {
        const el = document.querySelector('.messages')
        window.__pinned.push(Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
      })
  }
  await pause(600)
  const st = await win.evaluate(() => ({ long: window.__long, pinned: window.__pinned }))
  check(st.pinned.every((d) => d < 24), `stays at the end while streaming (distances ${st.pinned.join(',')})`)
  check(st.long <= 3, `long tasks while streaming: ${st.long}`)
  await shot('10-streamed')

  // the turn ends: the main process stamps the footer on the last answer; both lists stop spinning
  await engine({ type: 'plan', sessionId: 's1', steps: [{ text: 'Test the sliding expiry', status: 'done' }, { text: 'Test a missing AUTH_SECRET', status: 'done' }, { text: 'Run the whole suite', status: 'done' }] })
  await engine({ type: 'turnOut', sessionId: 's1', out: 131 })
  await engine({ type: 'status', sessionId: 's1', status: 'idle' })
  await pause(800)
  const end = await win.evaluate(() => ({
    footer: document.querySelector('.msg-assistant[data-item="a2"] .turn-footer-text')?.textContent,
    spins: document.querySelectorAll('.pi-spin').length,
    lead: [...document.querySelectorAll('.pi-lead')].pop()?.textContent,
    strip: document.querySelector('.tasks-now')?.textContent
  }))
  const c3 = await clockState()
  check(!c3.clock && c3.row === 0, `turn ended: no clock and no empty line under the strip ${JSON.stringify(c3)}`)
  check(Boolean(end.footer) && end.spins === 0, `turn ended: footer "${end.footer}", spinners ${end.spins}, lead "${end.lead}", strip "${end.strip}"`)
  await win.locator('.messages').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await pause(300)
  await shot('11-ended')
  // idle: Edit opens the editor in place, Esc closes it
  const u2 = win.locator('.msg-row[data-item="u2"]')
  // scrolled up as a person does it, with the wheel: a chat still following its end would pull the message away from the mouse
  await win.locator('.messages').evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true }))
    el.querySelector('[data-item="u2"]').scrollIntoView({ block: 'center' })
    el.dispatchEvent(new Event('scroll'))
  })
  await pause(300)
  await u2.locator('.msg-user').hover()
  await u2.locator('.umsg-acts button[aria-pressed]').click()
  await u2.locator('.umsg-edit textarea').waitFor()
  await pause(400)
  await shot('12-edit')
  await u2.locator('.umsg-edit textarea').press('Escape')
  await pause(250)
  check((await u2.locator('.umsg-edit').count()) === 0, 'Esc closes the editor')
  const lost = await roLeft()
  check(LANG === 'ro' || lost.length === 0, `no Romanian text left in ${LANG} (end): ${JSON.stringify(lost)}`)
  // the finished list, opened
  await win.locator('.tasks-bar').click()
  await pause(450)
  await shot('13-ended-strip-open')
  await win.locator('.tasks-bar').click()

  // a chat without a list keeps its own "Working" line
  if (width < 600) await win.evaluate(() => document.querySelector('.app')?.classList.remove('no-sidebar'))
  await win.locator('.session-item', { hasText: 'Quick question' }).click()
  await win.waitForSelector('.msg-assistant[data-item="b1"]')
  await engine({ type: 'status', sessionId: 's2', status: 'running' })
  await engine({ type: 'turnOut', sessionId: 's2', out: 312 })
  if (width < 600) await win.evaluate(() => document.querySelector('.app')?.classList.add('no-sidebar'))
  await pause(1200)
  const np = await win.evaluate(() => ({ strip: document.querySelectorAll('.tasks').length, line: document.querySelector('.work-status-text')?.textContent }))
  check(np.strip === 0 && /\d+ s/.test(np.line || ''), `no list: the separate line stays ("${np.line}")`)
  await shot('14-no-plan-running')
  await engine({ type: 'status', sessionId: 's2', status: 'idle' })
  await pause(300)
  console.log(failed ? `${failed} FAILED` : 'all passed', 'shots in', shots)
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  try { fs.rmSync(data, { recursive: true, force: true }) } catch { /* a file still held: the temp folder is cleaned later */ }
}
process.exitCode = failed ? 1 : 0
