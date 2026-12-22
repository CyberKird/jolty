// A small local log of what went wrong (crashes, failed updates, engine errors), for support. Never the conversations,
// never keys: every line is cleaned first. Lines are kept in memory and written together at most every 2 seconds, so a
// burst of errors costs one disk write; the file stops at 1 MB and the one before it is kept (2 MB at most).
import { app, dialog } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

const MAX_BYTES = 1_000_000
const FLUSH_MS = 2000
const LINE_MAX = 2000

let pending: string[] = []
let timer: NodeJS.Timeout | undefined

// the same folder as store.ts's dataDir(), without importing the store: the updater (and its tests) log through here too
export const logDir = (): string => path.join(process.env.JOLTY_DATA_DIR || app.getPath('userData'), 'logs')
const logFile = (): string => path.join(logDir(), 'jolty.log')

const HOME = os.homedir()
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const HOME_RE = HOME ? new RegExp(escape(HOME), 'gi') : undefined

/** Takes out what must not leave the PC in a log: keys and tokens, e-mail addresses, the user's name in paths. */
export function clean(text: string): string {
  let s = text
    // provider keys (sk-..., sk-ant-..., AIza..., ghp_...), bearer tokens and key=value pairs that look like secrets
    .replace(/\b(sk-[\w-]{8,}|AIza[\w-]{20,}|gh[pousr]_[\w]{20,}|xox[abp]-[\w-]{10,})/g, '[key]')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [hidden]')
    .replace(/\b(api[_-]?key|token|secret|password|authorization)(["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, '$1$2[hidden]')
    // long opaque strings (JWTs, session cookies)
    .replace(/\b[\w-]{20,}\.[\w-]{20,}\.[\w-]{10,}\b/g, '[token]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
  if (HOME_RE) s = s.replace(HOME_RE, '~')
  return s
}

function flush(): void {
  timer = undefined
  if (!pending.length) return
  const text = pending.join('')
  pending = []
  try {
    fs.mkdirSync(logDir(), { recursive: true })
    const file = logFile()
    let size = 0
    try {
      size = fs.statSync(file).size
    } catch {
      // first line ever
    }
    if (size + text.length > MAX_BYTES) fs.renameSync(file, path.join(logDir(), 'jolty.1.log'))
    fs.appendFileSync(file, text)
  } catch {
    // a log must never break the app: a full or locked disk just loses these lines
  }
}

/** One line: when, where it happened, what. */
export function log(area: string, message: unknown): void {
  const text = message instanceof Error ? message.stack || message.message : String(message)
  pending.push(`${new Date().toISOString()} [${area}] ${clean(text).replace(/\s*\n\s*/g, ' | ').slice(0, LINE_MAX)}\n`)
  if (!timer) {
    timer = setTimeout(flush, FLUSH_MS)
    timer.unref()
  }
}

/** Writes what is still in memory (quitting). */
export function flushNow(): void {
  if (timer) clearTimeout(timer)
  flush()
}

function tail(lines: number): string[] {
  const read = (f: string): string[] => {
    try {
      return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
    } catch {
      return []
    }
  }
  const recent = read(logFile())
  const all = recent.length >= lines ? recent : [...read(path.join(logDir(), 'jolty.1.log')), ...recent]
  return all.slice(-lines)
}

/** The text a person pastes into a bug report: versions, this PC's basics and the last lines of the log, already cleaned. */
export function report(extra: Record<string, string> = {}): string {
  flushNow()
  const facts = {
    Jolty: app.getVersion(),
    Electron: process.versions.electron,
    Windows: `${os.release()} ${os.arch()}`,
    CPU: `${os.cpus().length} cores`,
    Memory: `${Math.round(os.totalmem() / 1e9)} GB`,
    ...extra
  }
  const head = Object.entries(facts).map(([k, v]) => `${k}: ${clean(v)}`)
  const lines = tail(200)
  return [...head, '', lines.length ? 'Log (last lines):' : 'Log: empty, nothing went wrong yet.', ...lines].join('\n')
}

/** Catches what goes wrong in the background without changing how the app reacts to it; `absorb` takes the errors that need no dialog. */
export function watch(absorb: (err: unknown) => boolean = () => false): void {
  log('start', `Jolty ${app.getVersion()} on Windows ${os.release()}`)
  // the monitor sees uncaught errors (and unhandled rejections, which end up there) without swallowing them
  process.on('uncaughtExceptionMonitor', (err) => log('main', err))
  process.on('uncaughtException', (err) => {
    if (absorb(err)) return
    // with a handler of ours Electron no longer shows its own message, so the same one is shown here
    dialog.showErrorBox('A JavaScript error occurred in the main process', `Uncaught Exception:
${err instanceof Error ? err.stack || `${err.name}: ${err.message}` : String(err)}`)
  })
  app.on('render-process-gone', (_e, _wc, d) => log('window', `renderer gone: ${d.reason} (${d.exitCode})`))
  app.on('child-process-gone', (_e, d) => d.reason !== 'clean-exit' && log('process', `${d.type}${d.name ? ` ${d.name}` : ''} gone: ${d.reason} (${d.exitCode})`))
  app.on('will-quit', flushNow)
}

/** The report with what the window adds (language, screen...): a few short texts at most, anything else is dropped. */
export function reportFor(extra: unknown): string {
  const facts: Record<string, string> = {}
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    for (const [k, v] of Object.entries(extra).slice(0, 12)) if (typeof v === 'string') facts[k.slice(0, 40)] = v.slice(0, 200)
  }
  return report(facts)
}
