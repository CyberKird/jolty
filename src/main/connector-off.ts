// Which connectors are off in one chat, and which are always in the context, as every engine asks for it: the chat's own list, or the default from the settings.
import type { SessionMeta } from '@shared/types'
import { cleanNames, effectiveOff } from '@shared/connectors'
import { BROWSER_SERVER } from './browser'
import { COMPUTER_SERVER } from './computer/names'
import { JOLTY_SERVER } from './jolty-tools'
import { loadSettings } from './store'

/** Jolty's own servers have switches of their own (Browser, Computer), and the Jolty tools always stay. */
export const JOLTY_OWN_SERVERS = [JOLTY_SERVER, BROWSER_SERVER, COMPUTER_SERVER]

function defaults(key: 'mcpOffDefault' | 'mcpAlwaysDefault'): string[] {
  try {
    return cleanNames(loadSettings()[key])
  } catch {
    return []
  }
}

export function offFor(meta: Pick<SessionMeta, 'mcpOff'>): string[] {
  return effectiveOff(meta.mcpOff, defaults('mcpOffDefault')).filter((n) => !JOLTY_OWN_SERVERS.includes(n))
}

/** All others are left to the engine, which puts a connector's tools in the context when the model looks for them. */
export function alwaysFor(meta: Pick<SessionMeta, 'mcpAlways'>): string[] {
  return cleanNames(meta.mcpAlways ?? defaults('mcpAlwaysDefault'))
}
