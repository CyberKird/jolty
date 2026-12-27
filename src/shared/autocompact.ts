// Autocompact: when an engine summarizes a full conversation by itself. The engine does it; Jolty only passes on what the user chose, and
// says what the engine answered. What the makers document (read on 2026-12-25):
//  - Claude Code (code.claude.com/docs/en/model-config, "Context window and auto-compaction"): on by default, also in Agent SDK sessions,
//    which is what Jolty runs. `autoCompactEnabled` turns it off, `autoCompactWindow` (100,000 tokens or more, held to the model's window)
//    sets how full the context gets. Not set, it is "auto", a window tuned per model, and the docs call that the recommended setting: 400K
//    on the models with a 1M window (it runs at about 367K), the model's own limit on the others.
//  - Codex (config reference and codex-rs/protocol/src/openai_models.rs, auto_compact_token_limit): `model_auto_compact_token_limit`; not
//    set, 90% of the model's window, and a higher number is held to that. Nothing turns it off.
// So the recommended value is no number of Jolty's: it is "not set", the engine's own.
import type { EngineKind } from './types'

/** The smallest window Claude Code takes; the one limit both engines get here. */
export const AUTOCOMPACT_MIN = 100_000
export const AUTOCOMPACT_MAX = 1_000_000
/** The sizes offered beside the recommended one: Claude Code's smallest, and the ones its docs use as examples. */
export const AUTOCOMPACT_SIZES = [AUTOCOMPACT_MIN, 200_000, 500_000, AUTOCOMPACT_MAX] as const

/** all: on, off and the size; size: the engine does it always, only its size can be set; none: the engine keeps it to itself */
export type AutoCompactControl = 'all' | 'size' | 'none'

export const autoCompactControl = (engine: EngineKind): AutoCompactControl => (engine === 'claude' ? 'all' : engine === 'codex' ? 'size' : 'none')

/** What the engine says about one conversation. */
export interface AutoCompactState {
  control: AutoCompactControl
  /** the running engine was asked: `enabled` and `at` are its own answer, not what the settings say */
  live: boolean
  enabled: boolean
  /** tokens in the context at which it compacts, when known */
  at?: number
}

/** The size as the engines take it; undefined (the recommended one) for anything that is not a size. */
export const cleanAutoCompactWindow = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= AUTOCOMPACT_MIN ? Math.min(AUTOCOMPACT_MAX, Math.round(v)) : undefined

type Chosen = { autoCompact?: boolean; autoCompactWindow?: number }

/** A size of its own for one chat, or for the started sessions: 'auto' is the recommended one, whatever the general setting is. */
export type OwnWindow = number | 'auto'

export const cleanOwnWindow = (v: unknown): OwnWindow | undefined => (v === 'auto' ? v : cleanAutoCompactWindow(v))

type General = Chosen & { childAutoCompactWindow?: OwnWindow }
type Chat = { autoCompactWindow?: OwnWindow; parentId?: string }

/** Where the size of a chat comes from: itself, the setting of the sessions a chat starts, or the general one. */
export const autoCompactFrom = (s: General, chat: Chat): 'chat' | 'started' | 'general' =>
  cleanOwnWindow(chat.autoCompactWindow) ? 'chat' : chat.parentId && cleanOwnWindow(s.childAutoCompactWindow) ? 'started' : 'general'

/** The settings as they count for one chat. */
export function autoCompactFor(s: General, chat: Chat): Chosen {
  const from = autoCompactFrom(s, chat)
  const own = from === 'chat' ? chat.autoCompactWindow : from === 'started' ? s.childAutoCompactWindow : s.autoCompactWindow
  return { autoCompact: s.autoCompact, autoCompactWindow: cleanAutoCompactWindow(own) }
}

/** Claude Code's own keys. What the user never chose here is left out, so their settings.json and /autocompact keep counting. */
export function claudeAutoCompact(s: Chosen): { autoCompactEnabled?: boolean; autoCompactWindow?: number } {
  const size = cleanAutoCompactWindow(s.autoCompactWindow)
  return { ...(typeof s.autoCompact === 'boolean' ? { autoCompactEnabled: s.autoCompact } : {}), ...(size ? { autoCompactWindow: size } : {}) }
}

/** Codex's own key, for the config of a thread. */
export function codexAutoCompact(s: Chosen): { model_auto_compact_token_limit?: number } {
  const size = cleanAutoCompactWindow(s.autoCompactWindow)
  return size ? { model_auto_compact_token_limit: size } : {}
}

/** The sizes worth offering for a context window: a larger one would be held to the model's own limit. The chosen one always shows. */
export function autoCompactSizes(window: number | undefined, chosen?: number): number[] {
  const fit = AUTOCOMPACT_SIZES.filter((n) => !window || n <= window)
  return chosen && !fit.includes(chosen as (typeof AUTOCOMPACT_SIZES)[number]) ? [...fit, chosen].sort((a, b) => a - b) : [...fit]
}
