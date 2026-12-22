// Writing Jolty's own files on a disk that can fill up. A write that fails never throws into the timer or the event that
// asked for it: the file that was there stays whole, the new content waits in memory (reads see it) and is tried again until
// there is room. The window is told once per outage.
import fs from 'fs'
import path from 'path'
import * as diag from './diag'

export interface DiskProblem {
  /** no space left; false: the folder cannot be written for another reason (rights, a tool that holds the files) */
  full: boolean
}

const RETRY_MS = 15_000
/** a disk that hovers around full (saves pass, then fail again) is not announced again sooner than this */
const TELL_AGAIN_MS = 10 * 60_000

const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code
export const isDiskFull = (err: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes(codeOf(err) ?? '')

/** whole contents waiting for room, by file */
const unsaved = new Map<string, { text: string; backup: boolean }>()
/** lines waiting to be added at the end of a file */
const unsavedLines = new Map<string, string>()
let timer: NodeJS.Timeout | undefined
let problem: DiskProblem | undefined
let announced = false
let toldAt = 0
let listener: ((p: DiskProblem) => void) | undefined

/**
 * Temporary file, then rename: on failure the target keeps its old content and the temporary file is gone. Throws.
 * On Windows the target can be held open for a moment (antivirus, backup, indexer) and the rename fails with EPERM: then it
 * is written in place, with the whole content still in the temporary file if that is cut short.
 */
export function writeAtomic(target: string, text: string): void {
  try {
    // a linked file stays a link: what it points to is replaced
    target = fs.realpathSync(target)
  } catch {
    // not there yet
  }
  const tmp = `${target}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(tmp, text)
    try {
      fs.renameSync(tmp, target)
    } catch {
      try {
        fs.writeFileSync(target, text)
      } catch (err) {
        try {
          fs.renameSync(tmp, target)
        } catch {
          throw err
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

/** The version before this save, kept as `.bak`; made beside it first, so a full disk cannot cut the old copy short. */
function keepCopy(target: string): void {
  const tmp = `${target}.bak.${process.pid}.tmp`
  try {
    fs.copyFileSync(target, tmp)
    fs.renameSync(tmp, `${target}.bak`)
  } catch {
    // first save, or no room: the copy that was there stays
    fs.rmSync(tmp, { force: true })
  }
}

function put(target: string, text: string, backup: boolean): void {
  if (backup) keepCopy(target)
  writeAtomic(target, text)
}

/** Adds whole lines or none: a line cut short by a full disk is taken off again. */
function append(target: string, text: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  let size = 0
  try {
    size = fs.statSync(target).size
  } catch {
    // first line ever
  }
  try {
    fs.appendFileSync(target, text)
  } catch (err) {
    try {
      if (fs.statSync(target).size > size) fs.truncateSync(target, size)
    } catch {
      // nothing was added, or the file cannot be reached at all
    }
    throw err
  }
}

function tell(): void {
  if (announced || !problem) return
  announced = true
  if (Date.now() - toldAt < TELL_AGAIN_MS && toldAt) return
  toldAt = Date.now()
  listener?.(problem)
}

function failed(err: unknown, what: string, again = false): void {
  const full = isDiskFull(err)
  if (!problem || problem.full !== full) diag.log('disk', `${what}: ${codeOf(err)} ${err instanceof Error ? err.message : ''}`)
  problem = { full }
  // a file held by another program for a moment is not worth a word: only one that still fails at the next try is
  if (full || again) tell()
}

function settled(): void {
  if (unsaved.size || unsavedLines.size) return
  clearTimeout(timer)
  timer = undefined
  if (problem) diag.log('disk', 'saving works again')
  problem = undefined
  announced = false
}

function later(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = undefined
    retryUnsaved()
  }, RETRY_MS)
  timer.unref()
}

/** Tries everything that waits again (every 15 seconds, and once when Jolty closes). */
export function retryUnsaved(): void {
  try {
    for (const [target, w] of [...unsaved]) {
      put(target, w.text, w.backup)
      unsaved.delete(target)
    }
    for (const [target, text] of [...unsavedLines]) {
      append(target, text)
      unsavedLines.delete(target)
    }
  } catch (err) {
    failed(err, 'still not saved', true)
    later()
    return
  }
  settled()
}

/** Saves a file of Jolty's. Never throws for the disk's sake; `backup` keeps the version before as `.bak`. */
export function saveFile(target: string, text: string, backup = false): void {
  try {
    put(target, text, backup)
    unsaved.delete(target)
    settled()
  } catch (err) {
    if (!codeOf(err)) throw err
    unsaved.set(target, { text, backup })
    failed(err, `not saved: ${path.basename(target)}`)
    later()
  }
}

/** Adds lines (each with its newline) at the end of a file. Never throws for the disk's sake. */
export function appendLines(target: string, text: string): void {
  const all = (unsavedLines.get(target) ?? '') + text
  try {
    append(target, all)
    unsavedLines.delete(target)
    settled()
  } catch (err) {
    if (!codeOf(err)) throw err
    unsavedLines.set(target, all)
    failed(err, `not saved: ${path.basename(target)}`)
    later()
  }
}

/** What a read must use instead of the file while its last save waits for room. */
export const unsavedText = (target: string): string | undefined => unsaved.get(target)?.text
export const unsavedTail = (target: string): string => unsavedLines.get(target) ?? ''

/** The file was removed or written another way: what waited for it is old. */
export function forgetUnsaved(target: string): void {
  if (unsaved.delete(target)) settled()
}

/** Who tells the user; called once per outage. */
export function onDiskProblem(fn: (p: DiskProblem) => void): void {
  listener = fn
}

/** The outage under way, for a window that opens after it began. */
export const diskProblem = (): DiskProblem | undefined => (announced ? problem : undefined)

/**
 * The net under everything else: a write somewhere that no one caught. Returns true when it was only the full disk (logged,
 * told once), false when the error is something else and must be shown as before.
 */
export function absorbDiskFull(err: unknown): boolean {
  if (!isDiskFull(err)) return false
  failed(err, 'write failed')
  return true
}
