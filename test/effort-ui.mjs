// The thinking level slider in the model picker (EffortSlider.tsx), in a real window on screen 2 with its own data dir.
// Models come from a stub of `profiles:models` in the main process: auto + 5 levels, 3 levels with a default, 6 levels, none.
// Per theme (THEMES=volt,glass,frost) and width (WIDTHS=1300,390): keys, drag (thumb 1:1 with the pointer, nothing saved before
// the release), click on the track, touch on the phone width, aria values, the saved session effort, nothing clipped. Once: RTL,
// 3/6/0 levels, Reduce motion and low power, the spring's overshoot per tier, and the GPU load with the picker closed and open.
// Writes capturePage() shots to SHOTS_DIR: the levels side by side and a frame strip of every level's snap.
import './tmp-root.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { _electron as electron } from 'playwright-core'

const THEMES = (process.env.THEMES || 'volt,glass,frost').split(',')
const WIDTHS = (process.env.WIDTHS || '1300,390').split(',').map(Number)
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-effort-'))
const shots = process.env.SHOTS_DIR || path.join(data, 'shots')
fs.mkdirSync(shots, { recursive: true })
const MODELS = [
  { id: 'five', label: 'Five levels', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'three', label: 'Three levels', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' },
  { id: 'six', label: 'Six levels', efforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high' },
  { id: 'none', label: 'No levels' }
]
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: MODELS.map((m) => m.id), color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', model: 'five', cwd: data, title: 'Effort', permissionMode: 'ask', createdAt: 1, updatedAt: 2 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, theme: THEMES[0], mascot: false, lowPower: 'off' }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([{ kind: 'user', id: 'u1', text: 'Hello', at: Date.now() }, { kind: 'assistant', id: 'a1', text: 'Hi.' }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const proc = app.process()
console.log('electron pid', proc.pid)
let failed = 0
let where = ''
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${where}] ${what}`)
  if (!ok) failed++
}
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).find((s) => s.id === 's1')?.effort || ''
const waitSaved = async (want) => {
  for (let k = 0; k < 30 && saved() !== want; k++) await pause(50)
  return saved()
}

try {
  const win = await app.firstWindow()
  await app.evaluate(({ ipcMain }, models) => {
    ipcMain.removeHandler('profiles:models')
    ipcMain.handle('profiles:models', () => models)
  }, MODELS)
  win.setDefaultTimeout(20000)
  await (await win.context().newCDPSession(win)).send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const cdp = await win.context().newCDPSession(win)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  // the models may have been read before the stub was in place
  await win.reload()
  await win.waitForSelector('.brand-name')
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  await win.waitForSelector('.msg-assistant[data-item="a1"]')

  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor())
  // a part of the window as the window draws it (Playwright's shots are offset under the interface zoom)
  const grab = async (r) => {
    const z = await zoom()
    const rect = { x: Math.round(r.x * z), y: Math.round(r.y * z), width: Math.round(r.width * z), height: Math.round(r.height * z) }
    return app.evaluate(async ({ BrowserWindow }, rc) => (await BrowserWindow.getAllWindows()[0].capturePage(rc)).toPNG().toString('base64'), rect)
  }
  const save = (name, b64) => fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(b64, 'base64'))
  // several crops in one picture, drawn by the page (no image library here)
  const strip = (parts, cols) =>
    win.evaluate(async ([list, c]) => {
      const imgs = await Promise.all(list.map((b) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + b })))
      const w = imgs[0].width
      const h = imgs[0].height
      const cv = document.createElement('canvas')
      cv.width = w * c + 4 * (c - 1)
      cv.height = (h + 4) * Math.ceil(imgs.length / c) - 4
      const g = cv.getContext('2d')
      imgs.forEach((im, k) => g.drawImage(im, (k % c) * (w + 4), Math.floor(k / c) * (h + 4)))
      return cv.toDataURL('image/png').split(',')[1]
    }, [parts, cols])
  const footRect = () => win.evaluate(() => { const r = document.querySelector('.picker-foot').getBoundingClientRect(); return { x: r.x, y: r.y - 14, width: r.width, height: r.height + 14 } })

  const openPicker = async () => {
    if (!(await win.locator('.picker-model .picker-pop').count())) await win.locator('.picker-model .picker-btn').click()
    await win.waitForSelector('.picker-model .picker-pop')
    await pause(450)
  }
  const closePicker = async () => {
    if (await win.locator('.picker-model .picker-pop').count()) await win.locator('.picker-model .picker-btn').click()
    await pause(400)
  }
  const st = () =>
    win.evaluate(() => {
      const es = document.querySelector('.es')
      if (!es) return null
      const plate = es.querySelector('.es-plate').getBoundingClientRect()
      return {
        now: Number(es.getAttribute('aria-valuenow')),
        max: Number(es.getAttribute('aria-valuemax')),
        text: es.getAttribute('aria-valuetext'),
        tier: es.dataset.tier,
        effort: es.style.getPropertyValue('--effort'),
        name: es.querySelector('.es-name:not(.out)')?.textContent,
        btn: document.querySelector('.picker-model .picker-effort')?.textContent || '',
        plateX: plate.x + plate.width / 2,
        ticks: [...es.querySelectorAll('.es-tick')].map((t) => { const r = t.getBoundingClientRect(); return r.x + r.width / 2 }),
        focused: document.activeElement === es
      }
    })
  const key = async (k, want, stops) => {
    await win.keyboard.press(k)
    await pause(330)
    const s = await st()
    const effort = await waitSaved(stops[want])
    check(s.now === want && effort === stops[want] && s.focused, `${k} -> ${want} (${stops[want] || 'auto'}): aria ${s.now}, saved "${effort}", label ${s.name}, tier ${s.tier}, focus kept ${s.focused}`)
    return s
  }
  const STOPS = ['', 'low', 'medium', 'high', 'xhigh', 'max']

  for (const theme of THEMES) {
    await win.evaluate(async (t) => {
      await window.jolty.app.saveSettings({ theme: t })
      window.dispatchEvent(new Event('jolty:settings'))
    }, theme)
    for (const w of WIDTHS) {
      where = `${theme} ${w}`
      const phone = w < 600
      await closePicker()
      await app.evaluate(({ BrowserWindow, screen }, [ww, h]) => {
        const b = BrowserWindow.getAllWindows()[0]
        const d = screen.getAllDisplays().find((x) => x.id !== screen.getPrimaryDisplay().id) || screen.getPrimaryDisplay()
        b.setMinimumSize(320, 400)
        b.setPosition(d.bounds.x + 20, d.bounds.y + 20)
        b.setSize(Math.min(ww, d.workArea.width - 40), Math.min(h, d.workArea.height - 40))
      }, [w, phone ? 844 : 900])
      await win.evaluate((p) => document.documentElement.classList.toggle('remote', p), phone)
      await win.evaluate((p) => document.querySelector('.app')?.classList.toggle('no-sidebar', p), phone)
      await pause(600)
      await openPicker()
      await win.locator('.es').focus()
      // Glass and Frost: the menu over the message box is on the dense fill, so the box's placeholder does not show through it
      if (theme !== 'volt') {
        const cs = await win.evaluate(() => { const c = getComputedStyle(document.querySelector('.picker-model .picker-pop')); return { color: c.backgroundColor, image: c.backgroundImage } })
        const a = Number(/rgba\([^)]*,\s*([\d.]+)\)\s*$/.exec(cs.color)?.[1] ?? 1)
        // the fill colour plus the same colour once more as a gradient layer: what shows through is (1 - a) squared
        const layered = (cs.image.match(/linear-gradient/g) || []).length >= 2 ? 1 - (1 - a) ** 2 : a
        check(layered >= 0.99, `the picker menu covers what is behind it (${Math.round(layered * 1000) / 1000})`)
      }
      save(`${theme}-${w}-popover`, await grab(await win.evaluate(() => { const r = document.querySelector('.picker-model .picker-pop').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })))
      let s = await st()
      check(s.max === 5 && s.ticks.length === 6, `auto + 5 levels: aria max ${s.max}, ${s.ticks.length} notches`)
      const gaps = s.ticks.slice(1).map((x, i) => x - s.ticks[i])
      check(Math.max(...gaps) - Math.min(...gaps) < 1.5, `notches equally spaced (${gaps.map((g) => g.toFixed(1)).join(',')})`)

      // keys
      await key('Home', 0, STOPS)
      await key('End', 5, STOPS)
      await key('Home', 0, STOPS)
      await key('ArrowRight', 1, STOPS)
      await key('ArrowRight', 2, STOPS)
      await key('ArrowUp', 3, STOPS)
      await key('ArrowDown', 2, STOPS)
      await key('PageUp', 4, STOPS)
      s = await key('PageDown', 2, STOPS)
      check(s.btn === 'medium', `the picker button shows the saved level ("${s.btn}")`)
      check(Math.abs(s.plateX - s.ticks[2]) < 1.5, `the thumb rests on its notch (${s.plateX.toFixed(1)} vs ${s.ticks[2].toFixed(1)})`)

      // drag with the mouse: the thumb follows 1:1, nothing is saved until the release
      if (!phone) {
        const y = await win.evaluate(() => { const r = document.querySelector('.es-rail').getBoundingClientRect(); return r.y + r.height / 2 })
        await win.mouse.move(s.ticks[2], y)
        await win.mouse.down()
        const mid = s.ticks[3] + (s.ticks[4] - s.ticks[3]) * 0.3
        for (let k = 1; k <= 8; k++) await win.mouse.move(s.ticks[2] + ((mid - s.ticks[2]) * k) / 8, y)
        await pause(60)
        const d = await st()
        check(Math.abs(d.plateX - mid) < 1.5, `while dragging the thumb is under the pointer (${d.plateX.toFixed(1)} vs ${mid.toFixed(1)})`)
        check(d.now === 3 && saved() === 'medium', `while dragging: aria previews ${d.now}, saved stays "${saved()}"`)
        save(`${theme}-${w}-dragging`, await grab(await footRect()))
        for (let k = 1; k <= 6; k++) await win.mouse.move(mid + ((s.ticks[5] + 30 - mid) * k) / 6, y)
        await win.mouse.up()
        await pause(400)
        const e = await st()
        check(e.now === 5 && (await waitSaved('max')) === 'max' && Math.abs(e.plateX - e.ticks[5]) < 1.5, `release past the end: max saved, thumb on the last notch (${e.plateX.toFixed(1)})`)
        // a click on the track jumps to the nearest notch
        await win.mouse.click(s.ticks[1] + 6, y)
        await pause(400)
        const c = await st()
        check(c.now === 1 && (await waitSaved('low')) === 'low', `click on the track near notch 1 -> ${c.now} (${saved()})`)
      } else {
        // a finger: touch events through CDP, the page must not scroll
        const before = await win.evaluate(() => [document.querySelector('.messages')?.scrollTop, window.scrollY, document.querySelector('.picker-list')?.scrollTop].join(','))
        const y = await win.evaluate(() => { const r = document.querySelector('.es-rail').getBoundingClientRect(); return r.y + r.height / 2 })
        const pt = (x) => [{ x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }]
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(s.ticks[2]) })
        for (let k = 1; k <= 8; k++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(s.ticks[2] + ((s.ticks[4] - s.ticks[2]) * k) / 8) })
          await pause(16)
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await pause(400)
        const t = await st()
        const after = await win.evaluate(() => [document.querySelector('.messages')?.scrollTop, window.scrollY, document.querySelector('.picker-list')?.scrollTop].join(','))
        check(t.now === 4 && (await waitSaved('xhigh')) === 'xhigh', `touch drag 2 -> 4 (${t.now}, saved ${saved()})`)
        check(before === after, `no page scroll while dragging (${before} -> ${after})`)
        const size = await win.evaluate(() => { const r = document.querySelector('.es-thumb').getBoundingClientRect(); const rail = document.querySelector('.es-rail').getBoundingClientRect(); return [r.width, rail.height] })
        check(size[0] >= 28 && size[1] >= 44, `finger-sized thumb ${size[0]} px on a ${size[1]} px rail`)
      }

      // nothing clipped: the thumb at both ends inside the menu, no ancestor clipping its glow
      for (const k of ['Home', 'End']) {
        await win.keyboard.press(k)
        await pause(350)
        const clip = await win.evaluate(() => {
          const pop = document.querySelector('.picker-model .picker-pop').getBoundingClientRect()
          const t = document.querySelector('.es-thumb').getBoundingClientRect()
          const bad = []
          if (t.left < pop.left || t.right > pop.right) bad.push(`thumb ${t.left.toFixed(0)}..${t.right.toFixed(0)} outside ${pop.left.toFixed(0)}..${pop.right.toFixed(0)}`)
          for (let el = document.querySelector('.es-thumb').parentElement; el && !el.classList.contains('picker-pop'); el = el.parentElement)
            if (getComputedStyle(el).overflow !== 'visible' && !el.classList.contains('es-track')) bad.push(`${el.className} overflow ${getComputedStyle(el).overflow}`)
          return bad
        })
        check(clip.length === 0, `${k}: the thumb and its glow are not clipped ${JSON.stringify(clip)}`)
      }

      // every level side by side, and a frame strip of each level's snap (animations paused and seeked: deterministic frames)
      const levels = []
      const TIMES = [0, 40, 90, 150, 230, 400, 700, 1100, 1700]
      const frames = []
      for (let i = 0; i < 6; i++) {
        await win.keyboard.press('Home')
        for (let k = 0; k < i - 1; k++) await win.keyboard.press('ArrowRight')
        await pause(i ? 450 : 50)
        if (i === 0) {
          await win.keyboard.press('ArrowRight')
          await pause(450)
        }
        await win.keyboard.press(i === 0 ? 'Home' : 'ArrowRight')
        const n = await win.evaluate(async () => {
          await new Promise((r) => requestAnimationFrame(r))
          window.__es = document.querySelector('.es').getAnimations({ subtree: true })
          window.__es.forEach((a) => a.pause())
          return window.__es.length
        })
        const row = []
        const r = await footRect()
        for (const t of TIMES) {
          await win.evaluate(async (ms) => {
            window.__es.forEach((a) => (a.currentTime = ms))
            await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
          }, t)
          row.push(await grab(r))
        }
        // the old and the new name are never both readable: sampled every 10 ms through the crossfade
        const both = await win.evaluate(() => {
          let worst = 0
          for (let ms = 0; ms <= 320; ms += 10) {
            window.__es.forEach((a) => (a.currentTime = ms))
            const op = (sel) => { const e = document.querySelector(sel); return e ? Number(getComputedStyle(e).opacity) : 0 }
            worst = Math.max(worst, Math.min(op('.es-name.in'), op('.es-name.out')))
          }
          return Math.round(worst * 100) / 100
        })
        check(both < 0.05, `level ${i}: the old and new names never overlap (worst shared opacity ${both})`)
        await win.evaluate(() => window.__es.forEach((a) => a.play()))
        frames.push(await strip(row, TIMES.length))
        const s2 = await st()
        console.log(`  level ${i} ${s2.name}: tier ${s2.tier}, --effort ${s2.effort}, ${n} animations on the snap`)
        await pause(2600)
        levels.push(await grab(r))
      }
      save(`${theme}-${w}-levels`, await strip(levels, phone ? 2 : 3))
      save(`${theme}-${w}-snap-frames`, await strip(frames, 1))
      const idle = await win.evaluate(() => document.querySelector('.es').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)
      await pause(3000)
      const idle2 = await win.evaluate(() => document.querySelector('.es').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length)
      check(idle2 === 0, `still once settled: ${idle} running after 2.6 s, ${idle2} after 5.6 s`)
      const ro = await win.evaluate(() => [...document.querySelectorAll('.es, .es *')].flatMap((e) => [e.getAttribute('title'), e.getAttribute('aria-label'), e.getAttribute('aria-valuetext'), e.children.length ? '' : e.textContent]).filter((x) => x && /[ăâîșț]|Gândire|nivel/i.test(x)))
      check(ro.length === 0, `no Romanian left in English ${JSON.stringify(ro)}`)
    }
  }

  // once, on the last theme at desktop width
  where = 'once'
  await closePicker()
  await win.evaluate(() => { document.documentElement.classList.remove('remote'); document.querySelector('.app')?.classList.remove('no-sidebar') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 900))
  await pause(500)
  await openPicker()
  await win.locator('.es').focus()

  // the spring: overshoot past the notch grows with the tier
  const over = []
  for (const [from, to] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]]) {
    await win.keyboard.press('Home')
    for (let k = 0; k < from; k++) await win.keyboard.press('ArrowRight')
    await pause(450)
    await win.keyboard.press('ArrowRight')
    const o = await win.evaluate(async (t) => {
      await new Promise((r) => requestAnimationFrame(r))
      const es = document.querySelector('.es')
      const an = es.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition && a.transitionProperty === 'transform' && a.effect.target.classList.contains('es-pos'))
      an.forEach((a) => a.pause())
      const ticks = [...es.querySelectorAll('.es-tick')].map((e) => { const r = e.getBoundingClientRect(); return r.x + r.width / 2 })
      const step = ticks[t] - ticks[t - 1]
      let max = 0
      let dur = 0
      for (let ms = 0; ms <= 400; ms += 5) {
        an.forEach((a) => (a.currentTime = ms))
        const p = es.querySelector('.es-plate').getBoundingClientRect()
        const x = p.x + p.width / 2
        max = Math.max(max, (x - ticks[t]) / step)
        if (Math.abs(x - ticks[t]) > 0.5) dur = ms
      }
      an.forEach((a) => a.play())
      return { tier: es.dataset.tier, over: Math.round(max * 1000) / 10, settle: dur, eased: an.length }
    }, to)
    over.push(o)
  }
  console.log('  spring per step:', JSON.stringify(over))
  check(over.every((o) => o.eased === 1) && over[over.length - 1].over > over[0].over && over.every((o) => o.settle <= 300), `overshoot grows with the level and settles within 300 ms`)

  // RTL: the track mirrors, Right goes down, Left goes up
  await win.evaluate(() => (document.documentElement.dir = 'rtl'))
  await win.keyboard.press('Home')
  await pause(400)
  let r = await st()
  check(r.ticks[0] > r.ticks[5] && Math.abs(r.plateX - r.ticks[0]) < 1.5, `RTL: notch 0 on the right (${r.ticks[0].toFixed(0)} > ${r.ticks[5].toFixed(0)}), thumb on it`)
  await win.keyboard.press('ArrowLeft')
  await pause(400)
  r = await st()
  check(r.now === 1 && Math.abs(r.plateX - r.ticks[1]) < 1.5, `RTL: ArrowLeft goes up (${r.now})`)
  save('rtl', await grab(await footRect()))
  await win.evaluate(() => (document.documentElement.dir = 'ltr'))

  // calm modes: the look per level stays, nothing animates
  for (const cls of ['reduce-motion', 'low-power']) {
    // the setting, not only the class: remembering a level makes the window apply its settings again
    await win.evaluate((c) => window.jolty.app.saveSettings(c === 'low-power' ? { lowPower: 'on' } : { reduceMotion: true }), cls)
    await pause(300)
    await win.evaluate((c) => document.documentElement.classList.add(c), cls)
    await win.keyboard.press('End')
    const n = await win.evaluate(async () => { await new Promise((res) => requestAnimationFrame(res)); return document.querySelector('.es').getAnimations({ subtree: true }).length })
    const s = await st()
    check(n === 0 && s.tier === '4' && Math.abs(s.plateX - s.ticks[5]) < 1.5, `${cls}: ${n} animations, tier ${s.tier}, thumb on the notch at once`)
    await win.keyboard.press('Home')
    await win.evaluate(() => window.jolty.app.saveSettings({ lowPower: 'off', reduceMotion: false }))
    await pause(300)
    await win.evaluate((c) => document.documentElement.classList.remove(c), cls)
  }

  // other models: 3 levels with a default (no auto stop), 6 levels, none (no slider)
  const pickModel = async (label) => {
    await openPicker()
    await win.locator('.picker-group', { hasText: 'Local' }).locator('.picker-opt', { hasText: label }).click()
    await pause(500)
    await openPicker()
    if (await win.locator('.es').count()) await win.locator('.es').focus()
  }
  await pickModel('Three levels')
  let m = await st()
  check(m && m.max === 2 && m.now === 1 && m.name === 'medium', `3 levels with a default: max ${m?.max}, on ${m?.now} (${m?.name})`)
  await win.keyboard.press('End')
  check((await waitSaved('high')) === 'high', '3 levels: End saves high')
  await pause(500)
  save('three-levels', await grab(await footRect()))
  await pickModel('Six levels')
  m = await st()
  check(m && m.max === 5 && m.ticks.length === 6, `6 levels: max ${m?.max}, on ${m?.now} (${m?.name}), tier ${m?.tier}`)
  save('six-levels', await grab(await footRect()))
  await pickModel('No levels')
  check((await win.locator('.es').count()) === 0, 'a model without levels shows no slider')
  await pickModel('Five levels')

  // GPU: the 3D engine of this run's processes, picker closed, open and still, open and snapping
  const gpu = async () => {
    const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((x) => x.pid))
    const ps = `(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -SampleInterval 1 -MaxSamples 5).CounterSamples | Where-Object { $_.InstanceName -match 'pid_(${pids.join('|')})_' } | Group-Object { $_.Timestamp } | ForEach-Object { ($_.Group | Measure-Object CookedValue -Sum).Sum }`
    const out = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim().split(/\s+/).map(Number).filter((x) => !Number.isNaN(x))
    return out.length ? Math.round((out.reduce((a, b) => a + b, 0) / out.length) * 100) / 100 : NaN
  }
  await closePicker()
  await win.mouse.move(5, 5)
  await pause(1500)
  const closed = await gpu()
  await openPicker()
  await win.locator('.es').focus()
  await win.keyboard.press('End')
  await pause(3000)
  const open = await gpu()
  const busy = gpu()
  for (let k = 0; k < 5; k++) {
    await win.keyboard.press(k % 2 ? 'End' : 'Home')
    await pause(900)
  }
  const snapping = await busy
  console.log(`  GPU 3D %: picker closed ${closed}, open and still ${open}, snapping every 0.9 s ${snapping}`)
  check(open - closed < 1, `open and still costs nothing extra (${closed} -> ${open})`)
  console.log(failed ? `${failed} FAILED` : 'all passed', 'shots in', shots)
} finally {
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
  await pause(500)
  if (!process.env.SHOTS_DIR) console.log('data dir kept for the shots:', data)
  else try { fs.rmSync(data, { recursive: true, force: true }) } catch { /* still held: cleaned later */ }
}
process.exitCode = failed ? 1 : 0
