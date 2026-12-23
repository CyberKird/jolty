// How big a Claude Code conversation is and when it was last read by the model, from the end of its own file (shared/resume-cost.ts
// has the rules). Only the last part is read: the files run to hundreds of megabytes.
import fs from 'fs/promises'
import path from 'path'
import { projectSlug, SESSION_UUID } from '@shared/agents'
import { lastClaudeCall } from '@shared/resume-cost'
import type { ChatContext } from '@shared/types'

/** the second size is for a chat whose last lines carry pictures */
const TAILS = [256 * 1024, 8 * 1024 * 1024]

export async function lastCallOf(configDir: string, cwd: string, engineSessionId: string): Promise<ChatContext | undefined> {
  if (!SESSION_UUID.test(engineSessionId)) return undefined
  const fh = await fs.open(path.join(configDir, 'projects', projectSlug(cwd), `${engineSessionId}.jsonl`), 'r').catch(() => undefined)
  if (!fh) return undefined
  try {
    const { size } = await fh.stat()
    for (const max of TAILS) {
      const from = Math.max(0, size - max)
      const buf = Buffer.alloc(size - from)
      const { bytesRead } = await fh.read(buf, 0, buf.length, from)
      const found = lastClaudeCall(buf.toString('utf8', 0, bytesRead), from === 0)
      if (found || from === 0) return found
    }
    return undefined
  } catch {
    return undefined
  } finally {
    await fh.close().catch(() => undefined)
  }
}
