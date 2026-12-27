// Sound for the models that hear (their engine lists "audio" among what they take). A video becomes parts: a sheet of frames, then the
// sound of those same seconds, which is how OpenAI's own video tool hands a video to the model. One long recording next to a few frames
// gave wrong answers about sync, and even with short parts the model places a sound some tenths of a second off. So the moments at which
// the sound suddenly gets louder are measured here and stand in the message: with them it was right to a hundredth of a second.
// Texts are for a model, in English.
import { randomUUID } from 'crypto'
import type { Attachment } from '@shared/types'
import { ffmpegs, parseVideoInfo, runMedia, sheetArgs, videoSeconds, type SheetPlan } from './video-frames'

export const RATE = 24_000
/** seconds of sound in one message: as a data URL a recording may have 50 MB */
export const HEAR_SECONDS = 600
/** seconds in one conversation: a request takes 64 MB of sound, that of the earlier turns included */
export const CHAT_HEAR_SECONDS = 1200
/** recordings and videos of one message */
export const MAX_HEARD = 3
const MAX_PARTS = 8
const PART_SECONDS = 2
const FRAMES = 16
const TILE = 384
/** loud moments named for one part of a video, or for one recording */
const MOMENTS = 12

/**
 * The seconds at which the sound jumps up, the clearest ones when there are many. `from`, `to` (samples): only this part of it, counted
 * from its start; a sound that already rang when the part began is no moment of it.
 */
export function loudMoments(whole: Int16Array, from = 0, to = whole.length, rate = RATE): number[] {
  const hop = Math.round(rate / 100)
  const before = Math.min(20, Math.floor(from / hop))
  const pcm = whole.subarray(from - before * hop, to)
  const level: number[] = []
  for (let i = 0; i + hop <= pcm.length; i += hop) {
    let sum = 0
    for (let k = i; k < i + hop; k++) sum += pcm[k] * pcm[k]
    level.push(10 * Math.log10(1 + sum / hop))
  }
  const found: { at: number; jump: number }[] = []
  for (let i = 0; i < level.length; i++) {
    // against the quietest of the 50 ms before; under 40 is a noise nobody hears
    const jump = level[i] - (i ? Math.min(...level.slice(Math.max(0, i - 5), i)) : 0)
    if (level[i] < 40 || jump < 12) continue
    const last = found.at(-1)
    if (last && i - last.at <= 10) last.jump = Math.max(last.jump, jump)
    else found.push({ at: i, jump })
  }
  return found.filter((f) => f.at >= before).sort((a, b) => b.jump - a.jump).slice(0, MOMENTS).sort((a, b) => a.at - b.at).map((f) => (f.at - before) / 100)
}

export function wav(pcm: Int16Array, rate = RATE): Buffer {
  const head = Buffer.alloc(44)
  const bytes = pcm.length * 2
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + bytes, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(bytes, 40)
  return Buffer.concat([head, Buffer.from(pcm.buffer, pcm.byteOffset, bytes)])
}

export interface WatchPlan extends SheetPlan {
  /** seconds in one part */
  part: number
}

/** Two seconds in a part while the video is short; a longer one gets longer parts, not more of them. */
export function planParts(v: { seconds: number; w: number; h: number }): WatchPlan {
  const n = Math.min(MAX_PARTS, Math.max(1, Math.ceil(v.seconds / PART_SECONDS)))
  const part = v.seconds / n
  const scale = TILE / Math.max(v.w, v.h)
  const even = (x: number): number => Math.max(2, Math.round((x * scale) / 2) * 2)
  const [cols, rows] = v.h > v.w * 1.2 ? [8, 2] : [4, 4]
  const sheets = Array.from({ length: n }, (_, p) => Array.from({ length: FRAMES }, (_, i) => Math.round((p * part + ((i + 0.5) / FRAMES) * part) * 100) / 100))
  return { cols, rows, tileW: even(v.w), tileH: even(v.h), sheets, part }
}

const sec = (n: number): string => String(Math.round(n * 100) / 100)
const said = (at: number[]): string => (at.length ? at.map(sec).join(', ') : 'none')
const recording = (name: string, pcm: Int16Array): Attachment => ({ id: randomUUID(), name, mime: 'audio/wav', data: wav(pcm).toString('base64') })
const MEASURED =
  'Your own sense of when something is heard can be off by some tenths of a second. The moments given here are measured from the file: use them for timing, and your hearing for what the sound is and how it sounds.'

async function listen(exe: string, file: string, seconds: number): Promise<Int16Array> {
  // a sound that starts later than the picture keeps its distance: the gap is filled with silence
  const r = await runMedia(
    exe,
    ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,crypto,data', '-i', file, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-t', String(seconds), '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'],
    120_000,
    (Math.ceil(seconds) + 2) * RATE * 2
  )
  if (!r.ok || r.out.length < RATE / 20) throw new Error(`ffmpeg could not read its sound${r.err.trim() ? ` (${r.err.trim().split(/\r?\n/).at(-1)!.slice(0, 200)})` : ''}`)
  // a copy of its own: the samples need an even start
  return new Int16Array(new Uint8Array(r.out).buffer, 0, Math.floor(r.out.length / 2))
}

export interface Heard {
  /** in the order the model gets them */
  media: Attachment[]
  text: string
  frames: number
  /** seconds of sound */
  seconds: number
}

