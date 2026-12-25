// Reads the agents a Claude chat started (Workflow runs, Agent tool subagents) from the files Claude Code writes beside the
// chat's transcript, for the agents panel. Read-only: no writes, no shell. Only files inside the Claude projects folders of the
// user's own profiles are opened; every id that comes from the window is checked against a strict pattern first and every
// resolved path is checked again (real path, links followed) to stay inside those folders.
import fs from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { AgentInfo, AgentRun, AgentsSnapshot, AgentViewChunk, AgentViewRequest } from '@shared/agents'
import { agentState, JournalReader, projectSlug, RAW_AGENT_ID, RUN_ID, SESSION_UUID } from '@shared/agents'
import { AgentTranscript } from './agent-transcript'

/** Where one chat's files are: the Claude config folder of its profile, its engine session id and its working folder. */
export interface AgentsLocation {
  configDir: string
  engineSessionId: string
  cwd: string
}

export interface AgentsDeps {
  /** undefined when the chat is not a Claude chat or has no engine session yet */
  locate(sessionId: string): AgentsLocation | undefined
  /** the folders reading may happen in (each profile's `projects`), checked after links are resolved */
  roots(): string[]
}

const TAIL = 64 * 1024
const HEAD = 64 * 1024
/** bytes of one transcript read per request; the rest comes with the next one */
const READ_CAP = 4 * 1024 * 1024
const READERS = 6
const MAX_AGENTS = 400
let epochs = 0

interface FileInfo {
  size: number
  mtimeMs: number
  startedAt?: number
  lastAt?: number
  now?: string
  nowKind?: AgentInfo['nowKind']
  said?: string
  ended?: boolean
}

interface MetaInfo {
  mtimeMs: number
  label?: string
  phase?: string
  model?: string
  agentType?: string
  finished?: boolean
  toolUseId?: string
}

interface Reader {
  t: AgentTranscript
  epoch: number
  offset: number
  decoder: StringDecoder
}

function inside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** A regular file (not a link, not a folder) or a throw: a link in the folder could point anywhere. */
function plainFile(p: string): fs.Stats {
  const st = fs.lstatSync(p)
  if (!st.isFile()) throw new Error('not a plain file')
  return st
}

function readRange(file: string, start: number, length: number): Buffer {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(length)
    const n = fs.readSync(fd, buf, 0, length, start)
    return buf.subarray(0, n)
  } finally {
    fs.closeSync(fd)
  }
}

const stamp = (text: string): number | undefined => {
  const m = /"timestamp"\s*:\s*"([^"]{10,40})"/.exec(text)
  const n = m ? Date.parse(m[1]) : NaN
  return Number.isFinite(n) ? n : undefined
}

export class AgentsReader {
  private files = new Map<string, FileInfo>()
  private metas = new Map<string, MetaInfo>()
  private journals = new Map<string, { size: number; offset: number; decoder: StringDecoder; j: JournalReader }>()
  private readers = new Map<string, Reader>()
  private dirs = new Map<string, { dir?: string; at: number }>()

  constructor(private deps: AgentsDeps) {}

  /** The real path of `p` when it exists and sits inside one of the allowed folders. */
  private safe(p: string): string | undefined {
    let real: string
    try {
      real = fs.realpathSync.native(p)
    } catch {
      return undefined
    }
    for (const root of this.deps.roots()) {
      let r: string
      try {
        r = fs.realpathSync.native(root)
      } catch {
        continue
      }
      if (inside(real, r)) return real
    }
    return undefined
  }

  /** The chat's subagents folder, or undefined. A miss is remembered for a few seconds so polling stays cheap. */
  private subagents(sessionId: string): string | undefined {
    const known = this.dirs.get(sessionId)
    if (known?.dir || (known && Date.now() - known.at < 5000)) return known.dir
    const loc = this.deps.locate(sessionId)
    let dir: string | undefined
    if (loc && SESSION_UUID.test(loc.engineSessionId)) {
      const projects = path.join(loc.configDir, 'projects')
      const direct = path.join(projects, projectSlug(loc.cwd), loc.engineSessionId, 'subagents')
      dir = this.safe(direct)
      if (!dir) {
        // a long folder name is shortened by Claude Code: look for the session's folder under any project
        try {
          for (const e of fs.readdirSync(projects, { withFileTypes: true })) {
            if (!e.isDirectory()) continue
            const p = this.safe(path.join(projects, e.name, loc.engineSessionId, 'subagents'))
            if (p) {
              dir = p
              break
            }
          }
        } catch {
          // no projects folder yet
        }
      }
    }
    this.dirs.set(sessionId, { dir, at: Date.now() })
    return dir
  }

