// The engine_config tool: what the user has in the configuration files of the engines (Claude Code, Codex, OpenCode, Hermes), and one
// value changed at a time. Reading hides everything that looks like a secret. Writing adds or changes, never deletes, always after a dated
// copy next to the file; what can run a program, loosen a protection or reach a new service waits for the user's click.
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ConfigEngine } from '@shared/model-access'
import type { Profile } from '@shared/types'
import { opencodeHome, parseJsonc } from './connectors'
import { writeAtomic } from './disk'
import { hermesHome } from './engines/hermes-runtime'
import { editConfigText, isObj, readConfigText, showPath, valueAt, type Entry, type Format } from './engine-config-text'
import { profileDir } from './store'

export const CONFIG_ENGINES: ConfigEngine[] = ['claude', 'codex', 'opencode', 'hermes']
export const HIDDEN = '(hidden)'

export interface ConfigFile {
  engine: ConfigEngine
  file: string
  format: Format
}

/** The user's own file of an engine, or of one of its accounts in Jolty. */
export function configFile(engine: ConfigEngine, profile?: Profile): ConfigFile {
  const dir = profile ? profileDir(profile) : undefined
  if (engine === 'claude') return { engine, format: 'json', file: path.join(dir ?? path.join(os.homedir(), '.claude'), 'settings.json') }
  if (engine === 'codex') return { engine, format: 'toml', file: path.join(dir ?? path.join(os.homedir(), '.codex'), 'config.toml') }
  if (engine === 'hermes') return { engine, format: 'yaml', file: path.join(hermesHome(), 'config.yaml') }
  const files = ['opencode.json', 'opencode.jsonc', 'config.json'].map((n) => path.join(opencodeHome(), n))
  return { engine, format: 'json', file: files.find((f) => fs.existsSync(f)) ?? files[0] }
}

/** What the folder of the chat adds: read only. */
export function projectFiles(engine: ConfigEngine, cwd: string): ConfigFile[] {
  const at = (format: Format, ...p: string[]): ConfigFile => ({ engine, format, file: path.join(cwd, ...p) })
  const all = {
    claude: [at('json', '.claude', 'settings.json'), at('json', '.claude', 'settings.local.json'), at('json', '.mcp.json')],
    codex: [at('toml', '.codex', 'config.toml')],
    opencode: [at('json', 'opencode.json'), at('json', 'opencode.jsonc'), at('json', '.opencode', 'opencode.json')],
    hermes: []
  }[engine]
  return all.filter((f) => fs.existsSync(f.file))
}

// ---- secrets
const SECRET_NAME = /api[_-]?key|token|secret|passw|passphrase|\bpwd\b|credential|cookie|bearer|authori[sz]ation|private[_-]?key|access[_-]?key|session[_-]?key|(^|[_-])(key|auth|pat)$/i
/** groups whose values are secrets as often as not: only the names are shown */
const SECRET_GROUP = /^(env|environment|headers|http_headers|env_http_headers|set)$/i
const SECRET_FLAG = /^--?[\w-]*(key|token|secret|password|passwd|auth|cookie|header)$/i
const SECRET_TEXT = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|pk|rk)[-_][\w-]{16,}/,
  /\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bhf_\w{20,}|\bAKIA[0-9A-Z]{16}|\bAIza[\w-]{30,}|\bxox[a-z]-[\w-]{10,}|\bsbp_\w{20,}|\bctx7sk[\w-]{10,}/,
  /\beyJ[\w-]{10,}\.[\w-]{10,}/,
  /\bBearer\s+\S{8,}/i,
  // user:password@host, and an address that carries a key
  /:\/\/[^\s/@]+:[^\s/@]+@/,
  /[?&][\w-]*(key|token|secret|auth|sig|password)[\w-]*=[^&\s]{6,}/i,
  /\b[\w-]*(key|token|secret|password|passwd)\s*[=:]\s*["']?[^\s"']{6,}/i
]
/** A long run of letters and digits mixed is a key until proven otherwise. */
const LONG = /[A-Za-z0-9_+-]{28,}/g
const randomLooking = (s: string): boolean => (s.match(LONG) ?? []).some((x) => /\d/.test(x) && /[A-Za-z]/.test(x) && (x.match(/\d/g) ?? []).length >= 4 && !/^[a-z]+(-[a-z0-9]{1,14})+$/.test(x))
export const secretText = (s: string): boolean => SECRET_TEXT.some((r) => r.test(s)) || randomLooking(s)

