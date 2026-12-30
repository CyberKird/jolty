// a restore downloaded in the last run goes in place before anything reads the data folder
import { themeOf } from '../shared/themes'
import './backup/at-start'
// first: every module after this one builds its texts in the chosen language
import './lang'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, nativeImage, Notification, powerMonitor, screen, session, shell } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { cleanAutoCompactWindow, cleanOwnWindow } from '@shared/autocompact'
import { engineDir, opensAuto, type AppSettings, type ChatEvent, type UpdateStatus } from '@shared/types'
import { DEFAULT_QUICK_KEY } from '@shared/background'
import { effortKey } from '@shared/effort-choice'
import type { AgentViewRequest } from '@shared/agents'
import { activeBrowser, BROWSER_EXTENSION_URL, BROWSER_TOKEN_KEY, browsers, cleanToken } from './browser'
import { BrowserLive } from './browser-live'
import { allowFraming, listening, Preview } from './preview'
import * as voice from './voice'
import { nativeBrowser } from './jbrowser/native'
import { nativeComputer } from './computer/native'
import { projectFiles, slashItems } from './composer'
import { Jolty } from './jolty'
import { bindChanges, loadChanges, undoByUser, userWrote } from './model-changes'
import { bindModelTools, type AppHost } from './model-tools'
import * as updater from './updater'
import { UpdateWaiter } from './update-wait'
import { endLeftovers, listProcs } from './orphans'
import type { UpdateHold } from '@shared/update-wait'
import * as local from './local'
import * as modelWatch from './model-watch'
import * as signinWatch from './signin-watch'
import { projectsRoot, refuseRoot } from './projects'
import * as store from './store'
import { isFat, libraryImage, listLibrary } from './transcript-query'
import * as skills from './skills'
import * as pack from './share-pack'
import * as system from './system'
import * as connect from './connect'
import * as backup from './backup'
import { sendBugReport } from './bug-report'
import * as diag from './diag'
import { absorbDiskFull, diskProblem, onDiskProblem } from './disk'
import * as care from './housekeeping'
import * as workStats from './work-stats'
import { closeEdge } from './edge-strip'
import { sweep as sweepCheckpoints } from './checkpoints'
import { clearBrowserData, confirmWipe, wipeIfRequested } from './wipe'
import * as useTime from './use-time'
import { seedFreshSettings } from './first-run'
import * as obsidian from './obsidian'
import * as gitMerge from './git-merge'
import * as background from './background'
import * as quick from './quick'
import { Remote } from './remote'
import { RemoteScreen } from './remote-screen'
import { stepScale, zoomFor } from './ui-scale'
import { nativeScreenInput, nativeScreenSource } from './remote-screen-native'
import { ScreenVideoAuto } from './remote-ffmpeg'
import { cleanNames } from '@shared/connectors'
import * as github from './github'
import * as devInfo from './dev-info'
import { getLang, setLang, tr } from '@shared/i18n'
import { openableUrl } from '@shared/links'
import { chatImage } from './chat-images'
import { cleanInstructions } from '@shared/global-instructions'
import { sharedMemoryDir } from './learning'
import { askImages, readImage, tempRoot, type Root } from './path-images'
import { AgentsReader } from './agents'

/** Links from chats and pages open in the browser only when they are plain web links. */
function openWeb(url: unknown): void {
  if (openableUrl(url)) void shell.openExternal(url as string)
}

const RUNNABLE = /\.(exe|com|bat|cmd|scr|msi|msp|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|reg|lnk|url|jar|dll|appref-ms)$/i

/** Opens a file or folder like a double click would, except programs and scripts: those are only shown in Explorer. */
async function openLocal(p: string): Promise<void> {
  try {
    if (!fs.statSync(p).isDirectory() && RUNNABLE.test(p.replace(/[. ]+$/, ''))) return shell.showItemInFolder(p)
  } catch {
    throw new Error(tr("Nu pot accesa fișierul sau folderul: {p}", { p }))
  }
  const error = await shell.openPath(p)
  if (error) throw new Error(error)
}

/** A link target from chat text as a Windows path: file:// URLs and /E:/... forms included. */
function localPath(href: string): string {
  try {
    if (/^file:/i.test(href)) href = fileURLToPath(href)
    else href = decodeURIComponent(href)
  } catch {
    // malformed URL or escape: use the text as written
  }
  const p = path.normalize(href.replace(/^\/(?=[a-z]:)/i, '').replace(/:\d+(?::\d+)?$/, ''))
  if (!path.isAbsolute(p) || p.replace(/^[a-z]:/i, '').includes(':')) throw new Error(tr("Cale locală invalidă"))
  return p
}

declare const __JOLTY_VERSION__: string

// dev and test runs get their own id: Windows otherwise ties the real Jolty taskbar group to node_modules electron.exe
const APP_ID = app.isPackaged ? 'com.joltarise.jolty' : 'com.joltarise.jolty.dev'
let win: BrowserWindow | undefined
let jolty: Jolty
const browserLive = new BrowserLive(send)
const preview = new Preview()
const remote = new Remote(() => win && !win.isDestroyed() && win.webContents.send('remote:changed'))
const screenVideo = new ScreenVideoAuto(() => nativeScreenSource.displays())
remote.useScreen(new RemoteScreen(nativeScreenSource, nativeScreenInput, () => store.loadSettings().remoteScreen === true, () => win && !win.isDestroyed() && win.webContents.send('remote:changed'), screenVideo))
nativeComputer.onKill(() => remote.stopScreen())
remote.useImages(shrinkForPhone)
remote.usePush({
  chat: (id) => {
    const m = jolty.sessions().find((s) => s.id === id)
    return { hidden: !m || Boolean(m.temporary || m.sideOf), child: Boolean(m?.parentId) }
  },
  // in front, and someone moved the mouse or typed in the last two minutes (a locked PC has nobody at it)
  watching: () => Boolean(win && !win.isDestroyed() && win.isFocused()) && powerMonitor.getSystemIdleState(120) === 'active'
})
// paired phones cannot get here and Jolty cannot repair it: said once at the PC, before the user is away and finds out from the phone
remote.onTrouble = (problem, first) => {
  if (!win || win.isDestroyed()) return
  const away = !win.isFocused()
  win.webContents.send('jolty:event', { type: 'phoneTrouble', problem, port: remote.port(), first: first && !away } satisfies ChatEvent)
  if (!problem || !first || !away || process.env.JOLTY_TEST || !Notification.isSupported()) return
  const n = new Notification({ title: tr("Jolty: telefonul nu mai ajunge la PC"), body: tr("Adresa pentru telefon nu se poate reface singură. Deschide Setări, Telefon ca să vezi ce e de făcut.") })
  n.on('click', () => {
    background.reveal()
    send({ type: 'openPage', page: 'settings' })
  })
  n.show()
}

/** A picture of a conversation, at most 1600 px on its long side for a phone (`max`: less, for a thumbnail); PNG only when it has see-through parts. */
function shrinkForPhone(data: Buffer, mime: string, max = 1600): { data: Buffer; mime: string } | undefined {
  const img = nativeImage.createFromBuffer(data)
  if (img.isEmpty()) return undefined
  const { width, height } = img.getSize()
  const scale = Math.min(1, max / Math.max(width, height))
  const small = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' }) : img
  if (mime === 'image/png') {
    const px = small.toBitmap()
    for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return { data: small.toPNG(), mime: 'image/png' }
  }
  return { data: small.toJPEG(80), mime: 'image/jpeg' }
}

/** Nobody at the PC: no mouse or keyboard for two minutes, or it is locked. A chat that ends on the screen then was not seen by anyone. */
const away = (): boolean => (process.env.JOLTY_TEST ? process.env.JOLTY_TEST_AWAY === '1' : /^(idle|locked)$/.test(powerMonitor.getSystemIdleState(120)))

