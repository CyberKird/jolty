// Reads the conversation files into rows (db.ts). Every row has the id its engine gave it as key, so a file read twice, a conversation
// forked or moved to another account, or the same action in an engine file and in Jolty's transcript is one row.
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import type { StatementSync } from 'node:sqlite'
import { dayOf, type ToolKind } from '@shared/work-stats'
import { openReadOnly, type Db } from './db'

/** a silence longer than this inside an answer is not counted as work (a question that waits for the user, a PC that slept) */
export const SILENCE = 10 * 60_000

// the files are other programs' own formats: every field is checked where it is used
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Any = any

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0)
const time = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) || 0 : 0)
const list = (v: unknown): Any[] => (Array.isArray(v) ? v : [])

export function toolKind(name: string, command?: unknown): ToolKind {
  const n = name.replace(/^mcp__/, '').replace('__', '/')
  if (/^(bash|shell|powershell|execute|exec|exec_command|local_shell(_call)?|unified_exec|write_stdin|bashoutput|killshell)$/i.test(n)) return 'command'
  if (/^(write|edit|multiedit|notebookedit|apply_patch|patch)$/i.test(n)) return 'edit'
  if (/^(read|glob|grep|ls|list|view_image)$/i.test(n)) return 'read'
  if (/^(websearch|webfetch|web_search|google_web_search)$/i.test(n) || /(^|[-_])browser(_|\/|$)/i.test(n)) return 'web'
  if (/^jolty-computer\//.test(n)) return 'computer'
  if (/^(agent|task|sendmessage|workflow)$/i.test(n) || /^jolty\/(start_session|send_to_session|ask_model)$/.test(n)) return 'agent'
  if (n.includes('/') || name.startsWith('mcp__')) return 'connector'
  return command ? 'command' : 'other'
}

/** One file, whatever its spelling; the name itself is not kept. */
const fileKey = (p: string): string => createHash('sha1').update(p.replace(/\\/g, '/').toLowerCase()).digest('base64url').slice(0, 12)

function plusMinus(lines: string[]): [number, number] {
  let a = 0
  let r = 0
  for (const l of lines) {
    if (l.startsWith('+') && !l.startsWith('+++ ')) a++
    else if (l.startsWith('-') && !l.startsWith('--- ')) r++
  }
  return [a, r]
}
const lineCount = (s: string): number => (s ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0)

/** The answer that is still going on, kept between two readings of a growing file. */
interface Open {
  key: string
  /** stretches without a long silence */
  segs: [number, number][]
  /** a request of the model in it belongs to this thread: a copy of an old conversation has none */
  said: boolean
  own: 0 | 1
}

interface Call {
  key: string
  at: number
  model: string
  tin: number
  tout: number
  cr: number
  cw: number
  own: number
}
/** `day` undefined: worked out later (settle.ts) */
interface Dated {
  key: string
  day: number | undefined
  own: number
  est: 0 | 1 | 2
}

export class Rows {
  private st: Record<string, StatementSync> = {}
  constructor(readonly db: Db) {}
  private q(sql: string): StatementSync {
    return (this.st[sql] ??= this.db.prepare(sql))
  }

  thread(key: string, chat: string | undefined, sub: boolean, engine: string, profile: string): number {
    this.q('INSERT INTO thread(key,chat,sub,engine,profile) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET chat=COALESCE(excluded.chat,chat)').run(key, chat ?? null, sub ? 1 : 0, engine, profile)
    return (this.q('SELECT id FROM thread WHERE key=?').get(key) as { id: number }).id
  }

  /** false when the request belongs to another thread (this file is a copy of that conversation) */
  call(thread: number, turn: string, c: Call): boolean {
    const was = this.q('SELECT thread FROM call WHERE key=?').get(c.key) as { thread: number } | undefined
    if (was && was.thread !== thread) return false
    if (was) this.q('UPDATE call SET e=MAX(e,?), tin=MAX(tin,?), tout=MAX(tout,?), cr=MAX(cr,?), cw=MAX(cw,?) WHERE key=?').run(c.at, c.tin, c.tout, c.cr, c.cw, c.key)
    else this.q('INSERT INTO call VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)').run(c.key, thread, turn, c.at, c.at, dayOf(c.at), c.model, c.tin, c.tout, c.cr, c.cw, c.own)
    return true
  }

  /** What an engine file says takes the place of what Jolty's transcript said. */
  tool(thread: number, turn: string, t: Dated & { kind: ToolKind }): void {
    this.q(
      'INSERT INTO tool VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET thread=excluded.thread, turn=excluded.turn, day=excluded.day, own=MAX(own,excluded.own), est=0 WHERE est>0 AND excluded.est=0'
    ).run(t.key, thread, turn, t.day ?? null, t.kind, t.own, t.est)
  }

  edit(thread: number, turn: string, e: Dated & { file: string; added: number; removed: number }): void {
    this.q(
      'INSERT INTO edit VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET thread=excluded.thread, turn=excluded.turn, day=excluded.day, added=excluded.added, removed=excluded.removed, own=MAX(own,excluded.own), est=0 WHERE est>0 AND excluded.est=0'
    ).run(e.key, thread, turn, e.day ?? null, fileKey(e.file), e.added, e.removed, e.own, e.est)
  }

  /** The day of something the engine's own file has. */
  known(table: 'tool' | 'call', key: string): number | undefined {
    return (this.q(`SELECT day FROM ${table} WHERE key=?${table === 'tool' ? ' AND est=0' : ''}`).get(key) as { day: number } | undefined)?.day
  }

  turn(thread: number, o: Open | undefined): void {
    if (!o?.said || !o.segs.length) return
    const e = o.segs[o.segs.length - 1][1]
    // an older copy of the file (a restored backup) has less of it
    const was = this.q('SELECT e FROM turn WHERE key=?').get(o.key) as { e: number | null } | undefined
    if (was?.e && was.e > e) return
    this.q('INSERT INTO turn VALUES(?,?,?,?,?,?,0,0,0,NULL) ON CONFLICT(key) DO UPDATE SET e=excluded.e, own=MAX(own,excluded.own)').run(o.key, thread, o.segs[0][0], e, dayOf(e), o.own)
    this.q('DELETE FROM span WHERE turn=?').run(o.key)
    for (const [a, b] of o.segs) if (b > a) this.q('INSERT INTO span VALUES(?,?,?,?,?)').run(o.key, thread, a, b, o.own)
  }

  /** An answer as Jolty's transcript has it. */
  heard(thread: number, t: { key: string; at: number; ms: number; day?: number; covered: boolean; n: number }): void {
    const e = t.at ? t.at + t.ms : 0
    const day = t.day ?? (e ? dayOf(e) : undefined)
    this.q(
      'INSERT INTO turn VALUES(?,?,?,?,?,1,?,?,?,NULL) ON CONFLICT(key) DO UPDATE SET s=COALESCE(excluded.s,s), e=COALESCE(excluded.e,e), day=CASE WHEN rec IS NULL THEN COALESCE(excluded.day,day) ELSE day END, est=MIN(est,excluded.est), covered=MAX(covered,excluded.covered), n=excluded.n WHERE thread=excluded.thread'
    ).run(t.key, thread, t.at || null, e || null, day ?? null, day ? 2 : 1, t.covered ? 1 : 0, t.n)
    if ((this.q('SELECT thread FROM turn WHERE key=?').get(t.key) as { thread: number }).thread !== thread) return
    this.q('DELETE FROM span WHERE turn=?').run(t.key)
    if (!t.covered && t.at && t.ms > 0) this.q('INSERT INTO span VALUES(?,?,?,?,1)').run(t.key, thread, t.at, e)
  }
}

function touch(o: Open, at: number): void {
  const last = o.segs[o.segs.length - 1]
  if (!last || at - last[1] > SILENCE) o.segs.push([at, at])
  else if (at > last[1]) last[1] = at
}

/** What is remembered of a file between two readings. */
export interface LineState {
  open?: Open
  /** Codex: the last total the thread reported, and its model */
  total?: string
  model?: string
  own?: 0 | 1
  /** Codex: the actions are counted from this file (there was no transcript of Jolty's when it was first read) */
  tools?: boolean
  /** Codex: the thread that started this one as a helper */
  parent?: string
}

// ------------------------------------------------------------------ Claude Code (subscriptions, API keys, local models)

const NOT_A_PROMPT = /^\s*(<(local-command|command-name|command-message|bash-(input|stdout|stderr))|\[Request interrupted)/

export function claudeLine(rows: Rows, thread: number, key: string, line: string, st: LineState): void {
  let d: Any
  try {
    d = JSON.parse(line)
  } catch {
    return // a line cut short by a crash
  }
  const at = time(d?.timestamp)
  if (!at || (d.type !== 'assistant' && d.type !== 'user') || !d.message) return
  // Jolty names itself (older runs and API keys show the SDK's name); a terminal or another app names itself otherwise
  const own = /^(jolty|sdk)/.test(String(d.entrypoint ?? '')) ? 1 : 0
  const day = dayOf(at)
  const blocks = list(d.message.content)
  if (d.type === 'user') {
    const result = blocks.find((b) => b?.type === 'tool_result')
    if (!result) {
      const text = typeof d.message.content === 'string' ? d.message.content : blocks.map((b) => (b?.type === 'text' ? b.text : '')).join(' ')
      if (d.isMeta || d.isCompactSummary || NOT_A_PROMPT.test(text)) return
      rows.turn(thread, st.open)
      st.open = { key: `${key}:${d.uuid ?? at}`, segs: [[at, at]], said: false, own }
      return
    }
    if (!st.open) return
    touch(st.open, at)
    const p = d.toolUseResult
    if (result.tool_use_id && !result.is_error && p && typeof p === 'object' && typeof p.filePath === 'string' && Array.isArray(p.structuredPatch) && st.open.said) {
      const [added, removed] = p.structuredPatch.length
        ? plusMinus(p.structuredPatch.flatMap((h: Any) => list(h?.lines).map(String)))
        : [p.type === 'create' && typeof p.content === 'string' ? lineCount(p.content) : 0, 0]
      rows.edit(thread, st.open.key, { key: `${result.tool_use_id}#0`, day, est: 0, file: p.filePath, added, removed, own })
    }
    return
  }
  const m = d.message
  if (m.model === '<synthetic>') return
  st.open ??= { key: `${key}:${d.uuid ?? at}`, segs: [], said: false, own }
  const u = m.usage ?? {}
  const id = String(m.id ?? d.uuid ?? '')
  const mine = rows.call(thread, st.open.key, {
    // a small server may number its answers msg_1, msg_2 again in every conversation
    key: id.length >= 16 ? id : `${key}:${id}`,
    at, model: String(m.model ?? ''), tin: num(u.input_tokens), tout: num(u.output_tokens), cr: num(u.cache_read_input_tokens), cw: num(u.cache_creation_input_tokens), own
  })
  if (!mine) return
  st.open.said = true
  if (own) st.open.own = 1
  touch(st.open, at)
  for (const b of blocks) if (b?.type === 'tool_use' && b.id) rows.tool(thread, st.open.key, { key: String(b.id), day, est: 0, kind: toolKind(String(b.name ?? ''), b.input?.command), own })
}

// ------------------------------------------------------------------ Codex

function patchEdits(text: string): { file: string; added: number; removed: number }[] {
  return text
    .split(/^\*\*\* (?=(?:Add|Update|Delete) File: )/m)
    .slice(1)
    .map((part) => {
      const lines = part.split('\n')
      const [added, removed] = plusMinus(lines.slice(1))
      return { file: lines[0].replace(/^\w+ File: /, '').trim(), added, removed }
    })
}

/** First line of a Codex file: who ran it, and the thread that started it as a helper. */
export function codexHead(first: string): Pick<LineState, 'own' | 'parent'> {
  try {
    const p = JSON.parse(first).payload
    const parent = p.source && typeof p.source === 'object' ? /"parent_thread_id":"([\w-]+)"/.exec(JSON.stringify(p.source))?.[1] : undefined
    return { own: p.originator === 'jolty' ? 1 : 0, ...(parent && { parent }) }
  } catch {
    return { own: 0 }
  }
}

export function codexLine(rows: Rows, thread: number, key: string, line: string, st: LineState): void {
  let d: Any
  try {
    d = JSON.parse(line)
  } catch {
    return
  }
  const at = time(d?.timestamp)
  const p = d?.payload
  if (!at || !p) return
  const own = st.own ?? 0
  const kind = String(p.type ?? '')
  if (d.type === 'turn_context') st.model = String(p.model ?? st.model ?? '')
  if (d.type !== 'event_msg' && d.type !== 'response_item') return
  if (kind === 'task_started') {
    rows.turn(thread, st.open)
    st.open = { key: `cx:${p.turn_id ?? `${key}:${at}`}`, segs: [[at, at]], said: false, own }
    return
  }
  if (!st.open) return
  if (kind === 'token_count') {
    const last = p.info?.last_token_usage
    const total = p.info?.total_token_usage && JSON.stringify(p.info.total_token_usage)
    // the same count is sent again when only the account's limits changed
    if (last && total && total !== st.total) {
      st.total = total
      const cr = num(last.cached_input_tokens)
      const cw = num(last.cache_write_input_tokens)
      if (rows.call(thread, st.open.key, { key: `cx:${d.timestamp}:${num(p.info.total_token_usage.total_tokens)}`, at, model: st.model ?? '', tin: Math.max(0, num(last.input_tokens) - cr - cw), tout: num(last.output_tokens), cr, cw, own })) st.open.said = true
    }
  }
  touch(st.open, at)
  if (st.tools && (kind === 'function_call' || kind === 'custom_tool_call' || kind === 'local_shell_call')) {
    const id = String(p.call_id ?? p.id ?? `${key}:${at}`)
    const name = String(p.name ?? kind)
    const dated = { day: dayOf(at), est: 0 as const, own }
    rows.tool(thread, st.open.key, { key: id, kind: toolKind(name), ...dated })
    if (name === 'apply_patch' && typeof p.input === 'string') for (const [i, e] of patchEdits(p.input).entries()) rows.edit(thread, st.open.key, { key: `${id}#${i}`, ...e, ...dated })
  }
  if (kind === 'task_complete' || kind === 'turn_aborted') {
    rows.turn(thread, st.open)
    st.open = undefined
  }
}

// ------------------------------------------------------------------ lines of a file

const CHUNK = 4 << 20

/**
 * Calls `line` for each complete line after `pos` that `keep` wants (it sees the bytes, before they are decoded); returns the position
 * after the last one. It stops after about `limit` bytes, so a very long file is read in steps.
 */
export function readLines(file: string, pos: number, limit: number, keep: (b: Buffer) => boolean, line: (s: string) => void): number {
  const begin = pos
  const fd = fs.openSync(file, 'r')
  try {
    let rest: Buffer[] = []
    let at = pos
    const buf = Buffer.allocUnsafe(CHUNK)
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, at)
      if (!n) return pos
      const got = buf.subarray(0, n)
      let from = 0
      for (let nl = got.indexOf(10); nl >= 0; nl = got.indexOf(10, from)) {
        const piece = got.subarray(from, nl)
        const whole = rest.length ? Buffer.concat([...rest, piece]) : piece
        rest = []
        from = nl + 1
        if (whole.length && keep(whole)) line(whole.toString('utf8'))
        pos = at + from
      }
      if (from < n) rest.push(Buffer.from(got.subarray(from)))
      at += n
      if (at - begin >= limit && pos > begin) return pos
    }
  } finally {
    fs.closeSync(fd)
  }
}

