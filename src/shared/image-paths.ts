// Image files a message mentions by path: which words of a text are such a path. Pure text work (no DOM, no disk), so a node test can pin
// it; whether the file exists and may be shown is decided in the main process (main/path-images.ts).

/** What the main process says about a mentioned path. `outside`: not in a folder images may be read from (nothing else is told about it). */
export type PicState = 'ok' | 'missing' | 'outside' | 'big' | 'bad'
export interface PicInfo {
  /** the path as it was asked */
  path: string
  state: PicState
  /** the file itself, links resolved (only when ok) */
  real?: string
  /** changes when the file is written again */
  stamp?: string
}
/** The picture: its bytes on the PC, a link on a phone (remote-media.ts). */
export interface PicData {
  mime: string
  width: number
  height: number
  bytes?: Uint8Array<ArrayBuffer>
  url?: string
}

const EXT = '(?:png|jpe?g|webp|gif)'
/** the name ends here: not `a.png.bak`, `a.pngx` or `a.png/next` */
const END = '(?![\\w-]|\\.\\w|[\\\\/]\\w)'
const ANY = new RegExp(`\\.${EXT}(?![a-z0-9])`, 'i')
/** `E:\folder with spaces\shot 1.png`: a Windows file name cannot hold : * ? " < > |, so the next path or a quote ends it */
const FULL = `[a-z]:[\\\\/](?![\\\\/])[^<>:"|?*\\r\\n\`]*?\\.${EXT}${END}`
const NAME = '[\\p{L}\\p{N}_@.~+()\\-]+'
/** `shots/map.png`, `./map.png`, `map.png`: no spaces, and not the tail of an address, of a server path or of a full path */
const RELATIVE = `(?<![\\p{L}\\p{N}_@~+()\\-.:\\\\/%])(?:\\.{1,2}[\\\\/])*${NAME}(?:[\\\\/]${NAME})*\\.${EXT}${END}`
const FIND = new RegExp(`(?<![\\p{L}\\p{N}])${FULL}|${RELATIVE}`, 'giu')
const FULL_IN_TEXT = new RegExp(`(?<![\\p{L}\\p{N}]|=["'])${FULL}`, 'giu')
const URL_RE = /\b[a-z][a-z0-9+.-]+:\/\/\S*/gi
const SERVER = /(^|[\s"'(])[\\/]{2}\S*/g
const MAX = 1024

/** Quick look, for every streamed flush: is there any image name at all. */
export const mentionsImage = (text: string): boolean => ANY.test(text)
export const isImageName = (name: string): boolean => new RegExp(`\\.${EXT}$`, 'i').test(name)

/** The image paths written in plain text, in order. Web addresses and server paths (\\server\share) are not paths of this PC. */
export function findImagePaths(text: string): string[] {
  if (!ANY.test(text)) return []
  const plain = text.replace(URL_RE, (m) => ' '.repeat(m.length)).replace(SERVER, (m) => ' '.repeat(m.length))
  return [...plain.matchAll(FIND)].map((m) => m[0].replace(/^\((?!.*\))/, '')).filter((p) => p.length < MAX)
}

/** A whole value that is one image path (inline code, a link's address, a tool's file): spaces allowed, a :line after it dropped. */
export function asImagePath(raw: string): string | undefined {
  let p = raw.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/:\d+(?::\d+)?$/, '')
  if (/^file:/i.test(p)) {
    // file:///E:/x.png; a host in it is a server
    const m = /^file:\/{0,3}(?=\/?[a-z]:[\\/])/i.exec(p)
    if (!m) return undefined
    p = p.slice(m[0].length)
  }
  p = p.replace(/^\/(?=[a-z]:[\\/])/i, '')
  if (!p || p.length >= MAX || !isImageName(p) || /^[\\/]{2}/.test(p) || /[<>"|?*\r\n\0]/.test(p)) return undefined
  // a colon only as the drive's
  if (p.replace(/^[a-z]:(?=[\\/])/i, '').includes(':')) return undefined
  return p
}

/** The address of a Markdown link or image as a path: `%20` and its kind are read back. */
export function hrefImagePath(href: string): string | undefined {
  if (/^https?:/i.test(href)) return undefined
  try {
    return asImagePath(decodeURIComponent(href))
  } catch {
    return asImagePath(href)
  }
}

/**
 * A full path written in prose, made safe for the Markdown parser: it reads `\.` or `\_` as an escape and `_x_` as emphasis, so
 * `E:\a\.shots\my_map_1.png` lost its backslash and its underscores. Code keeps its exact characters.
 */
export function guardImagePaths(text: string): string {
  if (!ANY.test(text)) return text
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(FULL_IN_TEXT, (p) => p.replace(/[\\_~]/g, '\\$&'))))
    .join('')
}

/** One key for the same file written two ways (slashes, case). */
export const pathKey = (p: string): string => p.replace(/[\\/]+/g, '/').replace(/^\.\//, '').toLowerCase()
export const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() || p
