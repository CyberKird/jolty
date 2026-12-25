// Puts the numbers Jolty wrote down at the end of each answer (usage.jsonl) together with what the conversation files say, so nothing is
// counted twice and nothing written down is lost. Every line of usage.jsonl ends in one of two ways:
//   claimed: the engine's file has the very same answer. The requests in the file are counted (they also name the exact model), on the day
//     the line gave, plus whatever the line had above them. So a day never ends up with less than it had.
//   not claimed: the file is gone. The line itself is counted, as it was recorded.
import { dayOf } from '@shared/work-stats'
import type { Db } from './db'

interface Rec {
  id: number
  ts: number
  day: number
  profile: string
  engine: string
  model: string
  tin: number
  tout: number
  cr: number
  cw: number
  chat: string | null
}
interface Free {
  key: string
  turn: string
  e: number
  model: string
  tin: number
  tout: number
  cr: number
  cw: number
  thread: number
}

/** an engine writes its file up to this much after Jolty heard the answer end */
const LATE = 3000
/** and Jolty hears the end up to this much after the last request (hooks run in between) */
const EARLY = 3 * 60_000

function claim(db: Db, rec: Rec, calls: Free[]): void {
  const sum = (k: 'tin' | 'tout' | 'cr' | 'cw'): number => calls.reduce((n, c) => n + c[k], 0)
  const more = (k: 'tin' | 'tout' | 'cr' | 'cw'): number => Math.max(0, rec[k] - sum(k))
  const last = calls[calls.length - 1]
  const mark = db.prepare('UPDATE call SET rec=?, day=?, own=1 WHERE key=?')
  for (const c of calls) mark.run(rec.id, rec.day, c.key)
  db.prepare('UPDATE turn SET rec=?, day=?, own=1 WHERE key=?').run(rec.id, rec.day, last.turn)
  db.prepare('UPDATE span SET own=1 WHERE turn=?').run(last.turn)
  // deleted from Jolty's list, but it ran here
  db.prepare("UPDATE thread SET chat='?' WHERE id=? AND chat IS NULL").run(last.thread)
  db.prepare('UPDATE rec SET turn=?, claimed=1, model=?, xin=?, xout=?, xcr=?, xcw=? WHERE id=?').run(last.turn, last.model || rec.model, more('tin'), more('tout'), more('cr'), more('cw'), rec.id)
}

/** The lines whose tokens are exactly those of consecutive requests at the end of an answer in this thread. */
export function matchThread(db: Db, thread: number): void {
  const t = db.prepare('SELECT engine, chat, sub FROM thread WHERE id=?').get(thread) as { engine: string; chat: string | null; sub: number } | undefined
  if (!t || t.sub) return
  const calls = db.prepare('SELECT key, turn, e, model, tin, tout, cr, cw, thread FROM call WHERE thread=? AND rec IS NULL ORDER BY e').all(thread) as unknown as Free[]
  if (!calls.length) return
  const recs = db
    .prepare('SELECT id, ts, day, profile, engine, model, tin, tout, cr, cw, chat FROM rec WHERE turn IS NULL AND helper=0 AND engine=? AND ts BETWEEN ? AND ? ORDER BY ts')
    .all(t.engine, calls[0].e - LATE, calls[calls.length - 1].e + EARLY) as unknown as Rec[]
  let from = 0
  for (const r of recs) {
    if (r.chat && t.chat && r.chat !== t.chat) continue
    if (!r.cr && !r.tin) continue
    let end = calls.length - 1
    while (end >= from && calls[end].e > r.ts + LATE) end--
    for (let i = end; i >= from && calls[i].e >= r.ts - EARLY; i--) {
      let cr = 0
      let tin = 0
      let j = i
      let hit = false
      for (; j >= from; j--) {
        cr += calls[j].cr
        tin += calls[j].tin
        if (cr > r.cr || tin > r.tin) break
        if (cr === r.cr && tin === r.tin) {
          hit = true
          break
        }
      }
      if (!hit) continue
      claim(db, r, calls.slice(j, i + 1))
      from = i + 1
      break
    }
  }
}

/** Answers the engine reported otherwise than its file has them (stopped, an error on the way): the one that ended at that moment. */
function matchNear(db: Db, now: number): void {
  const recs = db.prepare('SELECT id, ts, day, profile, engine, model, tin, tout, cr, cw, chat FROM rec WHERE turn IS NULL AND helper=0 AND ts<? ORDER BY ts').all(now - 60_000) as unknown as Rec[]
  const near = db.prepare(
    'SELECT c.key, c.turn, c.e, c.thread, t.chat chat FROM call c JOIN thread t ON t.id=c.thread WHERE c.rec IS NULL AND c.e BETWEEN ? AND ? AND t.sub=0 AND t.engine=? ORDER BY c.e DESC LIMIT 20'
  )
  const same = db.prepare('SELECT key, turn, e, model, tin, tout, cr, cw, thread FROM call WHERE thread=? AND turn=? AND rec IS NULL AND e<=? ORDER BY e')
  for (const r of recs) {
    const empty = !(r.tin + r.tout + r.cr + r.cw)
    for (const c of near.all(r.ts - 15_000, r.ts + LATE, r.engine) as { turn: string; thread: number; chat: string | null }[]) {
      if (r.chat && c.chat && r.chat !== c.chat) continue
      const calls = same.all(c.thread, c.turn, r.ts + LATE) as unknown as Free[]
      const sum = calls.reduce((n, x) => n + x.tin + x.tout + x.cr + x.cw, 0)
      const all = r.tin + r.tout + r.cr + r.cw
      // with tokens on both sides they have to be about the same, or it is another conversation that ended at that moment
      if (!calls.length || (!empty && (sum > all * 1.5 || sum < all * 0.5))) continue
      claim(db, r, calls)
      break
    }
  }
}

