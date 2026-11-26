// "Delete all Jolty data": a running Jolty holds its files, so the wipe happens at the next start, before anything reads
// them. The request needs both the start argument and a mark file written only after the person confirmed, so a shortcut
// with the argument alone deletes nothing.
import { app, dialog, session, type BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'
import { tr } from '@shared/i18n'
import * as diag from './diag'
import { dataDir } from './store'

export const WIPE_ARG = '--jolty-wipe-data'
const MARK = 'wipe-pending'
/** Chromium's own lock files for the running instance: removing them is refused while it runs, and they hold no data. */
const KEEP = new Set(['lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'])

/** Written once the person said yes; the next start with WIPE_ARG deletes everything. */
export function requestWipe(dir = dataDir()): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, MARK), String(Date.now()))
}

/**
 * Deletes everything in Jolty's data folder when a confirmed request is waiting. A link or junction inside the folder is
 * removed itself and never followed, so nothing outside the folder is touched. Returns what could not be removed.
 */
export function wipeIfRequested(argv: string[] = process.argv, dir = dataDir()): { wiped: boolean; left: string[] } {
  if (!argv.includes(WIPE_ARG) || !fs.existsSync(path.join(dir, MARK))) return { wiped: false, left: [] }
  const left: string[] = []
  for (const name of fs.readdirSync(dir)) {
    if (KEEP.has(name)) continue
    const at = path.join(dir, name)
    try {
      const st = fs.lstatSync(at)
      if (st.isSymbolicLink()) fs.unlinkSync(at)
      else if (st.isDirectory()) removeTree(at)
      else fs.rmSync(at, { force: true, maxRetries: 3 })
    } catch {
      left.push(name)
    }
  }
  return { wiped: true, left }
}

/** Like rm -r, but a link or junction met on the way is unlinked, not entered. */
function removeTree(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    const at = path.join(dir, name)
    const st = fs.lstatSync(at)
    if (st.isSymbolicLink()) fs.unlinkSync(at)
    else if (st.isDirectory()) removeTree(at)
    else fs.rmSync(at, { force: true, maxRetries: 3 })
  }
  fs.rmdirSync(dir)
}

/**
 * Asks at the PC (Cancel is the default), then turns off what lives outside the folder (start with Windows, the phone
 * link), stops the engines, marks the request and restarts: the next start deletes the folder before reading it.
 */
export async function confirmWipe(win: BrowserWindow | undefined, stopAll: () => Promise<unknown>): Promise<boolean> {
  if (!win || win.isDestroyed()) return false
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [tr("Anulează"), tr("Șterge tot")],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: tr("Ștergi toate datele Jolty?"),
    message: tr("Ștergi toate datele Jolty?"),
    detail: tr("Se șterg conversațiile, setările, conturile adăugate în Jolty cu cheile lor, programările și jurnalul. Jolty repornește apoi ca la prima instalare. Backup-urile din cloud și datele lui Claude Code și Codex din ~/.claude și ~/.codex rămân neatinse. Nu se poate anula.")
  })
  if (r.response !== 1) return false
  diag.log('data', 'delete all data confirmed')
  // engines that do not stop in time are not waited for: the restart ends them with this process
  await Promise.race([stopAll().catch(() => undefined), new Promise((ok) => setTimeout(ok, 8000))])
  requestWipe()
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== WIPE_ARG), WIPE_ARG] })
  app.exit(0)
  return true
}

/** Empties the browser storage of the main session and of every saved partition found in Chromium's folder; returns how many. */
export async function clearBrowserData(userData: string): Promise<number> {
  let names: string[] = []
  try {
    names = fs.readdirSync(path.join(userData, 'Partitions'))
  } catch {
    // no saved partitions
  }
  const sessions = [session.defaultSession, ...names.map((n) => session.fromPartition(`persist:${n}`))]
  await Promise.all(sessions.map((s) => Promise.all([s.clearStorageData(), s.clearCache()]).catch(() => undefined)))
  return sessions.length
}
