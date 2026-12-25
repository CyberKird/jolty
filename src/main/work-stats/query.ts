// The Usage page's numbers out of the index (db.ts).
import type { EngineKind } from '@shared/types'
import { addDays, dayOf, dayStart, rangeStart, type ToolKind, type WorkCount, type WorkDay, type WorkModel, type WorkProject, type WorkRange, type WorkStats, type WorkTokens } from '@shared/work-stats'
import type { Db } from './db'
import { SILENCE } from './read'

const noTokens = (): WorkTokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
const nothing = (): WorkCount => ({ tokens: noTokens(), turns: 0, actions: 0, agentMs: 0 })

type T4 = { tin: number; tout: number; cr: number; cw: number }
function add(to: WorkCount, t: T4): void {
  to.tokens.input += t.tin
  to.tokens.output += t.tout
  to.tokens.cacheRead += t.cr
  to.tokens.cacheWrite += t.cw
}

interface Piece {
  s: number
  e: number
  chat: string | null
  engine: string
  model: string
}

/** Cuts stretches at local midnights. */
function byDay(list: Piece[]): Map<number, Piece[]> {
  const out = new Map<number, Piece[]>()
  for (const p of list) {
    for (let s = p.s; s < p.e; ) {
      const day = dayOf(s)
      const e = Math.min(p.e, dayStart(day, 1))
      const there = out.get(day)
      if (there) there.push({ ...p, s, e })
      else out.set(day, [{ ...p, s, e }])
      s = e
    }
  }
  return out
}

