// Image files a chat mentions by path, found in its text and read for a preview by themselves (an image the answer embeds on purpose, with
// Markdown, is chat-images.ts and may be anywhere on the PC). The page names a path; which folders may be read is decided here: the
// conversation's own folder, the user's memory folder, Jolty's temporary folders and the folders the user approved. A path is followed link
// by link before anything is opened, so a symlink or junction cannot lead out of those folders, and a server path (\\server\share) is
// refused without being touched (touching one already sends the Windows sign-in to that server).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isImageName, type PicData, type PicInfo, type PicState } from '@shared/image-paths'
import { MAX_FILE, sniff } from './chat-images'

/** a small file can unpack to gigabytes: above this many pixels it is not decoded */
const MAX_PIXELS = 150_000_000
const MAX_ASK = 60
const ROOT_TTL = 10_000

/** A folder images may be read from; `only`: just its sub-folders with such a name. */
export interface Root {
  dir: string
  only?: RegExp
}

class Refused extends Error {
  constructor(readonly state: PicState) {
    super(state)
  }
}

export const isServer = (p: string): boolean => /^[\\/]{2}/.test(p)
const WIN = process.platform === 'win32'

/** Jolty's own temporary folders (jolty-images, jolty-attachments...), not the rest of the temp folder. */
export const tempRoot = (): Root => ({ dir: os.tmpdir(), only: /^jolty-/i })

function inside(file: string, root: Root): boolean {
  const fold = (p: string): string => (WIN || process.platform === 'darwin' ? p.toLowerCase() : p)
  const rel = path.relative(fold(root.dir), fold(file))
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false
  const parts = rel.split(path.sep)
  return !root.only || (parts.length > 1 && root.only.test(parts[0]))
}

/** The real place of a path, one link at a time: a link to a server is refused before Windows would open it. */
export async function follow(p: string, hops = 0): Promise<string> {
  if (isServer(p)) throw new Refused('outside')
  const start = path.parse(p).root
  const parts = p.slice(start.length).split(path.sep).filter(Boolean)
  let at = start
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(at, parts[i])
    const st = await fs.promises.lstat(next)
    if (st.isSymbolicLink()) {
      if (hops >= 32) throw new Refused('missing')
      const target = (await fs.promises.readlink(next)).replace(/^\\\\\?\\(?=[a-z]:)/i, '')
      if (isServer(target)) throw new Refused('outside')
      return follow(path.join(path.resolve(at, target), ...parts.slice(i + 1)), hops + 1)
    }
    at = next
  }
  // the name as the disk has it (short 8.3 names, letter case); a mapped network drive shows itself as a server here
  const real = await realpath(at)
  if (isServer(real)) throw new Refused('outside')
  return real
}

export const realpath = (p: string): Promise<string> => new Promise((done, fail) => fs.realpath.native(p, (e, r) => (e ? fail(e) : done(r))))

const realRoots = new Map<string, { dir?: string; at: number }>()
async function realRoot(root: Root): Promise<Root | undefined> {
  if (!path.isAbsolute(root.dir) || isServer(root.dir)) return undefined
  const hit = realRoots.get(root.dir)
  if (hit && Date.now() - hit.at < ROOT_TTL) return hit.dir ? { ...root, dir: hit.dir } : undefined
  const dir = await follow(path.normalize(root.dir)).catch(() => undefined)
  if (realRoots.size > 200) realRoots.clear()
  realRoots.set(root.dir, { dir, at: Date.now() })
  return dir ? { ...root, dir } : undefined
}

