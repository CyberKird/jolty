// Windows does not end what a process started when the process ends: a server or a build a model left running in the
// background outlived its engine, and so also Jolty and its update. What runs is noted before the engines are closed; of
// that, whatever came from a process that closed with Jolty and is still here afterwards is ended too. A program with a
// window (an editor or a game the model opened) belongs to the user and stays, with everything it started.
import { execFile } from 'child_process'

export interface Proc {
  pid: number
  parent: number
  /** when it started: a number Windows gave to another process meanwhile is not the same one */
  born: string
  window: boolean
}

const LIST =
  "$w=@{}; Get-Process | ForEach-Object { if ($_.MainWindowHandle -ne 0) { $w[[int]$_.Id]=1 } }; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId,$_.ParentProcessId,$(if ($_.CreationDate) { $_.CreationDate.Ticks } else { 0 }),$(if ($w[[int]$_.ProcessId]) { 1 } else { 0 }) }"

export function parseProcs(out: string): Proc[] {
  const list: Proc[] = []
  for (const line of out.split(/\r?\n/)) {
    const m = /^(\d+) (\d+) (\d+) ([01])$/.exec(line.trim())
    if (m) list.push({ pid: Number(m[1]), parent: Number(m[2]), born: m[3], window: m[4] === '1' })
  }
  return list
}

export function listProcs(timeoutMs = 8000): Promise<Proc[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', LIST], { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 << 20 }, (err, out) => resolve(err ? [] : parseProcs(String(out))))
  })
}

/** What each process Jolty started has below it, without the programs that have a window. */
export function families(all: Proc[], self: number): { root: Proc; below: Proc[] }[] {
  const born = new Map(all.map((p) => [p.pid, BigInt(p.born)]))
  // a parent younger than its child only has the number of the real one, which is gone
  const kids = (of: Proc | number): Proc[] => {
    const pid = typeof of === 'number' ? of : of.pid
    return all.filter((p) => p.parent === pid && p.pid !== pid && !p.window && BigInt(p.born) >= (born.get(pid) ?? 0n))
  }
  return kids(self).map((root) => {
    const below: Proc[] = []
    const seen = new Set([root.pid])
    const walk = (p: Proc): void => {
      for (const k of kids(p)) {
        if (seen.has(k.pid)) continue
        seen.add(k.pid)
        below.push(k)
        walk(k)
      }
    }
    walk(root)
    return { root, below }
  })
}

const exists = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** After the engines were closed: ends what they left behind. `before` is the list from before they were. */
export async function endLeftovers(before: Proc[], self = process.pid, graceMs = 9000): Promise<number> {
  const all = families(before, self).filter((f) => f.below.length)
  if (!all.length) return 0
  // an engine that was told to close needs a moment (the one of Claude Code is ended after 7 s when it does not go by itself), and ends what it can
  for (const end = Date.now() + graceMs; Date.now() < end && all.some((f) => exists(f.root.pid)); ) await new Promise((r) => setTimeout(r, 200))
  const left = all.filter((f) => !exists(f.root.pid)).flatMap((f) => f.below).filter((p) => exists(p.pid))
  if (!left.length) return 0
  const now = new Map((await listProcs()).map((p) => [p.pid, p]))
  let ended = 0
  // the parents first, so none starts another one
  for (const p of left) {
    if (now.get(p.pid)?.born !== p.born || now.get(p.pid)?.window) continue
    try {
      process.kill(p.pid)
      ended++
    } catch {
      // it ended meanwhile
    }
  }
  return ended
}
