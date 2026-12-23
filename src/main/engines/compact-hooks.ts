// Claude Code runs the user's hooks around a compaction and tells them whether it was automatic or asked for ("auto", "manual"). A
// compaction Jolty starts ahead of time counts as asked for, so a chat whose hooks look at that is left to the engine.
import fs from 'fs'
import os from 'os'
import path from 'path'

const EVENTS = ['PreCompact', 'PostCompact']

/** Whether these settings have a hook around a compaction. A command hook also gets the kind in its input, so any such hook counts. */
export function hasCompactHooks(settings: unknown): boolean {
  const hooks = (settings as { hooks?: Record<string, unknown> } | undefined)?.hooks
  return Boolean(hooks) && EVENTS.some((e) => Array.isArray(hooks![e]) && (hooks![e] as unknown[]).length > 0)
}

export function hooksTellAutoFromManual(profileDir: string | undefined, cwd: string): boolean {
  const files = [path.join(profileDir ?? path.join(os.homedir(), '.claude'), 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')]
  return files.some((f) => {
    try {
      return hasCompactHooks(JSON.parse(fs.readFileSync(f, 'utf8')))
    } catch {
      return false
    }
  })
}
