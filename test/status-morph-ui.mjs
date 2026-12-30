// The working indicator and the action card header, in the real window (no model: events go straight to the window).
//   - the card header's hover/focus surface covers the whole header, edge to edge, in every theme
//   - while the agent works the dots beside the composer ALWAYS move and the live card's arc ALWAYS turns (tool running, thinking
//     with the in-flow line, writing, waiting on the user, a queued message), with no restart when the chat is left and opened again
//     or when the effort changes
//   - when the turn ends the same dots turn into the done mark (frames), the footer of a finished turn shows that mark, not the dots;
//     a stopped turn and a failed one end on their own marks
//   THEME=volt|glass|frost SHOTS_DIR=<folder> CALM=1 (Reduce motion) LOWPOWER=1 TAG=<name in the shot files> node test/status-morph-ui.mjs
// Opens ONE window on the second screen, without focus, closed by its PID at the end.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-status-morph-'))
const shots = process.env.SHOTS_DIR || data
fs.mkdirSync(shots, { recursive: true })
const theme = process.env.THEME || 'volt'
const tag = process.env.TAG ? `-${process.env.TAG}` : ''
const calm = Boolean(process.env.CALM)
const lowPower = Boolean(process.env.LOWPOWER)
const now = Date.now()
const tool = (id, name, input, status = 'done', extra = {}) => ({ kind: 'tool', id, name, title: id, status, input, output: 'ok', ...extra })
// a DeepSeek endpoint profile: its effort levels are known offline (off, low, high, max), so the loader shows a tier
fs.writeFileSync(
  path.join(data, 'profiles.json'),
  JSON.stringify([{ id: 'p1', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', baseUrl: 'https://api.deepseek.com/anthropic', local: true, models: ['deepseek-chat'], color: '#4d6bfe' }])
)
const s1 = { id: 's1', profileId: 'p1', engine: 'claude', cwd: data, title: 'Cards', permissionMode: 'ask', createdAt: 3, updatedAt: 3, model: 'deepseek-chat', effort: 'low' }
const s2 = { id: 's2', profileId: 'p1', engine: 'claude', cwd: data, title: 'Other chat', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([s1, s2]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: process.env.LANG_UI || 'en', newChatFolder: 'last', lastCwd: data, theme, mascot: false, reduceMotion: calm, lowPower: lowPower ? 'on' : 'off' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(
  path.join(data, 'transcripts', 's1.json'),
  JSON.stringify([
    { kind: 'user', id: 'u1', text: 'Make the header sticky and add a footer', at: now - 600_000 },
    { kind: 'reasoning', id: 'r1', text: 'The header lives in src/header.tsx. I will read it first.' },
    tool('t1', 'Read', { file_path: 'src/header.tsx' }),
    tool('t2', 'Grep', { pattern: 'position: sticky' }),
    tool('t3', 'Bash', { command: 'npm run lint' }),
    tool('t3b', 'Edit', { file_path: 'src/header.tsx' }, 'done', { diffs: [{ path: 'src/header.tsx', kind: 'update', diff: '-a\n+b' }] }),
    { kind: 'assistant', id: 'a2', text: 'Done: the header sticks to the top and the footer sits under the content.', turn: { ms: 41_000, out: 1310 } }
  ])
)
fs.writeFileSync(path.join(data, 'transcripts', 's2.json'), JSON.stringify([{ kind: 'user', id: 'x1', text: 'hello', at: now - 900_000 }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron'), '--no-sandbox'], env, timeout: 60000 })
const pid = app.process().pid
console.log('electron pid', pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const send = (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('jolty:event', ev), e)
const name = (n) => path.join(shots, `${n}-${theme}${tag}.png`)
const shot = async (n) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  fs.writeFileSync(name(n), Buffer.from(png, 'base64'))
  console.log('shot', name(n))
}
// a crop round an element (window pixels: the page zoom is applied)
const crop = async (n, sel, pad = 10) => {
  const png = await app.evaluate(
    async ({ BrowserWindow }, [sel, pad]) => {
      const w = BrowserWindow.getAllWindows()[0]
      // one selector, or several: the box round all of them
      const r = await w.webContents.executeJavaScript(`(() => { const bs = ${JSON.stringify([].concat(sel))}.map((q) => document.querySelector(q)?.getBoundingClientRect()).filter(Boolean); if (!bs.length) return null; const l = Math.min(...bs.map((b) => b.left)), t = Math.min(...bs.map((b) => b.top)), r = Math.max(...bs.map((b) => b.right)), btm = Math.max(...bs.map((b) => b.bottom)); return [l, t, r - l, btm - t, innerWidth, innerHeight] })()`)
      if (!r) return ''
      const z = w.webContents.getZoomFactor()
      const x0 = Math.max(0, r[0] - pad), y0 = Math.max(0, r[1] - pad)
      const x1 = Math.min(r[4], r[0] + r[2] + pad), y1 = Math.min(r[5], r[1] + r[3] + pad)
      return (await w.capturePage({ x: Math.floor(x0 * z), y: Math.floor(y0 * z), width: Math.ceil((x1 - x0) * z), height: Math.ceil((y1 - y0) * z) })).toPNG().toString('base64')
    },
    [sel, pad]
  )
  if (png) fs.writeFileSync(name(n), Buffer.from(png, 'base64'))
  else console.log('crop', n, 'not on screen')
}
// frames of a finite animation (the morph): its animations paused and moved to even steps of their length, so the strip does not
// depend on how fast a capture is; `around` is a bigger box to crop (the morph travels from the working line)
const seek = async (n, sel, count = 6, around = sel, pad = 14) => {
  // the morph's animations: on the mark, and on its flying copy when it comes from the working line (finite ones only)
  const mine = `(document.querySelector(SEL)?.getAnimations({ subtree: true }) || []).concat(document.querySelector('.orbit-fly')?.getAnimations({ subtree: true }) || []).filter((a) => a.effect.getComputedTiming().iterations !== Infinity)`
  const len = await win0.evaluate(([sel, mine]) => {
    const all = new Function('SEL', `return ${mine}`)(sel)
    all.forEach((a) => a.pause())
    return Math.max(0, ...all.map((a) => a.effect.getComputedTiming().endTime))
  }, [sel, mine])
  for (let k = 0; k < count; k++) {
    await win0.evaluate(([sel, mine, t]) => new Function('SEL', `return ${mine}`)(sel).forEach((a) => (a.currentTime = t)), [sel, mine, (len * k) / (count - 1)])
    await pause(60)
    await crop(`frames-${n}-${k}`, around, pad)
  }
  await win0.evaluate(([sel, mine]) => new Function('SEL', `return ${mine}`)(sel).forEach((a) => a.finish()), [sel, mine])
  return len
}
const frames = async (n, sel, count = 6, gap = 110, pad = 14) => {
  for (let k = 0; k < count; k++) {
    await crop(`frames-${n}-${k}`, sel, pad)
    await pause(gap)
  }
}

let win0
try {
  const win = await app.firstWindow()
  win0 = win
  win.setDefaultTimeout(30000)
  // on the second screen (the user works on the first one): move first, then size (moving across scales rescales the window)
  const placed = await app.evaluate(({ BrowserWindow, screen }) => {
    const b = BrowserWindow.getAllWindows()[0]
    const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
    b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
    b.setSize(Math.min(1200, d.workArea.width - 40), Math.min(900, d.workArea.height - 40))
    return { bounds: b.getBounds(), scale: d.scaleFactor, focused: b.isFocused() }
  })
  console.log('window', JSON.stringify(placed))
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  // the window has no focus (showInactive); let :focus-visible work anyway
  const cdp = await win.context().newCDPSession(win)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await win.locator('.session-item', { hasText: 'Cards' }).first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(900)

  // ---- A: the card header surface covers the whole header
  const geo = await win.evaluate(() => {
    const card = document.querySelector('.steps')
    const head = card?.querySelector('.steps-head')
    if (!card || !head) return null
    const c = card.getBoundingClientRect()
    const h = head.getBoundingClientRect()
    const b = getComputedStyle(head, '::before')
    return { left: h.left - c.left, right: c.right - h.right, cardR: getComputedStyle(card).borderTopLeftRadius, headR: getComputedStyle(head).borderTopLeftRadius, beforeR: b.borderTopLeftRadius }
  })
  console.log('card geometry', JSON.stringify(geo))
  check(geo && geo.left <= 1.5 && geo.right <= 1.5, `the header spans the card edge to edge (gap left ${geo?.left}, right ${geo?.right})`)
  check(geo && parseFloat(geo.cardR) - 1.5 <= parseFloat(geo.headR) && parseFloat(geo.headR) <= parseFloat(geo.cardR), `the header corners follow the card (${geo?.cardR} vs ${geo?.headR})`)
  await crop('card-rest', '.steps', 16)
  await win.locator('.steps-head').first().hover()
  await pause(350)
  const hovered = await win.evaluate(() => {
    const h = document.querySelector('.steps-head')
    const r = h.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { hover: h.matches(':hover'), top: top?.className }
  })
  check(hovered.hover, `the header takes the hover (${JSON.stringify(hovered)})`)
  await crop('card-hover', '.steps', 16)
  await win.mouse.move(5, 300)
  await pause(300)
  await win.locator('.steps-head').first().focus()
  await win.keyboard.press('Shift')
  await pause(350)
  await crop('card-focus', '.steps', 16)
  await win.evaluate(() => document.activeElement?.blur())

  // old footers show the done mark, not the working dots
  check((await win.locator('.turn-footer .orbit-dots.moving, .turn-footer .orbit-dots.still').count()) === 0, 'a finished turn shows no working dots')
  check((await win.locator('.turn-footer .orbit-dots.end-done').count()) === 1, 'a finished turn shows the done mark')
  await crop('footer-old', '.turn-footer', 10)

  // ---- B: the working states. A state "moves" when the dots' transforms change between two looks 180 ms apart.
  const moves = (sel) =>
    win.evaluate(async (sel) => {
      const look = () => [...document.querySelectorAll(sel)].map((el) => getComputedStyle(el).transform).join('|')
      const a = look()
      await new Promise((r) => setTimeout(r, 180))
      const b = look()
      return a !== '' && a !== b
    }, sel)
  const DOTS = '.work-status .orbit-dots > i'
  const ARC = '.steps.steps-running .steps-spin'
  const line = () => win.locator('.work-status-text').textContent()
  const expectMoving = async (what, arc = true) => {
    if (calm || lowPower) {
      check((await win.locator('.work-status .orbit-dots').count()) === 1, `${what}: the working mark shows (still, Reduce motion / low power)`)
      return
    }
    check(await moves(DOTS), `${what}: the dots beside the composer move (${await line()})`)
    if (arc) check(await moves(ARC), `${what}: the live card's arc turns`)
  }

  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u2', text: 'Build the installer', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await pause(600)
  await expectMoving('turn started, nothing in the flow yet', false)
  await send({ type: 'item', sessionId: 's1', item: tool('t8', 'Bash', { command: 'npm run dist -- --win nsis --x64' }, 'running') })
  await pause(900)
  await expectMoving('a tool runs')
  await shot('work-tool')
  await frames('work-tool', '.work-status .orbit-dots', 6, 90)

  // thinking after the card: the in-flow "Thinking" line with its sheen, the card arc and the dots all move
  await send({ type: 'item', sessionId: 's1', item: tool('t8', 'Bash', { command: 'npm run dist -- --win nsis --x64' }, 'done') })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'reasoning', id: 'r9', text: 'The build is done. Now the signing. ' } })
  await pause(900)
  check((await win.locator('.think-shimmer').count()) === 1 || calm || lowPower, 'the thinking line is in the flow')
  await expectMoving('thinking, the in-flow line visible')
  await shot('work-thinking-inflow')
  await frames('work-thinking-inflow', '.work-status .orbit-dots', 6, 90)
  await frames('arc-thinking', '.steps.steps-running .steps-state', 4, 90, 6)

  // leave the chat and come back: the loop goes on where it would be, it does not start again
  const phase = () =>
    win.evaluate(() => {
      const a = document.querySelector('.work-status .orbit-dots > i:last-child')?.getAnimations()[0]
      if (!a) return null
      const d = a.effect.getComputedTiming().duration
      return { t: performance.now(), p: (Number(a.currentTime) || 0) % d, d }
    })
  const before = await phase()
  await win.locator('.session-item', { hasText: 'Other chat' }).first().click()
  await pause(700)
  await win.locator('.session-item', { hasText: 'Cards' }).first().click()
  await win.waitForSelector('.work-status .orbit-dots')
  const after = await phase()
  if (before && after && !calm && !lowPower) {
    const expected = (before.p + (after.t - before.t)) % before.d
    const diff = Math.min(Math.abs(after.p - expected), before.d - Math.abs(after.p - expected))
    check(diff < 60, `coming back to the chat, the dots carry on in phase (off by ${diff.toFixed(0)} ms of ${before.d.toFixed(0)})`)
  }

  // thinking with no in-flow line: the answer streams
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a8', text: 'Signing runs now. ' } })
  await pause(700)
  await expectMoving('writing the answer (no thinking line)', false)

  // the effort changes while it works: no jump in the dots (sampled every frame)
  if (!calm && !lowPower) {
    await win.evaluate(() => {
      const g = globalThis
      g.__jumps = []
      g.__tiers = []
      let last = null
      const loop = () => {
        // relative to the mark's box: the row itself may move when the composer re-lays out
        const box = document.querySelector('.work-status .orbit-dots')?.getBoundingClientRect()
        const dots = [...document.querySelectorAll('.work-status .orbit-dots > .d')]
        const pts = dots.map((el) => {
          const r = el.getBoundingClientRect()
          return [r.left + r.width / 2 - (box?.left ?? 0), r.top + r.height / 2 - (box?.top ?? 0)]
        })
        // the dots trade places at the end of each loop (the last swings back to the first place) and cross on the way: the row is the
        // same, so each dot is compared with the nearest place of the frame before, not with the same element
        if (last && pts.length === last.length) g.__jumps.push(Math.max(...pts.map((p) => Math.min(...last.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))))))
        g.__tiers.push(document.querySelector('.work-status .orbit-dots')?.getAttribute('data-tier'))
        last = pts
        if (g.__jumping) requestAnimationFrame(loop)
      }
      g.__jumping = true
      requestAnimationFrame(loop)
    })
    await pause(1200)
    await send({ type: 'meta', sessionId: 's1', meta: { ...s1, effort: 'max' } })
    await pause(2600)
    const jumps = await win.evaluate(() => {
      globalThis.__jumping = false
      const j = globalThis.__jumps
      const t = globalThis.__tiers
      const top = j.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 5)
      return { max: Math.max(...j), n: j.length, top: JSON.stringify(top), change: t.findIndex((x, i) => i && x !== t[i - 1]), normal: [...j].sort((a, b) => b - a)[10] }
    })
    const tier = await win.locator('.work-status .orbit-dots').getAttribute('data-tier')
    console.log('jumps', jumps.top, 'tier change at frame', jumps.change, 'normal (11th largest)', jumps.normal)
    console.log('effort change: frames', jumps.n, 'largest step between frames', jumps.max.toFixed(2), 'px; tier now', tier)
    check(jumps.max < 4, `changing the effort mid-loop moves no dot by more than a normal step (${jumps.max.toFixed(2)} px)`)
    check(Number(tier) >= 3, `the new effort reaches the dots (tier ${tier})`)
    await frames('work-max', '.work-status .orbit-dots', 6, 90)
  }

  // waiting on the user (an approval)
  await send({ type: 'permission', sessionId: 's1', request: { id: 'pr1', toolName: 'Bash', title: 'Run node scripts/sign.mjs', canAllowForSession: true } })
  await pause(700)
  await expectMoving('waiting for the user to approve', false)
  await shot('work-approval')
  await send({ type: 'permissionResolved', sessionId: 's1', requestId: 'pr1' })
  // ---- the end: the same mark turns into the done mark
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a8', text: 'The installer is built and signed.', turn: { ms: 80_000, out: 8900 } } })
  await send({ type: 'status', sessionId: 's1', status: 'idle' })
  if (process.env.DEBUG) console.log('flow at the end:', await win.evaluate(() => [...document.querySelectorAll('.messages [data-item]')].slice(-6).map((e) => e.className.split(' ')[0] + ':' + e.getAttribute('data-item') + (e.querySelector('.turn-footer') ? '+footer' : '')).join(' ')), 'row:', await win.locator('.work-status').count())
  if (!calm && !lowPower) {
    await win.waitForSelector('.msg-assistant[data-item="a8"] .turn-footer .orbit-dots', { timeout: 3000 }).catch(() => undefined)
    const morphing = await win.evaluate(() => {
      const f = document.querySelector('.msg-assistant[data-item="a8"] .turn-footer .orbit-dots')
      const fly = document.querySelector('.orbit-fly')
      return f ? f.getAnimations({ subtree: true }).concat(fly ? fly.getAnimations({ subtree: true }) : []).filter((a) => a.playState === 'running').length : -1
    })
    check(morphing >= 3, `the footer's mark plays the morph from the working dots (${morphing} animations)`)
  }
  if (process.env.DEBUG)
    console.log(
      'morph debug',
      await win.evaluate(() => {
        const m = document.querySelector('.msg-assistant[data-item="a8"] .turn-footer .orbit-dots')
        const row = document.querySelector('.work-status-row')?.getBoundingClientRect()
        return JSON.stringify({ mark: m?.getBoundingClientRect(), row, anims: m?.getAnimations({ subtree: true }).map((a) => [a.effect.target.className, a.effect.getKeyframes()[0], a.currentTime]) })
      })
    )
  if (!calm && !lowPower) console.log('morph length', await seek('morph-done', '.msg-assistant[data-item="a8"] .turn-footer .orbit-dots', 6, ['.msg-assistant[data-item="a8"] .turn-footer', '.work-status-row']))
  await pause(800)
  const lastFooter = '.msg-assistant[data-item="a8"] .turn-footer'
  check((await win.locator(`${lastFooter} .orbit-dots.end-done`).count()) === 1, 'the finished turn ends on the done mark')
  check((await win.locator('.work-status').count()) === 0, 'the working line is gone')
  const settled = await win.evaluate((sel) => document.querySelector(sel)?.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length ?? -1, lastFooter)
  check(settled === 0, `the done mark settles: nothing runs after the morph (${settled})`)
  await shot('turn-done')
  await crop('footer-done', lastFooter, 10)

  // ---- a stopped turn with an answer so far, then a failed one without any
  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u3', text: 'Now the docs', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a9', text: 'Writing the docs' } })
  await pause(900)
  await win.locator('.send-btn[aria-keyshortcuts="Escape"]').click()
  await send({ type: 'item', sessionId: 's1', item: { kind: 'assistant', id: 'a9', text: 'Writing the docs', turn: { ms: 5_000, out: 40, end: 'stopped' } } })
  await win.waitForSelector('.msg-assistant[data-item="a9"] .turn-footer .orbit-dots', { timeout: 3000 }).catch(() => undefined)
  if (!calm && !lowPower) await seek('morph-stopped', '.msg-assistant[data-item="a9"] .turn-footer .orbit-dots', 6, ['.msg-assistant[data-item="a9"] .turn-footer', '.work-status-row'])
  await pause(800)
  check((await win.locator('.msg-assistant[data-item="a9"] .turn-footer .orbit-dots.end-stopped').count()) === 1, 'a stopped turn ends on the stopped mark')
  await crop('footer-stopped', '.msg-assistant[data-item="a9"] .turn-footer', 10)

  await send({ type: 'item', sessionId: 's1', item: { kind: 'user', id: 'u4', text: 'Try again', at: Date.now() } })
  await send({ type: 'status', sessionId: 's1', status: 'running' })
  await pause(900)
  // a message queued while it works
  // no engine takes it: a real one would fail without a key and end the turn before the events below say so
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('sessions:send')
    ipcMain.handle('sessions:send', () => undefined)
  })
  const box = win.locator('.composer textarea').first()
  await box.click()
  await box.fill('and publish it')
  await box.press('Enter')
  await pause(700)
  await expectMoving('a message waits in the queue', false)
  await shot('work-queued')
  await win.evaluate(() => localStorage.removeItem('jolty:queue:s1'))
  await win.evaluate(() => document.activeElement?.blur())
  await win.mouse.move(5, 300)

  await send({ type: 'status', sessionId: 's1', status: 'error', error: 'boom' })
  await win.waitForSelector('.work-status .orbit-dots.end-error', { timeout: 3000 }).catch(() => undefined)
  if (!calm && !lowPower) await seek('morph-error', '.work-status .orbit-dots', 6)
  check((await win.locator('.work-status .orbit-dots.end-error').count()) === 1, 'a turn that failed without an answer ends on the error mark in the working line')
  await crop('end-error', '.work-status', 10)
  await pause(2400)
  check((await win.locator('.work-status').count()) === 0, 'the end beat leaves')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await app.close().catch(() => undefined)
  try {
    process.kill(pid)
  } catch {
    /* already closed */
  }
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