/** Old Codex conversations are packed; a packed one never grows. */
export function unpackLines(file: string, line: (s: string) => void): void {
  const all = zlib.zstdDecompressSync(fs.readFileSync(file))
  let from = 0
  for (let nl = all.indexOf(10); nl >= 0; nl = all.indexOf(10, from)) {
    if (nl > from) line(all.toString('utf8', from, nl))
    from = nl + 1
  }
  if (from < all.length) line(all.toString('utf8', from))
}

// ------------------------------------------------------------------ OpenCode: one database for all of its conversations

export interface OpenCodeChat {
  chat: string
  /** OpenCode's own id of it */
  id: string
  profile: string
  own: 0 | 1
}

/** Reads the given conversations that changed since `stamps`, and returns the new stamps. */
export function openCode(rows: Rows, file: string, chats: OpenCodeChat[], stamps: Record<string, number>): Record<string, number> {
  const db = openReadOnly(file)
  const out = { ...stamps }
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => String(r.name)))
    const now = tables.has('session_message') ? db.prepare('SELECT id,type,time_created t,time_updated u,data FROM session_message WHERE session_id=? ORDER BY seq') : undefined
    const before = tables.has('message') ? db.prepare("SELECT id,json_extract(data,'$.role') type,time_created t,time_updated u,data FROM message WHERE session_id=? ORDER BY time_created,id") : undefined
    const parts = tables.has('part') ? db.prepare("SELECT data FROM part WHERE message_id=? AND json_extract(data,'$.type')='tool'") : undefined
    for (const c of chats) {
      let old = false
      let all = now?.all(c.id) ?? []
      if (!all.length && before) {
        all = before.all(c.id)
        old = true
      }
      const stamp = all.reduce((n, m) => Math.max(n, Number(m.u) || 0), 0)
      if (!stamp || stamps[c.id] === stamp) continue
      out[c.id] = stamp
      const thread = rows.thread(`oc:${c.id}`, c.chat, false, 'opencode', c.profile)
      let open: Open | undefined
      for (const m of all) {
        const at = Number(m.t) || 0
        if (m.type === 'user') {
          rows.turn(thread, open)
          open = { key: `oc:${m.id}`, segs: [[at, at]], said: false, own: c.own }
          continue
        }
        if (m.type !== 'assistant') continue
        const d: Any = JSON.parse(String(m.data))
        open ??= { key: `oc:${m.id}`, segs: [], said: false, own: c.own }
        const tk = d.tokens ?? {}
        const end = Math.max(at, time(d.time?.completed))
        // OpenCode counts the thinking apart; the other engines have it in the output
        const call = { key: `oc:${m.id}`, at, model: String(d.model?.id ?? d.modelID ?? ''), tin: num(tk.input), tout: num(tk.output) + num(tk.reasoning), cr: num(tk.cache?.read), cw: num(tk.cache?.write), own: c.own }
        if (!rows.call(thread, open.key, call)) continue
        rows.call(thread, open.key, { ...call, at: end })
        open.said = true
        touch(open, at)
        // one request is one stretch, however long the model took
        open.segs[open.segs.length - 1][1] = Math.max(open.segs[open.segs.length - 1][1], end)
        const tools: Any[] = old ? (parts?.all(m.id as string) ?? []).map((r) => JSON.parse(String(r.data))) : list(d.content).filter((x) => x?.type === 'tool')
        for (const [i, t] of tools.entries()) {
          const kind = toolKind(String(t.name ?? t.tool ?? ''))
          const key = `oc:${m.id}:${i}`
          const dated = { day: dayOf(at), est: 0 as const, own: c.own }
          rows.tool(thread, open.key, { key, kind, ...dated })
          const input = t.state?.input
          const f = input?.filePath ?? input?.path
          if (kind === 'edit' && typeof f === 'string' && t.state?.status === 'completed')
            rows.edit(thread, open.key, { key: `${key}#0`, file: f, added: lineCount(String(input.content ?? input.newString ?? '')), removed: lineCount(String(input.oldString ?? '')), ...dated })
        }
      }
      rows.turn(thread, open)
    }
  } finally {
    db.close()
  }
  return out
}