/** The file behind a mentioned path, or a Refused with the reason. */
async function locate(raw: unknown, cwd: string | undefined, roots: Root[]): Promise<{ real: string; stamp: string }> {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || raw.includes('\0') || !isImageName(raw)) throw new Refused('bad')
  if (isServer(raw)) throw new Refused('outside')
  const drive = /^[a-z]:[\\/]/i.test(raw)
  // `C:x.png`, `x.png:stream` and `\x.png` (the root of whatever drive Jolty runs on) name no plain file
  if (WIN && (raw.slice(drive ? 2 : 0).includes(':') || (!drive && path.isAbsolute(raw)))) throw new Refused('bad')
  if (!path.isAbsolute(raw) && !cwd) throw new Refused('missing')
  const file = path.resolve(cwd || '', raw)
  if (isServer(file)) throw new Refused('outside')
  const real = (await Promise.all(roots.map(realRoot))).filter((r): r is Root => Boolean(r))
  // outside by its own name: refused without looking at the disk, so nothing is learned about it
  if (![...roots, ...real].some((r) => inside(file, r))) throw new Refused('outside')
  let at: string
  try {
    at = await follow(file)
  } catch (e) {
    throw e instanceof Refused ? e : new Refused('missing')
  }
  if (!real.some((r) => inside(at, r))) throw new Refused('outside')
  const st = await fs.promises.stat(at).catch(() => undefined)
  if (!st?.isFile()) throw new Refused('missing')
  if (st.size > MAX_FILE) throw new Refused('big')
  return { real: at, stamp: `${Math.round(st.mtimeMs)}-${st.size}` }
}

/** Which of the mentioned paths can be shown (nothing is decoded; the bytes are looked at when the picture is asked for). */
export async function askImages(paths: unknown, cwd: string | undefined, roots: Root[]): Promise<PicInfo[]> {
  if (!Array.isArray(paths)) return []
  return Promise.all(
    paths
      .filter((p): p is string => typeof p === 'string')
      .slice(0, MAX_ASK)
      .map(async (p): Promise<PicInfo> => {
        try {
          return { path: p, state: 'ok', ...(await locate(p, cwd, roots)) }
        } catch (e) {
          return { path: p, state: e instanceof Refused ? e.state : 'missing' }
        }
      })
  )
}

/** The bytes of one image. Everything is checked again here, then on the opened file, so a file swapped in between is not served. */
export async function readImage(p: unknown, cwd: string | undefined, roots: Root[]): Promise<PicData & { bytes: Uint8Array<ArrayBuffer> }> {
  const { real } = await locate(p, cwd, roots)
  const file = await fs.promises.open(real, 'r')
  try {
    const st = await file.stat()
    if (!st.isFile()) throw new Refused('missing')
    if (st.size > MAX_FILE) throw new Refused('big')
    if ((await realpath(real)) !== real) throw new Refused('outside')
    const bytes = new Uint8Array(st.size)
    let got = 0
    while (got < st.size) {
      const { bytesRead } = await file.read(bytes, got, st.size - got, got)
      if (!bytesRead) break
      got += bytesRead
    }
    const kind = got === st.size ? sniff(bytes) : undefined
    const size = kind && imageSize(bytes)
    if (!kind || !size) throw new Refused('bad')
    if (size.width * size.height > MAX_PIXELS) throw new Refused('big')
    return { mime: `image/${kind}`, ...size, bytes }
  } finally {
    await file.close()
  }
}

/** Width and height from the header; nothing for a file that only starts like an image. */
export function imageSize(b: Uint8Array): { width: number; height: number } | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const ok = (width: number, height: number): { width: number; height: number } | undefined => (width > 0 && height > 0 ? { width, height } : undefined)
  try {
    const kind = sniff(b)
    if (kind === 'png') return ok(v.getUint32(16), v.getUint32(20))
    if (kind === 'gif') return ok(v.getUint16(6, true), v.getUint16(8, true))
    if (kind === 'webp') {
      const chunk = String.fromCharCode(...b.subarray(12, 16))
      if (chunk === 'VP8X') return ok(1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(27, true) & 0xffffff))
      if (chunk === 'VP8L') {
        const n = v.getUint32(21, true)
        return ok(1 + (n & 0x3fff), 1 + ((n >>> 14) & 0x3fff))
      }
      return ok(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff)
    }
    if (kind === 'jpeg') {
      let at = 2
      while (at < b.length) {
        if (b[at] !== 0xff) return undefined
        const mark = b[at + 1]
        if (mark === 0xff) {
          at++
          continue
        }
        // the frame header (SOF0..SOF15, without the tables that share the range)
        if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return ok(v.getUint16(at + 7), v.getUint16(at + 5))
        at += 2 + v.getUint16(at + 2)
      }
    }
  } catch {
    // shorter than its own header says
  }
  return undefined
}
