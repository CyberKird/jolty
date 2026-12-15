// Mentioning an earlier message of the chat ("refer to that message in my next one"). Unlike a reply, which quotes the text,
// a mention points at the message: who wrote it, when, and its first words. It waits as a chip above the composer and goes
// out as one plain line per message in front of the text, so every engine reads it and the sent bubble can show it again.
import { splitQuote } from './quote'

/** a mention carries at most this much of the message's text */
export const REF_MAX = 140
/** chips waiting above the composer, at most */
export const REFS_MAX = 5

export type RefLang = 'ro' | 'en'

export interface MsgRef {
  /** the transcript item it points at */
  id: string
  who: 'user' | 'agent'
  /** when it was written (ms), when known */
  at?: number
  excerpt: string
}

/** a mention read back from a sent message */
export interface SentRef {
  who: 'user' | 'agent'
  time?: string
  excerpt: string
}

/** The message's first words on one line: no Markdown marks, no quote or mention lines, cut on a word, never over REF_MAX. */
export function excerptOf(text: string, max = REF_MAX): string {
  const own = splitQuote(splitRefs(text).body).body
  const plain = own
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/[«»“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, '')}…`
}

/** "14:05", in the PC's own clock */
export function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** One mention as the model reads it, in the language of the app (Romanian, else English). */
export function refLine(ref: MsgRef, lang: RefLang): string {
  const time = ref.at ? clock(ref.at) : ''
  if (lang === 'ro') return `Referitor la ${ref.who === 'user' ? 'mesajul meu' : 'răspunsul tău'}${time ? ` de la ${time}` : ''}: «${ref.excerpt}»`
  return `Regarding ${ref.who === 'user' ? 'my message' : 'your reply'}${time ? ` at ${time}` : ''}: “${ref.excerpt}”`
}

/** The message as sent: one line per mention, a blank line, then the rest (which may start with a reply's quote). */
export function withRefs(refs: readonly MsgRef[] | undefined, text: string, lang: RefLang): string {
  if (!refs?.length) return text
  return `${refs.map((r) => refLine(r, lang)).join('\n')}\n\n${text}`
}

const LINE = /^(?:Referitor la (mesajul meu|răspunsul tău)(?: de la (\d{1,2}:\d{2}))?: «([^\n]*)»|Regarding (my message|your reply)(?: at (\d{1,2}:\d{2}))?: “([^\n]*)”)$/

/** Splits a sent message back into its mentions and the rest, for drawing the mentions as chips. */
export function splitRefs(text: string): { refs: SentRef[]; body: string } {
  const lines = text.split('\n')
  const refs: SentRef[] = []
  let i = 0
  for (; i < lines.length; i++) {
    const m = LINE.exec(lines[i].replace(/\r$/, ''))
    if (!m) break
    const mine = m[1] ? m[1] === 'mesajul meu' : m[4] === 'my message'
    const time = m[2] || m[5]
    refs.push({ who: mine ? 'user' : 'agent', ...(time ? { time } : {}), excerpt: m[3] ?? m[6] ?? '' })
  }
  // the mention lines are only ours when a blank line closes them (or nothing follows)
  if (!refs.length || (i < lines.length && lines[i].trim() !== '')) return { refs: [], body: text }
  return { refs, body: lines.slice(i + 1).join('\n') }
}

/** Adds a mention to the waiting ones: the same message once, the oldest dropped past REFS_MAX. */
export function addRef(list: readonly MsgRef[] | undefined, ref: MsgRef, max = REFS_MAX): MsgRef[] {
  const rest = (list || []).filter((r) => r.id !== ref.id)
  return [...rest, ref].slice(-max)
}

export const dropRef = (list: readonly MsgRef[] | undefined, id: string): MsgRef[] => (list || []).filter((r) => r.id !== id)

interface Item {
  kind: string
  id: string
  text?: string
  at?: number
  turn?: { ms: number }
}

/**
 * The mention of transcript item `id`: the user's own messages carry their time; an answer that closed a turn is dated by the
 * message that started the turn plus how long the turn took, an answer in the middle of a turn has no time.
 */
export function refFor(items: readonly Item[], id: string): MsgRef | undefined {
  const i = items.findIndex((it) => it.id === id)
  const it = items[i]
  if (!it || (it.kind !== 'user' && it.kind !== 'assistant') || !it.text?.trim()) return undefined
  const excerpt = excerptOf(it.text)
  if (!excerpt) return undefined
  if (it.kind === 'user') return { id, who: 'user', ...(it.at ? { at: it.at } : {}), excerpt }
  let at: number | undefined
  if (it.turn) {
    for (let j = i - 1; j >= 0; j--) {
      if (items[j].kind === 'user') {
        const started = items[j].at
        if (started) at = started + it.turn.ms
        break
      }
    }
  }
  return { id, who: 'agent', ...(at ? { at } : {}), excerpt }
}

/** The last messages of the chat that can be mentioned, newest first, for "@" in the composer. */
export function recentRefs(items: readonly Item[], query: string, max = 4): MsgRef[] {
  const q = query.trim().toLowerCase()
  const out: MsgRef[] = []
  for (let i = items.length - 1; i >= 0 && out.length < max; i--) {
    const it = items[i]
    if ((it.kind !== 'user' && it.kind !== 'assistant') || (it as { auto?: boolean }).auto) continue
    const ref = refFor(items, it.id)
    if (ref && (!q || ref.excerpt.toLowerCase().includes(q))) out.push(ref)
  }
  return out
}
