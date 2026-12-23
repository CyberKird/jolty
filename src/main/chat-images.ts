// Web images an answer shows inline, written as Markdown `![alt](https://...)`. The page's CSP allows no web images, so the main
// process fetches them: plain https without cookies or referrer. Only real raster images come back (the bytes are checked, not the
// server's word), SVG never: it can carry script and the chat does not need it. Image files of this PC: path-images.ts.

const MAX_BYTES = 12 * 1024 * 1024
const TIMEOUT_MS = 15000

export type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp'

/** The format from the first bytes, or nothing when the file is not an image the chat shows. */
export function sniff(b: Uint8Array): ImageKind | undefined {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp'
  return undefined
}

const toData = (kind: ImageKind, bytes: Uint8Array): string => `data:image/${kind};base64,${Buffer.from(bytes).toString('base64')}`

async function fetchWeb(src: string): Promise<string> {
  const res = await fetch(src, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { accept: 'image/png,image/jpeg,image/gif,image/webp;q=0.9,*/*;q=0.1' }
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  // every hop of a redirect must stay on https
  if (!/^https:\/\//i.test(res.url || src)) throw new Error('not https')
  const declared = Number(res.headers.get('content-length') || 0)
  if (declared > MAX_BYTES) throw new Error('too large')
  const reader = res.body?.getReader()
  if (!reader) throw new Error('empty')
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_BYTES) {
      void reader.cancel()
      throw new Error('too large')
    }
    parts.push(value)
  }
  const bytes = Buffer.concat(parts)
  const kind = sniff(bytes)
  if (!kind) throw new Error('not an image')
  return toData(kind, bytes)
}

const cache = new Map<string, Promise<string>>()

/** The image as a data: URL. Throws when it cannot be shown; the chat then keeps the plain link. */
export function chatImage(src: unknown): Promise<string> {
  if (typeof src !== 'string' || src.length > 4096) return Promise.reject(new Error('bad image'))
  const hit = cache.get(src)
  if (hit) {
    cache.delete(src)
    cache.set(src, hit)
    return hit
  }
  const job = /^https:\/\//i.test(src) ? fetchWeb(src) : Promise.reject<string>(new Error('bad image'))
  cache.set(src, job)
  // a failure is not kept: the next render may try again
  job.catch(() => cache.delete(src))
  while (cache.size > 60) cache.delete(cache.keys().next().value!)
  return job
}
