// Where the words of a running dictation sit inside a text box the user can edit at the same time. Pure: texts and positions in,
// texts and positions out. The live words are a region [from, to) of the text; everything outside it is the user's.

export interface Region {
  from: number
  to: number
}

export interface Edit {
  text: string
  region: Region
  /** moves a caret or selection end of the old text to its place in the new one */
  move: (at: number) => number
}

/** The region now holds `words`, with a space on a side where it would stick to the user's text. No words: the region is empty again. */
export function writeRegion(text: string, region: Region, words: string): Edit {
  const before = text.slice(0, region.from)
  const after = text.slice(region.to)
  const body = words ? (/\S$/.test(before) ? ' ' : '') + words + (/^[\p{L}\p{N}]/u.test(after) ? ' ' : '') : ''
  const to = region.from + body.length
  const wasEmpty = region.from === region.to
  return {
    text: before + body + after,
    region: { from: region.from, to },
    // a caret at the end of the words stays at their end, one before them stays, one inside them keeps its place as far as there is text
    move: (at) => (at >= region.to && (wasEmpty || at > region.from) ? at + to - region.to : Math.min(at, to))
  }
}

/** What the user changed between two states of the box: old text [at, oldEnd) became new text [at, newEnd). `caret` is the caret after the change. */
export function findEdit(old: string, now: string, caret: number): { at: number; oldEnd: number; newEnd: number } {
  // the text after the caret is what the edit left alone: this settles "aa" typed into "aaaa"
  let tail = 0
  if (caret >= 0 && caret <= now.length && old.endsWith(now.slice(caret))) tail = now.length - caret
  const most = Math.min(old.length, now.length)
  let at = 0
  while (at < most - Math.min(tail, most) && old[at] === now[at]) at++
  if (!tail) while (tail < most - at && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  tail = Math.min(tail, most - at)
  return { at, oldEnd: old.length - tail, newEnd: now.length - tail }
}

/**
 * The user edited the box while the words come in. Outside the region: it only moves. Inside: the words on the screen are the
 * user's from now on (`taken`), and the next ones start a new region right after them.
 */
export function followEdit(old: string, now: string, region: Region, caret: number): { region: Region; taken: boolean } {
  const e = findEdit(old, now, caret)
  const grew = e.newEnd - e.oldEnd
  // before the words (or typed at the very place where the first ones will come: they come after it)
  if (e.oldEnd <= region.from) return { region: { from: region.from + grew, to: region.to + grew }, taken: false }
  if (e.at >= region.to) return { region, taken: false }
  const at = Math.max(0, Math.min(now.length, Math.max(region.to, e.oldEnd) + grew))
  return { region: { from: at, to: at }, taken: true }
}
