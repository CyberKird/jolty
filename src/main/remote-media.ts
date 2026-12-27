import crypto from 'crypto'
import type { PicData } from '@shared/image-paths'

// A conversation kept on the PC can weigh tens of megabytes, nearly all of it pictures pasted or captured along the way
// (a real one: 35 MB, 30 of them screenshots). The phone gets the conversation with each picture replaced by a link to a
// smaller copy, loaded only when it scrolls into view, and with very long tool output shortened (marked `short`: the phone asks for
// the whole of it, sessions:item, when the reader opens or copies it). The links are random,
// handed only to paired phones over their connection, and work only while this Jolty runs.

/** how much of a tool's text comes with the history; the rest is asked for when it is opened */
const TOOL_TEXT = 6000
const PREFIX = '/api/img/'
const RASTER = /^data:image\/(png|jpeg|webp|gif);base64,/

/** Turns a picture into a smaller one for a phone screen; the PC wires in Electron's image tools. */
export type Shrink = (data: Buffer, mime: string, max?: number) => { data: Buffer; mime: string } | undefined

function cut(text: string, seen: { short: boolean }): string {
  if (text.length <= TOOL_TEXT) return text
  seen.short = true
  return `${text.slice(0, 2000)}\n…\n${text.slice(-(TOOL_TEXT - 2000))}`
}

/** Long strings anywhere in a tool's input (a file written whole) are shortened the same way. */
function cutDeep(v: unknown, seen: { short: boolean }, depth = 0): unknown {
  if (typeof v === 'string') return cut(v, seen)
  if (depth > 4 || !v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => cutDeep(x, seen, depth + 1))
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutDeep(x, seen, depth + 1)]))
}

export class PhoneMedia {
  private secret = crypto.randomBytes(16)
  /** link id -> the picture as the PC keeps it */
  private byId = new Map<string, string>()
  /** smaller copies already made, by link id */
  private small = new Map<string, { data: Buffer; mime: string }>()
  private smallBytes = 0
  /** link id -> reads an image file a message mentions (path-images.ts): asked again each time, so its folder rules hold then too */
  private files = new Map<string, () => Promise<unknown>>()

  constructor(private shrink?: Shrink) {}

  useShrink(shrink: Shrink): void {
    this.shrink = shrink
  }

  /** The link that stands for a data: URL (the same picture always gets the same link while Jolty runs, so the phone's cache works). */
  link(dataUrl: string): string {
    // raster pictures only: an SVG served from this origin could run script if opened on its own
    if (!RASTER.test(dataUrl) || dataUrl.length < 4096) return dataUrl
    const id = crypto.createHmac('sha256', this.secret).update(dataUrl).digest('base64url').slice(0, 32)
    // re-inserted to keep the newest at the end
    this.byId.delete(id)
    this.byId.set(id, dataUrl)
    if (this.byId.size > 4000) this.byId.delete(this.byId.keys().next().value as string)
    return PREFIX + id
  }

  /** A chat item as a phone gets it: pictures as links, very long tool text shortened unless the `whole` of it was asked for. */
  item<T>(item: T, whole = false): T {
    if (!item || typeof item !== 'object') return item
    const it = item as Record<string, unknown>
    if (it.kind === 'user' && Array.isArray(it.images) && it.images.length) {
      return { ...it, images: (it.images as Array<{ name: string; dataUrl: string }>).map((i) => ({ ...i, dataUrl: typeof i?.dataUrl === 'string' ? this.link(i.dataUrl) : i?.dataUrl })) } as T
    }
    if (it.kind === 'tool') {
      const out: Record<string, unknown> = { ...it }
      if (Array.isArray(it.images)) out.images = (it.images as unknown[]).map((x) => (typeof x === 'string' ? this.link(x) : x))
      if (whole) return out as T
      const seen = { short: false }
      if (typeof it.output === 'string') out.output = cut(it.output, seen)
      if (it.input !== undefined) out.input = cutDeep(it.input, seen)
      if (Array.isArray(it.diffs))
        out.diffs = (it.diffs as Array<{ diff?: unknown }>).map((d) => {
          if (typeof d?.diff !== 'string' || d.diff.length <= TOOL_TEXT * 4) return d
          seen.short = true
          return { ...d, diff: `${d.diff.slice(0, TOOL_TEXT * 4)}\n…` }
        })
      if (seen.short) out.short = true
      return out as T
    }
    return item
  }

