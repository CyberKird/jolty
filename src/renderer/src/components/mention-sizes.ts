import { formatSize, statable } from '@shared/file-size'
import { fileSize } from './file-sizes'
import './info-chips.css'

const MAX_PER_MESSAGE = 12

/** Adds " 20,5 MB" after each path chip of a finished answer whose file exists. A sibling is added, never text inside the chip. */
export function markMentionSizes(root: HTMLElement | null): void {
  if (!root) return
  let n = 0
  for (const chip of root.querySelectorAll<HTMLElement>('code.cv[data-k="path"]')) {
    if (n >= MAX_PER_MESSAGE) break
    const path = (chip.textContent || '').trim().replace(/:\d+(?::\d+)?$/, '')
    if (!statable(path) || chip.nextElementSibling?.classList.contains('cv-size')) continue
    n++
    void fileSize(path).then((info) => {
      if (!info.exists || !chip.isConnected || chip.nextElementSibling?.classList.contains('cv-size')) return
      const tag = document.createElement('span')
      tag.className = 'cv-size'
      tag.setAttribute('aria-hidden', 'true')
      tag.textContent = formatSize(info.size)
      chip.after(tag)
    })
  }
}
