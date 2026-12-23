// The configuration files of the engines as text: reading what is in them and changing one value without touching anything else.
// JSON (Claude Code, OpenCode), TOML (Codex) and YAML (Hermes). No library: only what those files use is understood, and what is not
// understood is reported as such and never written to. Every edit is read back and compared, so a wrong guess changes nothing.

export type Format = 'json' | 'toml' | 'yaml'

/** A value with its place. `value` undefined: something this reader does not take apart (it says so instead of showing it). */
export interface Entry {
  path: string[]
  value: unknown
}

interface Spot extends Entry {
  /** TOML and YAML: where the value stands, and the whole line (or lines) of the entry */
  at: number
  end: number
  lineAt: number
  lineEnd: number
  indent: number
  /** YAML: a parent key with entries under it; TOML: a table header */
  parent?: true
}

type Obj = Record<string, unknown>
export const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const BAD = new Set(['__proto__', 'constructor', 'prototype'])

/** `a.b."c.d"` or a JSON list of names. */
export function parsePath(text: string): string[] {
  const t = text.trim()
  let out: string[] = []
  if (t.startsWith('[')) {
    const v: unknown = JSON.parse(t)
    out = Array.isArray(v) ? v.map(String) : []
  } else for (const m of t.matchAll(/"((?:[^"\\]|\\.)*)"|([^."]+)/g)) out.push(m[1] ?? m[2].trim())
  if (!out.length || out.length > 8 || out.some((p) => !p || p.length > 120 || BAD.has(p) || /[\u0000-\u001f]/.test(p))) throw new Error('key: names joined with dots, "quoted" when a name holds a dot')
  return out
}

