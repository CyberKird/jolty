// The user's own instructions for every conversation (Settings, shared/global-instructions.ts): how they reach a model on each engine.
import { createHash } from 'node:crypto'
import { cleanInstructions } from '@shared/global-instructions'
import type { SessionMeta } from '@shared/types'
import { loadSettings } from '../store'

/** What the user wrote in Settings for every conversation; '' when nothing. It goes last in an engine's instructions. */
export function userInstructions(): string {
  let text: string | undefined
  try {
    text = cleanInstructions(loadSettings().globalInstructions)
  } catch {
    // unreadable settings never stop a conversation
  }
  return text ? `The user wrote these instructions in Jolty's settings, for every conversation. Follow them, together with the instructions of the project:\n<user_instructions>\n${text}\n</user_instructions>` : ''
}

/**
 * What a conversation remembers of the instructions it was given: the user's words, in the sentence Jolty had around them when marks began.
 * That sentence stays as it is here whatever userInstructions() says later: a new wording in an update would otherwise make every
 * conversation the user has look as if its instructions had changed, and tell each of them again.
 */
export function markOf(now: string): string {
  const text = now.slice(now.indexOf('<user_instructions>'))
  return createHash('sha256').update(`The user wrote these instructions in Jolty's settings, for every conversation. Follow them, together with the instructions of the project:\n${text}`).digest('hex').slice(0, 16)
}

/** These read the instructions with their system prompt. That one is fixed when the conversation starts: Claude Code (2.1.353) and Codex keep sending the first one. */
const IN_SYSTEM_PROMPT = ['claude', 'codex']

/**
 * The message with the user's instructions in front, where the conversation does not have them yet: on an engine that takes no system prompt
 * from Jolty (Hermes, Gemini), and in a conversation that began before they were written or changed. In a message rather than a new system
 * prompt, so a long conversation is not read again at full price. Notes in `meta` what the conversation has been told.
 */
export function carryInstructions(meta: Pick<SessionMeta, 'engine' | 'engineSessionId' | 'instructions'>, message: string): string {
  // OpenCode is started again with the new ones and tells the conversation what changed
  if (meta.engine === 'opencode') return message
  const now = userInstructions()
  const mark = now ? markOf(now) : undefined
  if (IN_SYSTEM_PROMPT.includes(meta.engine) && !meta.engineSessionId) {
    meta.instructions = mark
    return message
  }
  // a command has to stay the first thing in its message: the next one carries them
  if (mark === meta.instructions || /^\/\w/.test(message)) return message
  const before = meta.instructions
  meta.instructions = mark
  if (!now) return `[Jolty] The user removed the instructions for every conversation given earlier: they no longer apply.\n\n${message}`
  return `[Jolty] ${now}${before ? '\nThey replace the ones for every conversation given earlier.' : ''}\n\n${message}`
}