interface Heard {
  key: string
  n: number
  e: number | null
  covered: number
}

/**
 * Answers known only from Jolty's transcripts. New ones have their time; older ones have none, so each is paired with a line written by
 * the same account while the conversation was alive. That gives its day, and gives the line its project. Marked as worked out (est).
 */
function placeHeard(db: Db): void {
  const link = db.prepare('UPDATE rec SET turn=?, claimed=0, chat=? WHERE id=?')
  const place = db.prepare('UPDATE turn SET day=?, rec=? WHERE key=?')
  const timed = db
    .prepare("SELECT u.key key, u.e e, t.chat chat, t.profile profile FROM turn u JOIN thread t ON t.id=u.thread WHERE u.rec IS NULL AND u.covered=0 AND u.est=2 AND u.e IS NOT NULL AND t.key LIKE 'j:%'")
    .all() as { key: string; e: number; chat: string; profile: string }[]
  const close = db.prepare('SELECT id, day FROM rec WHERE turn IS NULL AND helper=0 AND profile=? AND ts BETWEEN ? AND ? ORDER BY ABS(ts-?) LIMIT 1')
  for (const u of timed) {
    const r = close.get(u.profile, u.e - 15_000, u.e + 15_000, u.e) as { id: number; day: number } | undefined
    if (!r) continue
    link.run(u.key, u.chat, r.id)
    place.run(r.day, r.id, u.key)
  }

  const chats = db
    .prepare(
      `SELECT DISTINCT t.id thread, c.id chat, c.profile profile, c.engine engine, c.model model, c.created created, c.updated updated
       FROM turn u JOIN thread t ON t.id=u.thread JOIN chat c ON c.id=t.chat WHERE u.day IS NULL ORDER BY c.updated-c.created, c.updated`
    )
    .all() as { thread: number; chat: string; profile: string; engine: string; model: string | null; created: number; updated: number }[]
  const open = db.prepare('SELECT key, n, e, covered FROM turn WHERE thread=? AND day IS NULL ORDER BY n')
  const free = db.prepare('SELECT id, ts, day, model FROM rec WHERE turn IS NULL AND helper=0 AND profile=? AND engine=? AND ts BETWEEN ? AND ? ORDER BY ts')
  const freeAny = db.prepare('SELECT id, ts, day, model FROM rec WHERE turn IS NULL AND helper=0 AND engine=? AND ts BETWEEN ? AND ? ORDER BY ts')
  // a conversation brought in is older than its first message here
  const first = (db.prepare('SELECT MIN(ts) n FROM rec').get() as { n: number | null }).n ?? 0
  const engineDays = db.prepare("SELECT u.day day FROM turn u JOIN thread t ON t.id=u.thread WHERE t.chat=? AND t.sub=0 AND t.key NOT LIKE 'j:%' AND u.day IS NOT NULL ORDER BY u.s")
  for (const c of chats) {
    c.created = Math.min(Math.max(c.created, first), Math.max(c.updated, c.created))
    const turns = open.all(c.thread) as unknown as Heard[]
    const own = turns.filter((t) => !t.covered)
    let lines = own.length ? (free.all(c.profile, c.engine, c.created - 60_000, c.updated + 120_000) as { id: number; ts: number; day: number; model: string }[]) : []
    const sameModel = lines.filter((l) => l.model === c.model)
    if (sameModel.length >= own.length) lines = sameModel
    // it ran on an account that is gone and was moved to another one since
    if (!lines.length && own.length) lines = (freeAny.all(c.engine, c.created - 60_000, c.updated + 120_000) as typeof lines).filter((l) => l.model === c.model)
    const k = Math.min(own.length, lines.length)
    // the first and the last answer of a conversation sit at its two dates, the others in between
    own.slice(own.length - k).forEach((t, i) => {
      const l = lines[k === 1 ? lines.length - 1 : Math.round((i * (lines.length - 1)) / (k - 1))]
      link.run(t.key, c.chat, l.id)
      place.run(l.day, l.id, t.key)
    })
    const done = new Set(own.slice(own.length - k).map((t) => t.key))
    const known = engineDays.all(c.chat) as { day: number }[]
    turns.forEach((t, i) => {
      if (done.has(t.key)) return
      const at = turns.length > 1 ? i / (turns.length - 1) : 1
      place.run(known.length ? known[Math.round(at * (known.length - 1))].day : dayOf(c.created + (c.updated - c.created) * at), null, t.key)
    })
  }
  for (const table of ['tool', 'edit']) db.exec(`UPDATE ${table} SET day=(SELECT u.day FROM turn u WHERE u.key=${table}.turn) WHERE day IS NULL`)
}

/** After all files were read. */
export function settle(db: Db, now = Date.now()): void {
  matchNear(db, now)
  placeHeard(db)
}
