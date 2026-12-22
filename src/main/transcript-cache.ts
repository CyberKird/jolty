import fs from 'fs'
import type { ChatItem } from '@shared/types'
import { slimTranscript, transcriptFile } from './store'

/** a conversation nobody asked for in this long is read from its file again the next time */
const IDLE_MS = (process.env.JOLTY_TEST && Number(process.env.JOLTY_TRANSCRIPT_IDLE_MS)) || 5 * 60e3

/**
 * Whether the file holds everything the memory does. It leaves out the images a tool returned and cuts very long texts, and those are
 * still shown while Jolty runs: such a conversation stays in memory.
 */
export function sameOnDisk(items: ChatItem[]): boolean {
  return items.every((it) => {
    if (it.kind !== 'tool') return true
    if (it.images?.length) return false
    const slim = slimTranscript([it])[0] as typeof it
    return (
      slim.output === it.output &&
      slim.command === it.command &&
      (it.diffs ?? []).every((d, i) => d.diff === slim.diffs?.[i]?.diff) &&
      JSON.stringify(slim.input) === JSON.stringify(it.input)
    )
  })
}

/**
 * The conversations read so far. They used to stay for as long as Jolty ran (40 opened chats: 460 MB in the main process alone); now
 * one that nothing works on, that is saved whole and that was not asked for in a while is dropped. `held` says who still needs one.
 */
export class TranscriptCache extends Map<string, ChatItem[]> {
  private used = new Map<string, number>()
  /** array checked and found not whole on disk, so the check is not repeated until it grows */
  private keeps = new WeakMap<ChatItem[], number>()

  constructor(private held: (id: string) => boolean) {
    super()
  }

  override get(id: string): ChatItem[] | undefined {
    const t = super.get(id)
    if (t) this.used.set(id, Date.now())
    return t
  }

  override set(id: string, items: ChatItem[]): this {
    // (the field is not there yet while Map's own constructor runs)
    this.used?.set(id, Date.now())
    return super.set(id, items)
  }

  override delete(id: string): boolean {
    this.used.delete(id)
    return super.delete(id)
  }

  /** Drops what can be read again; returns how many. */
  sweep(now = Date.now(), idle = IDLE_MS): number {
    let n = 0
    for (const [id, items] of [...this.entries()]) {
      if (now - (this.used.get(id) ?? 0) < idle || this.held(id) || this.keeps.get(items) === items.length) continue
      if (!fs.existsSync(transcriptFile(id)) || !sameOnDisk(items)) {
        this.keeps.set(items, items.length)
        continue
      }
      this.delete(id)
      n++
    }
    return n
  }

  /** Sweeps on its own from now on. */
  start(): void {
    setInterval(() => this.sweep(), Math.min(60e3, IDLE_MS)).unref()
  }
}