export const showPath = (p: string[]): string => p.map((s) => (/[."\s]/.test(s) ? JSON.stringify(s) : s)).join('.')
const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])
const under = (parent: string[], p: string[]): boolean => p.length > parent.length && parent.every((x, i) => x === p[i])

// ---- JSON
function flatJson(v: unknown, path: string[], out: Entry[]): void {
  if (isObj(v) && Object.keys(v).length && path.length < 8) for (const [k, x] of Object.entries(v)) flatJson(x, [...path, k], out)
  else out.push({ path, value: v })
}

// ---- TOML
class Unreadable extends Error {}

/** A small TOML reader that keeps the place of every value. */
function readToml(text: string): Spot[] {
  const out: Spot[] = []
  let i = 0
  const lineStart = (at: number): number => text.lastIndexOf('\n', at - 1) + 1
  const fail = (): never => {
    throw new Unreadable(`line ${text.slice(0, i).split('\n').length}`)
  }
  const blank = (lines: boolean): void => {
    for (;;) {
      const c = text[i]
      if (c === ' ' || c === '\t' || (lines && (c === '\n' || c === '\r'))) i++
      else if (c === '#') while (i < text.length && text[i] !== '\n') i++
      else return
    }
  }
  const str = (): string => {
    const q = text[i]
    const long = text.startsWith(q.repeat(3), i)
    const close = long ? q.repeat(3) : q
    i += close.length
    let raw = ''
    for (;;) {
      if (i >= text.length || (!long && text[i] === '\n')) fail()
      if (q === '"' && text[i] === '\\') {
        raw += text.slice(i, i + 2)
        i += 2
      } else if (text.startsWith(close, i)) {
        i += close.length
        break
      } else raw += text[i++]
    }
    if (long) raw = raw.replace(/^\r?\n/, '')
    if (q === "'") return raw
    try {
      return JSON.parse(`"${raw.replace(/\\\r?\n\s*/g, '').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/(^|[^\\])"/g, '$1\\"').replace(/\\e/g, '\\u001b')}"`) as string
    } catch {
      return raw
    }
  }
  const key = (): string[] => {
    const parts: string[] = []
    for (;;) {
      blank(false)
      if (text[i] === '"' || text[i] === "'") parts.push(str())
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 200))
        if (!m) return fail()
        parts.push(m[0])
        i += m[0].length
      }
      blank(false)
      if (text[i] !== '.') return parts
      i++
    }
  }
  const value = (): unknown => {
    const c = text[i]
    if (c === '"' || c === "'") return str()
    if (c === '[') {
      i++
      const list: unknown[] = []
      for (;;) {
        blank(true)
        if (text[i] === ']') {
          i++
          return list
        }
        list.push(value())
        blank(true)
        if (text[i] === ',') i++
        else if (text[i] !== ']') fail()
      }
    }
    if (c === '{') {
      i++
      const o: Obj = Object.create(null)
      for (;;) {
        blank(true)
        if (text[i] === '}') {
          i++
          return { ...o }
        }
        const k = key()
        if (text[i] !== '=') fail()
        i++
        blank(false)
        const v = value()
        if (k.some((x) => BAD.has(x))) fail()
        let at: Obj = o
        for (const p of k.slice(0, -1)) at = (isObj(at[p]) ? at[p] : (at[p] = {})) as Obj
        at[k[k.length - 1]] = v
        blank(true)
        if (text[i] === ',') i++
        else if (text[i] !== '}') fail()
      }
    }
    const m = /^[^\s,\]}#]+(?: \d\d:\d\d[^\s,\]}#]*)?/.exec(text.slice(i, i + 100))
    if (!m) return fail()
    i += m[0].length
    if (m[0] === 'true' || m[0] === 'false') return m[0] === 'true'
    const n = Number(m[0].replace(/_/g, ''))
    if (Number.isFinite(n)) return n
    return /^\d{4}-|^\d\d:|inf$|nan$/.test(m[0]) ? m[0] : fail()
  }
  let table: string[] = []
  const counts = new Map<string, number>()
  for (;;) {
    blank(true)
    if (i >= text.length) return out
    const from = lineStart(i)
    if (text[i] === '[') {
      const list = text[i + 1] === '['
      i += list ? 2 : 1
      table = key()
      if (!text.startsWith(list ? ']]' : ']', i)) fail()
      i += list ? 2 : 1
      if (list) {
        const k = JSON.stringify(table)
        const n = counts.get(k) ?? 0
        counts.set(k, n + 1)
        table = [...table, `#${n + 1}`]
      }
      blank(false)
      if (i < text.length && text[i] !== '\n' && text[i] !== '\r') fail()
      out.push({ path: table, value: undefined, at: i, end: i, lineAt: from, lineEnd: i, indent: 0, parent: true })
      continue
    }
    const k = key()
    if (text[i] !== '=') fail()
    i++
    blank(false)
    const at = i
    const v = value()
    const end = i
    blank(false)
    if (i < text.length && text[i] !== '\n' && text[i] !== '\r') fail()
    out.push({ path: [...table, ...k], value: v, at, end, lineAt: from, lineEnd: i, indent: at - from })
  }
}

