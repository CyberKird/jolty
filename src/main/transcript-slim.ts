import type { ChatItem } from '@shared/types'

// A tool result can be megabytes (a Read of a big file, a browser screenshot). The engine keeps the
// original in its own session file; Jolty's copy only has to show the chat again, so it is clipped.
const CLIP = 20000

const head = Math.floor(CLIP * 0.7)
const MARK = /^\n\.\.\. \[\d+ characters omitted\] \.\.\.\n/

function clipText(s: string): string {
  // a text clipped before is a little longer than CLIP: clipping it again cut away the mark itself (and the true count) at every read,
  // so the same conversation never compared equal to its file and was never let go of
  if (s.length <= CLIP || (s.length <= CLIP + 60 && MARK.test(s.slice(head, head + 60)))) return s
  return `${s.slice(0, head)}
... [${s.length - CLIP} characters omitted] ...
${s.slice(s.length - (CLIP - head))}`
}

function clipDeep(v: unknown): unknown {
  if (typeof v === 'string') return clipText(v)
  if (Array.isArray(v)) return v.map(clipDeep)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clipDeep(x)]))
  return v
}

export function slimTranscript(items: ChatItem[]): ChatItem[] {
  return items.map((i) => {
    if (i.kind !== 'tool') return i
    // images a tool returned are shown live; they are the bulk of the file (54 of 61 MB in one chat) and are not kept
    const { images: _images, ...rest } = i
    return {
      ...rest,
      command: rest.command && clipText(rest.command),
      output: rest.output && clipText(rest.output),
      input: rest.input === undefined ? undefined : clipDeep(rest.input),
      diffs: rest.diffs?.map((d) => ({ ...d, diff: clipText(d.diff) }))
    }
  })
}
