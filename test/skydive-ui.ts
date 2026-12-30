// What the user sees of Skydive, drawn for real by the built renderer: the bar in every state, the marks on the screen, the start box,
// in every theme and in long and right-to-left languages. The windows are far outside every monitor, no input is sent, no
// shortcut is registered, and Jolty's own data is not read. Needs out/ (npm run build). Shots go to SHOTS_DIR.
import './tmp-root.mjs'
import './no-dialogs'
import { app, BrowserWindow, ipcMain, screen } from 'electron'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SkydiveAct } from '../src/shared/skydive'
import { addLocales, setLang } from '../src/shared/i18n'
import de from '../src/shared/locales/de.json'
import ar from '../src/shared/locales/ar.json'
import en from '../src/shared/locales/en.json'
import type { DisplayInfo } from '../src/main/computer/geometry'
import { ScreenOverlay } from '../src/main/computer/overlay'
import { markLook } from '../src/main/computer/overlay-marks'
import { SkydiveBar } from '../src/main/computer/skydive-bar'
import { SkydiveRun } from '../src/main/computer/skydive-run'
import * as quick from '../src/main/quick'

const shots = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'jolty-skydive-shots')
fs.mkdirSync(shots, { recursive: true })
const FAR = { x: 20000, y: 0, width: 1920, height: 1080 }
const D: DisplayInfo = { index: 0, id: 77, x: FAR.x, y: 0, w: FAR.width, h: FAR.height, scaleFactor: 1, primary: true }
const fake = { id: 77, bounds: FAR, workArea: FAR, scaleFactor: 1 }

let lang = 'ro'
ipcMain.on('app:lang', (e) => (e.returnValue = lang))
ipcMain.handle('app:settings', () => ({ lastProfileId: 'h' }))
ipcMain.handle('profiles:list', () => [{ id: 'h', name: 'Hermes', engine: 'hermes' }, { id: 'c', name: 'Claude (contul principal)', engine: 'claude' }])
ipcMain.handle('sessions:list', () => [])
ipcMain.handle('voice:status', () => ({}))

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const js = <T>(w: BrowserWindow, code: string): Promise<T> => w.webContents.executeJavaScript(code)
let failed = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
async function shot(w: BrowserWindow, name: string): Promise<void> {
  // over something, as on a desktop: the windows are transparent
  await js(w, "document.documentElement.style.background='linear-gradient(120deg,#3a5b7c,#c9b48f)'")
  await pause(260)
  fs.writeFileSync(path.join(shots, `${name}.png`), (await w.webContents.capturePage()).toPNG())
  await js(w, "document.documentElement.style.background=''")
}
/** what sticks out of the window or of `box` */
const spills = (w: BrowserWindow, box: string): Promise<string[]> =>
  js(w, `(()=>{const b=document.querySelector(${JSON.stringify(box)}),r=b.getBoundingClientRect(),out=[];
    if(r.left<0||r.top<0||r.right>innerWidth+.5||r.bottom>innerHeight+.5)out.push('box '+[r.left,r.top,r.right,r.bottom,innerWidth,innerHeight]);
    for(const e of b.querySelectorAll('*')){if(e.closest('svg'))continue;const q=e.getBoundingClientRect();if(q.width&&(q.left<r.left-1||q.right>r.right+1||q.top<r.top-1||q.bottom>r.bottom+1)&&!e.parentElement.matches('.sky-text,.sky-app'))out.push(e.className||e.tagName)}
    for(const e of b.querySelectorAll('button'))if(e.scrollWidth>e.clientWidth+1&&!e.matches('.sky-app'))out.push('cut '+e.textContent);return out})()`)
const LONG = 'Deschid raportul trimestrial din folderul Documente și completez tabelul cu vânzările din fiecare oraș'

