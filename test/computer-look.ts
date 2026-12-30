// Pictures of everything the user sees while a model works on the PC, drawn for real by the overlay's own windows: the pointer and its
// way to a target, clicks, drags, typing, the bar in every state, the marks. Not a pass or fail test: npm run test:computer-look writes
// PNGs with their transparency to SHOTS_DIR (and scenes.json, where each one lies on the screen), scripts/computer-sheet.py puts them on
// a desktop. The windows are far outside every monitor, nothing is clicked, no shortcut is registered. Needs out/ (npm run build).
import './tmp-root.mjs'
import { THEME_IDS, type ThemeId } from '../src/shared/themes'
import './no-dialogs'
import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setLang } from '../src/shared/i18n'
import type { DisplayInfo } from '../src/main/computer/geometry'
import { ScreenOverlay } from '../src/main/computer/overlay'
import { clickPlan, dragPlan, later, movePlan, planEnd, scrollPlan, typePlan } from '../src/main/computer/plan'
import { makeRng } from '../src/main/computer/human'
import { markLook } from '../src/main/computer/overlay-marks'
import { SkydiveBar } from '../src/main/computer/skydive-bar'
import { SkydiveRun } from '../src/main/computer/skydive-run'
import * as quick from '../src/main/quick'

const shots = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'jolty-computer-look')
fs.mkdirSync(shots, { recursive: true })
// the bar and the box are the app's own page: they need a moment to load
const FAR = { x: 20000, y: 0, width: 1600, height: 900 }
const D: DisplayInfo = { index: 0, id: 77, x: FAR.x, y: 0, w: FAR.width, h: FAR.height, scaleFactor: 1, primary: true }
const fake = { id: 77, bounds: FAR, workArea: { ...FAR, height: 860 }, scaleFactor: 1 }
/** the window the model works in, on the desktop the sheet script draws, its Save button and a cell */
const WIN = { x: FAR.x + 330, y: 150, w: 980, h: 600 }
const SAVE = { x: FAR.x + 1224, y: 694, w: 108, h: 36 }
const CELL = { x: FAR.x + 620, y: 372, w: 150, h: 34 }
const scenes: { name: string; x: number; y: number }[] = []
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const js = <T>(w: BrowserWindow, code: string): Promise<T> => w.webContents.executeJavaScript(code)
let cursor = { x: FAR.x + 520, y: 520 }

async function snap(w: BrowserWindow, name: string, at = w.getBounds()): Promise<void> {
  // a window that was only just drawn may have no picture to give yet
  for (let i = 0; ; i++) {
    w.webContents.invalidate()
    const img = await Promise.race([w.webContents.capturePage().catch(() => undefined), pause(1500).then(() => undefined)])
    if (img && !img.isEmpty()) {
      fs.writeFileSync(path.join(shots, `${name}.png`), img.toPNG())
      break
    }
    if (i > 12) throw new Error(`no picture of ${name}`)
    await pause(150)
  }
  scenes.push({ name, x: at.x - FAR.x, y: at.y })
}
/** Every animation of the page held at `ms` from its start. */
const hold = (w: BrowserWindow, ms: number): Promise<void> => js(w, `document.getAnimations().filter(a=>a.playState!=='finished'||a.__h).forEach(a=>{a.__h=1;a.pause();a.currentTime=${ms}})`)