function send(e: ChatEvent): void {
  // what support needs from a failed turn: that it failed and why, never what was said
  if (e.type === 'status' && e.status === 'error') diag.log('engine', e.error || 'turn failed')
  background.track(e)
  if (e.type === 'status' && e.status !== 'running') nativeComputer.turnEnded(e.sessionId)
  remote.broadcast('jolty:event', e)
  if (!win || win.isDestroyed()) return
  win.webContents.send('jolty:event', e)
  // while the user is elsewhere: a Windows notification that brings Jolty back (each kind has its own switch in Settings)
  // only these two can notify: every other event (each streamed chunk) skips the settings file read below
  if ((e.type !== 'status' || e.status === 'running') && e.type !== 'permission') return
  if (win.isFocused() || !Notification.isSupported() || process.env.JOLTY_TEST) return
  const st = store.loadSettings()
  let head: string | undefined
  if (e.type === 'status' && e.status !== 'running' && st.notifyDone !== false) head = e.status === 'error' ? tr("Jolty: s-a oprit cu o eroare") : tr("Jolty: gata")
  else if (e.type === 'permission' && st.notifyAttention !== false) head = e.request.plan ? tr("Jolty: planul așteaptă aprobarea ta") : e.request.questions ? tr("Jolty: are o întrebare pentru tine") : tr("Jolty: are nevoie de acordul tău")
  if (!head || (e.type !== 'status' && e.type !== 'permission')) return
  const chat = jolty.sessions().find((s) => s.id === e.sessionId)
  const title = chat?.title || tr("Conversație")
  // it did not finish: its account is out of usage
  if (e.type === 'status' && chat?.limit) head = tr("Jolty: contul a ajuns la limită")
  const n = new Notification({ title: head, body: title, silent: st.notifySound === false })
  n.on('click', background.reveal)
  n.show()
}

const icon = app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, '../../build/icon.ico')

/**
 * Windows 11 22H2 and newer draw acrylic only while "Transparency effects" is on (Settings > Personalization > Colors); off, the system
 * paints a flat grey in its place, so the see-through window would only look washed out.
 */
function glassSupport(): Promise<'ok' | 'os' | 'effects-off'> {
  if (process.platform !== 'win32' || Number(os.release().split('.')[2]) < 22621) return Promise.resolve('os')
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
  return new Promise((resolve) =>
    execFile('reg', ['query', key, '/v', 'EnableTransparency'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(!err && /EnableTransparency\s+REG_DWORD\s+0x0\b/.test(out) ? 'effects-off' : 'ok'))
  )
}

/** the colour of the rows Windows leaves open under a maximized window when the taskbar hides itself (edge-strip.ts) */
let edgeColour: string | undefined = themeOf(undefined).frame.page
let closeEdgeNow: (() => void) | undefined

/** The caption buttons stop above the bar's bottom line (36 px with it), or the line would end where they begin. */
const captionHeight = (): number => Math.floor(35 * zoom)

/** Glass theme with see-through on: the system draws a blurred acrylic behind a transparent page. */
async function applyWindowGlass(): Promise<void> {
  if (!win || win.isDestroyed() || process.platform !== 'win32') return
  const s = store.loadSettings()
  const supported = (await glassSupport()) === 'ok'
  if (!win || win.isDestroyed()) return
  const { frame, kind } = themeOf(s.theme)
  const clear = kind === 'glass' && supported && (s.glassClear || 0) > 0
  win.setBackgroundMaterial(clear ? 'acrylic' : 'none')
  win.setBackgroundColor(clear ? '#00000000' : frame.page)
  edgeColour = clear ? undefined : frame.page
  closeEdgeNow?.()
  // a glass theme draws its own bar: the caption buttons sit on it without a block of their own (its bar colour is clear)
  // the bar is 36 CSS px: at a page zoom the caption buttons follow it, so they never stand taller or shorter than the bar
  win.setTitleBarOverlay({ color: frame.bar, symbolColor: frame.ink, height: captionHeight() })
}

/** interface size (ui-scale.ts): the page zoom from the setting or the window's screen, applied only when it changes */
let zoom = 1
function applyZoom(): void {
  if (!win || win.isDestroyed()) return
  const next = zoomFor(win, store.loadSettings().uiScale)
  if (Math.abs(next - win.webContents.getZoomFactor()) > 0.001) win.webContents.setZoomFactor(next)
  if (next === zoom) return
  zoom = next
  void applyWindowGlass()
}

/** Ctrl + wheel, Ctrl +/- and Ctrl+0 change the saved size, so it stays after a restart */
function changeScale(dir: 1 | -1 | 0): void {
  if (!win || win.isDestroyed()) return
  const uiScale = dir === 0 ? 'auto' : stepScale(win.webContents.getZoomFactor(), dir)
  store.saveSettings({ uiScale } as never)
  applyZoom()
  send({ type: 'settingsChanged' })
}

function createWindow(): void {
  const { frame } = themeOf(store.loadSettings().theme)
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    // a test run may keep its window off every screen (JOLTY_TEST_AT=x,y)
    ...(process.env.JOLTY_TEST && /^-?\d+,-?\d+$/.test(process.env.JOLTY_TEST_AT || '') ? { x: Number(process.env.JOLTY_TEST_AT!.split(',')[0]), y: Number(process.env.JOLTY_TEST_AT!.split(',')[1]) } : {}),
    minWidth: 960,
    minHeight: 600,
    title: 'Jolty',
    icon,
    backgroundColor: frame.page,
    // no menu bar at all (not one that Alt brings up): holding Alt in the message box is push-to-talk
    autoHideMenuBar: false,
    show: false,
    // our own dark title bar with the native Windows caption buttons on top of it
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: frame.bar, symbolColor: frame.ink, height: 35 },
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (process.platform === 'win32' && app.isPackaged) {
    win.setAppDetails({ appId: APP_ID, appIconPath: icon, relaunchCommand: process.execPath, relaunchDisplayName: 'Jolty' })
  }
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(({ url }) => {
    openWeb(url)
    return { action: 'deny' }
  })
  // the window only ever shows the app itself: anything else goes to the browser, never into this window
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win?.webContents.getURL()) return
    event.preventDefault()
    openWeb(url)
  })
  // shown once the first frame is painted: no white flash, no half-drawn layout
  // automated screenshot runs (JOLTY_TEST=1) open without taking focus from whatever the user is doing
  // started with Windows: it waits in the tray until opened
  void applyWindowGlass()
  // the user may switch Windows' transparency effects while Jolty runs
  win.on('focus', () => {
    // back at the PC: the list shows what finished, so the phones may tell about these chats again
    remote.push.cameBack()
    const s = store.loadSettings()
    if ((s.glassClear || 0) > 0 && themeOf(s.theme).kind === 'glass') void applyWindowGlass()
  })
  win.webContents.on('did-finish-load', applyZoom)
  // a window dragged to another screen takes that screen's size (auto only changes anything there)
  win.on('moved', applyZoom)
  win.webContents.on('zoom-changed', (_e, dir) => changeScale(dir === 'in' ? 1 : -1))
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown') lastKey = Date.now()
    if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return
    const dir = input.key === '=' || input.key === '+' ? 1 : input.key === '-' ? -1 : input.key === '0' ? 0 : undefined
    if (dir === undefined) return
    e.preventDefault()
    changeScale(dir)
  })
  if (process.platform === 'win32') closeEdgeNow = closeEdge(win, () => edgeColour)
  win.once('ready-to-show', () => (background.startHidden() ? undefined : process.env.JOLTY_TEST ? win?.showInactive() : win?.show()))
  // a dead or hung page stays a black window: bring it back, at most 3 times a minute so a real loop cannot spin
  let reloads: number[] = []
  const revive = (why: string): void => {
    const now = Date.now()
    reloads = reloads.filter((t) => now - t < 60_000)
    console.error(`[jolty] window page ${why}`)
    diag.log('window', `page ${why}`)
    if (reloads.length >= 3 || !win || win.isDestroyed()) return
    reloads.push(now)
    win.webContents.reload()
  }
  win.webContents.on('render-process-gone', (_e, d) => revive(`gone: ${d.reason}`))
  // errors the page itself reports (a part of the window that stopped, a failed call): the message only
  win.webContents.on('console-message', (e) => e.level === 'error' && diag.log('page', e.message))
  // a page that is only slow (a game or a build takes the processor) answers again by itself; reloading it threw away the click it was
  // about to handle and what was open. Only one that stays silent is brought back.
  let silent: NodeJS.Timeout | undefined
  const answers = (): void => {
    clearTimeout(silent)
    silent = undefined
  }
  win.webContents.on('unresponsive', () => {
    diag.log('window', 'page slow to answer')
    silent ??= setTimeout(() => (answers(), revive('unresponsive')), 20_000)
  })
  win.webContents.on('responsive', answers)
  win.webContents.on('render-process-gone', answers)
  win.on('closed', answers)
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMain) => isMain && code !== -3 && revive(`failed to load: ${desc}`))
  background.attach(win)
  // without the tray, closing the window is quitting: the same question comes while the window is still there
  win.on('close', (e) => !background.keepRunning() && askBeforeQuit() && e.preventDefault())
  win.on('session-end', () => {
    quitNow = true
    // Windows would end the installer halfway
    updater.notOnThisQuit()
  })
  // the hidden quick entry window would otherwise keep the app alive once the main window closed for good
  win.on('closed', () => process.platform !== 'darwin' && !background.keepRunning() && app.quit())
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

