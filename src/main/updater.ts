// Updates like the Claude and Codex desktop apps: checked on start, every hour and when the user
// comes back to Jolty, downloaded in the background, then "restart to update" in the title bar and
// above the composer, plus a Windows notification.
// Anything left pending installs when the app quits. Checks go on after a download, and the restart
// button checks once more, so a release that came out in the meantime is installed in the same restart
// instead of one update after another.
// Settings can turn the automatic part off: Jolty then only says a version is there ('available') and
// downloads and installs it when the user presses Update.
//
// Releases are public on GitHub, so the app reads them anonymously: no credential is stored or sent.
// electron-updater checks the SHA-512 in latest.yml.
import { app, Notification } from 'electron'
import * as diag from './diag'
import electronUpdater from 'electron-updater'
import type { UpdateStatus } from '@shared/types'
import { tr } from '@shared/i18n'

const { autoUpdater } = electronUpdater

const EVERY = 3600e3
/** coming back to Jolty checks again, at most this often */
const ON_FOCUS = 30 * 60e3
let lastCheck = 0
/** Error text shown in the app, capped in length. */
function clean(msg?: string): string | undefined {
  return msg?.replace(/\b(gh[opsu]_|github_pat_)[A-Za-z0-9_]+/g, '[token]').slice(0, 300)
}

let emit: (s: UpdateStatus) => void = () => undefined
let focus: () => void = () => undefined
/** An all-users install lives in Program Files, where a silent update still needs administrator rights. */
const machineWide = (): boolean => {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  const exe = app.getPath('exe').toLowerCase()
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].some((p) => Boolean(p) && exe.startsWith(p!.toLowerCase()))
}
let status: UpdateStatus = { state: 'idle', current: app.getVersion(), machineWide: machineWide() }
/** version already downloaded and waiting for a restart */
let downloaded: string | undefined
/** the restart button was pressed: no "ready" notification for a version fetched on the way out */
let installing = false
/** automatic updates are on (Settings > About) */
let auto = true
/** Update was pressed while automatic updates are off: install as soon as the download is there */
let installAfter = false
/** the user asked for "when it is done": the wait installs it, so nothing has to say that it is ready */
let waited = false
/** everything is being closed for the installer: a second press must not start a second one */
let leaving = false
/** closes conversations, engines and saves; the installer is started only after it (main/index.ts gives it) */
let leave: (() => Promise<void>) | undefined

/** The installer ends whatever still runs from Jolty's folder a second after it starts, so everything has to be closed and saved before. */
export function onLeave(fn: () => Promise<void>): void {
  leave = fn
}

/** Hands Jolty over to the installer, which opens the new version. */
function restart(): void | Promise<void> {
  installing = true
  if (!leave) return autoUpdater.quitAndInstall(true, true)
  leaving = true
  return leave()
    .catch(() => undefined)
    .then(() => {
      leaving = false
      autoUpdater.quitAndInstall(true, true)
      // an installer that did not start leaves a window with nothing behind it: open the version that is here again
      setTimeout(() => {
        app.relaunch()
        app.exit(0)
      }, 15_000).unref?.()
    })
}

function set(next: Partial<UpdateStatus>): void {
  status = { ...status, ...next }
  emit(status)
}

/** A failed check or download never hides an update that is already downloaded. */
function fail(error?: string): void {
  if (downloaded) set({ state: 'ready', version: downloaded, percent: 100, error: clean(error) || tr("verificarea a eșuat") })
  else set({ state: 'error', error: clean(error) || tr("verificarea a eșuat"), checkedAt: Date.now() })
}

export function current(): UpdateStatus {
  return status
}

/** Turns the automatic part on or off; switching it on starts the download of a version that was only announced. */
export function setAuto(on: boolean): void {
  auto = on
  autoUpdater.autoDownload = on
  // the installer finds the installed Jolty in the registry, not beside the app that starts it: a packaged copy under test must never run it
  autoUpdater.autoInstallOnAppQuit = on && !(process.env.JOLTY_TEST && app.isPackaged)
  if (on && status.state === 'available') void check()
}

/** This time Jolty closes without installing what is downloaded; the next start finds it again. */
export function notOnThisQuit(): void {
  autoUpdater.autoInstallOnAppQuit = false
}

export function init(onChange: (s: UpdateStatus) => void, onFocus: () => void, autoUpdate = true): void {
  emit = onChange
  focus = onFocus
  // no updater log: nothing about the feed is written anywhere
  autoUpdater.logger = null
  setAuto(autoUpdate)
  // while an update waits, a new check keeps the restart button; only a newer release starts a download
  autoUpdater.on('checking-for-update', () => !downloaded && set({ state: 'checking', error: undefined }))
  autoUpdater.on('update-available', (i) => {
    if (i.version === downloaded) return
    set(auto || installAfter ? { state: 'downloading', version: i.version, percent: 0 } : { state: 'available', version: i.version, percent: undefined })
  })
  autoUpdater.on('update-not-available', () => !downloaded && set({ state: 'latest', checkedAt: Date.now() }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => {
    const fresh = i.version !== downloaded
    downloaded = i.version
    set({ state: 'ready', version: i.version, percent: 100, checkedAt: Date.now() })
    if (installAfter) {
      installAfter = false
      void restart()
      return
    }
    if (fresh && !installing && !waited && Notification.isSupported()) {
      const n = new Notification({ title: tr("Jolty {version} e gata", { version: i.version }), body: tr("Repornește ca să actualizezi. Altfel se instalează când închizi aplicația.") })
      n.on('click', () => focus())
      n.show()
    }
  })
  autoUpdater.on('error', (err) => {
    diag.log('update', err?.message || 'update failed')
    fail(err?.message)
  })
  if (!app.isPackaged || process.env.JOLTY_TEST) return
  setTimeout(() => void check(), 15000)
  setInterval(() => void check(), EVERY)
  app.on('browser-window-focus', () => {
    if (Date.now() - lastCheck > ON_FOCUS) void check()
  })
}

/** Development builds have no release to compare against, so they only say so. */
export async function check(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    set({ state: 'dev' })
    return status
  }
  if (status.state === 'downloading') return status
  lastCheck = Date.now()
  // a failure of an earlier check is not shown again as the answer of this one
  if (status.error && downloaded) set({ error: undefined })
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err))
  }
  return status
}

/**
 * Silent install and relaunch: the per-user installer needs no questions or elevation.
 * It installs the version the card shows, never a different one found at the last second: another version is
 * looked for with the search button (or the hourly check), shown, and only then installed.
 */
export async function install(): Promise<void> {
  if (status.state === 'available') {
    // automatic updates are off and the user said yes: download, and the "downloaded" handler installs
    installAfter = true
    set({ state: 'downloading', percent: 0 })
    try {
      await autoUpdater.downloadUpdate()
    } catch (err) {
      installAfter = false
      fail(err instanceof Error ? err.message : String(err))
    }
    return
  }
  if (status.state !== 'ready' || !downloaded || leaving) return
  await restart()
}

/** "When it is done" begins (or ends): a version that was only announced comes down now, so the wait is for the work alone. */
export async function waitFor(on: boolean): Promise<void> {
  waited = on
  if (!on || status.state !== 'available') return
  set({ state: 'downloading', percent: 0 })
  try {
    await autoUpdater.downloadUpdate()
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err))
  }
}