async function theme(t: ThemeId): Promise<void> {
  let sky = false
  const bar = new SkydiveBar({ stop() {}, calm: () => false, hint: () => (sky ? '' : 'Jolty folosește PC-ul · Ctrl+Alt+Esc oprește') })
  const o = new ScreenOverlay({ bar, run: new SkydiveRun({ active: (on) => bar.show(on), stop() {} }), look: () => ({ ...markLook(t), calm: false }) })
  bar.prepare()
  const b = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Jolt') as BrowserWindow
  await new Promise<void>((r) => b.webContents.once('did-finish-load', () => r()))
  await js(b, `localStorage.setItem('jolty:theme','${t}')`)
  const both = async (name: string): Promise<void> => {
    await snap(w, `${t}-${name}`)
    if (b.isVisible()) await snap(b, `${t}-${name}+bar`)
  }
  o.level('a', false)
  o.active(D)
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() !== 'Jolt') as BrowserWindow
  await pause(1600)
  // the heads-up before the first move
  o.say('Jolty preia mouse-ul și tastatura în 3 secunde')
  o.warn(3)
  await pause(700)
  await both('1-warn')
  // on the way to a button, and the press
  o.say('Click în Excel', WIN)
  o.steps(2, 5)
  await pause(260)
  await both('2-window')
  await pause(1200)
  const aim = SAVE
  const rng = makeRng(7)
  const way = movePlan(cursor, SAVE, 'normal', rng, SAVE.w)
  const press = planEnd(way) + 25
  o.active(D)
  o.play([...way, ...later(clickPlan('left', 1, 'normal', rng), press)], aim)
  cursor = { x: SAVE.x, y: SAVE.y }
  await pause(80)
  for (const [i, k] of [0.3, 0.55, 0.8, 1].entries()) {
    await hold(w, press * k)
    await pause(60)
    await snap(w, `${t}-3-move-${i}`)
  }
  for (const ms of [60, 120, 200, 320]) {
    await hold(w, press + 60 + ms)
    await pause(60)
    await snap(w, `${t}-4-click-${String(ms).padStart(3, '0')}`)
  }
  await pause(1500)
  await both('5-work')
  // two quick steps in a row: the second starts while the first is still drawn
  o.active(D)
  o.play([...movePlan(cursor, { x: FAR.x + 900, y: 300 }, 'skydive', rng), ...later(clickPlan('left', 1, 'skydive', rng), 1)], { x: FAR.x + 900, y: 300, w: 150, h: 34 })
  await pause(60)
  await hold(w, 90)
  await js(w, 'document.getAnimations().forEach(a=>a.play())')
  o.play([...movePlan({ x: FAR.x + 900, y: 300 }, SAVE, 'skydive', rng), ...later(clickPlan('left', 1, 'skydive', rng), 1)], SAVE)
  await pause(40)
  await hold(w, 60)
  await pause(60)
  await snap(w, `${t}-j-chain`)
  await js(w, 'document.getAnimations().forEach(a=>a.play())')
  await pause(1300)
  // the quickest level jumps
  o.active(D)
  o.play([...movePlan(cursor, CELL, 'skydive', rng), ...later(clickPlan('left', 1, 'skydive', rng), 1)], CELL)
  cursor = { x: CELL.x, y: CELL.y }
  await pause(60)
  for (const ms of [50, 110, 190]) {
    await hold(w, ms)
    await pause(60)
    await snap(w, `${t}-6-jump-${String(ms).padStart(3, '0')}`)
  }
  await pause(1300)
  // typing into a cell, a drag, scrolling
  o.say('Scrie în Excel: „Total trimestrul 4”', WIN)
  o.active(D)
  o.play(typePlan('Total trimestrul 4', 'normal', rng, false), CELL)
  await pause(500)
  await both('7-type')
  await pause(1500)
  o.say('Trage și plasează')
  o.active(D)
  o.play(dragPlan(cursor, { x: FAR.x + 1040, y: 560 }, 'left', 'normal', rng))
  cursor = { x: FAR.x + 1040, y: 560 }
  await pause(60)
  await hold(w, 500)
  await pause(60)
  await both('8-drag')
  await pause(1500)
  o.say('Derulează')
  o.active(D)
  o.play(scrollPlan(5, false, 'normal', rng))
  await pause(60)
  await hold(w, 150)
  await pause(60)
  await both('9-scroll')
  await pause(1500)
  o.active(D)
  o.paused(true)
  await pause(700)
  await both('a-paused')
  o.paused(false)
  // Skydive: the same with its own words, marks, the approvals and the countdowns
  sky = true
  o.steps()
  o.level('a', true)
  o.active(D)
  o.say('Deschid raportul și completez vânzările', WIN)
  o.active(D)
  o.play([...movePlan(cursor, { x: FAR.x + 760, y: 470 }, 'skydive', rng)])
  cursor = { x: FAR.x + 760, y: 470 }
  await pause(1500)
  await both('b-sky')
  o.active(D)
  o.show({ text: 'Aici apeși ca să salvezi', kind: 'arrow', at: SAVE, seconds: 12 })
  o.show({ kind: 'circle', at: CELL, seconds: 12 })
  await pause(800)
  await both('c-marks')
  // the bar on its way from one size to the next
  const grow = async (name: string, change: () => void): Promise<void> => {
    change()
    await pause(45)
    for (const ms of [20, 70, 130]) {
      await hold(b, ms)
      await snap(b, `${t}-${name}-${String(ms).padStart(3, '0')}+bar`)
    }
    await js(b, 'document.getAnimations().forEach(a=>a.play())')
    await pause(500)
  }
  await grow('h-grow', () => bar.ask({ title: 'Click în EXCEL.EXE', detail: 'Vânzări 2026.xlsx la (640, 480)', app: 'Excel' }, () => undefined))
  await grow('i-shrink', () => bar.asked())
  bar.ask({ title: 'Click în EXCEL.EXE', detail: 'Vânzări 2026.xlsx la (640, 480)', app: 'Excel' }, () => undefined)
  await pause(400)
  await snap(b, `${t}-d-ask+bar`)
  bar.asked()
  const s = bar.confirm({ kind: 'send', app: 'WhatsApp', detail: 'Ana, raportul e gata. Ți-l trimit acum pe mail.', seconds: 5 })
  await pause(1500)
  await snap(b, `${t}-e-send+bar`)
  s?.close()
  const d = bar.confirm({ kind: 'delete', app: 'Explorer', detail: 'Poze vechi (214 fișiere)', seconds: 8 })
  await pause(1500)
  await snap(b, `${t}-f-delete+bar`)
  d?.close()
  o.destroy()
  bar.destroy()
  quick.open('skydive')
  const q = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()) as BrowserWindow
  await js(q, `localStorage.setItem('jolty:theme','${t}')`)
  await new Promise<void>((r) => (q.webContents.once('did-finish-load', () => r()), q.reload()))
  await pause(300)
  q.webContents.send('quick:shown', 'skydive')
  await pause(1100)
  await snap(q, `${t}-g-box`)
  await js(q, "(()=>{const a=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(a,'Deschide raportul din decembrie și trece vânzările în tabel');a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await pause(500)
  await snap(q, `${t}-g-box-full`)
}

