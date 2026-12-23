// Dictation while you speak. Whisper has no streaming mode, so the sound since the last pause is transcribed again and again, and a
// word becomes solid once two passes in a row agree on it. A pause closes a stretch: its words are kept, and the next passes only read
// what came after, so a pass stays as quick after five minutes as after five seconds. Pure: sound and a transcriber in, words out. The
// text that stays in the message still comes from one full pass at the end (renderer/dictation.ts), as accurate as without live words.

export const RATE = 16000

/** energy is measured on frames of 30 ms */
const FRAME = 480
const secs = (s: number): number => Math.round(s * RATE)

/** the first pass waits for this much sound (less is a guess, often in the wrong language), the next ones for this much more */
const FIRST = secs(1)
/** the language is settled from this much sound on, when two passes hear the same one: until then no word is solid */
const SURE = secs(2.5)
const STEP = secs(0.4)
/** silence this long means the last word is finished */
const PAUSE = secs(0.6)
/** silence this long closes even a short stretch */
const LONG_PAUSE = secs(3)
/** a stretch is closed at a pause once it is this long, and at the quietest moment when no pause came until the second length */
const CLOSE_AT = secs(6)
const CLOSE_MAX = secs(15)
/** sound kept before the first word of a stretch */
const PRE_ROLL = secs(0.3)
/** the graphics card rests between passes at least as long as the last one took, and never less than this */
const REST_MS = 250
/** passes slower than this cannot follow speech: after three of them the live words stop and only the final text comes */
const TOO_SLOW_MS = 4000

const plain = (w: string): string => w.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const split = (text: string): string[] => text.split(/\s+/).filter(Boolean)

/** The words of one stretch: `solid` ones no longer change, `soft` ones still may. */
export interface Words {
  solid: string[]
  soft: string[]
}

/** How many of the new pass's words say what the solid words already say. A pass can split or spell a word differently, so this is the closest match, not the count. */
export function covered(solid: string[], words: string[]): number {
  if (!solid.length) return 0
  const a = solid.map(plain)
  const b = words.map(plain)
  let row = b.map((_, j) => j + 1)
  row.unshift(0)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  // the closest prefix; on a tie the one that ends with the same word, then the one nearest to the same number of words
  const off = (j: number): number => (b[j - 1] === a[a.length - 1] ? 0 : 100) + Math.abs(j - a.length)
  let best = 0
  for (let j = 1; j <= b.length; j++) if (row[j] < row[best] || (row[j] === row[best] && off(j) < off(best))) best = j
  return best
}

/** Takes one more pass in. `settled`: nothing was said after these words, so they are all final. Not `sure`: none of them is yet. */
export function agree(prev: Words, text: string, settled = false, sure = true): Words {
  const words = split(text)
  const rest = words.slice(covered(prev.solid, words))
  if (settled) return { solid: [...prev.solid, ...rest], soft: [] }
  if (!sure) return { solid: prev.solid, soft: rest }
  let same = 0
  // the last word may be cut in the middle: it waits, even when two passes read it the same way
  while (same < rest.length - 1 && same < prev.soft.length && plain(rest[same]) === plain(prev.soft[same])) same++
  return { solid: [...prev.solid, ...rest.slice(0, same)], soft: rest.slice(same) }
}

/** A pass that went wrong: the same few words over and over, or far more words than anyone can say in that time. */
export function nonsense(text: string, seconds: number): boolean {
  const words = split(text).map(plain)
  if (words.length > seconds * 7 + 6) return true
  for (let size = 1; size <= 4; size++) {
    let run = 0
    for (let i = size; i < words.length; i++) {
      run = words[i] && words[i] === words[i - size] ? run + 1 : 0
      if (run >= size * 4) return true
    }
  }
  return false
}

export interface Pass {
  text: string
  lang: string
  /** how long the engine worked on it */
  ms: number
}