// ---- YAML
const YAML_KEY = /^(\s*)(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s#'"\-&*!|>%@`{}[\],?:][^:#]*?|-[^\s:#][^:#]*?))\s*:(?=\s|$)/

/** Scalars only; undefined for what this reader leaves alone. */
function yamlScalar(raw: string): { value: unknown; len: number } | undefined {
  const t = raw
  if (t.startsWith('"')) {
    const m = /^"(?:[^"\\]|\\.)*"(?=\s*(#.*)?$)/.exec(t)
    if (!m) return undefined
    try {
      return { value: JSON.parse(m[0]), len: m[0].length }
    } catch {
      return undefined
    }
  }
  if (t.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'(?=\s*(#.*)?$)/.exec(t)
    return m ? { value: m[1].replace(/''/g, "'"), len: m[0].length } : undefined
  }
  if (/^[[{]/.test(t)) {
    const m = /^(\[.*\]|\{.*\})(?=\s*(#.*)?$)/.exec(t)
    if (!m) return undefined
    try {
      return { value: JSON.parse(m[0]), len: m[0].length }
    } catch {
      return undefined
    }
  }
  if (/^[&*!|>%@`]/.test(t)) return undefined
  const v = t.replace(/\s+#.*$/, '').trimEnd()
  if (/^(true|false)$/i.test(v)) return { value: v.toLowerCase() === 'true', len: v.length }
  if (/^(null|~)$/i.test(v)) return { value: null, len: v.length }
  if (/^[-+]?(\d+(\.\d+)?|\.\d+)$/.test(v)) return { value: Number(v), len: v.length }
  return { value: v, len: v.length }
}

function readYaml(text: string): Spot[] {
  const out: Spot[] = []
  const lines: { at: number; text: string }[] = []
  for (let at = 0; at <= text.length; ) {
    const nl = text.indexOf('\n', at)
    const end = nl < 0 ? text.length : nl
    lines.push({ at, text: text.slice(at, end).replace(/\r$/, '') })
    if (nl < 0) break
    at = nl + 1
  }
  const depth = (s: string): number => /^ */.exec(s)![0].length
  const idle = (s: string): boolean => !s.trim() || /^\s*#/.test(s)
  const stack: { indent: number; path: string[] }[] = []
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]
    if (idle(line.text) || /^---\s*$/.test(line.text)) continue
    if (/^\s*\t/.test(line.text)) throw new Unreadable(`line ${n + 1}`)
    const m = YAML_KEY.exec(line.text)
    if (!m) throw new Unreadable(`line ${n + 1}`)
    const indent = m[1].length
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    let name = m[4] ?? m[3] ?? ''
    if (m[2] !== undefined) {
      try {
        name = JSON.parse(`"${m[2]}"`) as string
      } catch {
        throw new Unreadable(`line ${n + 1}`)
      }
    }
    const path = [...(stack[stack.length - 1]?.path ?? []), name.trim()]
    const rest = line.text.slice(m[0].length)
    const lead = rest.length - rest.trimStart().length
    const at = line.at + m[0].length + lead
    const body = rest.trim()
    const spot = { path, at, end: at, lineAt: line.at, lineEnd: line.at + line.text.length, indent }
    // the lines that belong to this key and are not keys of their own
    const block = (deeper: (s: string) => boolean): number => {
      let last = n
      for (let k = n + 1; k < lines.length; k++) {
        if (!lines[k].text.trim()) continue
        if (!deeper(lines[k].text)) break
        last = k
      }
      return last
    }
    const closeAt = (k: number): number => lines[k].at + lines[k].text.length
    if (!body || body.startsWith('#')) {
      const next = lines.slice(n + 1).find((l) => !idle(l.text))
      if (next && /^\s*-(\s|$)/.test(next.text) && depth(next.text) >= indent) {
        const last = block((s) => /^\s*#/.test(s) || depth(s) > indent || (depth(s) === indent && /^\s*-(\s|$)/.test(s)))
        const items: unknown[] = []
        let simple = true
        for (let k = n + 1; k <= last; k++) {
          if (idle(lines[k].text)) continue
          const it = /^\s*-\s+(.*)$/.exec(lines[k].text)
          const s = it && !YAML_KEY.test(it[1]) ? yamlScalar(it[1]) : undefined
          if (s) items.push(s.value)
          else simple = false
        }
        // a list of its own lines is shown, and replaced only as a whole by nobody: it has no single place
        out.push({ ...spot, value: simple ? items : undefined, at: -1, end: -1, lineEnd: closeAt(last) })
        n = last
      } else if (next && depth(next.text) > indent) {
        stack.push({ indent, path })
        out.push({ ...spot, value: undefined, parent: true })
      } else out.push({ ...spot, value: null, at: line.at + m[0].length, end: line.at + m[0].length })
      continue
    }
    const s = yamlScalar(body)
    const more = lines[n + 1] && !idle(lines[n + 1].text) && depth(lines[n + 1].text) > indent
    if (!s || more) {
      const last = block((x) => depth(x) > indent)
      out.push({ ...spot, value: undefined, at: -1, end: -1, lineEnd: closeAt(last) })
      n = last
    } else out.push({ ...spot, value: s.value, end: at + s.len })
  }
  return out
}

const spots = (format: Format, text: string): Spot[] => (format === 'toml' ? readToml(text) : readYaml(text))

/** Everything set in the file, by path. Throws when the file is not one this reader understands. */
export function readConfigText(format: Format, text: string): Entry[] {
  const plain = text.replace(/^\uFEFF/, '')
  if (format === 'json') {
    const v: unknown = plain.trim() ? JSON.parse(plain) : {}
    if (!isObj(v)) throw new Error('not an object')
    const out: Entry[] = []
    for (const [k, x] of Object.entries(v)) flatJson(x, [k], out)
    return out
  }
  const out: Entry[] = []
  for (const s of spots(format, plain)) {
    if (s.parent) continue
    if (isObj(s.value)) flatJson(s.value, s.path, out)
    else out.push({ path: s.path, value: s.value })
  }
  return out
}

/** One value in the file; undefined when it is not set. A path with entries under it gives them as an object. */
export function valueAt(format: Format, text: string, path: string[]): unknown {
  const all = readConfigText(format, text)
  const hit = all.find((e) => same(e.path, path))
  if (hit) return hit.value === undefined ? '(not readable here)' : hit.value
  const inside = all.filter((e) => under(path, e.path))
  if (!inside.length) return undefined
  const o: Obj = {}
  for (const e of inside) {
    let at = o
    const rest = e.path.slice(path.length)
    for (const p of rest.slice(0, -1)) at = (isObj(at[p]) ? at[p] : (at[p] = {})) as Obj
    at[rest[rest.length - 1]] = e.value
  }
  return o
}

const tomlKey = (k: string): string => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k))
const yamlKey = (k: string): string => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) && !/^(true|false|yes|no|on|off|null|y|n)$/i.test(k) ? k : JSON.stringify(k))
/** Strings in double quotes and flow lists mean the same in TOML, YAML and JSON. */
const written = (v: unknown): string => (Array.isArray(v) ? `[${v.map(written).join(', ')}]` : JSON.stringify(v))

const cannot = (why: string): never => {
  throw new Error(`This file cannot be changed safely here: ${why}. The user can edit it by hand.`)
}

function setJson(text: string, path: string[], value: unknown): string {
  const root: Obj = text.trim() ? (JSON.parse(text) as Obj) : {}
  let at: Obj = root
  for (const p of path.slice(0, -1)) {
    if (at[p] === undefined) {
      if (value === undefined) return text
      at[p] = {}
    }
    if (!isObj(at[p])) return cannot(`"${p}" is not a group of settings`)
    at = at[p]
  }
  const last = path[path.length - 1]
  if (value === undefined) delete at[last]
  else at[last] = value
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? '  '
  const out = JSON.stringify(root, null, indent) + (!text || /\n$/.test(text) ? '\n' : '')
  return /\r\n/.test(text) ? out.replace(/\n/g, '\r\n') : out
}

function setLines(format: 'toml' | 'yaml', text: string, path: string[], value: unknown): string {
  const nl = /\r\n/.test(text) ? '\r\n' : '\n'
  const all = spots(format, text)
  const hit = all.find((s) => same(s.path, path))
  if (value === undefined) {
    if (!hit || hit.parent) {
      // an entry added as a group: its values go, then its heading
      const inside = all.filter((s) => under(path, s.path) || same(s.path, path)).sort((a, b) => b.lineAt - a.lineAt)
      return inside.reduce((t, s) => cut(t, s), text)
    }
    return cut(text, hit)
  }
  if (isObj(value)) {
    if (hit || all.some((s) => under(path, s.path))) return cannot(`${showPath(path)} is there already`)
    return Object.entries(value).reduce((t, [k, v]) => setLines(format, t, [...path, k], v), text)
  }
  if (hit) {
    if (hit.parent || hit.at < 0 || hit.value === undefined) return cannot(`${showPath(path)} is written in a form this tool does not change`)
    const gap = format === 'yaml' && text[hit.at - 1] === ':' ? ' ' : ''
    return text.slice(0, hit.at) + gap + written(value) + text.slice(hit.end)
  }
  const parent = path.slice(0, -1)
  const last = path[path.length - 1]
  // a parent written as a value (an inline table, a list) cannot take an entry on a line of its own
  if (all.some((s) => !s.parent && under(s.path, path))) return cannot(`${showPath(parent)} is written on one line`)
  const line = (indent: string): string => (format === 'toml' ? `${tomlKey(last)} = ${written(value)}` : `${indent}${yamlKey(last)}: ${written(value)}`)
  const ended = text && !/\n$/.test(text) ? text + nl : text
  if (format === 'toml') {
    if (!parent.length) {
      const first = all.findIndex((s) => s.parent)
      const top = all.slice(0, first < 0 ? all.length : first)
      if (!top.length) return first < 0 ? ended + line('') + nl : `${line('')}${nl}${nl}${text}`
      return after(text, top[top.length - 1].lineEnd, line(''), nl)
    }
    const head = all.find((s) => s.parent && same(s.path, parent))
    if (head) {
      const mates = all.filter((s) => !s.parent && s.lineAt > head.lineAt && under(parent, s.path))
      const next = all.find((s) => s.parent && s.lineAt > head.lineAt)
      const mine = mates.filter((s) => !next || s.lineAt < next.lineAt)
      return after(text, (mine[mine.length - 1] ?? head).lineEnd, line(''), nl)
    }
    return `${ended}${ended.trim() ? nl : ''}[${parent.map(tomlKey).join('.')}]${nl}${line('')}${nl}`
  }
  if (!parent.length) return ended + line('') + nl
  const head = all.find((s) => s.parent && same(s.path, parent))
  if (!head) {
    if (all.some((s) => same(s.path, parent))) return cannot(`${showPath(parent)} is not a group of settings`)
    // the group is new: its heading first, right where its own parent ends
    if (parent.length === 1) return `${ended}${yamlKey(parent[0])}:${nl}${line('  ')}${nl}`
    return cannot(`${showPath(parent)} does not exist yet`)
  }
  const child = all.find((s) => under(parent, s.path) && s.path.length === path.length)
  const pad = ' '.repeat(child?.indent ?? head.indent + 2)
  return after(text, head.lineEnd, line(pad), nl)
}

/** A new line right after the one that ends at `at`. */
function after(text: string, at: number, line: string, nl: string): string {
  const skip = text.startsWith('\r\n', at) ? 2 : text[at] === '\n' ? 1 : 0
  return skip ? text.slice(0, at + skip) + line + nl + text.slice(at + skip) : text.slice(0, at) + nl + line + nl + text.slice(at)
}

/** Without the line (or lines) of one entry. */
function cut(text: string, s: Spot): string {
  let end = s.lineEnd
  if (text.slice(end).startsWith('\r\n')) end += 2
  else if (text[end] === '\n') end++
  return text.slice(0, s.lineAt) + text.slice(end)
}

/**
 * The file with one value set (undefined: taken out, used only to undo). Everything else stays as it is: the result is read again
 * and every other entry must be the same, or it throws.
 */
export function editConfigText(format: Format, text: string, path: string[], value: unknown): string {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const plain = text.slice(bom.length)
  let before: Entry[]
  try {
    before = readConfigText(format, plain)
  } catch {
    return cannot(format === 'json' ? 'it has comments or is not valid JSON' : 'a part of it is not understood')
  }
  const next = format === 'json' ? setJson(plain, path, value) : setLines(format, plain, path, value)
  const rest = (list: Entry[]): string => JSON.stringify(list.filter((e) => !same(e.path, path) && !under(path, e.path) && !(isObj(e.value) && under(e.path, path))).map((e) => [e.path, e.value ?? null]))
  const keyOrder = (list: string): string => (format === 'json' ? list : JSON.stringify((JSON.parse(list) as unknown[]).map((x) => JSON.stringify(x)).sort()))
  if (keyOrder(rest(before)) !== keyOrder(rest(readConfigText(format, next)))) cannot('the change would touch other settings')
  const now = valueAt(format, next, path)
  if (canonical(now) !== canonical(value)) cannot('the new value does not read back the same')
  return bom + next
}

/** The same content gives the same text, whatever the order of the keys. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'undefined'
}
