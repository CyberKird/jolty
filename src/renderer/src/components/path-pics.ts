// What the chat knows about image files it mentions: asked of the main process in batches (a stat, no reading), and the pictures
// themselves, read and decoded only for thumbnails near the visible part, two at a time. Thumbnails are kept, whole pictures only a few.
import { baseName, pathKey, type PicData, type PicInfo } from '@shared/image-paths'
import { tr } from '@shared/i18n'
import { api, errMsg, useStore } from '../store'
import { onPhone } from '../remote/save-image'

/** One picture to show: a file of this PC by its path, or bytes the chat already holds (`src`: what a tool returned). */
export interface Pic {
  key: string
  label: string
  /** the conversation the path was written in: its folder is where relative paths start and where images may be read */
  scope?: string
  path?: string
  src?: string
}
export interface Thumb {
  url: string
  /** the picture's own size, for the bigger preview */
  width: number
  height: number
}

/** long side of a kept thumbnail: 240 px drawn at 200% scaling */
const THUMB = 480
const MAX_ASK = 60
const MAX_INFO = 2000
const MAX_THUMBS = 300
const MAX_FULL = 3
/** a file can appear, change or go while the chat is open: after this a message drawn again asks again */
const TTL = 60_000

const infos = new Map<string, { info: PicInfo; at: number }>()
const infoKey = (scope: string, path: string): string => `${scope}|${pathKey(path)}`

/** What is known about a path now, without asking; nothing when it was never asked. */
export const picInfo = (scope: string, path: string): PicInfo | undefined => infos.get(infoKey(scope, path))?.info
const stale = (scope: string, path: string): boolean => {
  const hit = infos.get(infoKey(scope, path))
  return !hit || Date.now() - hit.at > TTL
}

let queue: { scope: string; path: string; done: () => void }[] = []
let timer: number | undefined

async function flush(): Promise<void> {
  timer = undefined
  const all = queue
  queue = []
  for (const scope of new Set(all.map((q) => q.scope))) {
    const mine = all.filter((q) => q.scope === scope)
    const paths = [...new Map(mine.map((q) => [pathKey(q.path), q.path])).values()]
    for (let i = 0; i < paths.length; i += MAX_ASK) {
      const part = paths.slice(i, i + MAX_ASK)
      const got = await api.app.pathImages(scope, part).catch((): PicInfo[] => [])
      const by = new Map(got.map((x) => [x.path, x]))
      for (const p of part) {
        const k = infoKey(scope, p)
        infos.delete(k)
        infos.set(k, { info: by.get(p) ?? { path: p, state: 'missing' }, at: Date.now() })
      }
    }
    mine.forEach((q) => q.done())
  }
  while (infos.size > MAX_INFO) infos.delete(infos.keys().next().value!)
}

/** Asks about the paths not known yet (or known too long ago); resolves to whether anything was asked. */
export function askPics(scope: string, paths: string[]): Promise<boolean> {
  const need = paths.filter((p) => stale(scope, p))
  if (!need.length) return Promise.resolve(false)
  return Promise.all(
    need.map(
      (path) =>
        new Promise<void>((done) => {
          queue.push({ scope, path, done })
          timer ??= window.setTimeout(() => void flush(), 30)
        })
    )
  ).then(() => true)
}

// ---- the setting, and what changes with it

let on = true
let folders = ''
let loaded = false
let round = 0
const watchers = new Set<() => void>()
function readSettings(): void {
  void api.app.settings().then((s) => {
    const next = (s.imageFolders ?? []).join('|')
    const was = on
    on = s.imagePreview !== false
    // a folder approved or taken back: every answer about what may be shown is asked again
    const moved = loaded && next !== folders
    folders = next
    loaded = true
    if (moved) infos.clear()
    if (moved || was !== on) {
      round++
      watchers.forEach((w) => w())
    }
  })
}
/** For useSyncExternalStore: changes when the setting or the approved folders do. */
export const picSettings = {
  subscribe: (w: () => void): (() => void) => {
    if (!watchers.size && !loaded) readSettings()
    watchers.add(w)
    return () => void watchers.delete(w)
  },
  round: (): number => round,
  on: (): boolean => on
}
window.addEventListener('jolty:settings', readSettings)

// ---- the pictures

let running = 0
const waiting: (() => void)[] = []
/** Two at a time: reading and unpacking big pictures side by side would take the memory and the disk from the rest of the app. */
async function turn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    return await job()
  } finally {
    running--
    waiting.shift()?.()
  }
}

function bytesOf(dataUrl: string): Blob {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(dataUrl)
  if (!m) throw new Error('bad image')
  const raw = atob(dataUrl.slice(m[0].length))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return new Blob([bytes], { type: m[1] })
}