async function bars(theme: string, l: 'ro' | 'de' | 'ar'): Promise<void> {
  lang = l
  setLang(l)
  const acts: string[] = []
  const bar: SkydiveBar = new SkydiveBar({ stop: () => void acts.push('stop'), calm: () => l === 'de' })
  bar.prepare()
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Jolt') as BrowserWindow
  await new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()))
  await js(w, `localStorage.setItem('jolty:theme','${theme}')`)
  const tag = `${theme}-${l}`
  const look = async (name: string, pic = true): Promise<void> => {
    // the bar grows into its new size first
    await pause(500)
    const bad = await spills(w, '.sky-bar')
    const b = w.getBounds()
    check(!bad.length && b.x >= FAR.x && b.x + b.width <= FAR.x + FAR.width, `${tag} ${name}: inside its window ${b.width}x${b.height} ${bad.join('; ')}`)
    if (pic) await shot(w, `bar-${tag}-${name}`)
  }
  const click = (sel: string): Promise<void> => js(w, `document.querySelector('${sel}').click()`)
  bar.work(D)
  bar.show(true)
  await look('start')
  const home = w.getBounds()
  bar.say(LONG)
  await look('run')
  check(w.getBounds().width === home.width, `${tag}: one width while it works`)
  check(!w.isFocusable() && w.isAlwaysOnTop(), `${tag}: never takes the focus, stays on top`)
  bar.avoid([{ x: home.x + 40, y: home.y + 20 }])
  if (l !== 'de') {
    // not a jump: seen on its way, and over soon
    const ys: number[] = []
    for (let i = 0; i < 12; i++) ys.push(w.getBounds().y), await pause(16)
    check(ys.some((y) => y > 40 && y < 880) && ys.every((y, i) => !i || y >= ys[i - 1]), `${tag}: it slides out of the way (${[...new Set(ys)].join(' ')})`)
    await pause(320)
  }
  check(w.getBounds().y > 900, `${tag}: out of the way of a click under it`)
  bar.paused(true)
  await look('paused')
  bar.paused(false)
  bar.ask({ title: 'Click in WINWORD.EXE', detail: `${LONG} - Word at (640, 480) on display 1`, app: 'ApplicationFrameHost with a long name' }, (d) => void acts.push(d))
  await pause(120)
  await click('.sky-acts .primary')
  await pause(60)
  check(!acts.length, `${tag}: a click in the moment the question comes up is no yes (${acts})`)
  await look('ask')
  await click('.sky-acts .primary')
  bar.asked()
  const send = bar.confirm({ kind: 'send', app: 'WhatsApp', detail: `${LONG}\n${LONG}\n${LONG}`, seconds: 5 })!
  await look('send')
  await click('.sky-acts .primary')
  await pause(80)
  check(send.answer() === false, `${tag}: cancel is heard`)
  send.close()
  const del = bar.confirm({ kind: 'delete', app: 'explorer', seconds: 8 })!
  await look('delete')
  await click('.sky-acts .ghost')
  await pause(80)
  check(del.answer() === true, `${tag}: now is heard`)
  del.close()
  await click('.sky-stop')
  await pause(80)
  check(acts.join() === (['allow', 'stop'] as SkydiveAct[]).join(), `${tag}: allow and Stop reach Jolty (${acts})`)
  // a question makes the bar taller while the pointer is on its way to a place just beside it: it gives way instead of lying over it
  const low = w.getBounds()
  const beside = { x: low.x + low.width / 2, y: low.y > 500 ? low.y - 30 : low.y + low.height + 30 }
  bar.avoid([beside])
  bar.ask({ title: 'Click', detail: `${LONG} ${LONG}`, app: 'notepad' }, () => undefined)
  await pause(900)
  const grown = w.getBounds()
  check(!(beside.x >= grown.x && beside.x < grown.x + grown.width && beside.y >= grown.y && beside.y < grown.y + grown.height), `${tag}: not over the place the pointer goes to when it grows (${JSON.stringify(grown)}, ${JSON.stringify(beside)})`)
  bar.asked()
  await pause(500)
  // a narrow screen
  await js(w, "Object.defineProperty(window.screen,'availWidth',{value:340})")
  bar.ask({ title: LONG, detail: LONG, app: 'notepad' }, () => undefined)
  await look('narrow')
  bar.show(false)
  if (l !== 'de') check(w.isVisible(), `${tag}: it fades out`)
  await pause(350)
  check(!w.isVisible(), `${tag}: gone when the work ends`)
  bar.destroy()
}

