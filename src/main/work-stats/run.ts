// Brings the index up to date: the first time through everything there is, later only through what grew. Each step is saved with the place
// it got to, so a closed app goes on from there. Runs on a thread of its own (worker.ts), without Electron.
import fs from 'fs'
import path from 'path'
import type { TurnUsage } from '@shared/types'
import { dayOf, type WorkRange, type WorkStats } from '@shared/work-stats'
import { backupIndex, flush, getMeta, inOne, openIndex, setMeta, type Db } from './db'
import { query } from './query'
import { claudeFiles, claudeLine, codexFiles, codexHead, codexLine, openCode, readLines, Rows, transcript, unpackLines, type LineState } from './read'
import { mergeIncoming } from './merge'
import { matchThread, settle } from './settle'

/** A conversation as Jolty lists it, without its title. */
export interface ChatIn {
  id: string
  /** what its engine calls it, now and on earlier accounts */
  engineIds: string[]
  project: string
  engine: string
  profile: string
  model?: string
  created: number
  updated: number
  child: boolean
}

export interface Roots {
  data: string
  /** the user's folder on this PC: a restored index names the folders of another one */
  home?: string
  /** Claude Code's `projects` folders, with the profile that owns each */
  claude: { dir: string; profile: string }[]
  /** Codex's home folders */
  codex: { dir: string; profile: string }[]
  opencode?: string
}

/** at most this much of a file at once: in between, the page gets its answers */
const STEP = 32e6
/** what was read is saved this often */
const SAVE_EVERY = 3000

const stampOf = (st: fs.Stats): string => `${Math.round(st.mtimeMs)}:${st.size}`

export class WorkIndex {
  readonly db: Db
  private rows: Rows
  private busy: Promise<void> | undefined
  private version = 0
  private saved = Date.now()
  private answers = new Map<string, { key: string; stats: WorkStats }>()
  progress: { done: number; total: number } | undefined

  /** `rest`: how long to pause after a step that took `ms` */
  constructor(private roots: Roots, private rest: (ms: number) => number = () => 0) {
    this.db = openIndex(roots.data)
    this.rows = new Rows(this.db)
  }

  stats(range: WorkRange, outside: boolean): WorkStats {
    const key = `${this.version}|${dayOf(Date.now())}`
    const at = `${range}|${outside}`
    let hit = this.answers.get(at)
    if (hit?.key !== key) this.answers.set(at, (hit = { key, stats: query(this.db, range, outside) }))
    const updatedAt = Number(getMeta(this.db, 'updatedAt')) || undefined
    return { ...hit.stats, updatedAt, ...(this.progress && !updatedAt && { progress: { ...this.progress } }) }
  }

  refresh(chats: ChatIn[]): Promise<void> {
    return (this.busy ??= this.run(chats).finally(() => (this.busy = undefined)))
  }

  close(): void {
    flush(this.db)
    this.db.close()
  }

  private async breathe(started: number): Promise<void> {
    this.version++
    if (Date.now() - this.saved > SAVE_EVERY) {
      flush(this.db)
      this.saved = Date.now()
    }
    await new Promise((r) => setTimeout(r, this.rest(Date.now() - started)))
  }

  private async run(chats: ChatIn[]): Promise<void> {
    this.troubles.push(...mergeIncoming(this.db, this.roots.data, this.roots.home ?? ''))
    this.recorded()
    const byEngineId = new Map<string, ChatIn>()
    for (const c of chats) for (const id of c.engineIds) byEngineId.set(id, c)
    inOne(this.db, () => {
      const put = this.db.prepare(
        'INSERT INTO chat VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET project=excluded.project, engine=excluded.engine, profile=excluded.profile, model=excluded.model, created=MIN(created,excluded.created), updated=MAX(updated,excluded.updated), child=excluded.child'
      )
      for (const c of chats) put.run(c.id, c.project, c.engine, c.profile, c.model ?? null, c.created, c.updated, c.child ? 1 : 0)
    })
    this.version++

    const seen = this.db.prepare('SELECT stamp, pos, state FROM file WHERE path=?')
    const known = (file: string): { stamp: string; pos: number; state: string } | undefined => seen.get(file) as never
    const dirs = new Set<string>()
    /** two profiles can share a folder through a link */
    const once = (dir: string): boolean => {
      try {
        const real = fs.realpathSync.native(dir).toLowerCase()
        return !dirs.has(real) && Boolean(dirs.add(real))
      } catch {
        return false
      }
    }
    const jobs: { file: string; stamp: string; born: number; run: () => boolean }[] = []
    const plan = (file: string, run: () => boolean): void => {
      try {
        const st = fs.statSync(file)
        const stamp = stampOf(st)
        if (known(file)?.stamp !== stamp) jobs.push({ file, stamp, born: Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs), run })
      } catch {
        // gone meanwhile
      }
    }
    for (const root of this.roots.claude)
      if (once(root.dir)) for (const f of claudeFiles(root.dir)) plan(f.file, () => this.claude(f, root.profile, byEngineId.get(f.session)))
    const hasTranscript = (id: string): boolean => fs.existsSync(path.join(this.roots.data, 'transcripts', `${id}.json`))
    for (const root of this.roots.codex)
      if (once(path.join(root.dir, 'sessions'))) for (const f of codexFiles(root.dir)) plan(f.file, () => this.codex(f, root.profile, byEngineId, hasTranscript))
    // the oldest first: when a conversation was forked, its requests belong to the one that made them
    jobs.sort((a, b) => a.born - b.born)