const secretName = (n: string): boolean => SECRET_NAME.test(n)
const grouped = (p: string[]): boolean => p.slice(0, -1).some((s) => SECRET_GROUP.test(s))

/** The value with every secret taken out. Numbers and switches are never secrets. */
export function hide(p: string[], v: unknown): unknown {
  if (typeof v === 'string') return p.some(secretName) || grouped(p) || secretText(v) ? HIDDEN : v
  if (Array.isArray(v)) {
    if (p.some(secretName) || grouped(p) || SECRET_GROUP.test(p[p.length - 1] ?? '')) return v.map((x) => (typeof x === 'string' ? HIDDEN : hide(p, x)))
    return v.map((x, i) => (typeof x === 'string' && typeof v[i - 1] === 'string' && SECRET_FLAG.test(v[i - 1] as string) ? HIDDEN : hide(p, x)))
  }
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [secretText(k) ? HIDDEN : k, hide([...p, k], x)]))
  return v
}

const text = (f: ConfigFile): string => fs.readFileSync(f.file, 'utf8')
/** The entries of a file; comments in JSON are allowed for reading. */
function entries(f: ConfigFile): Entry[] {
  const raw = text(f)
  if (f.format !== 'json') return readConfigText(f.format, raw)
  try {
    return readConfigText('json', raw)
  } catch {
    const v = parseJsonc(raw)
    if (!v) throw new Error('not valid JSON')
    return readConfigText('json', JSON.stringify(v))
  }
}

const MAX = 9000
const short = (v: unknown): string => {
  const list = Array.isArray(v) && v.length > 20 ? [...v.slice(0, 20), `... ${v.length - 20} more`] : v
  const s = JSON.stringify(list) ?? '(set in a form not shown here)'
  return s.length > 400 ? `${s.slice(0, 400)}... (${s.length} characters)` : s
}

/** One file as lines of "path = value", secrets out. */
export function describeFile(f: ConfigFile, only?: string[]): string {
  if (!fs.existsSync(f.file)) return `${f.file}: does not exist (everything is at its default).`
  let all: Entry[]
  try {
    all = entries(f)
  } catch {
    return `${f.file}: exists, but this tool cannot read its form.`
  }
  const wanted = only ? all.filter((e) => only.every((x, i) => e.path[i] === x)) : all
  if (!wanted.length) return `${f.file}: ${only ? `${showPath(only)} is not set` : 'empty'}.`
  let out = `${f.file}:`
  let left = wanted.length
  for (const e of wanted) {
    const line = `\n  ${showPath(e.path.map((p) => (secretText(p) ? HIDDEN : p)))} = ${short(hide(e.path, e.value))}`
    if (out.length + line.length > MAX) return `${out}\n  ... ${left} more: read again with key`
    out += line
    left--
  }
  return out
}

// ---- writing
/** Free: a choice of look or of the model on the same account, given as one plain word. Everything else asks. */
const FREE: Record<ConfigEngine, RegExp> = {
  claude: /^(model|effortLevel|alwaysThinkingEnabled|language|outputStyle|theme|spinnerTipsEnabled|showTurnDuration|prefersReducedMotion|autoCompactEnabled|includeCoAuthoredBy)$/,
  codex: /^(model|model_reasoning_effort|plan_mode_reasoning_effort|model_reasoning_summary|model_verbosity|personality|hide_agent_reasoning|show_raw_agent_reasoning|tui\.(animations|show_tooltips|theme))$/,
  opencode: /^(theme|username)$/,
  hermes: /^(agent\.reasoning_effort|display\.[a-z_]+)$/
}
const WORD = /^[\w.:[\]-]{1,60}$/
export const isFree = (engine: ConfigEngine, p: string[], v: unknown): boolean => FREE[engine].test(p.join('.')) && (typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && WORD.test(v)))

