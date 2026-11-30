// Small read-only facts about this machine and this build for the interface: where the app is running from (git branch of an
// unpackaged build), the computer's name, and the size of files a chat mentions. Nothing here writes, reads file contents or
// touches the network.
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { app } from 'electron'
import type { FileInfo } from '@shared/types'

export const MAX_FILE_BATCH = 50

let build: Promise<{ branch?: string; hash?: string } | null> | undefined

const git = (cwd: string, args: string[]): Promise<string | undefined> =>
  new Promise((resolve) => {
    try {
      execFile('git', args, { cwd, windowsHide: true, timeout: 4000 }, (err, out) => resolve(err ? undefined : String(out).trim() || undefined))
    } catch {
      resolve(undefined)
    }
  })

/** null in an installed build; otherwise the branch and short hash of the repository the app runs from (cached once, never throws). */
export function devBuild(): Promise<{ branch?: string; hash?: string } | null> {
  if (app.isPackaged) return Promise.resolve(null)
  build ??= (async () => {
    try {
      const root = app.getAppPath()
      if (!fs.existsSync(root)) return {}
      const [branch, hash] = await Promise.all([git(root, ['rev-parse', '--abbrev-ref', 'HEAD']), git(root, ['rev-parse', '--short', 'HEAD'])])
      return { ...(branch ? { branch } : {}), ...(hash ? { hash } : {}) }
    } catch {
      return {}
    }
  })()
  return build
}

export const machineName = (): string => {
  try {
    return os.hostname()
  } catch {
    return ''
  }
}

/** Size of each regular file in the list (lstat: a link or a folder is not a file). Absolute paths only, at most MAX_FILE_BATCH. */
export async function fileInfo(paths: unknown): Promise<FileInfo[]> {
  if (!Array.isArray(paths)) return []
  const list = paths.filter((p): p is string => typeof p === 'string' && p.length < 1024 && path.isAbsolute(p)).slice(0, MAX_FILE_BATCH)
  return Promise.all(
    list.map(async (p): Promise<FileInfo> => {
      try {
        const st = await fs.promises.lstat(p)
        return st.isFile() ? { path: p, size: st.size, exists: true } : { path: p, size: 0, exists: false }
      } catch {
        return { path: p, size: 0, exists: false }
      }
    })
  )
}
