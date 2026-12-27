// A model that takes pictures but neither video nor sound (hearing.ts has those that hear) gets sheets of frames instead: taken evenly over the
// whole video, each with its time written on it. The words that go with them say that they are frames and that the sound is
// missing, so the model does not talk about a video it has not seen. Needs an ffmpeg that is already on this PC
// (JOLTY_FFMPEG, PATH, C:\ffmpeg\bin); without one the model is told that it has seen nothing.
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Attachment } from '@shared/types'

export interface VideoInfo {
  seconds: number
  w: number
  h: number
  sound: boolean
}

export interface SheetPlan {
  cols: number
  rows: number
  tileW: number
  tileH: number
  /** the moments of each sheet, in seconds */
  sheets: number[][]
}

/** The longest side of one frame: three of them side by side are as wide as a picture the models read without shrinking it. */
const TILE = 512
const MAX_SHEETS = 2
/** videos of one message that become frames; the rest are only named */
export const MAX_FRAMED_VIDEOS = 3

/** What `ffmpeg -i` says about a file. */
export function parseVideoInfo(err: string): Partial<VideoInfo> {
  const d = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(err)
  const video = err.split(/\r?\n/).find((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l))
  const size = video && /[ ,](\d{2,5})x(\d{2,5})(?=[ ,[]|$)/.exec(video)
  let w = size ? Number(size[1]) : undefined
  let h = size ? Number(size[2]) : undefined
  // a phone held upright writes a lying picture and a note to turn it; ffmpeg turns the frames by itself
  if (/rotation of -?(90|270)\b/.test(err)) [w, h] = [h, w]
  return { ...(d ? { seconds: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) } : {}), w, h, sound: /Stream #.*Audio:/.test(err) }
}

/** How many frames, when, and in which grid. */
export function planSheets(v: Pick<VideoInfo, 'seconds' | 'w' | 'h'>): SheetPlan {
  const scale = TILE / Math.max(v.w, v.h)
  const even = (n: number): number => Math.max(2, Math.round((n * scale) / 2) * 2)
  const tall = v.h > v.w * 1.2
  const [cols, rows] = tall ? [5, 2] : [3, 3]
  const per = cols * rows
  // two a second for a short clip, as many as fit for a long one
  const n = Math.min(per * MAX_SHEETS, Math.max(1, Math.ceil(v.seconds * 2)))
  const times = Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) / n) * v.seconds * 100) / 100)
  const sheets: number[][] = []
  for (let i = 0; i < n; i += per) sheets.push(times.slice(i, i + per))
  return { cols, rows, tileW: even(v.w), tileH: even(v.h), sheets }
}