/** Saves preferences and puts them to work at once. The Settings page, a phone and a model (model-changes.ts) all come through here. */
async function applySettings(patch: unknown): Promise<AppSettings> {
  // a list of names only, whatever the window or the phone sends
  const lists = patch && typeof patch === 'object' ? (['mcpOffDefault', 'mcpAlwaysDefault'] as const).filter((k) => k in patch) : []
  // undefined stays undefined: the default again, not an empty list
  for (const k of lists) if ((patch as Record<string, unknown>)[k] !== undefined) (patch as Record<string, unknown>)[k] = cleanNames((patch as Record<string, unknown>)[k])
  if (patch && typeof patch === 'object' && 'globalInstructions' in patch) patch.globalInstructions = cleanInstructions(patch.globalInstructions)
  const compact = patch && typeof patch === 'object' ? (patch as Partial<AppSettings>) : {}
  if ('autoCompactWindow' in compact) compact.autoCompactWindow = cleanAutoCompactWindow(compact.autoCompactWindow)
  if ('childAutoCompactWindow' in compact) compact.childAutoCompactWindow = cleanOwnWindow(compact.childAutoCompactWindow)
  if ('autoCompact' in compact && typeof compact.autoCompact !== 'boolean') compact.autoCompact = undefined
  const saved = store.saveSettings(patch as never)
  if ('autoCompact' in compact || 'autoCompactWindow' in compact || 'childAutoCompactWindow' in compact) void jolty.autoCompactChanged()
  if (lists.length) void jolty.connectorDefaultsChanged()
  if (patch && typeof patch === 'object' && 'language' in patch) setLang(saved.language)
  if (patch && typeof patch === 'object' && 'remoteScreen' in patch && saved.remoteScreen !== true) remote.stopScreen()
  if (patch && typeof patch === 'object' && 'autoUpdate' in patch) updater.setAuto(saved.autoUpdate !== false)
  if (patch && typeof patch === 'object' && Object.keys(patch).some((k) => k.startsWith('browser'))) await jolty.reconnectBrowser()
  if (patch && typeof patch === 'object' && ('keepInBackground' in patch || 'startWithWindows' in patch)) background.apply(patch as never)
  if (patch && typeof patch === 'object' && ('theme' in patch || 'glassClear' in patch)) void applyWindowGlass()
  if (patch && typeof patch === 'object' && 'uiScale' in patch) applyZoom()
  if (patch && typeof patch === 'object' && 'computerHuman' in patch) quick.refreshSkydiveKey()
  send({ type: 'settingsChanged' })
  return saved
}

/** What the tools for the app itself need from it (model-tools.ts, model-changes.ts). */
function bindModelAccess(): void {
  const h: AppHost = {
    meta: (id) => jolty.chat(id),
    applySettings: async (patch) => {
      if ('quickKey' in patch) {
        // registered with Windows first: a combination another program holds is refused and the old one stays
        if (patch.quickKey === undefined) quick.setKey(DEFAULT_QUICK_KEY)
        else quick.setKey(patch.quickKey)
        send({ type: 'settingsChanged' })
        return store.loadSettings()
      }
      if ('skydiveKey' in patch) {
        // undefined goes back to "with the level": saved first, then registered like any change of the level
        if (patch.skydiveKey === undefined) {
          store.saveSettings({ skydiveKey: undefined })
          quick.refreshSkydiveKey()
        } else quick.setKey(patch.skydiveKey, 'skydive')
        send({ type: 'settingsChanged' })
        return store.loadSettings()
      }
      return applySettings(patch)
    },
    approve: (sid, ask) => jolty.approveChange(sid, ask),
    card: (sid, c, text) => jolty.changeCard(sid, c.id, text),
    changed: () => send({ type: 'modelChanges' }),
    rename: (id, title) => jolty.renameSession(id, title),
    flags: (id, flags) => {
      jolty.setFlags([id], flags)
      send({ type: 'sessionsChanged' })
    },
    restore: (id) => {
      jolty.restoreSession(id)
      send({ type: 'sessionsChanged' })
    },
    remove: async (id) => {
      await jolty.removeSession(id)
      send({ type: 'sessionsChanged' })
    },
    sessions: () => jolty.sessions(),
    busy: (id) => jolty.isBusy(id),
    tasks: () => jolty.scheduler.list(),
    updateTask: (id, patch) => jolty.scheduler.update(id, patch),
    runTask: (id) => jolty.scheduler.runNow(id),
    accounts: () => {
      const limits = store.loadLimits()
      return Promise.all(jolty.profiles().map(async (profile) => ({ profile, ...(await jolty.status(profile.id).then((s) => ({ loggedIn: s.loggedIn, checkedAt: s.checkedAt }), () => ({ loggedIn: false }))), limits: limits[profile.id] })))
    },
    open: (sessionId, page, tab, chat) => send({ type: 'show', sessionId, page, tab, chat }),
    disk: { report: () => care.report(), plan: () => care.plan(), clean: (paths) => care.clean(true, paths) },
    updates: { check: () => updater.check() }
  }
  bindChanges(h)
  bindModelTools(h)
}

/** Registers `channel` so the renderer gets the value, or the error message as a rejection. */
let agents: AgentsReader | undefined
function agentsReader(): AgentsReader {
  agents ??= new AgentsReader({
    locate: (id) => {
      const meta = jolty.sessions().find((s) => s.id === id)
      if (!meta || meta.engine !== 'claude' || !meta.engineSessionId) return undefined
      const profile = store.loadProfiles().find((p) => p.id === meta.profileId)
      if (!profile) return undefined
      return { configDir: store.profileDir(profile) ?? path.join(os.homedir(), '.claude'), engineSessionId: meta.engineSessionId, cwd: engineDir(meta) }
    },
    // the default Claude folder and the folders of Jolty's own profiles; nothing else on the disk
    roots: () => [path.join(os.homedir(), '.claude', 'projects'), ...store.loadProfiles().flatMap((p) => { const d = store.profileDir(p); return d ? [path.join(d, 'projects')] : [] })]
  })
  return agents
}

/** Only the known fields, with their types, from what the window sent. */
function agentViewRequest(raw: unknown): AgentViewRequest {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return { sessionId: String(o.sessionId ?? ''), runId: typeof o.runId === 'string' ? o.runId : undefined, agentId: String(o.agentId ?? ''), from: num(o.from), to: num(o.to), tail: num(o.tail), since: num(o.since), epoch: num(o.epoch) }
}

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  remote.register(channel, fn as (...a: unknown[]) => unknown)
  ipcMain.handle(channel, async (_e, ...args) => fn(...(args as A)))
}

