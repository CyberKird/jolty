// The index of the work done: one small row for each model request, tool action, file change, answer and stretch of work, read from the
// engines' own conversation files, Jolty's transcripts and usage.jsonl. The rows stay when those files go (Claude Code deletes its own
// after a month), so a past day keeps its numbers. No text of a conversation is in here: ids, times, counts, folder names.
// It lives in <data>/work-stats and nothing here writes to a file it reads from.
import fs from 'fs'
import path from 'path'
import type { DatabaseSync } from 'node:sqlite'

export type Db = DatabaseSync

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS file(path TEXT PRIMARY KEY, stamp TEXT, pos INTEGER, state TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chat(id TEXT PRIMARY KEY, project TEXT, engine TEXT, profile TEXT, model TEXT, created INTEGER, updated INTEGER, child INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS thread(id INTEGER PRIMARY KEY, key TEXT UNIQUE, chat TEXT, sub INTEGER, engine TEXT, profile TEXT);
CREATE INDEX IF NOT EXISTS thread_chat ON thread(chat);
CREATE TABLE IF NOT EXISTS call(key TEXT PRIMARY KEY, thread INTEGER, turn TEXT, s INTEGER, e INTEGER, day INTEGER, model TEXT, tin INTEGER, tout INTEGER, cr INTEGER, cw INTEGER, own INTEGER, rec INTEGER) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS call_thread ON call(thread, e);
CREATE INDEX IF NOT EXISTS call_free ON call(e) WHERE rec IS NULL;
CREATE TABLE IF NOT EXISTS tool(key TEXT PRIMARY KEY, thread INTEGER, turn TEXT, day INTEGER, kind TEXT, own INTEGER, est INTEGER) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS tool_thread ON tool(thread);
CREATE INDEX IF NOT EXISTS tool_undated ON tool(turn) WHERE day IS NULL;
CREATE TABLE IF NOT EXISTS edit(key TEXT PRIMARY KEY, thread INTEGER, turn TEXT, day INTEGER, file TEXT, added INTEGER, removed INTEGER, own INTEGER, est INTEGER) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS edit_undated ON edit(turn) WHERE day IS NULL;
CREATE TABLE IF NOT EXISTS turn(key TEXT PRIMARY KEY, thread INTEGER, s INTEGER, e INTEGER, day INTEGER, own INTEGER, est INTEGER, covered INTEGER, n INTEGER, rec INTEGER) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS turn_undated ON turn(thread) WHERE day IS NULL;
CREATE TABLE IF NOT EXISTS span(turn TEXT, thread INTEGER, s INTEGER, e INTEGER, own INTEGER);
CREATE INDEX IF NOT EXISTS span_turn ON span(turn);
CREATE TABLE IF NOT EXISTS rec(id INTEGER PRIMARY KEY, ts INTEGER, day INTEGER, profile TEXT, engine TEXT, model TEXT, tin INTEGER, tout INTEGER, cr INTEGER, cw INTEGER, cost REAL, helper INTEGER, chat TEXT, turn TEXT, claimed INTEGER, xin INTEGER, xout INTEGER, xcr INTEGER, xcw INTEGER);
CREATE INDEX IF NOT EXISTS rec_free ON rec(ts) WHERE turn IS NULL;
`
// own: 1 when it ran through Jolty, 0 for a conversation brought in, as long as it still ran elsewhere
// est: 0 from the engine's own file, 2 from Jolty's transcript with its time, 1 its day is worked out from the conversation's dates
// turn.covered: the same answer is already counted from the engine's own file; turn.n: its place in Jolty's transcript
// thread.chat: '?' for a conversation Jolty ran and does not list any more, NULL for one it never had (not counted)
// rec: one line of usage.jsonl, numbered as they came in. `turn` is the answer it belongs to; with `claimed` its tokens are counted in the
// `call` rows that point back to it, and x.. is what it had above them

/** raised when an older Jolty could not read the tables any more */
export const SCHEMA_VERSION = 1

export const folder = (data: string): string => path.join(data, 'work-stats')

type Sqlite = typeof import('node:sqlite')
let lib: Sqlite | undefined
function sqlite(): Sqlite {
  if (lib) return lib
  // Node announces once that its sqlite is young; that line belongs in no log of ours
  const warn = process.emitWarning
  process.emitWarning = () => undefined
  try {
    // asked for at run time: the bundler does not know the module yet
    lib = process.getBuiltinModule('node:sqlite') as Sqlite
  } finally {
    process.emitWarning = warn
  }
  return lib
}

/** Another program's database, for reading only. */
export const openReadOnly = (file: string): Db => new (sqlite().DatabaseSync)(file, { readOnly: true })

function open(file: string): Db {
  const db = new (sqlite().DatabaseSync)(file)
  try {
    if ((db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok') throw new Error('damaged')
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-32000; PRAGMA wal_autocheckpoint=8000;')
    db.exec(SCHEMA)
    db.prepare("INSERT OR IGNORE INTO meta VALUES('schema',?)").run(String(SCHEMA_VERSION))
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

/** The numbers Jolty kept before this index existed, copied aside once: whatever this code does, they can be looked at as they were. */
function keepOld(data: string, dir: string): void {
  const kept = path.join(dir, 'before')
  if (fs.existsSync(kept)) return
  const part = `${kept}.part`
  fs.mkdirSync(part, { recursive: true })
  for (const f of ['usage.jsonl', 'use-time.json']) {
    try {
      fs.copyFileSync(path.join(data, f), path.join(part, f))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  fs.renameSync(part, kept)
}

/** Opens the index, makes it the first time, and puts the last good copy back when it is damaged (the damaged one stays next to it). */
export function openIndex(data: string): Db {
  const dir = folder(data)
  fs.mkdirSync(dir, { recursive: true })
  keepOld(data, dir)
  const at = path.join(dir, 'work.db')
  try {
    return open(at)
  } catch (err) {
    if (!/damaged|malformed|not a database|corrupt/i.test(String(err))) throw err
    const aside = `${at}.damaged-${Date.now()}`
    fs.renameSync(at, aside)
    for (const tail of ['-wal', '-shm']) if (fs.existsSync(at + tail)) fs.renameSync(at + tail, aside + tail)
    if (fs.existsSync(`${at}.bak`)) fs.copyFileSync(`${at}.bak`, at)
    return open(at)
  }
}

/** The second copy of the index: whole and closed, never the live file with half of its news in the -wal beside it. */
export const snapshotFile = (data: string): string => path.join(folder(data), 'work.db.bak')

/**
 * Made at most once a day: past days whose engine files are gone exist only in the index. This copy is also what the backup takes
 * (backup/vault-scope.ts); what happened since is still in the conversation files and usage.jsonl of the same backup.
 */
export function backupIndex(db: Db, data: string, now = Date.now()): void {
  const bak = snapshotFile(data)
  if (fs.existsSync(bak) && now - fs.statSync(bak).mtimeMs < 24 * 3600_000) return
  const part = `${bak}.part`
  fs.rmSync(part, { force: true })
  db.prepare('VACUUM INTO ?').run(part)
  fs.renameSync(part, bak)
}

export const getMeta = (db: Db, k: string): string | undefined => (db.prepare('SELECT v FROM meta WHERE k=?').get(k) as { v: string } | undefined)?.v
export const setMeta = (db: Db, k: string, v: string): void => void db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v)

/** All or nothing: after a crash in the middle the file is read again from where it was. */
export function inOne<T>(db: Db, work: () => T): T {
  if (!db.isTransaction) db.exec('BEGIN')
  db.exec('SAVEPOINT step')
  try {
    const out = work()
    db.exec('RELEASE step')
    return out
  } catch (err) {
    db.exec('ROLLBACK TO step; RELEASE step')
    throw err
  }
}

/** Onto the disk. Every few seconds, not after each file: on a slow disk a save takes longer than the reading. */
export function flush(db: Db): void {
  if (db.isTransaction) db.exec('COMMIT')
}