// ------------------------------------------------------------------ Jolty's transcripts: every engine, also after its own file is gone

/**
 * `answers`: the engine's own file of this conversation has been read. For Claude Code each answer is looked up there by its ids (its
 * files go after a month, and only the part that is left counts from them); the other engines keep all of theirs.
 * `actions`: that file gave the tool actions too.
 * Returns false when an answer ended just now and that file, read a moment before, does not have it yet: it is left for the next time
 * instead of being counted from both.
 */
export function transcript(rows: Rows, chat: { id: string; engine: string; profile: string }, items: Any[], answers: boolean, actions: boolean, now = Date.now()): boolean {
  let whole = true
  const thread = rows.thread(`j:${chat.id}`, chat.id, false, chat.engine, chat.profile)
  const claude = chat.engine === 'claude'
  let n = 0
  let cur: { key: string; at: number; ms: number; items: Any[] } | undefined
  const flush = (): void => {
    const t = cur
    cur = undefined
    if (!t?.items.some((i) => i.kind === 'assistant' || i.kind === 'tool' || i.kind === 'reasoning')) return
    let day: number | undefined
    if (claude)
      for (const i of t.items) {
        day = i.kind === 'tool' ? rows.known('tool', String(i.id)) : i.kind === 'assistant' || i.kind === 'reasoning' ? rows.known('call', String(i.id).replace(/:\d+$/, '')) : undefined
        if (day) break
      }
    const covered = claude ? day !== undefined : answers
    if (!covered && answers && t.at && now - (t.at + t.ms) < SILENCE) {
      whole = false
      return
    }
    day ??= t.at ? dayOf(t.at + t.ms) : undefined
    rows.heard(thread, { key: t.key, at: t.at, ms: t.ms, day, covered, n: n++ })
    if (actions && !claude) return
    const dated = { day, est: day ? (2 as const) : (1 as const), own: 1 }
    for (const i of t.items) {
      if (i.kind !== 'tool' || !i.id) continue
      const key = String(i.id).length >= 16 ? String(i.id) : `${chat.id}:${i.id}`
      const diffs = list(i.diffs)
      rows.tool(thread, t.key, { key, kind: diffs.length ? 'edit' : toolKind(String(i.name ?? ''), i.command), ...dated })
      if (i.status !== 'done') continue
      for (const [k, f] of diffs.entries()) {
        const [added, removed] = plusMinus(String(f?.diff ?? '').split('\n'))
        rows.edit(thread, t.key, { key: `${key}#${k}`, file: String(f?.path ?? ''), added, removed, ...dated })
      }
    }
  }
  for (const i of items) {
    if (i?.kind === 'user') {
      flush()
      cur = { key: `j:${i.id}`, at: num(i.at), ms: 0, items: [] }
    } else if (i) {
      cur ??= { key: `j:${chat.id}:0`, at: 0, ms: 0, items: [] }
      cur.items.push(i)
      if (i.kind === 'assistant') cur.ms += num(i.turn?.ms)
    }
  }
  flush()
  return whole
}