  /** An event on its way to the phones (a new or updated chat item carries pictures and output too). */
  event(channel: string, data: unknown): unknown {
    if (channel !== 'jolty:event' || !data || typeof data !== 'object') return data
    const e = data as { type?: string; item?: unknown; items?: unknown }
    if (e.type === 'transcript' && Array.isArray(e.items)) return { ...e, items: e.items.map((x) => this.item(x)) }
    return e.type === 'item' && e.item ? { ...e, item: this.item(e.item) } : data
  }

  /** What a call returns to a phone: a conversation's history comes in the phone's form, an image file as a link. `again` runs the same call. */
  result(channel: string, value: unknown, again?: () => Promise<unknown>): unknown {
    if (channel === 'app:pathImage' && again && value && typeof value === 'object') {
      const { bytes, mime, width, height } = value as PicData
      if (!bytes) return null
      const id = crypto.createHmac('sha256', this.secret).update(bytes).digest('base64url').slice(0, 32)
      this.files.delete(id)
      this.files.set(id, again)
      if (this.files.size > 1000) this.files.delete(this.files.keys().next().value as string)
      return { mime, width, height, url: PREFIX + id }
    }
    if (channel === 'sessions:item') return this.item(value, true)
    return channel === 'sessions:history' && Array.isArray(value) ? value.map((x) => this.item(x)) : value
  }

  /** Serves a linked picture, smaller, or as the PC keeps it (`full`: the preview zooms into it and saves it); undefined when the link is not (or no longer) known. */
  serve(pathname: string, full = false): { data: Buffer; mime: string } | undefined {
    if (!pathname.startsWith(PREFIX)) return undefined
    const id = pathname.slice(PREFIX.length)
    const url = this.byId.get(id)
    if (!url) return undefined
    const hit = full ? undefined : this.small.get(id)
    if (hit) return hit
    const m = /^data:(image\/[\w+.-]+);base64,/.exec(url)
    if (!m) return undefined
    const raw = Buffer.from(url.slice(m[0].length), 'base64')
    if (full) return { data: raw, mime: m[1] }
    let out: { data: Buffer; mime: string } = { data: raw, mime: m[1] }
    try {
      const s = this.shrink?.(raw, m[1])
      if (s && s.data.length < raw.length) out = s
    } catch {
      // the picture as it is
    }
    this.keep(id, out)
    return out
  }

  private keep(id: string, out: { data: Buffer; mime: string }): void {
    this.smallBytes += out.data.length - (this.small.get(id)?.data.length ?? 0)
    this.small.set(id, out)
    for (const [k, v] of this.small) {
      if (this.smallBytes <= 64 * 1024 * 1024) break
      this.small.delete(k)
      this.smallBytes -= v.data.length
    }
  }

  /** Serves an image file by its link: the file itself, a copy for the screen, or one for a thumbnail. Undefined when the link is not one of a file. */
  serveFile(pathname: string, size: 'full' | 'screen' | 'thumb'): Promise<{ data: Buffer; mime: string } | undefined> | undefined {
    const id = pathname.slice(PREFIX.length)
    const read = this.files.get(id)
    if (!read) return undefined
    const key = `${id}:${size}`
    const hit = this.small.get(key)
    if (hit) return Promise.resolve(hit)
    return read().then(
      (v) => {
        const { bytes, mime } = v as PicData
        if (!bytes) return undefined
        const raw = { data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), mime }
        if (size === 'full') return raw
        let out = raw
        try {
          const s = this.shrink?.(raw.data, mime, size === 'thumb' ? 480 : undefined)
          if (s && s.data.length < raw.data.length) out = s as typeof raw
        } catch {
          // the picture as it is
        }
        this.keep(key, out)
        return out
      },
      () => undefined
    )
  }
}
