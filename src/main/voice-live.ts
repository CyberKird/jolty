// The resident side of dictation: whisper-live (native/whisper-live) keeps the model in the graphics card's memory while you dictate,
// so a pass over the last words takes a fraction of a second instead of a new start of whisper-cli. It talks over stdin and stdout
// only: no port, no file with your voice. It ends by itself a minute after the last dictation, and when Jolty goes away.
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import os from 'os'
import readline from 'readline'

export interface Heard {
  text: string
  lang: string
  /** how long the engine worked on it */
  ms: number
}

/** the model leaves the memory this long after the last use */
const IDLE_MS = 60_000
/**
 * A load or an answer that takes longer than this never comes. The very first pass after an install or a driver update is several times
 * slower (the driver compiles the shaders): ended too early it would never get past that.
 */
const LOAD_MS = 90_000
const LIVE_MS = 60_000

interface Waiting {
  done: (h: Heard) => void
  fail: (e: Error) => void
  timer: NodeJS.Timeout
}

export class LiveWhisper {
  private child?: ChildProcessWithoutNullStreams
  private ready?: Promise<void>
  private waiting = new Map<number, Waiting>()
  private idle?: NodeJS.Timeout
  private id = 0
  /** ends the running process and everything that waits for it */
  private end?: (e: Error) => void

  constructor(
    private readonly exe: () => string,
    private readonly model: () => string,
    /** arguments before the model: the tests run a script in place of the engine */
    private readonly before: string[] = []
  ) {}

  get running(): boolean {
    return Boolean(this.child)
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  /** Loads the model if it is not loaded; every call pushes the idle end further away. */
  warm(): Promise<void> {
    clearTimeout(this.idle)
    if (!this.waiting.size) this.idle = setTimeout(() => this.stop(), IDLE_MS)
    return (this.ready ??= this.start())
  }

  private start(): Promise<void> {
    const p = spawn(this.exe(), [...this.before, this.model(), String(Math.min(8, os.cpus().length))], { windowsHide: true })
    this.child = p
    p.stderr.resume()
    return new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => gone(new Error('the speech model took too long to load')), LOAD_MS)
      const gone = (e: Error): void => {
        clearTimeout(timer)
        fail(e)
        // an old process that ends late must not take the new one's place away
        if (this.child !== p) return void p.kill()
        this.child = this.ready = this.end = undefined
        clearTimeout(this.idle)
        p.kill()
        for (const w of this.waiting.values()) {
          clearTimeout(w.timer)
          w.fail(e)
        }
        this.waiting.clear()
      }
      this.end = gone
      p.on('error', gone)
      p.stdin.on('error', gone)
      p.on('close', (code) => gone(new Error(`whisper-live exited with ${code}`)))
      readline.createInterface({ input: p.stdout }).on('line', (line) => {
        let m: { ready?: boolean; id?: number; error?: string } & Partial<Heard>
        try {
          m = JSON.parse(line)
        } catch {
          return
        }
        if (m.ready) {
          clearTimeout(timer)
          return ok()
        }
        const w = this.waiting.get(m.id as number)
        if (!w) return
        this.waiting.delete(m.id as number)
        clearTimeout(w.timer)
        if (m.error !== undefined) w.fail(new Error(m.error))
        else w.done({ text: String(m.text || '').replace(/\s+/g, ' ').trim(), lang: String(m.lang || ''), ms: Number(m.ms) || 0 })
      })
    })
  }

  /** `pcm`: 16 kHz mono, signed 16 bit. A live pass is dropped (an error) as soon as anything else is asked. */
  async hear(pcm: Uint8Array, o: { live: boolean; lang: string; prompt?: string }): Promise<Heard> {
    await this.warm()
    const p = this.child
    if (!p) throw new Error('whisper-live is gone')
    const id = ++this.id
    const prompt = Buffer.from(o.prompt || '')
    const seconds = pcm.length / 32000
    try {
      return await new Promise<Heard>((done, fail) => {
        // a final pass may take a while on a PC without a graphics card, but not for ever
        const timer = setTimeout(() => {
          this.waiting.delete(id)
          fail(new Error('whisper-live does not answer'))
          this.stop()
        }, o.live ? LIVE_MS : 60_000 + seconds * 5000)
        this.waiting.set(id, { done, fail, timer })
        clearTimeout(this.idle)
        p.stdin.write(`${id} ${o.live ? 'live' : 'final'} ${o.lang} ${pcm.length >> 1} ${prompt.length}\n`)
        p.stdin.write(prompt)
        p.stdin.write(pcm.subarray(0, pcm.length & ~1))
      })
    } finally {
      if (this.child) void this.warm().catch(() => undefined)
    }
  }

  stop(): void {
    clearTimeout(this.idle)
    this.end?.(new Error('whisper-live was stopped'))
  }
}