// ------------------------------------------------------------------ where the files are

const dir = (p: string): fs.Dirent[] => {
  try {
    return fs.readdirSync(p, { withFileTypes: true })
  } catch {
    return []
  }
}

/** The conversations of a Claude Code folder and, next to each, the agents it started. Links are not followed. */
export function claudeFiles(projects: string): { file: string; session: string; sub: boolean }[] {
  const out: { file: string; session: string; sub: boolean }[] = []
  const agents = (p: string, session: string, depth: number): void => {
    for (const e of dir(p)) {
      if (e.isDirectory() && depth < 4) agents(path.join(p, e.name), session, depth + 1)
      else if (e.isFile() && /^agent-.*\.jsonl$/.test(e.name)) out.push({ file: path.join(p, e.name), session, sub: true })
    }
  }
  for (const proj of dir(projects)) {
    if (!proj.isDirectory()) continue
    for (const e of dir(path.join(projects, proj.name))) {
      const at = path.join(projects, proj.name, e.name)
      if (e.isFile() && e.name.endsWith('.jsonl')) out.push({ file: at, session: e.name.slice(0, -6), sub: false })
      else if (e.isDirectory()) agents(path.join(at, 'subagents'), e.name, 0)
    }
  }
  return out
}

export function codexFiles(home: string): { file: string; session: string }[] {
  const out: { file: string; session: string }[] = []
  const walk = (p: string, depth: number): void => {
    for (const e of dir(p)) {
      if (e.isDirectory() && depth < 5) walk(path.join(p, e.name), depth + 1)
      const id = e.isFile() && /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl(\.zst)?$/.exec(e.name)?.[1]
      if (id) out.push({ file: path.join(p, e.name), session: id })
    }
  }
  for (const d of ['sessions', 'archived_sessions']) walk(path.join(home, d), 0)
  return out
}