function registerIpc(): void {
  // the phone link is managed at the PC only: these channels are not in the phone's allowed list (remote-policy.ts)
  handle('remote:status', () => remote.status())
  handle('remote:enable', (on: boolean) => remote.enable(on === true))
  handle('remote:repair', () => remote.repair())
  handle('remote:pair', () => remote.startPairing())
  handle('remote:revoke', async (id: string) => (remote.revoke(String(id)), remote.status()))
  handle('remote:rename', async (id: string, name: unknown) => (remote.rename(String(id), name), remote.status()))
  handle('remote:quiet', async (id: string) => (remote.quiet(String(id)), remote.status()))
  handle('remote:testLine', (id: string) => remote.testLine(String(id)))
  handle('remote:disconnect', () => remote.disconnectAll())
  handle('remote:stopScreen', () => remote.stopScreen())
  handle('remote:wakeStatus', () => remote.wakeStatus())
  handle('remote:wakeSet', (url: string) => remote.wakeSet(String(url)))
  handle('remote:wakeTest', () => remote.wakeTest())
  handle('remote:wakeConfig', () => remote.wakeConfig())
  handle('profiles:list', () => jolty.profiles())
  handle('profiles:create', (input) => jolty.createProfile(input as never))
  handle('profiles:update', (id: string, patch) => jolty.updateProfile(id, patch as never))
  handle('profiles:remove', (id: string) => jolty.removeProfile(id))
  handle('profiles:reorder', (ids: unknown) => void store.reorderProfiles(ids))
  handle('profiles:status', (id: string) => jolty.status(id))
  handle('profiles:check', (id: string) => jolty.checkAccount(id))
  handle('profiles:login', (id: string) => jolty.login(id))
  handle('profiles:logout', (id: string) => jolty.logout(id))
  handle('profiles:models', (id: string) => jolty.models(id))
  handle('profiles:privacy', (id: string) => jolty.privacy(id))

  handle('sessions:list', () => jolty.sessions())
  handle('sessions:external', (profileId: string, cwd?: string) => jolty.externalSessions(profileId, cwd))
  handle('sessions:start', (input) => jolty.startSession(input as never))
  handle('sessions:history', (id: string) => jolty.loadHistory(id))
  handle('sessions:item', (id: string, itemId: string) => jolty.history(String(id)).find((i) => i.id === String(itemId)) ?? null)
  // the agents a chat started (read-only, from Claude Code's own files; see main/agents.ts for the checks)
  handle('sessions:agents', (id: string) => agentsReader().list(String(id)))
  handle('sessions:agentView', (req) => agentsReader().view(agentViewRequest(req)))
  handle('sessions:agentItems', (id: string, key: string) => jolty.agentItems(String(id), String(key)))
  handle('sessions:replay', () => remote.replay())
  handle('sessions:importAll', () => jolty.importAll())
  handle('sessions:send', (id: string, text: string, attachments, parallel, itemId) => (userWrote(id), jolty.sendMessage(id, text, (attachments as never) || [], undefined, parallel === true, false, itemId)))
  handle('sessions:interrupt', (id: string, takeBack?: boolean) => jolty.interrupt(id, takeBack === true))
  handle('sessions:setModel', (id: string, model: string) => jolty.setModel(id, model))
  handle('sessions:setEffort', (id: string, effort: string) => jolty.setEffort(id, effort))
  handle('sessions:setPermissionMode', (id: string, mode) => jolty.setPermissionMode(id, mode as never))
  handle('sessions:compact', (id: string) => jolty.compact(id))
  handle('sessions:compactAhead', (id: string) => jolty.compactAhead(String(id)))
  handle('sessions:autoCompact', (id: string) => jolty.autoCompact(String(id)))
  handle('sessions:setAutoCompactWindow', (id: string, window: unknown) => jolty.setAutoCompactWindow(String(id), window))
  handle('sessions:prepare', (id: string) => jolty.prepare(String(id)))
  handle('sessions:compactAndWait', (id: string) => jolty.compactAndWait(String(id)))
  handle('sessions:rewind', (id: string, itemId: string, dryRun?: boolean) => jolty.rewind(id, String(itemId), dryRun === true))
  handle('sessions:branchPreview', (id: string, itemId: string) => jolty.branchPreview(String(id), String(itemId)))
  handle('sessions:undoTo', (id: string, itemId: string, files?: boolean) => jolty.undoTo(String(id), String(itemId), files === true))
  handle('sessions:forkAt', (id: string, itemId: string) => jolty.forkAt(String(id), String(itemId)))
  handle('sessions:setBrowser', (id: string, on: boolean) => jolty.setBrowser(id, on === true))
  handle('sessions:setComputer', (id: string, on: boolean) => jolty.setComputer(id, on === true))
  handle('sessions:setMcpOff', (id: string, names: unknown, enable?: unknown) => jolty.setMcpOff(String(id), names === null ? null : cleanNames(names), cleanNames([enable])[0]))
  handle('sessions:setMcpAlways', (id: string, names: unknown) => jolty.setMcpAlways(String(id), cleanNames(names)))
  handle('sessions:connectors', (id: string) => jolty.connectors(String(id)))
  handle('sessions:knownConnectors', () => jolty.knownConnectors())
  // the folder comes from the chat, never from the window
  const cwdOf = (id: string): string => {
    const cwd = jolty.sessions().find((s) => s.id === id)?.cwd
    if (!cwd) throw new Error(tr("Conversația nu există."))
    return cwd
  }
  handle('sessions:githubOverview', (id: string, force?: boolean) => github.overview(cwdOf(id), force === true))
  handle('sessions:githubIssue', (id: string, n: number) => github.issue(cwdOf(id), n))
  handle('sessions:githubAutoMerge', (id: string, on: boolean) => github.autoMerge(cwdOf(id), on === true))
  handle('schedules:list', () => jolty.scheduler.list())
  handle('schedules:add', (input) => jolty.scheduler.add(input as never))
  handle('schedules:update', (id: string, patch) => jolty.scheduler.update(String(id), (patch || {}) as never))
  handle('schedules:remove', (id: string) => jolty.scheduler.remove(String(id)))
  handle('schedules:run', (id: string) => jolty.scheduler.runNow(String(id)))
  handle('power:arm', (on: boolean, plan?: unknown) => jolty.power.arm(on === true, plan))
  handle('power:cancel', () => jolty.power.cancel())
  handle('power:state', () => jolty.power.state())
  handle('browser:hasToken', () => Boolean(store.getSecret(BROWSER_TOKEN_KEY)))
  handle('browser:info', () => browsers())
  handle('updates:status', () => updateStatus())
  handle('updates:check', () => updater.check())
  // what a restart would cut right now: the page asks with this list in front of the user (components/UpdateDialog.tsx)
  handle('updates:holds', () => updateHolds())
  handle('updates:wait', async () => {
    const s = updater.current().state
    if (s !== 'ready' && s !== 'available' && s !== 'downloading') throw new Error(tr("Nu e nicio actualizare de instalat."))
    waiter.start('restart')
    await updater.waitFor(true)
  })
  handle('updates:cancelWait', () => cancelWait())
  // the user said "now" in the page, which showed what stops
  const installNow = async (): Promise<void> => {
    const s = updater.current().state
    if (s !== 'ready' && s !== 'available') throw new Error(tr("Nu e nicio actualizare de instalat."))
    waiter.cancel()
    await updater.install()
  }
  handle('updates:install', installNow)
  // from a paired phone: the phone asked its user
  handle('updates:installFromPhone', installNow)
  // the answers to "you are closing Jolty while an update waits": at the PC only
  handle('updates:quit', (when: unknown) => {
    if (when === 'done') {
      waiter.start('quit')
      void updater.waitFor(true)
      win?.minimize()
      return
    }
    quitNow = true
    app.quit()
  })
  // true once, for the window of a Jolty that opened itself again after an update: it shows the chat that was open
  handle('updates:resumed', () => {
    const was = jolty.resumed
    jolty.resumed = false
    return was
  })
  handle('composer:slash', (cwd?: string) => slashItems(typeof cwd === 'string' ? cwd : undefined))
  handle('composer:files', (cwd: string) => (typeof cwd === 'string' && fs.existsSync(cwd) ? projectFiles(cwd) : []))
  handle('browser:setToken', async (token: string) => {
    store.setSecret(BROWSER_TOKEN_KEY, (typeof token === 'string' && cleanToken(token)) || undefined)
    await jolty.reconnectBrowser()
  })
  handle('browser:openExtensionPage', () => openWeb(BROWSER_EXTENSION_URL))
  handle('browser:native', async () => {
    await nativeBrowser.start()
    return nativeBrowser.status()
  })
  handle('browser:installNative', () => nativeBrowser.installAndOpen())
  handle('browser:live', (on: boolean) => (on === true ? browserLive.start() : browserLive.stop()))
  handle('preview:open', (cwd: string) => (typeof cwd === 'string' ? preview.open(cwd) : ''))
  handle('preview:probe', (ports: unknown) => listening(Array.isArray(ports) ? ports.filter((p): p is number => Number.isInteger(p) && p > 0 && p < 65536) : []))
  // voice input: the model is fetched once on request, recordings are checked before whisper sees them
  handle('voice:status', () => voice.status())
  handle('voice:download', () =>
    voice.download((completed, total) => send({ type: 'pull', tag: 'whisper', status: 'download', completed, total })).then(
      () => send({ type: 'pull', tag: 'whisper', status: 'gata', done: true }),
      (err) => {
        send({ type: 'pull', tag: 'whisper', status: 'eroare', error: String(err), done: true })
        throw err
      }
    )
  )
  handle('voice:warm', () => voice.warm())
  handle('voice:live', (pcm: unknown, lang: unknown, prompt: unknown) => {
    // one stretch of speech: 30 seconds at most, longer ones do not fit one pass of Whisper
    if (!(pcm instanceof Uint8Array) || pcm.length < 3200 || pcm.length > 960_000) return undefined
    return voice.live(pcm, typeof lang === 'string' && /^(auto|[a-z]{2,3})$/.test(lang) ? lang : 'auto', typeof prompt === 'string' ? prompt.slice(-800) : '')
  })
  handle('voice:transcribe', (wav: unknown, lang: unknown) => {
    // a 16 kHz mono 16-bit WAV: 50 MB is about 26 minutes
    if (!(wav instanceof Uint8Array)) throw new Error('The recording did not arrive whole')
    if (wav.length < 44 || wav.length > 50e6) return ''
    return voice.transcribe(wav, typeof lang === 'string' && /^(auto|[a-z]{2,3})$/.test(lang) ? lang : 'auto')
  })
  handle('preview:draft', (rel: string, html: string | null) => {
    if (typeof rel === 'string' && (typeof html === 'string' || html === null)) preview.draft(rel, html)
  })
  handle('sessions:respond', (id: string, requestId: string, decision, answers, fromPhone) =>
    jolty.respond(id, requestId, decision as never, answers && typeof answers === 'object' ? (answers as Record<string, string>) : undefined, fromPhone === true)
  )
  handle('sessions:limitTargets', (id: string) => jolty.offerTargets(String(id)))
  handle('sessions:limitContinue', (id: string, target) => jolty.limitContinue(String(id), target && typeof target === 'object' ? target : undefined))
  handle('sessions:limitResume', (id: string, on: unknown) => jolty.limits.resumeAtReset(String(id), on === true))
  handle('sessions:limitDismiss', (id: string) => jolty.limits.leave(String(id)))
  handle('sessions:handoff', (id: string, target: string, model?: string, effort?: string, fresh?: boolean) =>
    jolty.handoff(id, target, typeof model === 'string' ? model : undefined, typeof effort === 'string' ? effort : undefined, fresh === true)
  )
  handle('sessions:continueFresh', (id: string) => jolty.continueFresh(String(id)))
  handle('sessions:resumeChoice', (id: string, choice: unknown) => {
    if (choice === 'continue' || choice === 'mute') jolty.resumeChoice(String(id), choice)
  })
  // a conversation removed, archived, pinned or brought back on the PC or on a phone: every window and phone reads the list again
  const listChanged = <T>(v: T): T => (send({ type: 'sessionsChanged' }), v)
  handle('sessions:remove', async (id: string) => listChanged(await jolty.removeSession(id)))
  handle('sessions:referenceFile', (id: string) => jolty.referenceFile(String(id)))
  // the Library page: what was attached or linked, and the pictures one by one (small ones for the grid)
  const thumbs = new Map<string, string>()
  // in pieces: the page asks again while older conversations are still being read
  handle('library:list', () => listLibrary(jolty.sessions(), 400))
  handle('library:image', async (sessionId: unknown, itemId: unknown, index: unknown, small: unknown) => {
    if (typeof sessionId !== 'string' || typeof itemId !== 'string' || typeof index !== 'number') return null
    const key = `${sessionId}:${itemId}:${index}:${small === true}`
    const hit = thumbs.get(key)
    if (hit) return hit
    const url = await libraryImage(sessionId, itemId, index)
    if (!url) return null
    let out = url
    if (small === true) {
      const img = nativeImage.createFromDataURL(url)
      if (!img.isEmpty() && img.getSize().width > 280) out = `data:image/jpeg;base64,${img.resize({ width: 280, quality: 'good' }).toJPEG(72).toString('base64')}`
      if (thumbs.size > 400) thumbs.clear()
      thumbs.set(key, out)
    }
    return out
  })
  handle('sessions:rename', (id: string, title: string) => jolty.renameSession(String(id), String(title)))
  handle('sessions:setFlags', async (ids: unknown, flags: { pinned?: boolean; archived?: boolean }) => listChanged(await jolty.setFlags(Array.isArray(ids) ? ids.map(String) : [], flags ?? {})))
  handle('sessions:closed', () => jolty.closedSessions())
  // a device looked at a finished conversation: every other device drops it from Live
  handle('sessions:seen', (id: unknown, onScreen?: unknown) => {
    const ids = (Array.isArray(id) ? id : [id]).map(String)
    // it ended in a window left open with nobody at the PC (a night of work): that is not "looked at"
    if (onScreen !== true || !away()) jolty.outcomes.seen(ids)
    for (const sessionId of ids) send({ type: 'seen', sessionId })
  })
  handle('sessions:outcomes', () => jolty.outcomes.list())
  handle('sessions:restore', async (id?: string) => listChanged(await jolty.restoreSession(id === undefined ? undefined : String(id))))
  handle('sessions:review', (id: string) => jolty.review(String(id)))
  // the worktree comes from the session's own record, never from a path the renderer sends
  const tree = (id: unknown) => {
    const w = jolty.sessions().find((s) => s.id === id)?.worktree
    if (!w) throw new Error(tr("Conversația nu are un worktree."))
    return w
  }
  const seen = (v: unknown) => ({ tip: String((v as { tip?: unknown })?.tip ?? ''), baseTip: String((v as { baseTip?: unknown })?.baseTip ?? '') })
  handle('merge:status', (id: string) => gitMerge.mergeStatus(tree(id)))
  handle('merge:check', (id: string, action) => gitMerge.mergeCheck(tree(id), action === 'rebase' ? 'rebase' : 'merge'))
  handle('merge:run', (id: string, action, s) => (action === 'rebase' ? gitMerge.rebaseBranch(tree(id), seen(s)) : gitMerge.mergeBranch(tree(id), seen(s))))
  handle('merge:pr', (id: string, title, body) => gitMerge.createPr(tree(id), String(title ?? ''), String(body ?? '')))
  handle('merge:remove', async (id: string, tip, lose) => {
    await gitMerge.removeBranch(tree(id), String(tip ?? ''), lose === true)
    jolty.forgetWorktree(String(id))
  })
  handle('sessions:side', (id: string, profileId?: string, model?: string, effort?: string) =>
    jolty.sideChat(String(id), { profileId: typeof profileId === 'string' ? profileId : undefined, model: typeof model === 'string' ? model : undefined, effort: typeof effort === 'string' ? effort : undefined })
  )
  handle('sessions:councilDraft', (id: string, itemId: string) => jolty.council.draft(String(id), String(itemId)))
  handle('sessions:councilAsk', (id: string, itemId: string, input: unknown) => jolty.council.ask(String(id), String(itemId), input))
  handle('sessions:councilStop', (id: string, itemId: string, answerId?: string) => jolty.council.stop(String(id), String(itemId), typeof answerId === 'string' ? answerId : undefined))
  handle('sessions:councilCompare', (id: string, itemId: string) => jolty.council.compareAgain(String(id), String(itemId)))
  handle('sessions:councilPick', (id: string, itemId: string, answerId?: string) => jolty.council.pick(String(id), String(itemId), typeof answerId === 'string' ? answerId : undefined))
  handle('sessions:promoteSide', (id: string) => jolty.promoteSide(String(id)))
  handle('skills:list', () => skills.list())
  handle('skills:check', (ids?: string[]) => skills.check(ids))
  handle('skills:update', (id: string) => skills.update(String(id)))
  handle('skills:setSource', (id: string, source) => skills.setSource(String(id), source as never))
  handle('skills:reveal', (id: string) => skills.reveal(String(id)))
  handle('pack:items', () => pack.items())
  handle('pack:export', (req) => pack.exportPack(req as never))
  handle('pack:open', (file?: string) => pack.openPack(file))
  handle('pack:apply', (previewId: string, decisions) => pack.apply(String(previewId), decisions as never))
  handle('pack:discard', (previewId: string) => pack.discard(String(previewId)))
  handle('pack:undo', (importId: string) => pack.undo(String(importId)))
  handle('backup:list', () => backup.list())
  handle('backup:pictures', () => backup.fillPictures())
  handle('backup:setConfig', (id: string, values) => backup.setConfig(id, values as never))
  handle('backup:connect', (id: string) => backup.connect(id))
  handle('backup:disconnect', (id: string) => backup.disconnect(id))
  handle('backup:setPassword', (id: string, password: string) => backup.setPassword(id, password))
  handle('backup:run', (id: string) => backup.run(id))
  handle('backup:remote', (id: string) => backup.remote(id))
  handle('backup:restore', (id: string, password?: string) => backup.restore(id, typeof password === 'string' ? password : undefined))
  const optPass = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
  handle('backup:setAuto', (id: string, on: boolean) => backup.setAuto(id, on === true))
  handle('backup:inspect', (id: string, password?: string) => backup.inspect(id, optPass(password)))
  handle('backup:restoreAll', (id: string, version?: string, password?: string) => backup.restoreAll(id, optPass(version), optPass(password)))
  handle('backup:progress', () => backup.progress())
  handle('backup:compact', (id: string) => backup.compact(id))
  handle('backup:report', () => backup.report())
  handle('backup:dismissReport', () => backup.dismissReport())
  // after a restore was downloaded: the next start applies it
  handle('backup:relaunch', () => {
    if (backup.progress()?.phase !== 'ready') return
    // automated runs start the app again themselves (a relaunched process would escape the test)
    if (!process.env.JOLTY_TEST) app.relaunch()
    // the installer would end the Jolty that opens again, and not open it a second time
    updater.notOnThisQuit()
    quitNow = true
    app.quit()
  })
  handle('usage:time', () => useTime.stats())
  handle('sessions:improvePrompt', (text: string, profileId?: string, model?: string, cwd?: string, sessionId?: string) =>
    jolty.improvePrompt(String(text), typeof profileId === 'string' ? profileId : undefined, typeof model === 'string' ? model : undefined, typeof cwd === 'string' ? cwd : undefined, typeof sessionId === 'string' ? sessionId : undefined)
  )

  handle('usage:summary', () => jolty.usageSummary())
  handle('usage:work', (range: unknown, outside: unknown) => workStats.stats(range, outside))
  handle('usage:balance', (id: string) => jolty.balance(id))
  handle('usage:refreshLimits', (id: string) => jolty.refreshLimits(id))

  handle('local:hardware', () => local.hardware())
  handle('local:status', () => local.status())
  handle('local:catalog', () => local.catalog())
  handle('local:pull', (tag: string) => jolty.pullLocal(tag))
  handle('local:remove', (tag: string) => local.remove(tag))
  handle('local:createProfile', (tag: string) => jolty.createLocalProfile(tag))
  handle('local:installOllama', () => system.fix('ollama', (p) => shell.openPath(p)))

  handle('claudeWeb:list', () => jolty.claudeWebList())
  handle('claudeWeb:connect', (id: string) => jolty.claudeWeb.connect(jolty.profile(id)))
  handle('claudeWeb:disconnect', (id: string) => jolty.claudeWeb.disconnect(id))
  handle('claudeWeb:refresh', (id: string) => jolty.claudeWeb.refresh(jolty.profile(id)))
  handle('setup:testKey', (baseUrl: unknown, model: unknown, key: unknown) => connect.testKey(baseUrl, model, key))
  handle('setup:providerModels', (baseUrl: unknown, key: unknown, profileId: unknown) => connect.providerModels(baseUrl, key, profileId))
  handle('setup:testFree', (model: unknown) => connect.testFree(model))
  handle('setup:account', (engine: unknown) => jolty.connectAccount(engine))
  handle('setup:presets', () => jolty.setupPresets())
  handle('setup:helper', (profileId: unknown, model: unknown) => jolty.startSetupHelper(profileId, model))

  handle('system:check', () => system.check())
  handle('system:fix', async (id: string) => {
    await system.fix(id, (p) => shell.openPath(p))
    if (id === 'opencode') jolty.addDetectedAgents()
  })

  handle('codexImport:detect', (id: string, cwd?: string) => jolty.codex.importDetect(jolty.profile(id), cwd))
  handle('codexImport:run', (id: string, cwd?: string, types?: string[]) => jolty.codex.importRun(jolty.profile(id), cwd, types))

  handle('app:settings', () => store.loadSettings())
  // read synchronously by the preload, before the interface builds any text
  ipcMain.on('app:lang', (e) => (e.returnValue = getLang()))
  handle('app:saveSettings', (patch) => {
    // the folders images may be read from change only through the PC's folder dialog (app:addImageFolder)
    if (patch && typeof patch === 'object') delete (patch as { imageFolders?: unknown }).imageFolders
    // the same for the general Jolty folder (app:setProjectsFolder)
    if (patch && typeof patch === 'object') delete (patch as { projectsDir?: unknown }).projectsDir
    // and for the folders models may save files in (app:addSaveFolder)
    if (patch && typeof patch === 'object') delete (patch as { saveFolders?: unknown }).saveFolders
    return applySettings(patch)
  })
  // what models changed in Jolty and in the engines' files (model-changes.ts)
  handle('access:changes', () => loadChanges())
  handle('access:undo', (id: unknown, fromPhone: unknown) => undoByUser(id, fromPhone === true))
  handle('app:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    return r.canceled ? undefined : r.filePaths[0]
  })
  handle('app:projectsFolder', () => projectsRoot())
  handle('app:setProjectsFolder', async (how: unknown) => {
    if (how === 'default') store.saveSettings({ projectsDir: undefined })
    else {
      const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: projectsRoot() })
      if (r.canceled || !r.filePaths[0]) return projectsRoot()
      const no = refuseRoot(r.filePaths[0])
      if (no) throw new Error(no)
      store.saveSettings({ projectsDir: r.filePaths[0] })
    }
    send({ type: 'settingsChanged' })
    return projectsRoot()
  })
  handle('app:openExternal', (url: string) => openWeb(url))
  // files found damaged at start: the window says so once (store.ts moved them aside, restored the last good copy when it had one)
  handle('app:damagedFiles', () => store.damagedFiles())
  // a disk that was already full when the window opened (disk.ts); later on the window gets the `diskProblem` event
  handle('app:diskProblem', () => diskProblem())
  // diagnostics for a bug report (diag.ts) and "Delete all Jolty data", asked at the PC only (wipe.ts, not in remote-policy.ts)
  handle('app:diagnostics', (extra: unknown) => diag.reportFor(extra))
  handle('app:openLogs', async () => {
    diag.flushNow()
    fs.mkdirSync(diag.logDir(), { recursive: true })
    await shell.openPath(diag.logDir())
  })
  // the disk space card in Settings: at the PC only, like the two above
  handle('disk:report', () => care.report())
  handle('disk:plan', () => care.plan())
  handle('disk:log', () => care.log())
  handle('disk:clean', (paths: unknown) => care.clean(true, Array.isArray(paths) ? paths.map(String) : []))
  handle('app:wipeData', () =>
    confirmWipe(win, async () => {
      background.apply({ startWithWindows: false })
      await remote.enable(false).catch(() => undefined)
      await Promise.all([jolty.shutdown(), nativeComputer.stop(), nativeBrowser.stop()])
    })
  )
  handle('app:sendBugReport', (message: unknown, facts: unknown) => sendBugReport(message, facts))
  // Windows keeps its toast switches in the registry: one for every app, one per app id. Off in either, and nothing shows outside the window.
  handle('app:notificationsBlocked', async () => {
    if (process.platform !== 'win32') return false
    const off = (key: string, value: string): Promise<boolean> =>
      new Promise((resolve) => execFile('reg', ['query', key, '/v', value], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(!err && new RegExp(`${value}\\s+REG_DWORD\\s+0x0\\b`).test(out))))
    const base = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\'
    const [all, mine] = await Promise.all([off(base + 'PushNotifications', 'ToastEnabled'), off(base + 'Notifications\\Settings\\' + APP_ID, 'Enabled')])
    return all || mine
  })
  handle('app:openNotificationSettings', () => shell.openExternal('ms-settings:notifications'))
  handle('app:glassSupport', () => glassSupport())
  handle('app:openColorSettings', () => shell.openExternal('ms-settings:colors'))
  // the renderer only ever opens Jolty's own data folder; any other path would let a compromised page launch files
  handle('app:openPath', async (p: string) => {
    if (typeof p === 'string' && path.resolve(p) === path.resolve(store.dataDir())) await shell.openPath(p)
  })
  handle('app:revealPath', (p: string) => shell.showItemInFolder(localPath(p)))
  // right-click menu actions: the menu is drawn by the renderer in Jolty's theme, these only do what a page cannot
  const EDITS = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'] as const
  handle('app:edit', (action: string) => {
    if (win && !win.isDestroyed() && (EDITS as readonly string[]).includes(action)) win.webContents[action as (typeof EDITS)[number]]()
  })
  handle('app:copyText', (text: string) => {
    if (typeof text === 'string') clipboard.writeText(text)
  })
  handle('app:openLocal', (p: string) => {
    if (typeof p === 'string') return openLocal(localPath(p))
  })
  handle('app:openLink', (url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
    const b = activeBrowser()
    if (b) b.open(url)
    else openWeb(url)
  })
  handle('app:image', (kind: string, image: string, name: string) => {
    const img = typeof image === 'string' ? /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image) : null
    if (!img) return
    const ext = img[1] === 'jpeg' ? 'jpg' : img[1]
    const bytes = Buffer.from(img[2], 'base64')
    const base = (path.parse(String(name || 'imagine')).name || 'imagine').replace(/[<>:"/\|?*]/g, '_')
    if (kind === 'copy') {
      clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(nativeImage.createFromBuffer(bytes).toPNG())], { type: 'image/png' }) })])
    } else if (kind === 'save' && win) {
      void dialog.showSaveDialog(win, { defaultPath: `${base}.${ext}`, filters: [{ name: tr("Imagine"), extensions: [ext] }] }).then((r) => {
        if (!r.canceled && r.filePath) fs.writeFileSync(r.filePath, bytes)
      })
    } else if (kind === 'open') {
      const dir = path.join(os.tmpdir(), 'jolty-images')
      fs.mkdirSync(dir, { recursive: true })
      const file = path.join(dir, `${base}-${Date.now()}.${ext}`)
      fs.writeFileSync(file, bytes)
      void shell.openPath(file)
    }
  })
  // an image an answer embeds with Markdown: fetched or read here, handed back as data: (the page's CSP allows only that)
  handle('app:chatImage', (src: string) => chatImage(src))
  // image files a conversation only mentions by path: the folders come from what the main process knows, never from the page
  const imagePlaces = (sessionId: unknown): { cwd?: string; roots: Root[] } => {
    const s = jolty.sessions().find((x) => x.id === sessionId)
    const dirs = [s?.cwd, s?.worktree?.path, sharedMemoryDir(), ...(store.loadSettings().imageFolders ?? [])]
    return { cwd: s?.cwd, roots: [...dirs.filter((d): d is string => typeof d === 'string' && d !== '').map((dir) => ({ dir })), tempRoot()] }
  }
  handle('app:pathImages', (id: unknown, paths: unknown) => {
    const { cwd, roots } = imagePlaces(id)
    return askImages(paths, cwd, roots)
  })
  handle('app:pathImage', (id: unknown, p: unknown) => {
    const { cwd, roots } = imagePlaces(id)
    return readImage(p, cwd, roots)
  })
  handle('app:addImageFolder', async (start: unknown) => {
    const had = store.loadSettings().imageFolders ?? []
    const r = win && (await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: typeof start === 'string' && /^[a-z]:[\\/]/i.test(start) ? path.normalize(start) : undefined }))
    const dir = r && !r.canceled ? r.filePaths[0] : undefined
    // a server folder is never read, so approving one would do nothing
    if (dir && /^[\\/]{2}/.test(dir)) throw new Error(tr("Folderele de pe rețea nu pot fi folosite pentru previzualizări."))
    const saved = store.saveSettings(dir && !had.some((d) => d.toLowerCase() === dir.toLowerCase()) ? { imageFolders: [...had, dir] } : {})
    send({ type: 'settingsChanged' })
    return saved
  })
  handle('app:removeImageFolder', (dir: unknown) => {
    const saved = store.saveSettings({ imageFolders: (store.loadSettings().imageFolders ?? []).filter((d) => d !== dir) })
    send({ type: 'settingsChanged' })
    return saved
  })
  handle('app:addSaveFolder', async () => {
    const had = store.loadSettings().saveFolders ?? []
    const r = win && (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }))
    const dir = r && !r.canceled ? r.filePaths[0] : undefined
    if (dir && /^[\\/]{2}/.test(dir)) throw new Error(tr("Un folder de pe rețea nu poate fi folosit aici."))
    if (dir && refuseRoot(dir)) throw new Error(tr("Alege un folder mai mic: nu un disc întreg și nici folderul tău de utilizator."))
    const saved = store.saveSettings(dir && !had.some((d) => d.toLowerCase() === dir.toLowerCase()) ? { saveFolders: [...had, dir] } : {})
    send({ type: 'settingsChanged' })
    return saved
  })
  handle('app:removeSaveFolder', (dir: unknown) => {
    const saved = store.saveSettings({ saveFolders: (store.loadSettings().saveFolders ?? []).filter((d) => d !== dir) })
    send({ type: 'settingsChanged' })
    return saved
  })
  handle('app:version', () => __JOLTY_VERSION__)
  handle('app:devBuild', () => devInfo.devBuild())
  handle('app:machineName', () => devInfo.machineName())
  handle('app:fileInfo', (paths: string[]) => devInfo.fileInfo(paths))
}

