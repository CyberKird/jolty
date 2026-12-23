// The connectors (MCP servers) of a chat: where each one comes from, how it is doing, and which are off.
// A chat has its own off list once the user changed it there; until then the default from the settings applies.

/** where a connector is defined: ~/.claude.json, the chat folder's .mcp.json (or the local scope), a plugin, the claude.ai account, the engine's own configuration */
export type ConnectorSource = 'user' | 'project' | 'local' | 'plugin' | 'claudeai' | 'engine' | 'other'
/** 'unknown': not seen in a running process yet (only read from the files); 'off': switched off in Jolty; 'disabled': switched off in Claude Code for this folder */
export type ConnectorStatus = 'connected' | 'needs-auth' | 'failed' | 'pending' | 'disabled' | 'off' | 'unknown'

export interface ConnectorInfo {
  name: string
  source: ConnectorSource
  status: ConnectorStatus
  /** first line of the error a failed server reported */
  error?: string
  tools?: number
  /** the engine gives no way to switch it off for one chat: only listed */
  locked?: boolean
  /** its tools are in the context from the first message; otherwise the engine puts them there when the model looks for them */
  always?: boolean
  /** the engine lets a chat choose that */
  canAlways?: boolean
  /** the model has used it in this chat */
  used?: boolean
}

export interface ChatConnectors {
  items: ConnectorInfo[]
  /** what is off for this chat now (its own list, or the default) */
  off: string[]
  /** the chat has its own list instead of following the default */
  custom: boolean
  /** the default off list from the settings */
  defaults: string[]
  /** the ones always in the context in this chat, and by default */
  always: string[]
  alwaysDefaults: string[]
}

const MAX_NAMES = 300
const MAX_NAME = 200

/** A list of connector names from outside (renderer, phone, settings file): strings only, trimmed, no duplicates, bounded. */
export function cleanNames(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    if (typeof x !== 'string') continue
    const n = x.trim()
    // control characters never belong in a server name
    if (!n || n.length > MAX_NAME || /[\u0000-\u001f\u007f]/.test(n) || out.includes(n)) continue
    out.push(n)
    if (out.length >= MAX_NAMES) break
  }
  return out
}

/** What is off for a chat: its own list once it has one (even empty), otherwise the default. */
export function effectiveOff(own: string[] | undefined, defaults: unknown): string[] {
  return cleanNames(own ?? defaults)
}

/** Claude Code's scope or source names, mapped to the labels Jolty shows. */
export function sourceOf(v: string | undefined): ConnectorSource {
  switch (v) {
    case 'user':
    case 'project':
    case 'local':
    case 'plugin':
    case 'claudeai':
    case 'engine':
      return v
    case 'dynamic':
    case 'sdk':
      // Jolty hands the user's own stdio servers to every chat itself (mcp-share.ts): they still are the user's
      return 'user'
    default:
      return 'other'
  }
}

export function statusOf(v: string | undefined): ConnectorStatus {
  return v === 'connected' || v === 'needs-auth' || v === 'failed' || v === 'pending' || v === 'disabled' ? v : 'unknown'
}

/** Claude Code names account connectors "claude.ai <Name>" and plugin servers "plugin:<plugin>:<server>". */
export function guessSource(name: string): ConnectorSource {
  if (name.startsWith('claude.ai ')) return 'claudeai'
  if (name.startsWith('plugin:')) return 'plugin'
  return 'other'
}

export const SOURCES: ConnectorSource[] = ['project', 'local', 'user', 'plugin', 'claudeai', 'engine', 'other']

/**
 * One list from what the running process reports (`live`, best) and what the files say (`files`): a server the
 * process does not report because it was denied still shows, as off; one only in the files shows as unknown.
 * `hidden` are Jolty's own servers, which have switches of their own.
 */
export function mergeConnectors(live: ConnectorInfo[] | undefined, files: ConnectorInfo[], off: string[], hidden: string[] = []): ConnectorInfo[] {
  const byName = new Map<string, ConnectorInfo>()
  for (const f of files) if (!byName.has(f.name)) byName.set(f.name, { ...f })
  for (const l of live || []) {
    const known = byName.get(l.name)
    // the files know the scope better than a dynamic entry (Jolty's shared copy of a user server)
    byName.set(l.name, { ...l, source: known && l.source !== 'plugin' && known.source !== 'other' ? known.source : l.source, ...(known?.locked ? { locked: true } : {}),
      // switched off in Claude Code since: the process that answered had it, the next one will not
      ...(known?.status === 'disabled' ? { status: 'disabled' as const } : {}) })
  }
  // an account or plugin connector that is off is in no file the chat reads: keep it in the list so it can come back on.
  // Any other name off by default belongs to another folder and stays out.
  for (const n of off) if (!byName.has(n) && guessSource(n) !== 'other') byName.set(n, { name: n, source: guessSource(n), status: 'off' })
  const items = [...byName.values()].filter((c) => !hidden.includes(c.name))
  for (const c of items) if (off.includes(c.name) && !c.locked) c.status = 'off'
  return items.sort((a, b) => SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source) || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

/** Whether a connector works in the chat: not off in Jolty, not off in Claude Code. */
export const isOn = (c: ConnectorInfo): boolean => c.status !== 'off' && c.status !== 'disabled'