/** What the overlay lies on: a made up desktop with a table program in front. */
const DESK = (dark: boolean): string => {
  const c = dark ? { wall: 'linear-gradient(130deg,#16263a,#2f4a5e 55%,#6d6a63)', win: '#1f2124', bar: '#292c30', ink: '#e6e6e6', dim: '#9aa0a6', line: '#36393e', btn: '#3b7d53' } : { wall: 'linear-gradient(130deg,#8fb4d6,#cfd9e4 55%,#e9d9c4)', win: '#fff', bar: '#f1f3f5', ink: '#22262a', dim: '#69717a', line: '#dfe3e8', btn: '#1f7a45' }
  const rows = [['Oraș', 'Octombrie', 'Noiembrie', 'Decembrie'], ['Oradea', '14.200', '15.830', '18.410'], ['Cluj', '21.940', '20.115', '26.700'], ['Timișoara', '17.300', '18.020', '19.955'], ['Arad', '8.410', '9.120', '11.030'], ['Iași', '12.660', '13.480', ''], ['Brașov', '10.050', '10.900', ''], ['Total', '', '', '']]
  const cells = rows.map((r) => r.map((x, i) => `<div style="border-right:1px solid ${c.line};border-bottom:1px solid ${c.line};padding:0 12px;line-height:33px;text-align:${i ? 'right' : 'left'}">${x}</div>`).join('')).join('')
  return `<body style="margin:0;height:900px;overflow:hidden;background:${c.wall};font:14px 'Segoe UI';color:${c.ink}">
<div style="position:absolute;left:60px;top:90px;width:620px;height:520px;background:${c.win};border-radius:9px;opacity:.93;box-shadow:0 20px 50px #0005"><div style="padding:12px 18px;color:${c.dim}">Documente</div>${['Rapoarte 2026', 'Facturi', 'Poze vechi', 'Contracte', 'Vânzări 2026.xlsx'].map((x) => `<div style="padding:10px 18px;border-top:1px solid ${c.line}">${x}</div>`).join('')}</div>
<div style="position:absolute;left:330px;top:150px;width:980px;height:600px;background:${c.win};border-radius:9px;box-shadow:0 26px 70px #0007;overflow:hidden">
<div style="height:42px;line-height:42px;padding:0 16px;background:${c.bar}">Vânzări 2026.xlsx<span style="color:${c.dim}">  Tabel</span></div>
<div style="height:44px;line-height:44px;padding:0 16px;color:${c.dim};border-bottom:1px solid ${c.line};word-spacing:22px">Fișier Pornire Inserare Formule Date Revizuire</div>
<div style="display:grid;grid-template-columns:200px 180px 180px 180px 1fr;margin:12px 16px;border:1px solid ${c.line};width:742px;grid-template-columns:200px 180px 180px 181px">${cells}</div>
<div style="position:absolute;right:32px;bottom:38px;width:108px;height:36px;line-height:36px;text-align:center;border-radius:6px;background:${c.btn};color:#fff;font-weight:600">Salvează</div></div>
<div style="position:absolute;inset:auto 0 0;height:40px;background:${dark ? '#101418e8' : '#eef2f6ee'}"></div></body>`
}