  private meta(file: string): MetaInfo | undefined {
    let st: fs.Stats
    try {
      st = plainFile(file)
    } catch {
      return undefined
    }
    const was = this.metas.get(file)
    if (was && was.mtimeMs === st.mtimeMs) return was
    if (st.size > 64 * 1024) return undefined
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, 300) : undefined)
      const m: MetaInfo = { mtimeMs: st.mtimeMs, label: str(o.description), phase: str(o.workflowPhase), model: str(o.model), agentType: str(o.agentType), toolUseId: str(o.toolUseId), finished: o.finished === true }
      this.metas.set(file, m)
      return m
    } catch {
      return was
    }
  }

  /** Size, times and the last thing an agent did, read from the head and the tail of its transcript only when it grew. */
  private fileInfo(file: string): FileInfo | undefined {
    let st: fs.Stats
    try {
      st = plainFile(file)
    } catch {
      return undefined
    }
    const was = this.files.get(file)
    if (was && was.size === st.size && was.mtimeMs === st.mtimeMs) return was
    const info: FileInfo = { ...was, size: st.size, mtimeMs: st.mtimeMs }
    try {
      if (info.startedAt === undefined) info.startedAt = stamp(readRange(file, 0, Math.min(HEAD, st.size)).toString('utf8'))
      // the reader of an open view already parsed everything: use it, the file is not read twice
      const open = this.readers.get(file)
      if (open && open.offset >= st.size) {
        Object.assign(info, { lastAt: open.t.lastAt, now: open.t.now, nowKind: open.t.nowKind, said: open.t.said, ended: open.t.ended })
      } else {
        const start = Math.max(0, st.size - TAIL)
        let text = readRange(file, start, st.size - start).toString('utf8')
        // the first line of a tail is usually cut: start at the next whole line
        if (start > 0) text = text.slice(text.indexOf('\n') + 1)
        const t = new AgentTranscript()
        t.push(text.endsWith('\n') ? text : text + '\n')
        if (t.lastAt) info.lastAt = t.lastAt
        else info.lastAt ??= stamp(text)
        if (t.now) Object.assign(info, { now: t.now, nowKind: t.nowKind })
        if (t.said) info.said = t.said
        info.ended = t.ended
      }
    } catch {
      // a file being replaced: try again on the next look
    }
    this.files.set(file, info)
    return info
  }

  private journal(file: string): JournalReader | undefined {
    let st: fs.Stats
    try {
      st = plainFile(file)
    } catch {
      return undefined
    }
    let j = this.journals.get(file)
    if (!j || st.size < j.offset) {
      j = { size: 0, offset: 0, decoder: new StringDecoder('utf8'), j: new JournalReader() }
      this.journals.set(file, j)
    }
    while (j.offset < st.size) {
      const buf = readRange(file, j.offset, Math.min(1024 * 1024, st.size - j.offset))
      if (!buf.length) break
      j.offset += buf.length
      j.j.push(j.decoder.write(buf))
    }
    j.size = st.size
    return j.j
  }

  private agent(file: string, id: string, order: number, extra: { runId?: string; journal?: ReturnType<JournalReader['agents']['get']> }): AgentInfo {
    const meta = this.meta(file.replace(/\.jsonl$/, '.meta.json'))
    const info = this.fileInfo(file)
    const quietMs = info ? Date.now() - info.mtimeMs : 0
    const state = agentState({ journal: extra.journal?.state, finished: meta?.finished, ended: info?.ended, quietMs })
    return {
      id,
      runId: extra.runId,
      label: extra.journal?.label || meta?.label || id,
      phase: extra.journal?.phase || meta?.phase,
      model: meta?.model,
      agentType: meta?.agentType,
      toolUseId: meta?.toolUseId,
      state,
      startedAt: info?.startedAt,
      endedAt: state === 'running' ? undefined : (info?.lastAt ?? info?.mtimeMs),
      // a finished agent shows its last words rather than its last tool call (often only the call that hands in its result)
      now: state !== 'running' && info?.said ? info.said : info?.now,
      nowKind: state !== 'running' && info?.said ? 'text' : info?.nowKind,
      order
    }
  }

  private files_(dir: string): string[] {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && /^agent-[A-Za-z0-9]{1,64}\.jsonl$/.test(e.name))
        .map((e) => e.name)
    } catch {
      return []
    }
  }

  /** Every run and subagent of the chat, newest state; empty when it has none. */
  list(sessionId: string): AgentsSnapshot {
    const sub = this.subagents(String(sessionId))
    if (!sub) return { runs: [] }
    const runs: AgentRun[] = []
    // Agent tool subagents, in the order they started
    const plain = this.files_(sub)
      .map((name) => {
        const id = name.slice('agent-'.length, -'.jsonl'.length)
        return { id, file: path.join(sub, name) }
      })
      .map(({ id, file }) => ({ id, file, at: this.fileInfo(file)?.startedAt ?? 0 }))
      .sort((a, b) => a.at - b.at)
      .slice(-MAX_AGENTS)
    if (plain.length) {
      const agents = plain.map((p, i) => this.agent(p.file, p.id, i, {}))
      runs.push({ id: 'agents', kind: 'agents', startedAt: agents[0]?.startedAt, phases: [], agents })
    }
    const wfRoot = this.safe(path.join(sub, 'workflows'))
    let wfs: string[] = []
    try {
      wfs = wfRoot ? fs.readdirSync(wfRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && RUN_ID.test(e.name)).map((e) => e.name) : []
    } catch {
      wfs = []
    }
    for (const runId of wfs) {
      const dir = this.safe(path.join(wfRoot!, runId))
      if (!dir) continue
      const j = this.journal(path.join(dir, 'journal.jsonl'))
      const ids = new Map<string, number>()
      for (const e of j?.agents.values() ?? []) ids.set(e.agentId, e.order)
      let n = ids.size
      for (const name of this.files_(dir)) {
        const id = name.slice('agent-'.length, -'.jsonl'.length)
        if (!ids.has(id)) ids.set(id, n++)
      }
      const agents = [...ids.entries()]
        .slice(-MAX_AGENTS)
        .map(([id, order]) => this.agent(path.join(dir, `agent-${id}.jsonl`), id, order, { runId, journal: j?.agents.get(id) }))
      if (!agents.length) continue
      const phases: string[] = []
      for (const a of [...agents].sort((x, y) => x.order - y.order)) if (a.phase && !phases.includes(a.phase)) phases.push(a.phase)
      const starts = agents.map((a) => a.startedAt).filter((x): x is number => Boolean(x))
      runs.push({ id: runId, kind: 'workflow', startedAt: starts.length ? Math.min(...starts) : undefined, phases, agents })
    }
    return { runs }
  }

  /** The transcript file of one agent, after every check; undefined when anything is off. */
  private agentFile(sessionId: string, runId: string | undefined, agentId: string): string | undefined {
    const id = String(agentId).replace(/^agent-/, '')
    if (!RAW_AGENT_ID.test(id)) return undefined
    if (runId !== undefined && runId !== null && !RUN_ID.test(String(runId))) return undefined
    const sub = this.subagents(String(sessionId))
    if (!sub) return undefined
    const file = runId ? path.join(sub, 'workflows', String(runId), `agent-${id}.jsonl`) : path.join(sub, `agent-${id}.jsonl`)
    const real = this.safe(file)
    if (!real || !real.toLowerCase().endsWith('.jsonl')) return undefined
    return real
  }

  /** A window of one agent's conversation, read on from where the last call stopped (never the whole file again). */
  view(req: AgentViewRequest): AgentViewChunk {
    const file = this.agentFile(req.sessionId, req.runId, req.agentId)
    if (!file) return { total: 0, from: 0, rev: 0, epoch: 0, items: [], pending: false, missing: true }
    let r = this.readers.get(file)
    let size: number
    try {
      size = fs.statSync(file).size
    } catch {
      return { total: 0, from: 0, rev: 0, epoch: 0, items: [], pending: false, missing: true }
    }
    if (!r || size < r.offset) {
      r = { t: new AgentTranscript(), epoch: ++epochs, offset: 0, decoder: new StringDecoder('utf8') }
    }
    // most recently used last, the oldest goes when there are too many
    this.readers.delete(file)
    this.readers.set(file, r)
    while (this.readers.size > READERS) this.readers.delete(this.readers.keys().next().value!)
    let read = 0
    while (r.offset < size && read < READ_CAP) {
      const buf = readRange(file, r.offset, Math.min(1024 * 1024, size - r.offset))
      if (!buf.length) break
      r.offset += buf.length
      read += buf.length
      r.t.push(r.decoder.write(buf))
    }
    const total = r.t.items.length
    const tail = Math.max(1, Math.min(Number(req.tail) || 60, 300))
    const from = Number.isInteger(req.from) && (req.from as number) >= 0 ? Math.min(req.from as number, total) : Math.max(0, total - tail)
    // a reader read again from the start (dropped from the cache, or the file was replaced) has new revisions: send it all
    const since = req.epoch === r.epoch && Number.isFinite(req.since) ? Number(req.since) : 0
    // a window never sends more than 300 items at once
    const end = Number.isInteger(req.to) ? Math.min(req.to as number, total) : total
    const to = Math.min(end, from + 300)
    return { total, from, rev: r.t.rev, epoch: r.epoch, items: r.t.changed(from, to, since), pending: r.offset < size }
  }
}