/** 7.25 is "7.3s", 185 is "3m05s": no colon, which would need escaping in a filter. */
export function stamp(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const s = Math.floor(seconds)
  const mm = String(Math.floor((s % 3600) / 60))
  const ss = String(s % 60).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}h${mm.padStart(2, '0')}m${ss}s` : `${mm}m${ss}s`
}

/** The ffmpeg arguments for one sheet. Each moment is an input of its own, so a long file is jumped through and not decoded. */
export function sheetArgs(file: string, plan: SheetPlan, times: number[], withTimes: boolean | 'fine'): string[] {
  const { cols, tileW: w, tileH: h } = plan
  const label = (t: number): string => (withTimes ? `,drawtext=fontfile=arialbd.ttf:text=${withTimes === 'fine' ? `${t.toFixed(2)}s` : stamp(t)}:x=8:y=8:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=6` : '')
  const cells = times.map((t, i) => `[${i}:v:0]trim=end_frame=1,setpts=0,scale=${w}:${h},setsar=1,format=yuv420p${label(t)}[f${i}]`)
  const all = `${times.map((_, i) => `[f${i}]`).join('')}concat=n=${times.length}:v=1:a=0,tile=${Math.min(cols, times.length)}x${Math.ceil(times.length / cols)}:padding=4:color=black[out]`
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    // a file that calls itself a video may be a playlist that points at the network
    ...times.flatMap((t) => ['-protocol_whitelist', 'file,crypto,data', '-ss', String(t), '-i', file]),
    '-filter_complex', [...cells, all].join(';'), '-map', '[out]', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', '-'
  ]
}

/** What the model reads next to the sheets. */
export function framesText(name: string, v: VideoInfo, plan: SheetPlan, first: number): string {
  const n = plan.sheets.flat().length
  const many = plan.sheets.length > 1
  const which = `attached picture${many ? 's' : ''} ${plan.sheets.map((_, i) => first + i).join(' and ')}`
  return (
    `You cannot watch the video ${JSON.stringify(name)} (${stamp(v.seconds)}, ${v.w}x${v.h}), so Jolty took ${n} still frame${n === 1 ? '' : 's'} from it: ${which}. ` +
    `Read each picture from left to right, then down. The frames are at ${plan.sheets.flat().map(stamp).join(', ')}. ` +
    `${v.sound ? 'The sound is not included: you have not heard it. ' : 'The video has no sound. '}` +
    'What happens between two frames is not visible to you. Say so when the answer depends on it, and do not claim that you watched the video.'
  )
}

export const runMedia = (exe: string, args: string[], ms: number, maxBuffer = 32 << 20): Promise<{ out: Buffer; err: string; ok: boolean }> =>
  new Promise((resolve) => {
    const child = execFile(exe, args, { timeout: ms, windowsHide: true, maxBuffer, encoding: 'buffer', cwd: FONTS }, (e, out, err) => resolve({ out: out as Buffer, err: String(err), ok: !e }))
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // ended already
    }
  })

/** ffmpeg runs in the fonts folder: a font named by its path needs its colon escaped twice, one named alone does not */
const FONTS = ((): string | undefined => {
  const dir = path.join(process.env.SystemRoot || 'C:\\Windows', 'Fonts')
  return fs.existsSync(path.join(dir, 'arialbd.ttf')) ? dir : undefined
})()

/** The ffmpegs of this PC, best first; none when JOLTY_FFMPEG is "off". */
export async function ffmpegs(): Promise<string[]> {
  if (process.env.JOLTY_FFMPEG === 'off') return []
  const found = await new Promise<string>((resolve) =>
    execFile(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { timeout: 5000, windowsHide: true }, (_e, out) => resolve(String(out)))
  )
  const all = [process.env.JOLTY_FFMPEG, ...found.split(/\r?\n/).map((s) => s.trim()), 'C:\\ffmpeg\\bin\\ffmpeg.exe']
  return [...new Set(all.filter((p): p is string => Boolean(p) && fs.existsSync(p as string)))]
}

export interface Framed {
  images: Attachment[]
  text: string
  frames: number
}

/** A recording made by a browser does not say how long it is: read through it once, without decoding. */
export async function videoSeconds(exe: string, input: string[]): Promise<number | undefined> {
  const last = [...(await runMedia(exe, [...input, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], 60_000)).err.matchAll(/time=(\d+):(\d\d):(\d\d(?:\.\d+)?)/g)].at(-1)
  return last && Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])
}

/** The sheets of one video. `first`: the number of its first sheet among the pictures of the message. Throws with the reason, in English. */
export async function videoFrames(file: string, name: string, first: number): Promise<Framed> {
  const [exe] = await ffmpegs()
  if (!exe) throw new Error('there is no ffmpeg on this PC')
  const input = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file,crypto,data', '-i', file]
  const about = parseVideoInfo((await runMedia(exe, input, 20_000)).err)
  if (!about.w || !about.h) throw new Error('ffmpeg finds no picture in it')
  const info: VideoInfo = { seconds: about.seconds || (await videoSeconds(exe, input)) || 0.1, w: about.w, h: about.h, sound: Boolean(about.sound) }
  const plan = planSheets(info)
  const images: Attachment[] = []
  for (const [i, times] of plan.sheets.entries()) {
    let r = await runMedia(exe, sheetArgs(file, plan, times, Boolean(FONTS)), 60_000)
    // an ffmpeg built without text: the times stand in the message
    if ((!r.ok || !r.out.length) && FONTS) r = await runMedia(exe, sheetArgs(file, plan, times, false), 60_000)
    if (!r.ok || !r.out.length) throw new Error(`ffmpeg could not read frames from it${r.err.trim() ? ` (${r.err.trim().split(/\r?\n/).at(-1)!.slice(0, 200)})` : ''}`)
    images.push({ id: randomUUID(), name: `${name} (frames ${i + 1})`, mime: 'image/jpeg', data: r.out.toString('base64') })
  }
  return { images, text: framesText(name, info, plan, first), frames: plan.sheets.flat().length }
}

/** Frames for every video of a message. `already`: pictures that stand before them. A video that cannot be read is said, never passed over in silence. */
export async function framesFor(videos: { name: string; path: string }[], already: number, make = videoFrames): Promise<{ images: Attachment[]; text: string; taken: { name: string; frames: number }[]; failed: { name: string; why: string }[] }> {
  const images: Attachment[] = []
  const texts: string[] = []
  const taken: { name: string; frames: number }[] = []
  const failed: { name: string; why: string }[] = []
  for (const [i, v] of videos.entries()) {
    try {
      if (i >= MAX_FRAMED_VIDEOS) throw new Error(`only the first ${MAX_FRAMED_VIDEOS} videos of a message become frames`)
      const r = await make(v.path, v.name, already + images.length + 1)
      images.push(...r.images)
      texts.push(r.text)
      taken.push({ name: v.name, frames: r.frames })
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      failed.push({ name: v.name, why })
      texts.push(`You have not seen anything of the video ${JSON.stringify(v.name)}: Jolty could not take frames from it (${why}).`)
    }
  }
  return { images, text: texts.join('\n\n'), taken, failed }
}
