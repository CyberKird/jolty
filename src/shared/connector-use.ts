// Which connectors (MCP servers) a tool call of the chat uses. Every engine names such a call its own way; the names below are what the
// engines send today (Claude Code 2.1.353, Codex 0.179, OpenCode 2.2.1, Hermes).
import type { ChatItem, EngineKind } from './types'

export interface ConnectorUse {
  connector: string
  tool: string
}

/** Claude Code and Hermes put a server's name in the tool's name with everything but letters, digits, _ and - replaced. */
const plain = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_')

/** `names`: the connectors the chat has. Claude Code and Codex name the server in the call, so there an unknown one counts too. */
export function usesOf(engine: EngineKind, item: ChatItem, names: string[]): ConnectorUse[] {
  if (item.kind !== 'tool') return []
  if (engine === 'claude') {
    const m = /^mcp__(.+?)__(.+)$/.exec(item.name)
    if (!m) return []
    // a server's own name may hold "__" too: the longest known name that fits wins
    const known = names.filter((n) => item.name.startsWith(`mcp__${plain(n)}__`)).sort((a, b) => b.length - a.length)[0]
    return known ? [{ connector: known, tool: item.name.slice(`mcp__${plain(known)}__`.length) }] : [{ connector: m[1], tool: m[2] }]
  }
  if (engine === 'codex') {
    const m = /^([\w.-]+)\/([\w.-]+)$/.exec(item.name)
    return m ? [{ connector: m[1], tool: m[2] }] : []
  }
  if (engine === 'opencode') {
    // its MCP tools are called from code: tools.server.tool(...) or tools["server"]["tool"](...)
    const code = item.title === 'execute' ? (item.input as { code?: unknown } | undefined)?.code : undefined
    if (typeof code !== 'string') return []
    const out: ConnectorUse[] = []
    for (const m of code.matchAll(/\btools(?:\.([\w$]+)|\[\s*["'`]([^"'`]+)["'`]\s*\])(?:\.([\w$]+)|\[\s*["'`]([^"'`]+)["'`]\s*\])/g)) {
      const connector = names.find((n) => n === (m[1] ?? m[2]) || plain(n) === (m[1] ?? m[2]))
      if (connector && !out.some((u) => u.connector === connector)) out.push({ connector, tool: m[3] ?? m[4] })
    }
    return out
  }
  if (engine === 'hermes') {
    const connector = names.filter((n) => item.title.includes(`mcp_${plain(n).replace(/-/g, '_')}_`)).sort((a, b) => b.length - a.length)[0]
    if (!connector) return []
    const at = item.title.split(`mcp_${plain(connector).replace(/-/g, '_')}_`)[1]
    return [{ connector, tool: /^[\w-]*/.exec(at)![0] }]
  }
  return []
}

/** What the model looked for when it searched its tools, if this item is such a search; a search by exact names says nothing more than the call itself. */
export function searchOf(item: ChatItem): string | undefined {
  if (item.kind !== 'tool' || item.name !== 'ToolSearch') return undefined
  const q = (item.input as { query?: unknown } | undefined)?.query
  if (typeof q !== 'string' || !q.trim() || q.startsWith('select:')) return undefined
  const line = q.replace(/\s+/g, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 80)}...` : line
}

/** A connector's name as a person says it: "claude.ai Gmail" is Gmail, "plugin:github:github" is github. */
export const spokenName = (name: string): string => name.replace(/^claude(?:\.ai |_ai_)/, '').replace(/^plugin:[^:]+:/, '')