/** Time with one or more, with two or more at work, and the most at once. */
export function overlap(list: { s: number; e: number }[]): { wall: number; parallel: number; peak: number } {
  const marks = list.flatMap((p) => [[p.s, 1], [p.e, -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out = { wall: 0, parallel: 0, peak: 0 }
  let n = 0
  let last = 0
  for (const [at, step] of marks) {
    if (n >= 1) out.wall += at - last
    if (n >= 2) out.parallel += at - last
    n += step
    last = at
    out.peak = Math.max(out.peak, n)
  }
  return out
}

/** `outside`: also what imported conversations did before they came to Jolty. */
export function query(db: Db, range: WorkRange, outside: boolean, now = Date.now()): WorkStats {
  const today = dayOf(now)
  const from = rangeStart(range, today)
  const yearFrom = addDays(today, -370)
  const inRange = (day: number): boolean => day >= from && day <= today
  const who = outside ? '' : 'AND x.own=1'

  const days = new Map<number, WorkDay>()
  const dayAt = (day: number): WorkDay => {
    let d = days.get(day)
    if (!d) days.set(day, (d = { day, wallMs: 0, ...nothing() }))
    return d
  }
  const projects = new Map<string, WorkProject & { ids: Set<string> }>()
  const models = new Map<string, WorkModel>()
  const pathOf = new Map(db.prepare('SELECT id, project, child FROM chat').all().map((c) => [String(c.id), { path: String(c.project ?? ''), child: Number(c.child) }]))
  const chats = new Set<string>()
  const projectAt = (chat: string | null): WorkProject => {
    const path = (chat && pathOf.get(chat)?.path) || ''
    const key = path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    let p = projects.get(key)
    if (!p) projects.set(key, (p = { path, chats: 0, added: 0, removed: 0, ids: new Set(), ...nothing() }))
    if (chat && chat !== '?') {
      p.ids.add(chat)
      chats.add(chat)
    }
    return p
  }
  const modelAt = (engine: string, model: string): WorkModel => {
    const key = `${engine}|${model}`
    let m = models.get(key)
    if (!m) models.set(key, (m = { engine: engine as EngineKind, model, costUsd: 0, ...nothing() }))
    return m
  }
  const total: WorkStats['total'] = {
    ...nothing(), wallMs: 0, parallelMs: 0, peak: 0, estimatedMs: 0, chats: 0, children: 0, subagents: 0, files: 0, added: 0, removed: 0, costUsd: 0, activeDays: 0, recordedTurns: 0, recordedTokens: 0, datedActions: 0
  }

  // tokens: the requests in the engines' files...
  const calls = db
    .prepare(`SELECT x.day day, t.chat chat, t.engine engine, x.model model, SUM(x.tin) tin, SUM(x.tout) tout, SUM(x.cr) cr, SUM(x.cw) cw FROM call x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL ${who} GROUP BY 1,2,3,4`)
    .all() as unknown as (T4 & { day: number; chat: string; engine: string; model: string })[]
  for (const c of calls) {
    add(dayAt(c.day), c)
    if (!inRange(c.day)) continue
    add(projectAt(c.chat), c)
    add(modelAt(c.engine, c.model), c)
  }
  // ... and the recorded lines: all of one whose file is gone, only the rest of the others
  const recs = db
    .prepare('SELECT ts, day, engine, model, tin, tout, cr, cw, cost, helper, chat, turn, claimed, xin, xout, xcr, xcw, (SELECT t.chat FROM turn u JOIN thread t ON t.id=u.thread WHERE u.key=rec.turn) at, EXISTS(SELECT 1 FROM span s WHERE s.turn=rec.turn) timed FROM rec ORDER BY ts')
    .all() as unknown as (T4 & { ts: number; day: number; engine: string; model: string; cost: number; helper: number; chat: string | null; turn: string | null; claimed: number; xin: number; xout: number; xcr: number; xcw: number; at: string | null; timed: number })[]
  const guessed: Piece[] = []
  let prev = 0
  for (const r of recs) {
    const t = r.claimed ? { tin: r.xin, tout: r.xout, cr: r.xcr, cw: r.xcw } : r
    const chat = r.at ?? r.chat
    const d = dayAt(r.day)
    add(d, t)
    if (!r.helper) d.turns++
    if (!r.helper && !r.timed) {
      // no file says when this answer began: like the old count did, answers close to each other are one stretch of work
      if (prev && r.ts - prev <= SILENCE && r.ts > prev) guessed.push({ s: prev, e: r.ts, chat, engine: r.engine, model: r.model })
      prev = r.ts
    }
    if (!inRange(r.day)) continue
    const p = projectAt(chat)
    const m = modelAt(r.engine, r.model)
    add(p, t)
    add(m, t)
    m.costUsd += r.cost
    total.costUsd += r.cost
    if (!r.helper) {
      p.turns++
      m.turns++
    }
    if (!r.claimed) {
      if (!r.helper) total.recordedTurns++
      total.recordedTokens += r.tin + r.tout + r.cr + r.cw
    }
  }
  // answers no line was written for: stopped ones, and those that ran elsewhere. One without a line and without a time (est 1) is most
  // often a message sent into an answer that was still going on, so it is not counted as another answer
  const turns = db
    .prepare(
      `SELECT x.day day, t.chat chat, t.engine engine, COALESCE((SELECT c.model FROM call c WHERE c.thread=x.thread AND c.turn=x.key LIMIT 1), h.model, '') model, COUNT(*) n
       FROM turn x JOIN thread t ON t.id=x.thread LEFT JOIN chat h ON h.id=t.chat WHERE t.chat IS NOT NULL AND t.sub=0 AND x.covered=0 AND x.rec IS NULL AND x.day IS NOT NULL AND x.est<>1 ${who} GROUP BY 1,2,3,4`
    )
    .all() as { day: number; chat: string; engine: string; model: string; n: number }[]
  for (const u of turns) {
    dayAt(u.day).turns += u.n
    if (!inRange(u.day)) continue
    projectAt(u.chat).turns += u.n
    modelAt(u.engine, u.model).turns += u.n
  }

  const kinds: Partial<Record<ToolKind, number>> = {}
  const tools = db
    .prepare(`SELECT x.day day, t.chat chat, x.kind kind, COUNT(*) n, SUM(x.est=1) est FROM tool x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL AND x.day IS NOT NULL ${who} GROUP BY 1,2,3`)
    .all() as { day: number; chat: string; kind: ToolKind; n: number; est: number }[]
  for (const a of tools) {
    dayAt(a.day).actions += a.n
    if (!inRange(a.day)) continue
    projectAt(a.chat).actions += a.n
    kinds[a.kind] = (kinds[a.kind] ?? 0) + a.n
    total.datedActions += a.est
  }
  const toolModels = db
    .prepare(`SELECT t.engine engine, COALESCE(c.model, r.model, h.model, '') model, COUNT(*) n FROM tool x JOIN thread t ON t.id=x.thread LEFT JOIN (SELECT turn, MAX(model) model FROM call GROUP BY turn) c ON c.turn=x.turn
       LEFT JOIN turn u ON u.key=x.turn LEFT JOIN rec r ON r.id=u.rec LEFT JOIN chat h ON h.id=t.chat WHERE t.chat IS NOT NULL AND x.day BETWEEN ? AND ? ${who} GROUP BY 1,2`)
    .all(from, today) as { engine: string; model: string; n: number }[]
  for (const a of toolModels) modelAt(a.engine, a.model).actions += a.n

  const edits = db
    .prepare(`SELECT t.chat chat, SUM(x.added) added, SUM(x.removed) removed FROM edit x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL AND x.day BETWEEN ? AND ? ${who} GROUP BY 1`)
    .all(from, today) as { chat: string; added: number; removed: number }[]
  for (const e of edits) {
    const p = projectAt(e.chat)
    p.added += e.added
    p.removed += e.removed
    total.added += e.added
    total.removed += e.removed
  }
  const one = (sql: string, ...args: number[]): number => Number((db.prepare(sql).get(...args) as { n: number }).n)
  total.files = one(`SELECT COUNT(DISTINCT x.file) n FROM edit x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL AND x.day BETWEEN ? AND ? ${who}`, from, today)
  total.subagents = one(`SELECT COUNT(DISTINCT x.thread) n FROM call x JOIN thread t ON t.id=x.thread WHERE t.sub=1 AND t.chat IS NOT NULL AND x.day BETWEEN ? AND ? ${who}`, from, today)

  // time
  const spans = db
    .prepare(`SELECT x.s s, x.e e, t.chat chat, t.engine engine, COALESCE((SELECT c.model FROM call c WHERE c.thread=x.thread AND c.turn=x.turn LIMIT 1), h.model, '') model FROM span x JOIN thread t ON t.id=x.thread LEFT JOIN chat h ON h.id=t.chat WHERE t.chat IS NOT NULL ${who}`)
    .all() as unknown as Piece[]
  const estimated = byDay(guessed)
  const measured = byDay(spans)
  for (const [map, est] of [[measured, false], [estimated, true]] as const)
    for (const [day, list] of map) {
      const d = dayAt(day)
      for (const p of list) {
        const ms = p.e - p.s
        d.agentMs += ms
        if (!inRange(day)) continue
        if (est) total.estimatedMs += ms
        projectAt(p.chat).agentMs += ms
        modelAt(p.engine, p.model).agentMs += ms
      }
    }
  for (const day of new Set([...measured.keys(), ...estimated.keys()])) {
    const real = measured.get(day) ?? []
    const o = overlap([...real, ...(estimated.get(day) ?? [])])
    dayAt(day).wallMs = o.wall
    if (!inRange(day)) continue
    // who worked at the same time is only known for the measured part
    const p = overlap(real)
    total.wallMs += o.wall
    total.parallelMs += p.parallel
    total.peak = Math.max(total.peak, p.peak)
  }

  const busy = (d: WorkDay): boolean => d.turns > 0 || d.actions > 0 || d.agentMs > 0 || d.tokens.input + d.tokens.output + d.tokens.cacheRead + d.tokens.cacheWrite > 0
  const all = [...days.values()].filter((d) => d.day <= today && busy(d)).sort((a, b) => a.day - b.day)
  const shown = all.filter((d) => inRange(d.day))
  for (const d of shown) {
    add(total, { tin: d.tokens.input, tout: d.tokens.output, cr: d.tokens.cacheRead, cw: d.tokens.cacheWrite })
    total.turns += d.turns
    total.actions += d.actions
    total.agentMs += d.agentMs
  }
  total.activeDays = shown.length
  total.chats = chats.size
  for (const id of chats) if (pathOf.get(id)?.child) total.children++

  const far = db
    .prepare('SELECT COUNT(DISTINCT t.chat) chats, SUM(x.tin+x.tout+x.cr+x.cw) tokens FROM call x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL AND x.own=0 AND x.day BETWEEN ? AND ?')
    .get(from, today) as { chats: number; tokens: number | null }
  const farTurns = one('SELECT COUNT(*) n FROM turn x JOIN thread t ON t.id=x.thread WHERE t.chat IS NOT NULL AND t.sub=0 AND x.covered=0 AND x.est<>1 AND x.own=0 AND x.day BETWEEN ? AND ?', from, today)

  const size = (c: WorkCount): number => c.tokens.input + c.tokens.output + c.tokens.cacheRead + c.tokens.cacheWrite
  return {
    range,
    total,
    kinds,
    days: shown,
    year: all.filter((d) => d.day >= yearFrom),
    projects: [...projects.values()].map(({ ids, ...p }) => ({ ...p, chats: ids.size })).sort((a, b) => b.agentMs - a.agentMs || size(b) - size(a)),
    models: [...models.values()].filter((m) => m.turns || size(m) || m.agentMs).sort((a, b) => size(b) - size(a)),
    since: all[0]?.day,
    outside: { chats: far.chats, turns: farTurns, tokens: far.tokens ?? 0 }
  }
}