// One Jolty at a time: two instances would write the same profile and conversation files
if (!app.requestSingleInstanceLock()) {
  app.exit(0)
} else {
  app.setAppUserModelId(APP_ID)
  // "Delete all Jolty data" restarts with WIPE_ARG: the files go before anything reads them
  const wiped = wipeIfRequested()
  diag.watch(absorbDiskFull)
  onDiskProblem((p) => send({ type: 'diskProblem', full: p.full }))
  if (wiped.wiped) diag.log('data', wiped.left.length ? `all data deleted, could not remove: ${wiped.left.join(', ')}` : 'all data deleted')
  // a window behind other windows (or without focus) keeps painting: the Live panel's browser picture and the
  // preview must follow the model while the user works in another app, not only when Jolty is on top
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  // the CI runner has no GPU: software WebGL lets the 3D mascot start there (tests only, users keep their own GPU path)
  if (process.env.JOLTY_TEST) app.commandLine.appendSwitch('enable-unsafe-swiftshader')
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  // a second launch brings the running Jolty back, also from the tray
  app.on('second-instance', () => background.reveal())
  app.whenReady().then(() => {
    // Chromium holds its own folders while it starts, so the wipe could not remove them: its sessions are emptied instead
    // (the main window's storage and every saved sign-in partition, such as a profile's claude.ai login)
    if (wiped.wiped) void clearBrowserData(app.getPath('userData')).then((n) => diag.log('data', `browser storage cleared in ${n} sessions`))
    // before anything writes to the data folder: that is how a new install is told apart
    seedFreshSettings()
    jolty = new Jolty(send)
    jolty.phone = () => remote.status()
    bindModelAccess()
    // tests stream fake engine events through the real path (transcript, desktop window, phones); never in a normal run
    if (process.env.JOLTY_TEST) (globalThis as { joltyTestEvent?: (e: ChatEvent) => void }).joltyTestEvent = (e) => (jolty as unknown as { onEngineEvent(e: ChatEvent): void }).onEngineEvent(e)
    void nativeBrowser.start()
    jolty.scheduler.start()
    registerIpc()
    void remote.init()
    allowFraming(session.defaultSession)
    createWindow()
    // Windows scaling or resolution changed while Jolty runs
    screen.on('display-metrics-changed', applyZoom)
    updater.init(
      (status) => {
        // the version did not come down: there is nothing to wait for any more, and the card says why
        if (status.state === 'error' && waiter.state()?.mode === 'restart') cancelWait()
        sendUpdate()
      },
      background.reveal,
      store.loadSettings().autoUpdate !== false
    )
    updater.onLeave(() => leave(true))
    care.start(__JOLTY_VERSION__, () => ['downloading', 'ready'].includes(updater.current().state), app.isPackaged && !process.env.JOLTY_TEST)
    background.init({ window: () => win, focus: (sessionId) => send({ type: 'focus', open: sessionId }), quickEntry: () => quick.open(), quickKeyBusy: quick.keyBusy, skydiveKeyBusy: quick.skydiveKeyBusy }, icon)
    quick.init({
      skydive: {
        prepare: () => nativeComputer.prepareSkydive(),
        on: () => nativeComputer.skydiveOn,
        stop: () => nativeComputer.stopSkydive(),
        started: (id) => nativeComputer.skydiveStarted(id)
      },
      start: async ({ profileId, cwd, text, skydive }) => {
        const st = store.loadSettings()
        const last = st.lastModels?.[profileId]
        const engine = store.loadProfiles().find((p) => p.id === profileId)?.engine
        // nobody is asked here: the level chosen for this model, else the last one used
        const effort = (engine && last?.model ? st.modelEfforts?.[effortKey(engine, last.model)] : undefined) ?? last?.effort
        // the new chat's defaults (renderer ModelPicker DEFAULT_MODE), on the model this profile used last
        const meta = await jolty.startSession({ profileId, cwd, autoProject: !cwd, model: last?.model, effort: effort || undefined, permissionMode: 'autoEdit', skydive })
        // no folder chosen for this one chat does not forget the last one chosen, unless new chats open on that
        store.saveSettings({ lastProfileId: profileId, ...(cwd || !opensAuto(st) ? { lastCwd: cwd } : {}) })
        send({ type: 'meta', sessionId: meta.id, meta })
        void jolty.sendMessage(meta.id, text).catch((err) => send({ type: 'status', sessionId: meta.id, status: 'error', error: err instanceof Error ? err.message : String(err) }))
        return meta
      },
      reveal: background.reveal,
      focus: (sessionId) => send({ type: 'focus', open: sessionId }),
      isMain: (e) => Boolean(win && !win.isDestroyed() && e.sender === win.webContents),
      state: background.state
    })
    // the phone's Settings shows the same card (remote-policy.ts allows it); quick.ts answers only the PC's own windows over IPC
    remote.register('background:state', () => background.state())
    // model lists and the scores table refreshed in the background, so a newly released model is announced without opening the picker
    modelWatch.start({
      scan: !process.env.JOLTY_TEST,
      profiles: () => jolty.profiles(),
      loggedIn: (id) => jolty.status(id).then((s) => s.loggedIn),
      models: (id) => jolty.models(id),
      limits: (id) => jolty.refreshLimits(id)
    })
    // a Claude account whose sign-in the server ended is announced, so it is found before a chat fails
    signinWatch.start({ profiles: () => jolty.profiles(), open: () => { background.reveal(); send({ type: 'openPage', page: 'accounts' }) } })
    void jolty.sweepTemps().catch(() => undefined)
    const vault = store.loadSettings().obsidianVault
    if (vault && !process.env.JOLTY_TEST) {
      void obsidian.start()
      globalShortcut.register(obsidian.SHORTCUT, () => void obsidian.toggle())
      void obsidian.backup(vault, store.loadSettings().obsidianBackupDir || obsidian.defaultBackupDir())
    }
    jolty.sweepTrash()
    // a restore applied at this start: the skills and the rest outside the data folder go back too
    void backup
      .finishRestore()
      .catch(() => undefined)
      .then(() => {
        // once, right after the restart that applied it
        const rep = backup.report()
        if (rep && Date.now() - rep.at < 120_000 && Notification.isSupported()) new Notification({ title: tr("Jolty a fost restaurat din backup"), body: tr("Vezi în Setări, la Cont, ce s-a restaurat și ce lipsește pe acest PC.") }).show()
      })
    if (!process.env.JOLTY_TEST || process.env.JOLTY_BACKUP_AUTO) backup.startAuto(() => undefined)
    if (!process.env.JOLTY_TEST) workStats.start()
    if (!process.env.JOLTY_TEST) useTime.startUseTime(() => jolty.anyBusy(), () => BrowserWindow.getAllWindows().some((w) => w.isFocused()))
    // automated runs start with What's new already seen, unless the run sets an older seenVersion itself
    if (process.env.JOLTY_TEST && !store.loadSettings().seenVersion) store.saveSettings({ seenVersion: __JOLTY_VERSION__ })
    if (!process.env.JOLTY_TEST) {
      setTimeout(() => void store.shrinkTranscripts(isFat), 10000)
      setTimeout(() => void sweepCheckpoints(store.dataDir()), 20000)
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

/** the last key pressed in the window: nobody is interrupted in the middle of a sentence */
let lastKey = 0
const TYPING_MS = 30_000

/** Everything a restart would cut or disturb right now. */
function updateHolds(): UpdateHold[] {
  const out = jolty.holds()
  if (Date.now() - lastKey < TYPING_MS) out.push({ kind: 'typing', title: '' })
  if (updater.current().state === 'downloading') out.push({ kind: 'download', title: '' })
  return out
}

const updateStatus = (): UpdateStatus => ({ ...updater.current(), waiting: waiter.state() })
const sendUpdate = (): void => send({ type: 'update', status: updateStatus() })

const waiter = new UpdateWaiter({
  holds: updateHolds,
  changed: sendUpdate,
  go: (mode) => {
    if (mode === 'restart') return void updater.install()
    quitNow = true
    app.quit()
  }
})

function cancelWait(): void {
  waiter.cancel()
  void updater.waitFor(false)
  quitAsked = 0
}

/** the user (or Windows logging off, or a restore) already said that it closes now */
let quitNow = false
let quitAsked = 0

/**
 * Closing Jolty with an update downloaded installs it, and the installer ends whatever still runs: the page asks first when
 * something works. True when it asked, so the caller stays open. Quitting again a few seconds later always closes, also when
 * the page does not answer.
 */
function askBeforeQuit(): boolean {
  if (quitNow || left || !jolty || !win || win.isDestroyed() || (process.env.JOLTY_TEST && !process.env.JOLTY_TEST_QUIT_ASK)) return false
  if (updater.current().state !== 'ready' || store.loadSettings().autoUpdate === false) return false
  const since = Date.now() - quitAsked
  const holds = updateHolds().filter((h) => h.kind !== 'typing')
  if (since > 3000 && since < 60_000) {
    // it closes, but nobody said yes to an installation over work
    if (holds.length) updater.notOnThisQuit()
    return false
  }
  if (!holds.length) return false
  if (since >= 60_000) quitAsked = Date.now()
  if (!process.env.JOLTY_TEST) background.reveal()
  win.webContents.send('jolty:event', { type: 'updateAsk' } satisfies ChatEvent)
  return true
}

let left: Promise<void> | undefined
let leftAt = 0
let gone = false

/** Closes everything and saves it, once, whoever asks first: the user quitting or the updater before it starts the installer. */
function leave(restart: boolean): Promise<void> {
  leftAt ||= Date.now()
  // whatever does not answer cannot keep Jolty from closing
  const limit = new Promise<void>((r) => setTimeout(r, 30_000))
  return (left ??= Promise.race([closeAll(restart).catch((e) => diag.log('quit', e instanceof Error ? e.message : String(e))), limit]).then(() => void (gone = true)))
}

app.on('before-quit', (e) => {
  // Quit in the tray, the updater's restart and the power menu all end here
  if (gone || !jolty) return background.letClose()
  if (askBeforeQuit()) return e.preventDefault()
  // the window may close for real now
  background.letClose()
  if (left && Date.now() - leftAt > 15_000) return
  e.preventDefault()
  if (!left) void leave(false).finally(() => app.quit())
})

async function closeAll(restart: boolean): Promise<void> {
  waiter.cancel()
  // first what only memory knows: from here on nothing new starts, and it is on disk even if closing the rest fails
  jolty.suspend(restart)
  const before = jolty.enginesOpen() ? listProcs() : Promise.resolve([])
  if (restart) {
    // the phones are told, so they say "updating" and not "lost"
    remote.broadcast('jolty:event', { type: 'restarting' })
    await new Promise((r) => setTimeout(r, 400))
  }
  // unsent drafts live in the page's storage, which Chromium writes when it finds the time
  await session.defaultSession.flushStorageData()
  preview.stop()
  voice.stop()
  void remote.stop()
  screenVideo.dispose()
  const vault = store.loadSettings().obsidianVault
  const obsidianDone = vault
    ? obsidian.backup(vault, store.loadSettings().obsidianBackupDir || obsidian.defaultBackupDir()).catch(() => undefined).then(() => obsidian.stop())
    : undefined
  // what changed since the last automatic backup goes up now (bounded in time)
  const backupDone = backup.finalRun().catch(() => undefined)
  quick.stop()
  background.destroy()
  // one wait for all of it: a second one used to quit while the vault's copy was still being written (a very large vault gets 10 s)
  const vaultDone = Promise.race([obsidianDone, new Promise((r) => setTimeout(r, 10000))])
  await Promise.all([nativeComputer.stop().catch(() => undefined), before.then((list) => jolty.shutdown().then(() => endLeftovers(list))).then((n) => n && diag.log('quit', `ended ${n} processes the engines left running`)), vaultDone, backupDone])
  await nativeBrowser.stop()
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
