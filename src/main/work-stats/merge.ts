// Brings the index of a restored backup into this PC's own (backup/vault-apply.ts leaves it in work-stats/ as incoming-<time>.db, next to
// a note of the PC it comes from). Row by row and by the engines' ids: what is only there comes in, what is in both stays one row with the
// fuller numbers, and nothing that is here is taken away. Runs on the counting thread, before anything is read.
import fs from 'fs'
import path from 'path'
import { pathMapper } from '../backup/vault-apply'
import type { Origin } from '../backup/vault-format'
import { flush, folder, getMeta, inOne, SCHEMA_VERSION, setMeta, type Db } from './db'
import { matchThread } from './settle'

/** What the restore left: the note is always there, the index only when the backup had one. */
export function incoming(data: string): { note: string; db?: string }[] {
  const dir = folder(data)
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((n) => /^incoming-\d+\.json$/.test(n))
    .sort()
    .map((n) => {
      const db = path.join(dir, n.replace(/json$/, 'db'))
      return { note: path.join(dir, n), ...(fs.existsSync(db) && { db }) }
    })
}

/** Takes in every restored index; returns what went wrong, for the log. */
export function mergeIncoming(db: Db, data: string, home: string): string[] {
  const troubles: string[] = []
  for (const it of incoming(data)) {
    let origin: Origin | undefined
    try {
      origin = (JSON.parse(fs.readFileSync(it.note, 'utf8')) as { origin?: Origin }).origin
    } catch {
      // without the note the folders keep the names they had
    }
    if (it.db) {
      try {
        if (!mergeOne(db, it.db, origin ? pathMapper(origin, home, data) : (s) => s)) {
          troubles.push('the restored index is from a newer Jolty: it waits for the update')
          continue
        }
      } catch (err) {
        if (!/damaged|malformed|not a database|corrupt|no such (table|column)/i.test(String(err))) {
          // locked, no room: the next start tries again
          troubles.push(`restored index: ${err instanceof Error ? err.message : String(err)}`)
          continue
        }
        fs.renameSync(it.db, `${it.db}.damaged`)
        troubles.push('the restored index is damaged and was put aside')
      }
    }
    // the restored files are other files under the same names: all are gone through again, and the ids keep that from counting twice
    inOne(db, () => {
      db.exec('DELETE FROM file')
      setMeta(db, 'usagePos', '0')
    })
    flush(db)
    // only now that it is on the disk; the backup still has its own copy
    if (it.db) fs.rmSync(it.db, { force: true })
    fs.rmSync(it.note, { force: true })
  }
  return troubles
}

function mergeOne(db: Db, file: string, map: (s: string) => string): boolean {
  flush(db)
  db.prepare('ATTACH ? AS inc').run(file)
  try {
    if ((db.prepare('PRAGMA inc.quick_check(1)').get() as { quick_check: string }).quick_check !== 'ok') throw new Error('damaged')
    const version = Number((db.prepare("SELECT v FROM inc.meta WHERE k='schema'").get() as { v: string } | undefined)?.v)
    if (version > SCHEMA_VERSION) return false
    inOne(db, () => rows(db, map))
    flush(db)
    return true
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.exec('DROP TABLE IF EXISTS temp.tmap; DROP TABLE IF EXISTS temp.rmap; DROP TABLE IF EXISTS temp.longer')
    db.exec('DETACH inc')
  }
}