const RISKY = /hook|command|args|mcp|permission|allow|deny|sandbox|approv|trust|notify|plugin|marketplace|url|provider|env|helper|script|shell|exec|instruction|director|bypass|dangerous|skip|proxy|formatter|lsp|statusline/i
export const isRisky = (p: string[], v: unknown): boolean => p.some((s) => RISKY.test(s)) || RISKY.test(JSON.stringify(isObj(v) ? Object.keys(v) : ''))

/** The value as the tool gives it (JSON, or plain text), checked: small, plain and without a secret. */
export function readValue(raw: unknown): unknown {
  let v = raw
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw)
    } catch {
      v = raw
    }
  }
  const depth = (x: unknown): number => (Array.isArray(x) ? 1 + Math.max(0, ...x.map(depth)) : isObj(x) ? 1 + Math.max(0, ...Object.values(x).map(depth)) : 0)
  const bad = (x: unknown): boolean =>
    typeof x === 'string'
      ? /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(x)
      : x === null || x === undefined || (typeof x === 'number' && !Number.isFinite(x)) || (typeof x === 'object' && Object.entries(x).some(([k, y]) => ['__proto__', 'constructor', 'prototype'].includes(k) || bad(k) || bad(y)))
  if (v === null || v === undefined || v === '') throw new Error('value is missing. This tool adds and changes, it does not delete.')
  // the card shows the whole value: what cannot be read there cannot be approved
  if (JSON.stringify(v).length > 1500 || depth(v) > 4 || bad(v)) throw new Error('value: plain text, a number, true or false, or a small JSON list or object.')
  if (isObj(v) && !Object.keys(v).length) throw new Error('value is empty')
  return v
}

/** Throws when the change must be made by the user: anything that is, holds or replaces a secret. */
export function refuseSecrets(f: ConfigFile, p: string[], v: unknown): void {
  const no = 'Keys, passwords and tokens are typed by the user, never by a model: tell them which file and which name it is.'
  if (JSON.stringify(hide(p, v)) !== JSON.stringify(v) && !(grouped(p) && typeof v === 'string' && !p.some(secretName) && !secretText(v))) throw new Error(no)
  const was = current(f, p)
  if (was !== undefined && JSON.stringify(hide(p, was)) !== JSON.stringify(was)) throw new Error(no)
}

export function current(f: ConfigFile, p: string[]): unknown {
  if (!fs.existsSync(f.file)) return undefined
  try {
    return valueAt(f.format, text(f), p)
  } catch {
    throw new Error(`${f.file} is written in a form this tool cannot change (comments, or invalid). The user can edit it by hand.`)
  }
}

const stamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** What the file would be; throws when it cannot be done safely. Nothing is written. */
export function preview(f: ConfigFile, p: string[], v: unknown): string {
  return editConfigText(f.format, fs.existsSync(f.file) ? text(f) : '', p, v)
}

/** Writes one value (undefined: takes it out again, for undo) after a dated copy; returns the copy's path. */
export function writeConfig(f: ConfigFile, p: string[], v: unknown): string | undefined {
  const there = fs.existsSync(f.file)
  if (!there && !fs.existsSync(path.dirname(f.file))) throw new Error(`${path.dirname(f.file)} does not exist: this engine is not set up on this PC.`)
  const next = preview(f, p, v)
  // a file kept elsewhere and linked here stays a link
  const real = there ? fs.realpathSync(f.file) : f.file
  let copy: string | undefined
  if (there) {
    const base = `${real}.bak-${stamp(new Date())}`
    copy = base
    for (let i = 2; fs.existsSync(copy); i++) copy = `${base}-${i}`
    fs.copyFileSync(real, copy, fs.constants.COPYFILE_EXCL)
  }
  writeAtomic(real, next)
  return copy
}