export interface LiveOptions {
  /** transcribes a stretch; undefined when the pass was dropped or failed */
  transcribe: (pcm: Int16Array, lang: string, prompt: string) => Promise<Pass | undefined>
  /** the words to show now, all of them since the start (or since `take`) */
  show: (solid: string, soft: string) => void
  now?: () => number
}

export class LiveDictation {
  private sound = new Int16Array(RATE * 30)
  private length = 0
  private energy: number[] = []
  /** the words of the closed stretches */
  private done: string[] = []
  private words: Words = { solid: [], soft: [] }
  private start = 0
  /** where the last shown pass ended: what comes after it was not on the screen yet */
  private read = 0
  private mark = 0
  private busy = false
  private on = false
  private off = false
  private restUntil = 0
  private slow = 0
  private lang = 'auto'
  private guess = ''
  /** grows when the user takes the words: a pass that was already running belongs to the old ones */
  private round = 0
  private readonly now: () => number

  constructor(private readonly o: LiveOptions) {
    this.now = o.now || Date.now
  }

  /** the sound the final pass has to read: all of it, or what came after the words the user took over */
  get pcm(): Int16Array {
    return this.sound.slice(this.mark, this.length)
  }

  /** the user edited live words at least once */
  get taken(): boolean {
    return this.round > 0
  }

  /** something was said in `pcm` */
  get spoken(): boolean {
    return Boolean(this.speech(this.mark, this.level(this.mark)))
  }

  /** The transcriber is ready: the passes start, over what was said so far. Before this the sound is only kept. */
  begin(): void {
    this.on = true
    void this.run()
  }

  push(samples: Float32Array): void {
    if (this.length + samples.length > this.sound.length) {
      const more = new Int16Array(Math.max(this.sound.length * 2, this.length + samples.length))
      more.set(this.sound.subarray(0, this.length))
      this.sound = more
    }
    for (const x of samples) this.sound[this.length++] = Math.max(-1, Math.min(1, x)) * 0x7fff
    while ((this.energy.length + 1) * FRAME <= this.length) {
      let sum = 0
      for (let i = this.energy.length * FRAME, end = i + FRAME; i < end; i++) sum += (this.sound[i] / 0x7fff) ** 2
      this.energy.push(Math.sqrt(sum / FRAME))
    }
    void this.run()
  }

  /** The user edited the words on the screen: they are theirs now, and what is said next starts from nothing. */
  take(): void {
    this.round++
    this.mark = this.start = Math.max(this.read, this.start)
    this.read = this.start
    this.done = []
    this.words = { solid: [], soft: [] }
  }

  stop(): void {
    this.off = true
  }

  /**
   * What counts as speech from this sample on: it is measured against the recording itself, because microphones differ by a factor of a
   * hundred. No limit reaches it when nothing stands out of the room's own noise.
   */
  private level(from: number): number {
    const last = this.energy.slice(Math.max(0, Math.min(Math.floor(from / FRAME), this.energy.length - 330))).sort((x, y) => x - y)
    if (!last.length) return Infinity
    const floor = last[Math.floor(last.length / 10)]
    const loud = last[last.length - 1 - Math.min(8, Math.floor(last.length / 20))]
    return loud < 0.0005 || loud < floor * 1.8 ? Infinity : floor + (loud - floor) * 0.12
  }

  /** the first and the last frame with speech between two samples */
  private speech(from: number, level: number): { first: number; last: number; frames: number } | undefined {
    let first = -1
    let last = -1
    let frames = 0
    for (let i = Math.ceil(from / FRAME); i < this.energy.length; i++) {
      if (this.energy[i] < level) continue
      if (first < 0) first = i
      last = i
      frames++
    }
    // a click or a knock is shorter than a word
    return frames >= 8 ? { first: first * FRAME, last: (last + 1) * FRAME, frames } : undefined
  }