const read = async (pic: Pic): Promise<PicData> => {
  const d = await api.app.pathImage(pic.scope!, pic.path!)
  if (!d?.bytes && !d?.url) throw new Error('bad image')
  return d
}

/** Decoded and made small by the browser's own image threads, so a big picture does not hold up the page. */
async function shrink(blob: Blob, size?: { width: number; height: number }): Promise<Thumb> {
  const side = size && Math.max(size.width, size.height)
  const how: ImageBitmapOptions = { resizeQuality: 'medium' }
  if (size && side! > THUMB) how[size.width >= size.height ? 'resizeWidth' : 'resizeHeight'] = THUMB
  const bmp = await createImageBitmap(blob, how)
  const k = Math.min(1, THUMB / Math.max(bmp.width, bmp.height))
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)))
  const g = c.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, c.width, c.height)
  // the shape as it is seen (a photo turned by its own tag), at the size of the file
  const grow = side ? side / Math.max(bmp.width, bmp.height) : 1
  const own = { width: Math.round(bmp.width * grow), height: Math.round(bmp.height * grow) }
  bmp.close()
  return { url: URL.createObjectURL(await c.convertToBlob({ type: 'image/webp', quality: 0.86 })), ...own }
}

/** a phone's picture: the PC sends the small copy, only its size is read here */
const measure = (url: string): Promise<Thumb> =>
  new Promise((done, fail) => {
    const img = new Image()
    img.onload = () => done({ url, width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => fail(new Error('bad image'))
    img.src = url
  })

function keepIn<T>(map: Map<string, Promise<T>>, max: number, drop: (v: T) => void) {
  return (key: string, make: () => Promise<T>): Promise<T> => {
    const hit = map.get(key)
    if (hit) {
      map.delete(key)
      map.set(key, hit)
      return hit
    }
    const job = make()
    map.set(key, job)
    // a failure is not kept: the next time it is near it is tried again
    job.catch(() => map.get(key) === job && map.delete(key))
    while (map.size > max) {
      const [old, v] = map.entries().next().value!
      map.delete(old)
      void v.then(drop, () => undefined)
    }
    return job
  }
}
const free = (url: string): void => {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url)
}
const thumbs = new Map<string, Promise<Thumb>>()
const keepThumb = keepIn(thumbs, MAX_THUMBS, (t) => free(t.url))
const wholes = new Map<string, Promise<string>>()
const keepWhole = keepIn(wholes, MAX_FULL, free)

export const thumbOf = (pic: Pic): Promise<Thumb> =>
  keepThumb(pic.key, () =>
    turn(async () => {
      if (pic.src) return pic.src.startsWith('data:') ? shrink(bytesOf(pic.src)) : measure(pic.src)
      const d = await read(pic)
      if (d.url) return { url: `${d.url}?thumb=1`, width: d.width, height: d.height }
      const blob = new Blob([d.bytes!], { type: d.mime })
      return shrink(blob, d)
    })
  )

/** The whole picture, for the hover preview and the lightbox. */
export const wholeOf = (pic: Pic): Promise<string> =>
  keepWhole(pic.key, () =>
    turn(async () => {
      if (pic.src) return pic.src
      const d = await read(pic)
      return d.url ?? URL.createObjectURL(new Blob([d.bytes!], { type: d.mime }))
    })
  )

/** A picture of a file: its key changes when the file is written again. Nothing when the file may not or cannot be shown. */
export function filePic(scope: string, path: string, label = ''): Pic | undefined {
  const i = picInfo(scope, path)
  if (i?.state !== 'ok' || !i.real) return undefined
  return { key: `${pathKey(i.real)}|${i.stamp}`, label: label || baseName(i.real), scope, path: i.real }
}

/** Shows the file in Explorer. The main process reads %-escapes in what it gets, so a percent sign in a name is escaped here. */
export const showInFolder = (path: string): void =>
  void api.app.revealPath(path.replace(/%/g, '%25')).catch((e) => useStore.getState().toast(errMsg(e), true))

/** The folder dialog at the PC, opened at `start`: images in the folder picked there are shown from then on. */
export const approveFolder = (start?: string): Promise<void> =>
  api.app
    .addImageFolder(start)
    .then(() => undefined)
    .catch((e) => useStore.getState().toast(errMsg(e), true))

/** The right-click entry on a path that is an image outside the allowed folders. */
export function approveItem(path: string): { label: string; run: () => void } | undefined {
  const scope = useStore.getState().activeId
  if (onPhone() || !scope || picInfo(scope, path)?.state !== 'outside' || !/^[a-z]:[\\/]/i.test(path)) return undefined
  return { label: tr("Arată imaginile din acest folder..."), run: () => void approveFolder(path.replace(/[\\/][^\\/]*$/, '\\')) }
}