async function desktops(): Promise<void> {
  const w = new BrowserWindow({ ...FAR, show: false, frame: false, skipTaskbar: true, focusable: false })
  w.setBounds(FAR)
  w.showInactive()
  for (const k of ['dark', 'light']) {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(DESK(k === 'dark')))
    await pause(300)
    await snap(w, `desk-${k}`)
  }
  w.destroy()
}

async function main(): Promise<void> {
  ipcMain.on('app:lang', (e) => (e.returnValue = 'ro'))
  ipcMain.handle('app:settings', () => ({ lastProfileId: 'c' }))
  ipcMain.handle('profiles:list', () => [{ id: 'c', name: 'Claude', engine: 'claude' }])
  ipcMain.handle('sessions:list', () => [])
  ipcMain.handle('voice:status', () => ({}))
  setLang('ro')
  Object.assign(screen, { getAllDisplays: () => [fake], getDisplayNearestPoint: () => fake, getCursorScreenPoint: () => cursor, screenToDipPoint: (p: unknown) => p, dipToScreenPoint: (p: unknown) => p })
  globalShortcut.register = () => false
  quick.init({
    start: async () => ({ id: 'n' }) as never,
    skydive: { prepare() {}, on: () => false, stop() {}, started() {} },
    reveal() {}, focus() {}, isMain: () => false, state: () => ({}) as never
  })
  await desktops()
  for (const t of (process.env.THEMES || THEME_IDS.join(',')).split(',')) await theme(t as ThemeId)
  quick.stop()
  fs.writeFileSync(path.join(shots, 'scenes.json'), JSON.stringify(scenes))
  console.log('WROTE', scenes.length, shots)
}

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-computer-look-')))
app.on('window-all-closed', () => undefined)
void app.whenReady().then(main).then(() => app.exit(0), (e) => {
  console.error(e)
  app.exit(1)
})