  /** the quietest moment of the last seconds, to cut a stretch without a pause */
  private quietest(from: number, to: number): number {
    let best = Math.floor(from / FRAME)
    let least = Infinity
    for (let i = best; i + 4 <= Math.floor(to / FRAME); i++) {
      const sum = this.energy[i] + this.energy[i + 1] + this.energy[i + 2] + this.energy[i + 3]
      if (sum < least) {
        least = sum
        best = i + 2
      }
    }
    return best * FRAME
  }

  private async run(): Promise<void> {
    // the next piece of sound (four a second) asks again: a pass always starts with the newest words
    if (this.busy || !this.on || this.off || this.now() < this.restUntil) return
    const said = this.speech(this.start, this.level(this.start))
    if (!said) {
      if (this.words.solid.length || this.words.soft.length) this.close(this.length)
      // nothing yet: a long silence is not kept in front of the first word, but a word that only just began is
      this.start = Math.max(this.start, this.length - RATE)
      return
    }
    if (!this.words.solid.length && !this.words.soft.length) this.start = Math.max(this.start, said.first - PRE_ROLL)
    let end = this.length
    const paused = end - said.last >= PAUSE
    const fresh = Math.min(end, said.last + PAUSE) - Math.max(this.read, this.start)
    // after a pause everything said is already on the screen
    if (paused && !this.words.soft.length && said.last <= this.read) {
      if (said.last - this.start >= CLOSE_AT || end - said.last >= LONG_PAUSE) this.close(end)
      return
    }
    if (end - this.start < FIRST || (fresh < STEP && !paused)) return
    const long = end - this.start
    // also a first pass that waited long for the model: one pass of Whisper reads 30 seconds
    const cut = long >= (paused ? CLOSE_MAX * 1.5 : CLOSE_MAX)
    if (cut) {
      const most = Math.min(end, this.start + CLOSE_MAX * 1.5)
      end = this.quietest(most - secs(5), most)
    }
    const close = cut || (paused && long >= CLOSE_AT)
    this.busy = true
    const round = this.round
    try {
      const from = this.start
      // the end of a stretch asks for the language again: people switch, and the first guess comes from one second of sound
      const p = await this.o.transcribe(this.sound.slice(from, end), close ? 'auto' : this.lang, this.done.slice(-40).join(' '))
      if (!p) {
        this.restUntil = this.now() + 1000
        return
      }
      this.restUntil = this.now() + Math.max(REST_MS, p.ms)
      this.slow = p.ms > TOO_SLOW_MS ? this.slow + 1 : 0
      if (this.slow >= 3) this.off = true
      if (this.off || round !== this.round) return
      const known = this.lang !== 'auto'
      if (close || (p.lang === this.guess && end - from >= SURE)) this.lang = p.lang || 'auto'
      this.guess = p.lang
      this.read = Math.max(this.read, end)
      const good = !nonsense(p.text, (end - from) / RATE)
      if (good && cut) {
        // the words on the screen reach past the cut: those stay in sight, as solid as they were, and the next stretch starts with them
        const { solid, soft } = this.words
        const seen = [...solid, ...soft]
        const kept = split(p.text)
        const k = covered(kept, seen)
        const n = Math.max(k, solid.length)
        this.words = { solid: solid.length >= k ? seen.slice(0, k) : [...solid, ...kept.slice(covered(solid, kept))], soft: [] }
        this.close(end, { solid: seen.slice(k, n), soft: seen.slice(n) })
      } else {
        if (good) this.words = agree(this.words, p.text, paused, known)
        if (close) this.close(end)
      }
      if (good) this.tell()
    } catch {
      this.restUntil = this.now() + 2000
    } finally {
      this.busy = false
    }
  }

  private close(at: number, next: Words = { solid: [], soft: [] }): void {
    this.done.push(...this.words.solid, ...this.words.soft)
    this.words = next
    this.start = at
    this.read = Math.max(this.read, at)
  }

  private tell(): void {
    this.o.show([...this.done, ...this.words.solid].join(' '), this.words.soft.join(' '))
  }
}
