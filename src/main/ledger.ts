// The ledger: one notes file per project, kept in Jolty's data folder and shared by every session working on it, so a new
// session reads the state of the work instead of exploring the codebase again. The file stays short because each session reads
// all of it; what no longer fits, or what a rewrite drops, goes to an archive next to it that is only read when asked for.
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import type { SessionMeta } from '@shared/types'
import { dataDir } from './store'
import { writeAtomic } from './disk'

/** 30,000 characters: what every session reads in full when it starts. */
export const LEDGER_MAX = 30000
/** how far down it goes when old entries move out, so that this does not happen again at the next note */
const LEDGER_KEEP = 20000
/** one page of the archive or of a search */
export const LEDGER_PAGE = 12000

export const slug = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'task'

/** Sessions of one project share a ledger: a worktree session uses its lead's folder. */
export function projectOf(meta: Pick<SessionMeta, 'cwd' | 'worktree'>): string {
  return path.resolve(meta.worktree ? meta.worktree.root : meta.cwd)
}

const nameOf = (project: string): string => `${slug(path.basename(project))}-${createHash('sha1').update(project.toLowerCase()).digest('hex').slice(0, 10)}.md`
export const ledgerFile = (project: string): string => path.join(dataDir(), 'ledgers', nameOf(project))
export const archiveFile = (project: string): string => path.join(dataDir(), 'ledgers', 'archive', nameOf(project))

function read(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (err) {
    // only a file that is not there is empty: one that cannot be read must not be written over
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw err
  }
}

export const readLedger = (project: string): string => read(ledgerFile(project))

/** The heading of an appended note. Other headings are the writer's own and do not end a note. */
const DATED = /^(?=## \d{4}-\d\d-\d\d \d\d:\d\d · )/m
const STAMP = /^## (\d{4}-\d\d-\d\d) /

/** The text before the first dated note (what a rewrite left: the state of the work), and the notes, oldest first. */
function split(text: string): { head: string; notes: string[] } {
  const parts = text.replace(/\r\n/g, '\n').split(DATED).map((p) => p.trim())
  const head = STAMP.test(parts[0]) ? '' : (parts.shift() ?? '')
  return { head, notes: parts.filter(Boolean) }
}

const join = (parts: string[]): string => parts.filter(Boolean).join('\n\n')

/** Written before the ledger itself, so a write that fails in between leaves a note twice and never loses it. */
function archive(project: string, notes: string[]): void {
  if (notes.length) writeAtomic(archiveFile(project), `${join([read(archiveFile(project)).trim(), ...notes])}\n`)
}

export interface LedgerWrite {
  file: string
  /** notes that went to the archive with this write */
  archived: number
}

export function writeLedger(project: string, text: string, mode: 'append' | 'replace', author: string): LedgerWrite {
  const file = ledgerFile(project)
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  const old = split(readLedger(project))
  const tooLong = (size: number, why: string): Error => new Error(`Nothing was written: the ledger would be ${size} characters, over the ${LEDGER_MAX} limit. ${why}`)
  let next: string
  let out: string[]
  if (mode === 'replace') {
    next = text.trim()
    if (next.length > LEDGER_MAX) throw tooLong(next.length, 'Write it shorter: keep decisions, state and open work, and drop history. What you leave out stays in the archive.')
    // what is still there word for word is not kept twice
    const same = next.replace(/\r\n/g, '\n')
    const dropped = old.head.split(/\n{2,}/).filter((p) => p.trim() && !same.includes(p.trim()))
    out = [...(dropped.length ? [`## ${stamp} · replaced by ${author}\n${dropped.join('\n\n')}`] : []), ...old.notes.filter((n) => !same.includes(n))]
  } else {
    const note = `## ${stamp} · ${author}\n${text.trim()}`
    const kept = [...old.notes]
    const whole = (): string => join([old.head, ...kept, note])
    out = []
    if (whole().length > LEDGER_MAX) while (kept.length && whole().length > LEDGER_KEEP) out.push(kept.shift()!)
    next = whole()
    if (next.length > LEDGER_MAX)
      throw tooLong(
        next.length,
        note.length > LEDGER_MAX / 2
          ? 'Your note is too long: write what a later session needs, not all of it.'
          : 'Its text without a date is too long to add to. Read it, then rewrite it shorter with mode "replace" (keep decisions, state and open work). What you leave out stays in the archive.'
      )
  }
  archive(project, out)
  writeAtomic(file, `${next}\n`)
  return { file, archived: out.length }
}

const day = (note: string): string | undefined => STAMP.exec(note)?.[1]

/** The ledger as a session reads it when it starts, with a line about the archive when there is one. */
export function showLedger(project: string): string {
  const now = readLedger(project).trimEnd()
  const { notes } = split(read(archiveFile(project)))
  if (!notes.length) return now
  const days = notes.map(day).filter((d): d is string => Boolean(d)).sort()
  const [first, last] = [days[0], days[days.length - 1]]
  const span = !first ? '' : first === last ? `, ${first}` : `, ${first} to ${last}`
  return `${now || 'The ledger of this project is empty.'}\n\n[Older notes are in the archive (${notes.length}${span}). Read them only when you need them: ledger_read with query (words to look for) or archive: true.]`
}

/** Texts put together into pages; one longer than a page goes on over the next ones. */
function pages(notes: string[]): string[] {
  const out: string[] = []
  let page = ''
  for (const note of notes) {
    if (page && page.length + note.length + 2 > LEDGER_PAGE) {
      out.push(page)
      page = ''
    }
    let rest = note
    while (rest.length > LEDGER_PAGE) {
      out.push(rest.slice(0, LEDGER_PAGE))
      rest = rest.slice(LEDGER_PAGE)
    }
    page = join([page, rest])
  }
  if (page) out.push(page)
  return out
}

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** The archive, newest first, a page at a time; with `query`, the notes with all of its words, from the ledger too. */
export function readArchive(project: string, opts: { query?: string; page?: number }): string {
  const old = split(read(archiveFile(project))).notes.reverse()
  const words = plain(opts.query ?? '').split(/\s+/).filter(Boolean)
  let notes = old
  if (words.length) {
    const now = split(readLedger(project))
    notes = [...now.head.split(/\n{2,}/), ...now.notes.reverse(), ...old].filter((n) => n.trim() && words.every((w) => plain(n).includes(w)))
    if (!notes.length) return `No note of this project, new or archived, has ${words.length > 1 ? 'all these words' : 'this word'}: ${words.join(' ')}. Try fewer or other words.`
  } else if (!notes.length) return 'The archive of this project is empty: everything is in the ledger itself.'
  const all = pages(notes)
  const page = Math.max(1, Math.floor(opts.page ?? 1))
  if (page > all.length) return `There is no page ${page}: ${all.length === 1 ? 'there is one page' : `there are ${all.length} pages`}.`
  const what = words.length ? `${notes.length} note${notes.length === 1 ? '' : 's'} with: ${words.join(' ')}` : `Archive, ${notes.length} note${notes.length === 1 ? '' : 's'}, newest first`
  return `[${what}. Page ${page} of ${all.length}${page < all.length ? `; page: ${page + 1} goes on` : ''}. Old notes may be out of date: the ledger itself is right when they differ.]\n\n${all[page - 1]}`
}