/** One recording or one video, with at most `left` seconds of sound. Throws with the reason, in English. */
export async function hear(file: string, name: string, left: number, firstPicture: number, firstRecording: number): Promise<Heard> {
  const [exe] = await ffmpegs()
  if (!exe) throw new Error('there is no ffmpeg on this PC')
  const input = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file,crypto,data', '-i', file]
  const about = parseVideoInfo((await runMedia(exe, input, 20_000)).err)
  const q = JSON.stringify(name)
  if (!about.w || !about.h) {
    if (!about.sound) throw new Error('ffmpeg finds neither sound nor picture in it')
    if (left < 1) throw new Error(FULL)
    const pcm = await listen(exe, file, left)
    const seconds = pcm.length / RATE
    const cut = about.seconds && about.seconds > seconds + 1 ? ` The file is ${sec(about.seconds)} s long: you hear only its first ${sec(seconds)} s, so say so when it matters.` : ''
    return {
      media: [recording(name, pcm)],
      text: `Attached recording ${firstRecording} is the sound file ${q} (${sec(seconds)} s, mixed to one channel): you can hear it.${cut} The sound suddenly gets louder at (seconds, the clearest moments): ${said(loudMoments(pcm))}. ${MEASURED}`,
      frames: 0,
      seconds
    }
  }
  const seconds = about.seconds || (await videoSeconds(exe, input)) || 0.1
  const plan = planParts({ seconds, w: about.w, h: about.h })
  let pcm: Int16Array | undefined
  let silent = about.sound ? '' : ' It has no sound.'
  if (about.sound) {
    if (left < 1) silent = ` Its sound is not included: ${FULL}.`
    else pcm = await listen(exe, file, Math.min(left, seconds))
  }
  const media: Attachment[] = []
  const lines: string[] = []
  let sounds = 0
  let rec = firstRecording
  for (const [i, times] of plan.sheets.entries()) {
    let r = await runMedia(exe, sheetArgs(file, plan, times, 'fine'), 60_000)
    if (!r.ok || !r.out.length) r = await runMedia(exe, sheetArgs(file, plan, times, false), 60_000)
    if (!r.ok || !r.out.length) throw new Error(`ffmpeg could not read frames from it${r.err.trim() ? ` (${r.err.trim().split(/\r?\n/).at(-1)!.slice(0, 200)})` : ''}`)
    media.push({ id: randomUUID(), name: `${name} (frames ${i + 1})`, mime: 'image/jpeg', data: r.out.toString('base64') })
    const from = i * plan.part
    const [start, end] = [Math.round(from * RATE), Math.round((from + plan.part) * RATE)]
    const piece = pcm?.subarray(start, end)
    let line = `Part ${i + 1}, ${sec(from)} to ${sec(from + plan.part)} s: picture ${firstPicture + i} (frames at ${times.map(sec).join(', ')})`
    // the end of the picture may outlast the sound
    if (pcm && piece && piece.length >= RATE / 20) {
      media.push(recording(`${name} (sound ${i + 1})`, piece))
      sounds += piece.length / RATE
      line += `, recording ${rec++} (its second 0 is second ${sec(from)} of the video; louder at ${said(loudMoments(pcm, start, end).map((t) => from + t))} s of the video)`
    } else if (pcm) line += ', no sound for this part'
    lines.push(line)
  }
  const cut = pcm && sounds < seconds - 1 ? ` You hear only the first ${sec(sounds)} s of its sound.` : ''
  const coarse = plan.part > PART_SECONDS * 1.5 ? ` The frames are ${sec(plan.part / FRAMES)} s apart: to judge sync more tightly than that, ask for a shorter clip around the moment.` : ''
  return {
    media,
    text:
      `The video ${q} (${sec(seconds)} s, ${about.w}x${about.h}) is attached in ${plan.sheets.length} part${plan.sheets.length > 1 ? 's' : ''}: the frames of a part${pcm ? ', then the sound of the same seconds, mixed to one channel' : ''}. ` +
      `Read each picture from left to right, then down; the time stands on every frame.${silent}${cut}\n${lines.join('\n')}\n` +
      `${pcm ? `${MEASURED} ` : ''}What happens between two frames is not visible to you.${coarse}`,
    frames: plan.sheets.flat().length,
    seconds: sounds
  }
}

const FULL = 'this conversation already holds as much sound as a request can take; a new conversation can hear it'

export interface HeardAll {
  media: Attachment[]
  text: string
  seconds: number
  taken: { name: string; frames: number; seconds: number }[]
  failed: { name: string; why: string }[]
}

/** Every recording and video of a message. `already`: pictures before them; `left`: seconds of sound the conversation can still take. */
export async function hearAll(files: { name: string; path: string }[], already: number, left = HEAR_SECONDS, make = hear): Promise<HeardAll> {
  const all: HeardAll = { media: [], text: '', seconds: 0, taken: [], failed: [] }
  const texts: string[] = []
  const budget = Math.max(0, Math.min(left, HEAR_SECONDS))
  for (const [i, f] of files.entries()) {
    try {
      if (i >= MAX_HEARD) throw new Error(`only the first ${MAX_HEARD} recordings and videos of a message are played to you`)
      const sounds = all.media.filter((m) => m.mime.startsWith('audio/')).length
      const r = await make(f.path, f.name, budget - all.seconds, already + all.media.length - sounds + 1, sounds + 1)
      all.media.push(...r.media)
      all.seconds += r.seconds
      all.taken.push({ name: f.name, frames: r.frames, seconds: r.seconds })
      texts.push(r.text)
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      all.failed.push({ name: f.name, why })
      texts.push(`You have neither seen nor heard anything of ${JSON.stringify(f.name)}: Jolty could not prepare it (${why}).`)
    }
  }
  all.text = texts.join('\n\n')
  return all
}
