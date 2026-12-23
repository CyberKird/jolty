// Every connector (MCP server) a chat really has, for the connectors button and the Settings card.
// The running engine says best (its own status list); without one the files are read. Claude: the profile's .claude.json (user scope and
// the folder's local scope) and every .mcp.json from the chat folder up; account (claude.ai) and plugin connectors are in no file Jolty can
// read, so the ones a process reported are remembered. OpenCode and Hermes: their own configuration files. Codex reads its own (codex.ts).
// Nothing here writes to the configuration of an engine, and only names leave this file: the entries hold keys.
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Profile } from '@shared/types'
import { type ConnectorInfo, guessSource, sourceOf, statusOf } from '@shared/connectors'
import { userStdioServers } from './mcp-share'
import * as store from './store'

/** The .claude.json Claude Code reads for this profile: its own config folder, or the home one. */
export function claudeJsonFor(profile?: Profile): string {
  const dir = profile ? store.profileDir(profile) : undefined
  if (dir) return path.join(dir, '.claude.json')
  return process.env.JOLTY_CLAUDE_JSON || path.join(os.homedir(), '.claude.json')
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Obj => (isObj(v) ? v : {})

/** JSON, or JSON with comments and trailing commas (opencode.jsonc). */
export function parseJsonc(text: string): Obj | undefined {
  // a string is matched first, so what looks like a comment or a comma inside one stays
  const plain = text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_m, s?: string) => s ?? '')
    .replace(/("(?:[^"\\]|\\.)*")|,(\s*[}\]])/g, (_m, s?: string, end?: string) => s ?? end ?? '')
  try {
    const v = JSON.parse(plain)
    return isObj(v) ? v : undefined
  } catch {
    return undefined
  }
}

const parsed = new Map<string, { stamp: string; value: Obj | undefined }>()

/** A configuration file, parsed again only when it changed (.claude.json can be megabytes, and the menu asks often). */
function readConfig(file: string): Obj | undefined {
  try {
    const st = fs.statSync(file)
    const stamp = `${st.mtimeMs}:${st.size}`
    const hit = parsed.get(file)
    if (hit?.stamp === stamp) return hit.value
    const text = fs.readFileSync(file, 'utf8')
    const value = file.endsWith('.claude.json') ? obj(JSON.parse(text)) : parseJsonc(text)
    // only what is asked for is kept: the rest of .claude.json (histories) would sit in memory for nothing
    const slim = value && {
      mcpServers: value.mcpServers,
      mcp: value.mcp,
      projects: Object.fromEntries(Object.entries(obj(value.projects)).map(([k, p]) => [k, { mcpServers: obj(p).mcpServers, disabledMcpServers: obj(p).disabledMcpServers }]))
    }
    parsed.set(file, { stamp, value: slim })
    return slim
  } catch {
    return undefined
  }
}

const slash = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** What .claude.json keeps for one folder: servers added there with `claude mcp add`, and the ones switched off there (/mcp, or an older Jolty). */
function folderEntry(config: Obj, cwd: string): { servers: string[]; disabled: string[] } {
  const want = slash(cwd).toLowerCase()
  for (const [dir, p] of Object.entries(obj(config.projects))) {
    if (slash(dir).toLowerCase() !== want) continue
    const off = obj(p).disabledMcpServers
    return { servers: Object.keys(obj(obj(p).mcpServers)), disabled: Array.isArray(off) ? off.filter((x): x is string => typeof x === 'string') : [] }
  }
  return { servers: [], disabled: [] }
}

/** The folder and every folder above it, nearest first. */
function upwards(cwd: string): string[] {
  const out: string[] = []
  for (let dir = path.resolve(cwd); out.length < 40; dir = path.dirname(dir)) {
    out.push(dir)
    if (path.dirname(dir) === dir) break
  }
  return out
}

const adder =
  (items: ConnectorInfo[]) =>
  (name: string, source: ConnectorInfo['source'], more: Partial<ConnectorInfo> = {}): void => {
    if (!items.some((c) => c.name === name)) items.push({ name, source, status: 'unknown', ...more })
  }

/** What the files say a Claude chat in `cwd` loads, plus the account and plugin connectors seen before for this profile. */
export function claudeConnectors(profile: Profile | undefined, cwd: string | undefined): ConnectorInfo[] {
  const config = readConfig(claudeJsonFor(profile)) || {}
  const items: ConnectorInfo[] = []
  const add = adder(items)
  const folder = cwd ? folderEntry(config, cwd) : { servers: [], disabled: [] }
  if (cwd) for (const dir of upwards(cwd)) for (const n of Object.keys(obj(readConfig(path.join(dir, '.mcp.json'))?.mcpServers))) add(n, 'project')
  for (const n of folder.servers) add(n, 'local')
  for (const n of Object.keys(obj(config.mcpServers))) add(n, 'user')
  // the servers of the main ~/.claude.json are copied into every profile when it starts (runtime.ts), and the stdio ones shared (mcp-share.ts)
  for (const n of Object.keys(obj(readConfig(claudeJsonFor())?.mcpServers))) add(n, 'user')
  if (profile) for (const s of seenConnectors(profile.id)) add(s.name, s.source)
  for (const c of items) if (folder.disabled.includes(c.name)) c.status = 'disabled'
  return items
}

