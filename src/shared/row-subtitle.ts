import type { ChatItem } from './types'

export type RowState = 'waiting' | 'running' | 'done' | undefined

/** Longest snippet kept per conversation (the row shows one ellipsised line). */
const MAX = 140

/** The first line of a message as plain text: markdown marks, code fences, links and list bullets removed. */
export function snippetOf(markdown: string): string {
  let inFence = false
  for (const raw of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const line = raw
      .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/(^|\s)[*_]+(\S)/g, '$1$2')
      .replace(/(\S)[*_]+(\s|$)/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim()
    if (!line || /^[-*_=|:\s]+$/.test(line)) continue
    return line.length > MAX ? `${line.slice(0, MAX - 1).trimEnd()}…` : line
  }
  return ''
}

/** What the last assistant message of a transcript says, as a one-line snippet ('' when there is none). */
export function lastSnippet(items: ChatItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'assistant') {
      const s = snippetOf(it.text)
      if (s) return s
    }
  }
  return ''
}

/** The tool a running turn is using now: the title of the last tool still running. */
export function runningTool(items: ChatItem[]): string {
  for (let i = items.length - 1; i >= 0 && i >= items.length - 40; i--) {
    const it = items[i]
    if (it.kind === 'tool' && it.status === 'running') return it.title || it.name
  }
  return ''
}

/**
 * The second line of a conversation row: the approval it waits for, the active plan step or the tool in use while
 * it runs, otherwise the first line of its last answer.
 */
export function rowSubtitle(i: { state: RowState; permission?: string; step?: string; tool?: string; snippet?: string }): string {
  if (i.state === 'waiting') return i.permission || i.snippet || ''
  if (i.state === 'running') return i.step || i.tool || ''
  return i.snippet || ''
}