async function marks(theme: 'volt' | 'glass' | 'frost'): Promise<void> {
  const bar = new SkydiveBar({ stop() {}, calm: () => false })
  const o = new ScreenOverlay({ bar, run: new SkydiveRun({ active() {}, stop() {} }), look: () => ({ ...markLook(theme), calm: theme === 'frost' }) })
  o.level('a', true)
  bar.prepare()
  o.active(D)
  const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() !== 'Jolt') as BrowserWindow
  // its page may still be loading (marks wait for it): a fixed pause was too short on a busy PC
  for (let i = 0; i < 100 && (w.webContents.isLoading() || !(await js<boolean>(w, 'Boolean(window.__look)'))); i++) await pause(100)
  await pause(300)
  const kinds = ['circle', 'arrow', 'point'] as const
  const spots = [[20, 20], [1900, 15], [1905, 1065], [10, 1070], [960, 540]]
  for (const [i, [x, y]] of spots.entries()) {
    o.show({ text: i % 2 ? LONG : 'Aici <b>apas</b>', kind: kinds[i % 3], at: { x: FAR.x + x, y, w: 120, h: 40 }, seconds: 15 })
    await pause(120)
    const r = await js<number[]>(w, "(()=>{const n=[...document.querySelectorAll('.n')].at(-1).getBoundingClientRect();return [n.left,n.top,innerWidth-n.right,innerHeight-n.bottom]})()")
    check(r.every((v) => v >= 15), `${theme} ${kinds[i % 3]} at ${x},${y}: the line stays on the screen (${r.map(Math.round)})`)
  }
  check((await js<number>(w, "document.querySelectorAll('.n b').length")) === 0, `${theme}: text is only ever text`)
  // nothing lies on the user's screen but what is happening: no frame, no tint, no second line beside the bar
  await js(w, "document.querySelectorAll('.m').forEach(m=>m.remove())")
  await pause(1300)
  check((await js<number>(w, "[...document.body.querySelectorAll('div')].filter(e=>getComputedStyle(e).opacity!=='0'&&e.getBoundingClientRect().width>0).length")) === 0, `${theme}: an empty overlay while the model thinks`)
  check((await js<number>(w, 'document.getAnimations().length')) === 0, `${theme}: and nothing moves in it`)
  await js(w, "document.querySelectorAll('.m').forEach(m=>m.remove())")
  o.show({ text: LONG, seconds: 15 })
  o.show({ kind: 'circle', at: { x: FAR.x + 420, y: 330, w: 160, h: 44 }, seconds: 15 })
  o.show({ kind: 'point', at: { x: FAR.x + 1500, y: 700 }, seconds: 15 })
  o.show({ text: 'Butonul Salvează', kind: 'arrow', at: { x: FAR.x + 900, y: 420 }, seconds: 15 })
  await pause(700)
  await shot(w, `marks-${theme}`)
  o.show({ text: 'x', seconds: 1 })
  await pause(1700)
  check((await js<number>(w, "[...document.querySelectorAll('.n')].filter(n=>n.textContent==='x').length")) === 0, `${theme}: gone after its time`)
  o.destroy()
  bar.destroy()
}

async function box(): Promise<void> {
  const started: unknown[] = []
  let prepared = 0
  let on = false
  quick.init({
    start: async (i) => (started.push(i), { id: 'new' }) as never,
    skydive: { prepare: () => void prepared++, on: () => on, stop() {}, started: (id) => void ((on = true), started.push(id)) },
    reveal: () => void started.push('revealed'), focus() {}, isMain: () => false, state: () => ({}) as never
  })
  for (const [theme, l] of [['volt', 'ro'], ['glass', 'de'], ['frost', 'ar']] as const) {
    lang = l
    quick.open('skydive')
    const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed()) as BrowserWindow
    await js(w, `localStorage.setItem('jolty:theme','${theme}')`)
    await new Promise<void>((r) => (w.webContents.once('did-finish-load', () => r()), w.reload()))
    await pause(400)
    w.webContents.send('quick:shown', 'skydive')
    await pause(400)
    const bad = await spills(w, '.quick-box')
    check(!bad.length && (await js<boolean>(w, "Boolean(document.querySelector('.quick-tag'))")), `start box ${theme} ${l}: ${bad.join('; ') || 'inside its window'}`)
    check((await js<number>(w, "document.querySelectorAll('.quick-pick').length")) === 1 && (await js<string>(w, "document.querySelector('.quick-pick').value")) === 'c', `start box ${l}: only accounts that can work on the PC`)
    await shot(w, `start-${theme}-${l}`)
    if (theme !== 'volt') continue
    w.webContents.send('quick:shown', 'chat')
    await pause(300)
    check((await js<number>(w, "document.querySelectorAll('.quick-pick').length")) === 2 && !(await js<boolean>(w, "Boolean(document.querySelector('.quick-tag'))")), 'the ordinary quick entry is as it was')
    await shot(w, 'start-ordinary')
  }
  assert.ok(prepared >= 3)
  quick.stop()
}

async function main(): Promise<void> {
  // `screen` exists only from here on
  const primary = screen.getPrimaryDisplay().bounds
  app.on('browser-window-created', (_e, w) => {
    w.on('show', () => {
      const b = w.getBounds()
      if (b.x < primary.x + primary.width && b.x + b.width > primary.x && b.y < primary.y + primary.height && b.y + b.height > primary.y) {
        w.destroy()
        throw new Error(`a test window came up on the primary monitor at ${b.x},${b.y}`)
      }
    })
  })
  Object.assign(screen, { getAllDisplays: () => [fake], getDisplayNearestPoint: () => fake, getCursorScreenPoint: () => ({ x: FAR.x + 300, y: 300 }), screenToDipPoint: (p: unknown) => p, dipToScreenPoint: (p: unknown) => p })
  addLocales({ de, ar, en })
  for (const [t, l] of [['volt', 'ro'], ['glass', 'de'], ['frost', 'ar'], ['frost', 'ro']] as const) await bars(t, l)
  for (const t of ['volt', 'glass', 'frost'] as const) await marks(t)
  await box()
  console.log(failed ? `${failed} FAILED` : 'ALL OK', shots)
}

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-skydive-ui-')))
app.on('window-all-closed', () => undefined)
void app.whenReady().then(main).then(() => app.exit(failed ? 1 : 0), (e) => {
  console.error(e)
  app.exit(1)
})
