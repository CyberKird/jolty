// The files a conversation changed, from the diffs its tools carry: the Changes tab of the Live panel and the "Waiting for you" page.
import type { ChatItem, FileDiff } from './types'

export interface Change {
  path: string
  kind: FileDiff['kind']
  add: number
  del: number
  diffs: FileDiff[]
}

export function relPath(p: string, cwd: string): string {
  const norm = (s: string): string => s.replace(/\\/g, '/').replace(/\/+$/, '')
  const a = norm(p)
  const b = norm(cwd)
  return a.toLowerCase().startsWith(b.toLowerCase() + '/') ? a.slice(b.length + 1) : a.replace(/^\/+/, '')
}

export function changesOf(items: ChatItem[], cwd: string): Change[] {
  const m = new Map<string, Change>()
  for (const it of items) {
    if (it.kind !== 'tool' || it.status === 'error') continue
    for (const d of it.diffs || []) {
      const path = relPath(d.path, cwd)
      const c = m.get(path) || { path, kind: d.kind, add: 0, del: 0, diffs: [] }
      if (d.kind === 'delete') c.kind = 'delete'
      for (const l of d.diff.split('\n')) {
        if (l.startsWith('+') && !l.startsWith('+++')) c.add++
        else if (l.startsWith('-') && !l.startsWith('---')) c.del++
      }
      c.diffs.push({ ...d, path })
      // most recently touched file first
      m.delete(path)
      m.set(path, c)
    }
  }
  return [...m.values()].reverse()
}
