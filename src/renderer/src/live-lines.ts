/** The lines of a file being written, kept in the page from one update to the next (see LiveCode in LivePanel.tsx). */
export interface LiveLines {
  /** how many lines of the file come before the first of these */
  from: number
  lines: string[]
}

/** Coloured code cut into lines that each stand on their own: a colour that runs over several lines is closed and opened again. */
export function splitHtmlLines(html: string): string[] {
  const out: string[] = []
  const open: string[] = []
  let line = ''
  for (const part of html.split(/(<[^>]*>|\n)/)) {
    if (part === '\n') {
      out.push(`${line}${'</span>'.repeat(open.length)}\n`)
      line = open.join('')
      continue
    }
    if (part.startsWith('</')) open.pop()
    else if (part.startsWith('<')) open.push(part)
    line += part
  }
  out.push(line + '</span>'.repeat(open.length))
  return out
}

/** What turns the lines in the page into the next ones: how many go at the top, which of the rest are written again. */
export function linePlan(was: LiveLines | undefined, next: LiveLines): { drop: number; write: number[] } {
  const all = (): number[] => next.lines.map((_, i) => i)
  const drop = was ? next.from - was.from : 0
  // another file, one that got shorter, or nothing in common: from scratch
  if (!was || drop < 0 || drop >= was.lines.length || was.lines.length - drop > next.lines.length) return { drop: was?.lines.length ?? 0, write: all() }
  return { drop, write: all().filter((i) => was.lines[i + drop] !== next.lines[i]) }
}

const shown = new WeakMap<HTMLElement, LiveLines>()

/**
 * Shows the lines in `box`, touching only the ones that changed. Writing all of them again on every update (about 16 a
 * second) made the browser style and lay out some 2,000 elements each time, and clicks waited for that.
 */
export function showLines(box: HTMLElement, next: LiveLines): void {
  const { drop, write } = linePlan(shown.get(box), next)
  for (let i = 0; i < drop; i++) box.firstElementChild?.remove()
  const fresh = document.createDocumentFragment()
  const have = box.children.length
  for (const i of write) {
    const el = i < have ? box.children[i] : fresh.appendChild(document.createElement('span'))
    el.innerHTML = next.lines[i]
  }
  box.append(fresh)
  shown.set(box, next)
}
