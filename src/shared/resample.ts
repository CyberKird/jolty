/**
 * Brings sound to another rate as it arrives, piece by piece. An iPhone records at 48000 or 44100 a second whatever the page asks for,
 * and Whisper reads 16000. What the lower rate cannot hold is filtered out first (a windowed sinc), or it would come back as noise.
 */
export class Resampler {
  private readonly step: number
  private readonly half: number
  private readonly cut: number
  /** sound not used up yet, and where in it the next sample is read */
  private rest: Float32Array
  private at: number

  constructor(from: number, to: number) {
    this.step = from / to
    const wide = Math.max(1, this.step)
    this.cut = 0.94 / wide
    this.half = Math.ceil(16 * wide)
    // silence before the first sample, so it comes out as well
    this.rest = new Float32Array(this.half)
    this.at = this.half
  }

  push(chunk: Float32Array): Float32Array {
    if (this.step === 1) return chunk.slice()
    const x = new Float32Array(this.rest.length + chunk.length)
    x.set(this.rest)
    x.set(chunk, this.rest.length)
    const out: number[] = []
    for (; this.at + this.half < x.length; this.at += this.step) {
      const mid = Math.floor(this.at)
      let sum = 0
      let norm = 0
      for (let i = mid - this.half + 1; i <= mid + this.half; i++) {
        const t = i - this.at
        const a = Math.PI * t * this.cut
        const w = (a === 0 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (this.half + 1)))
        sum += w * (x[i] ?? 0)
        norm += w
      }
      out.push(sum / norm)
    }
    const drop = Math.max(0, Math.floor(this.at) - this.half)
    this.rest = x.slice(drop)
    this.at -= drop
    return Float32Array.from(out)
  }
}
