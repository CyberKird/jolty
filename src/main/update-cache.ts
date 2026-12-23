// The updater keeps the installer it downloaded twice: `installer.exe` (the next update downloads only what changed against it) and the
// copy it ran, under `pending`, which it removes only when another update comes. That copy is over 400 MB of nothing once its version runs.
import fs from 'fs'
import path from 'path'

const parts = (v: string): number[] => v.split('.').map(Number)

/** True for `running` itself and for anything older. */
export function alreadyIn(version: string, running: string): boolean {
  const a = parts(version)
  const b = parts(running)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return true
}

/** The pending installer of a version that is already installed; undefined for one that waits for its restart. */
export function installedInstaller(cacheDir: string, running: string): { file: string; bytes: number } | undefined {
  try {
    const pending = path.join(cacheDir, 'pending')
    if (!fs.lstatSync(cacheDir).isDirectory() || !fs.lstatSync(pending).isDirectory()) return undefined
    const info = JSON.parse(fs.readFileSync(path.join(pending, 'update-info.json'), 'utf8')) as { fileName?: string }
    const name = path.basename(String(info.fileName ?? ''))
    const version = /^Jolty-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(name)?.[1]
    // without `installer.exe` it is the only copy, and the next update would have to download everything
    if (!version || !alreadyIn(version, running) || !fs.lstatSync(path.join(cacheDir, 'installer.exe')).isFile()) return undefined
    const st = fs.lstatSync(path.join(pending, name))
    return st.isFile() ? { file: path.join(pending, name), bytes: st.size } : undefined
  } catch {
    return undefined
  }
}
