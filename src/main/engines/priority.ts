import { spawn, type ChildProcess } from 'child_process'
import os from 'os'
import type { SessionMeta } from '@shared/types'
import { loadSettings } from '../store'

/** Sessions a chat started run beside the user's own work, so they give way to it: only when the processor is busy does it show. */
export const givesWay = (meta: Pick<SessionMeta, 'parentId'>): boolean => process.platform === 'win32' && Boolean(meta.parentId) && loadSettings().childLowPriority !== false

/**
 * Below normal, for the process and for all it starts from here on: Windows hands this class down by itself (and only this one and idle;
 * test/low-priority-test.ts looks at a grandchild). What already runs keeps its own, so this is called right after the start.
 */
export function giveWay(pid: number | undefined): void {
  if (!pid) return
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    /* it has ended already */
  }
}

const TAIL = 4000

/** Starts Claude Code as its SDK does, but below normal. The SDK reads the errors only of a process it started itself: `errors()` has their end. */
export function lowSpawner(onError?: (text: string) => void): { spawn: (o: { command: string; args: string[]; cwd?: string; env: Record<string, string | undefined>; signal: AbortSignal }) => ChildProcess & { stdin: NonNullable<ChildProcess['stdin']>; stdout: NonNullable<ChildProcess['stdout']> }; errors: () => string } {
  let tail = ''
  return {
    spawn: ({ command, args, cwd, env, signal }) => {
      const child = spawn(command, args, { cwd, env, signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      giveWay(child.pid)
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (d: string) => {
        tail = (tail + d).slice(-TAIL)
        onError?.(d)
      })
      child.stderr.on('error', () => {})
      return child
    },
    errors: () => tail.replace(/^cli_exit_cause=.*$/gm, '').trim()
  }
}