function rows(db: Db, map: (s: string) => string): void {
  const chat = db.prepare('INSERT INTO chat VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET created=MIN(created,excluded.created), updated=MAX(updated,excluded.updated)')
  for (const c of db.prepare('SELECT * FROM inc.chat').all() as Record<string, string | number | null>[]) chat.run(c.id, map(String(c.project ?? '')), c.engine, c.profile, c.model, c.created, c.updated, c.child)

  // the numbers threads and recorded lines have here
  db.exec(`
    INSERT INTO thread(key,chat,sub,engine,profile) SELECT key,chat,sub,engine,profile FROM inc.thread WHERE true
      ON CONFLICT(key) DO UPDATE SET chat=CASE WHEN chat IS NULL OR chat='?' THEN COALESCE(excluded.chat,chat) ELSE chat END;
    CREATE TEMP TABLE tmap(old INTEGER PRIMARY KEY, id INTEGER);
    INSERT INTO tmap SELECT i.id, t.id FROM inc.thread i JOIN main.thread t ON t.key=i.key;
    CREATE TEMP TABLE rmap(old INTEGER PRIMARY KEY, id INTEGER, fresh INTEGER);
  `)
  // a line of usage.jsonl has no id of its own: the same moment, account and tokens are the same line. Twins inside one file pair up in order
  const mine = new Map<string, number[]>()
  const key = (r: Record<string, unknown>): string => [r.ts, r.profile, r.engine, r.tin, r.tout, r.cr, r.cw, r.helper].join('|')
  for (const r of db.prepare('SELECT * FROM main.rec ORDER BY id DESC').all()) {
    const k = key(r)
    const there = mine.get(k)
    if (there) there.push(Number(r.id))
    else mine.set(k, [Number(r.id)])
  }
  let next = Number((db.prepare('SELECT COALESCE(MAX(id),-1) n FROM main.rec').get() as { n: number }).n) + 1
  const link = db.prepare('INSERT INTO rmap VALUES(?,?,?)')
  for (const r of db.prepare('SELECT * FROM inc.rec ORDER BY id').all()) {
    const twin = mine.get(key(r))?.pop()
    link.run(Number(r.id), twin ?? next++, twin === undefined ? 1 : 0)
  }

  db.exec(`
    INSERT INTO main.rec SELECT m.id,ts,day,profile,engine,model,tin,tout,cr,cw,cost,helper,chat,turn,claimed,xin,xout,xcr,xcw FROM inc.rec r JOIN rmap m ON m.old=r.id WHERE m.fresh=1;
    -- a line that had found no answer here, or only a likely one, takes the one the backup found in the engine's file
    UPDATE main.rec SET turn=i.turn, claimed=i.claimed, model=i.model, chat=COALESCE(main.rec.chat,i.chat)
      FROM (SELECT m.id id, r.turn turn, r.claimed claimed, r.model model, r.chat chat FROM inc.rec r JOIN rmap m ON m.old=r.id WHERE m.fresh=0 AND r.turn IS NOT NULL) i
      WHERE main.rec.id=i.id AND main.rec.claimed=0 AND (i.claimed=1 OR main.rec.turn IS NULL);

    INSERT INTO main.call SELECT c.key,t.id,c.turn,c.s,c.e,c.day,c.model,c.tin,c.tout,c.cr,c.cw,c.own,m.id FROM inc.call c JOIN tmap t ON t.old=c.thread LEFT JOIN rmap m ON m.old=c.rec WHERE true
      ON CONFLICT(key) DO UPDATE SET e=MAX(e,excluded.e), tin=MAX(tin,excluded.tin), tout=MAX(tout,excluded.tout), cr=MAX(cr,excluded.cr), cw=MAX(cw,excluded.cw), own=MAX(own,excluded.own),
        day=CASE WHEN rec IS NULL AND excluded.rec IS NOT NULL THEN excluded.day ELSE day END, rec=COALESCE(rec,excluded.rec);

    -- where the backup saw more of an answer, its stretches of work take the place of the shorter ones
    CREATE TEMP TABLE longer(turn TEXT PRIMARY KEY);
    INSERT INTO longer SELECT i.key FROM inc.turn i LEFT JOIN main.turn u ON u.key=i.key WHERE u.key IS NULL OR COALESCE(i.e,0)>COALESCE(u.e,0);
    INSERT INTO main.turn SELECT u.key,t.id,u.s,u.e,u.day,u.own,u.est,u.covered,u.n,m.id FROM inc.turn u JOIN tmap t ON t.old=u.thread LEFT JOIN rmap m ON m.old=u.rec WHERE true
      ON CONFLICT(key) DO UPDATE SET s=MIN(COALESCE(s,excluded.s),COALESCE(excluded.s,s)), e=MAX(COALESCE(e,excluded.e),COALESCE(excluded.e,e)), day=COALESCE(day,excluded.day),
        own=MAX(own,excluded.own), est=MIN(est,excluded.est), covered=MAX(covered,excluded.covered), rec=COALESCE(rec,excluded.rec);
    DELETE FROM main.span WHERE turn IN (SELECT turn FROM longer);
    INSERT INTO main.span SELECT s.turn,t.id,s.s,s.e,s.own FROM inc.span s JOIN longer l ON l.turn=s.turn JOIN tmap t ON t.old=s.thread;
    -- an answer of a transcript that turned out to be in an engine file has its time from there
    DELETE FROM main.span WHERE turn IN (SELECT key FROM main.turn WHERE covered=1);

    INSERT INTO main.tool SELECT x.key,t.id,x.turn,x.day,x.kind,x.own,x.est FROM inc.tool x JOIN tmap t ON t.old=x.thread WHERE true
      ON CONFLICT(key) DO UPDATE SET thread=excluded.thread, turn=excluded.turn, day=excluded.day, own=MAX(own,excluded.own), est=0 WHERE est>0 AND excluded.est=0;
    INSERT INTO main.edit SELECT x.key,t.id,x.turn,x.day,x.file,x.added,x.removed,x.own,x.est FROM inc.edit x JOIN tmap t ON t.old=x.thread WHERE true
      ON CONFLICT(key) DO UPDATE SET thread=excluded.thread, turn=excluded.turn, day=excluded.day, added=excluded.added, removed=excluded.removed, own=MAX(own,excluded.own), est=0 WHERE est>0 AND excluded.est=0;

    -- what a line had above its requests, now that some of them may have come in or grown
    UPDATE main.rec SET xin=MAX(0,tin-c.a), xout=MAX(0,tout-c.b), xcr=MAX(0,cr-c.c), xcw=MAX(0,cw-c.d)
      FROM (SELECT rec line, SUM(tin) a, SUM(tout) b, SUM(cr) c, SUM(cw) d FROM main.call WHERE rec IS NOT NULL GROUP BY rec) c WHERE c.line=main.rec.id AND main.rec.claimed=1;
    -- one whose requests all belong to other lines here is counted as it was written
    UPDATE main.rec SET claimed=0 WHERE claimed=1 AND id NOT IN (SELECT rec FROM main.call WHERE rec IS NOT NULL);
  `)
  if (!getMeta(db, 'updatedAt')) {
    const was = db.prepare("SELECT v FROM inc.meta WHERE k='updatedAt'").get() as { v: string } | undefined
    if (was) setMeta(db, 'updatedAt', was.v)
  }
  // requests from the backup that are the answer to a line only this PC has, and the other way round
  for (const t of db.prepare('SELECT DISTINCT thread FROM main.call WHERE rec IS NULL').all() as { thread: number }[]) matchThread(db, t.thread)
}