/** The account and plugin connectors a process of this profile reported before (rememberSeen). */
export function seenConnectors(profileId: string): ConnectorInfo[] {
  const list = store.loadSeenConnectors()[profileId]
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.name === 'string')
    .map((s) => ({ name: s.name, source: guessSource(s.name) === 'other' ? sourceOf(s.source) : guessSource(s.name), status: 'unknown' }))
}

export const opencodeHome = (): string => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode')

/** OpenCode's own servers: version 2 keeps them under mcp.servers, version 1 straight under mcp. */
export function opencodeOwn(cwd: string | undefined, home = opencodeHome()): string[] {
  const names = ['config.json', 'opencode.json', 'opencode.jsonc']
  const near = cwd ? upwards(cwd).flatMap((d) => names.slice(1).flatMap((n) => [path.join(d, n), path.join(d, '.opencode', n)])) : []
  const out = new Set<string>()
  for (const f of [...near, ...names.map((n) => path.join(home, n))]) {
    const mcp = obj(readConfig(f)?.mcp)
    for (const n of Object.keys(obj(mcp.servers))) out.add(n)
    // version 1: an entry says what it is; the other keys are settings of version 2
    for (const [n, v] of Object.entries(mcp)) if (n !== 'servers' && isObj(v) && (typeof v.type === 'string' || 'command' in v || 'url' in v)) out.add(n)
  }
  return [...out]
}

/** The names under `mcp_servers:` in Hermes' config.yaml. */
export function hermesOwn(yaml: string): string[] {
  const lines = yaml.split(/\r?\n/)
  const at = lines.findIndex((l) => /^mcp_servers:\s*(#.*)?$/.test(l))
  const out: string[] = []
  let indent = 0
  for (const l of at < 0 ? [] : lines.slice(at + 1)) {
    if (!l.trim() || /^\s*#/.test(l)) continue
    const depth = /^\s*/.exec(l)![0].length
    if (!depth) break
    indent ||= depth
    const m = /^\s+(?:"([^"]+)"|'([^']+)'|([^\s:#][^:]*)):/.exec(l)
    if (depth === indent && m) out.push((m[1] ?? m[2] ?? m[3]).trim())
  }
  return out
}

function hermesNames(home: string): string[] {
  try {
    return hermesOwn(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'))
  } catch {
    return []
  }
}

/** The names Jolty hands to an engine other than Claude Code: the user's own stdio servers, unless sharing is off. */
export const sharedNames = (): string[] => (store.loadSettings().shareMcp === false ? [] : Object.keys(userStdioServers()))

/** The connectors an ACP agent gets: the user's own from Jolty, and what its own configuration adds. */
export function acpConnectors(engine: 'opencode' | 'hermes', cwd: string | undefined, hermesHome: string): ConnectorInfo[] {
  const items: ConnectorInfo[] = []
  const add = adder(items)
  // Hermes starts its own servers whatever the client says
  if (engine === 'hermes') for (const n of hermesNames(hermesHome)) add(n, 'engine', { locked: true })
  for (const n of sharedNames()) add(n, 'user')
  if (engine === 'opencode') for (const n of opencodeOwn(cwd)) add(n, 'engine')
  return items
}

/** The shape of one entry of Claude Code's mcpServerStatus() that is used here. */
export interface RawStatus {
  name: string
  status?: string
  scope?: string
  source?: string
  error?: string
  tools?: unknown[]
}

export function fromStatus(list: RawStatus[]): ConnectorInfo[] {
  return list
    .filter((s) => s && typeof s.name === 'string')
    .map((s) => ({
      name: s.name,
      source: sourceOf(s.source || s.scope),
      status: statusOf(s.status),
      ...(s.error ? { error: String(s.error).split('\n')[0].slice(0, 200) } : {}),
      ...(Array.isArray(s.tools) ? { tools: s.tools.length } : {})
    }))
}

/** Remembers the account and plugin connectors a process reported, so the list has them before the next process runs. */
export function rememberSeen(profileId: string, items: ConnectorInfo[]): void {
  const seen = items.filter((c) => c.source === 'claudeai' || c.source === 'plugin').map((c) => ({ name: c.name, source: c.source as string }))
  if (!seen.length) return
  const all = store.loadSeenConnectors()
  const before = all[profileId] || []
  const merged = [...before.filter((b) => !seen.some((s) => s.name === b.name)), ...seen]
  if (JSON.stringify(merged) !== JSON.stringify(before)) store.saveSeenConnectors({ ...all, [profileId]: merged })
}

/** Every connector name known on this PC, for the Settings card: all Claude profiles, all folders Jolty chats in. */
export function allKnownConnectors(profiles: Profile[], cwds: string[]): ConnectorInfo[] {
  const out = new Map<string, ConnectorInfo>()
  const put = (c: ConnectorInfo): void => {
    // a folder's own switch in Claude Code says nothing about the default
    if (!out.has(c.name)) out.set(c.name, { ...c, status: 'unknown' })
  }
  for (const p of profiles.filter((x) => x.engine === 'claude')) claudeConnectors(p, undefined).forEach(put)
  const seen = new Set<string>()
  for (const cwd of cwds) {
    const key = slash(cwd).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    claudeConnectors(undefined, cwd).filter((c) => c.source !== 'user').forEach(put)
  }
  if (profiles.some((p) => p.engine === 'opencode')) for (const n of opencodeOwn(undefined)) put({ name: n, source: 'engine', status: 'unknown' })
  return [...out.values()]
}