    const own = chats
      .map((c) => ({ c, file: path.join(this.roots.data, 'transcripts', `${c.id}.json`) }))
      .filter((x) => {
        try {
          return known(x.file)?.stamp !== stampOf(fs.statSync(x.file))
        } catch {
          return false
        }
      })
      .sort((a, b) => a.c.created - b.c.created)

    this.progress = { done: 0, total: jobs.length + own.length }
    const save = this.db.prepare('INSERT INTO file VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET stamp=excluded.stamp, pos=excluded.pos, state=excluded.state')
    for (const j of jobs) {
      for (let more = true; more; ) {
        const t = Date.now()
        try {
          more = inOne(this.db, () => {
            const left = j.run()
            if (!left) this.db.prepare('UPDATE file SET stamp=? WHERE path=?').run(j.stamp, j.file)
            return left
          })
        } catch (err) {
          // locked or damaged: the next time looks again
          this.trouble(j.file, err)
          more = false
        }
        await this.breathe(t)
      }
      this.progress.done++
    }
    if (this.roots.opencode && fs.existsSync(this.roots.opencode)) {
      const t = Date.now()
      try {
        inOne(this.db, () => this.openCode(chats, hasTranscript, save))
      } catch (err) {
        this.trouble(this.roots.opencode, err)
      }
      await this.breathe(t)
    }
    for (const { c, file } of own) {
      const t = Date.now()
      try {
        const stamp = stampOf(fs.statSync(file))
        const items: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
        inOne(this.db, () => {
          const read = Boolean(this.db.prepare("SELECT 1 FROM thread t JOIN turn u ON u.thread=t.id WHERE t.chat=? AND t.sub=0 AND t.key NOT LIKE 'j:%' LIMIT 1").get(c.id))
          const acted = read && Boolean(this.db.prepare("SELECT 1 FROM thread t JOIN tool x ON x.thread=t.id WHERE t.chat=? AND t.key NOT LIKE 'j:%' AND x.est=0 LIMIT 1").get(c.id))
          const whole = !Array.isArray(items) || transcript(this.rows, c, items, read, acted)
          save.run(file, whole ? stamp : '', 0, '')
        })
      } catch (err) {
        this.trouble(file, err)
      }
      this.progress.done++
      await this.breathe(t)
    }
    inOne(this.db, () => settle(this.db))
    inOne(this.db, () => setMeta(this.db, 'updatedAt', String(Date.now())))
    flush(this.db)
    this.progress = undefined
    this.version++
    try {
      backupIndex(this.db, this.roots.data)
    } catch (err) {
      // no room, or the backup is reading the last copy: that one stays, the next time makes a new one
      this.trouble('work.db.bak', err)
    }
  }

  /** what could not be read, for the log; the page says nothing wrong because of it, only less */
  troubles: string[] = []
  private trouble(file: string, err: unknown): void {
    if (this.troubles.length < 50) this.troubles.push(`${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`)
  }

  /** The new lines of usage.jsonl. The file only ever grows; how far it was read is kept. */
  private recorded(): void {
    const file = path.join(this.roots.data, 'usage.jsonl')
    if (!fs.existsSync(file)) return
    const from = Number(getMeta(this.db, 'usagePos')) || 0
    const size = fs.statSync(file).size
    // a restored backup can bring a shorter or another file: all of it is read again
    const head = getMeta(this.db, 'usageHead')
    const first = this.head(file)
    const start = size < from || (head !== undefined && head !== first) ? 0 : from
    inOne(this.db, () => {
      const put = this.db.prepare('INSERT INTO rec VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,0,0,0,0,0)')
      // read from the start again, or lines that came with a restored index: a line that is here already is told by what it says
      const twin = this.db.prepare('SELECT 1 FROM rec WHERE ts=? AND profile=? AND tout=? AND cr=? AND id<?')
      const begin = Number((this.db.prepare('SELECT COALESCE(MAX(id),-1) n FROM rec').get() as { n: number }).n) + 1
      let n = begin
      const pos = readLines(file, start, Infinity, () => true, (line) => {
        let u: TurnUsage
        try {
          u = JSON.parse(line) as TurnUsage
        } catch {
          return
        }
        if (!u || typeof u.ts !== 'number' || typeof u.profileId !== 'string') return
        const v = (x: unknown): number => (typeof x === 'number' && x > 0 ? Math.round(x) : 0)
        const cr = v(u.cacheReadTokens)
        const cw = v(u.cacheWriteTokens)
        // the first Codex lines had the cached tokens inside the input as well: the one proven double count there is
        const tin = u.engine === 'codex' && !u.netInput ? Math.max(0, v(u.inputTokens) - cr - cw) : v(u.inputTokens)
        if (!start && begin && twin.get(u.ts, u.profileId, v(u.outputTokens), cr, begin)) return
        put.run(n++, u.ts, dayOf(u.ts), u.profileId, u.engine, u.model || '', tin, v(u.outputTokens), cr, cw, typeof u.costUsd === 'number' && u.costUsd > 0 ? u.costUsd : 0, u.helper ? 1 : 0, u.sessionId ?? null)
      })
      setMeta(this.db, 'usagePos', String(pos))
      setMeta(this.db, 'usageHead', first)
    })
  }

  private head(file: string): string {
    const fd = fs.openSync(file, 'r')
    try {
      const b = Buffer.alloc(200)
      return b.toString('latin1', 0, fs.readSync(fd, b, 0, 200, 0)).split('\n')[0]
    } finally {
      fs.closeSync(fd)
    }
  }

  private state(file: string): { pos: number; st: LineState } {
    const was = this.db.prepare('SELECT pos, state FROM file WHERE path=?').get(file) as { pos: number; state: string } | undefined
    // shorter than it was: another file under the same name. Its rows have ids, so reading all of it again adds nothing twice
    if (!was || fs.statSync(file).size < was.pos) return { pos: 0, st: {} }
    return { pos: was.pos, st: was.state ? (JSON.parse(was.state) as LineState) : {} }
  }

  private keep(file: string, pos: number, st: LineState): boolean {
    this.db.prepare("INSERT INTO file VALUES(?,'',?,?) ON CONFLICT(path) DO UPDATE SET pos=excluded.pos, state=excluded.state").run(file, pos, JSON.stringify(st))
    return true
  }

  /** Reads on; true when there is more of it. */
  private claude(f: { file: string; session: string; sub: boolean }, profile: string, chat: ChatIn | undefined): boolean {
    const { pos, st } = this.state(f.file)
    const key = f.sub ? `cc:${f.session}/${path.basename(f.file, '.jsonl')}` : `cc:${f.session}`
    const thread = this.rows.thread(key, chat?.id, f.sub, 'claude', chat?.profile ?? profile)
    const a = Buffer.from('"type":"assistant"')
    const u = Buffer.from('"type":"user"')
    const to = readLines(f.file, pos, STEP, (b) => b.includes(a) || b.includes(u), (line) => claudeLine(this.rows, thread, key, line, st))
    return this.after(f.file, thread, pos, to, st)
  }

  private codex(f: { file: string; session: string }, profile: string, chats: Map<string, ChatIn>, hasTranscript: (id: string) => boolean): boolean {
    const { pos, st } = this.state(f.file)
    const key = `cx:${f.session}`
    let thread = 0
    const line = (l: string): void => {
      if (st.own === undefined) {
        Object.assign(st, codexHead(l))
        const chat = chats.get(st.parent ?? f.session)
        // the actions of a helper thread are in no transcript of Jolty's
        st.tools = Boolean(st.parent) || !chat || !hasTranscript(chat.id)
      }
      thread ||= this.codexThread(key, f.session, st, profile, chats)
      codexLine(this.rows, thread, key, l, st)
    }
    if (f.file.endsWith('.zst')) {
      unpackLines(f.file, line)
      return this.after(f.file, thread, 0, 0, st)
    }
    const to = readLines(f.file, pos, STEP, () => true, line)
    return this.after(f.file, thread, pos, to, st)
  }

  private codexThread(key: string, session: string, st: LineState, profile: string, chats: Map<string, ChatIn>): number {
    const chat = chats.get(st.parent ?? session)
    return this.rows.thread(key, chat?.id, Boolean(st.parent), 'codex', chat?.profile ?? profile)
  }

  private after(file: string, thread: number, from: number, to: number, st: LineState): boolean {
    // the answer still going on is counted as far as it got; the next reading writes it again, longer
    if (thread) {
      this.rows.turn(thread, st.open)
      matchThread(this.db, thread)
    }
    this.keep(file, to, st)
    return to > from && to < fs.statSync(file).size && to - from >= STEP / 2
  }

  private openCode(chats: ChatIn[], hasTranscript: (id: string) => boolean, save: ReturnType<Db['prepare']>): void {
    const file = this.roots.opencode!
    const was = this.db.prepare('SELECT state FROM file WHERE path=?').get(file) as { state: string } | undefined
    const mine = chats.filter((c) => c.engine === 'opencode').flatMap((c) => c.engineIds.map((id) => ({ chat: c.id, id, profile: c.profile, own: hasTranscript(c.id) ? (1 as const) : (0 as const) })))
    if (!mine.length) return
    save.run(file, '', 0, JSON.stringify(openCode(this.rows, file, mine, was ? (JSON.parse(was.state) as Record<string, number>) : {})))
  }
}
