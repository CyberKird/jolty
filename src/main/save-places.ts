// The folders the browser tools may save to in one conversation, from what the main process knows and never from what the model says.
import os from 'node:os'
import path from 'node:path'
import type { AppSettings, SessionMeta } from '@shared/types'
import type { SaveRules } from './jbrowser/save-guard'
import { refuseRoot } from './projects'
import { dataDir } from './store'

/** Made for this: the other jolty-* folders in the temp directory hold what Jolty itself reads and runs. */
export const downloadsDir = (): string => path.join(os.tmpdir(), 'jolty-downloads')

export function saveRules(chat: Pick<SessionMeta, 'cwd' | 'worktree'>, s: Pick<AppSettings, 'saveFolders' | 'saveExecutables'>): SaveRules {
  // a chat opened on a whole drive or on the user's home has no project folder to speak of
  const fits = (d: unknown): d is string => typeof d === 'string' && path.isAbsolute(d) && !refuseRoot(d)
  const project = [chat.cwd, chat.worktree?.path].filter(fits)
  return { project: project[0], folders: [...project.slice(1), ...(s.saveFolders ?? []).filter(fits)], temp: downloadsDir(), dataDir: dataDir(), executables: s.saveExecutables === true }
}
