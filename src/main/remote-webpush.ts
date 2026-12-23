import crypto from 'crypto'
import { CONTACT } from '@shared/links'

// Web Push from this PC, with nothing between Jolty and the push service of the phone's own maker: Apple's for a home screen app
// on an iPhone (iOS 16.4 and newer), Google's for Chrome on Android. The message is encrypted for that one phone (RFC 8291,
// aes128gcm) and signed with a key only this Jolty has (VAPID, RFC 8292), so the service in the middle learns that something
// was sent, and when, but not what. Node's own crypto does all of it.

export interface VapidKeys {
  /** the point of the P-256 public key (65 bytes), base64url: what the phone subscribes with */
  pub: string
  /** the private number (32 bytes), base64url */
  priv: string
}

/** What a phone's browser hands over when its owner turns notifications on. */
export interface PushSub {
  endpoint: string
  p256dh: string
  auth: string
  /** the address the phone opens Jolty at, for the link inside the notification */
  origin: string
  /** the public key it was made with: a subscription made for another key cannot be used */
  key: string
}

const b64 = (b: Buffer): string => b.toString('base64url')
const raw = (s: string): Buffer => Buffer.from(s, 'base64url')

/** The push services of the browsers Jolty runs in. A phone names the address the PC writes to, so nothing else is accepted. */
const SERVICES = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/]

/** The subscription a phone sent, checked field by field; undefined when it is not one. */
export function parseSub(v: unknown, key: string): PushSub | undefined {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const { endpoint, p256dh, auth, origin } = o
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || typeof p256dh !== 'string' || typeof auth !== 'string' || typeof origin !== 'string') return undefined
  try {
    const e = new URL(endpoint)
    const o2 = new URL(origin)
    if (e.protocol !== 'https:' || e.port || e.username || !SERVICES.some((s) => s.test(e.hostname))) return undefined
    if (o2.protocol !== 'https:' && o2.hostname !== '127.0.0.1') return undefined
    const point = raw(p256dh)
    if (point.length !== 65 || point[0] !== 4 || raw(auth).length !== 16) return undefined
    return { endpoint: e.href, p256dh, auth, origin: o2.origin, key }
  } catch {
    return undefined
  }
}

export function makeVapid(): VapidKeys {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  // a private number that starts with a zero byte comes out shorter: the key format wants all 32
  const d = Buffer.alloc(32)
  const priv = ecdh.getPrivateKey()
  priv.copy(d, 32 - priv.length)
  return { pub: b64(ecdh.getPublicKey()), priv: b64(d) }
}

/** The body of a push message, readable only by the phone that made the subscription. `test` fixes the random parts (the RFC's example). */
export function encrypt(plain: Buffer, sub: Pick<PushSub, 'p256dh' | 'auth'>, test?: { salt: Buffer; priv: Buffer }): Buffer {
  const phone = raw(sub.p256dh)
  const ecdh = crypto.createECDH('prime256v1')
  if (test) ecdh.setPrivateKey(test.priv)
  else ecdh.generateKeys()
  const mine = ecdh.getPublicKey()
  const salt = test?.salt ?? crypto.randomBytes(16)
  const hkdf = (key: Buffer, s: Buffer, info: Buffer, n: number): Buffer => Buffer.from(crypto.hkdfSync('sha256', key, s, info, n))
  const secret = hkdf(ecdh.computeSecret(phone), raw(sub.auth), Buffer.concat([Buffer.from('WebPush: info\0'), phone, mine]), 32)
  const key = hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const cipher = crypto.createCipheriv('aes-128-gcm', key, nonce)
  // one record only: 2 marks the last one
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const head = Buffer.alloc(5)
  head.writeUInt32BE(4096, 0)
  head[4] = mine.length
  return Buffer.concat([salt, head, mine, body])
}

/** Apple asks for the signature not to be renewed more than once an hour, and refuses one good for more than a day. */
const TOKEN_S = 12 * 3600
const tokens = new Map<string, { until: number; text: string }>()

export function authorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const aud = new URL(endpoint).origin
  const id = `${aud}|${keys.pub}`
  const had = tokens.get(id)
  if (had && had.until - now > 2 * 3600_000) return had.text
  const point = raw(keys.pub)
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.priv, x: b64(point.subarray(1, 33)), y: b64(point.subarray(33, 65)) } })
  const part = (o: object): string => b64(Buffer.from(JSON.stringify(o)))
  const exp = Math.floor(now / 1000) + TOKEN_S
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp, sub: `mailto:${CONTACT}` })}`
  const text = `vapid t=${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.pub}`
  tokens.set(id, { until: exp * 1000, text })
  return text
}

export interface PushRequest {
  url: string
  headers: Record<string, string>
  body: Buffer
}
export type Post = (r: PushRequest) => Promise<{ status: number; reason?: string }>

/** 'sent'; 'gone': this phone no longer takes them (switched off in its settings, the app removed); 'later': worth another try; or why not. */
export type Sent = 'sent' | 'gone' | 'later' | { refused: string }

const post: Post = async ({ url, headers, body }) => {
  const res = await fetch(url, { method: 'POST', headers, body: new Uint8Array(body), redirect: 'error', signal: AbortSignal.timeout(15_000) })
  const text = (await res.text().catch(() => '')).slice(0, 300)
  return { status: res.status, reason: text }
}

/** Sends one message. `topic`: a newer one about the same thing takes the place of one the phone has not received yet. */
export async function sendPush(sub: PushSub, keys: VapidKeys, payload: object, topic: string, via: Post = post): Promise<Sent> {
  let out: Awaited<ReturnType<Post>>
  try {
    out = await via({
      url: sub.endpoint,
      headers: {
        Authorization: authorization(sub.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(12 * 3600),
        Urgency: 'high',
        Topic: crypto.createHash('sha256').update(topic).digest('base64url').slice(0, 32)
      },
      body: encrypt(Buffer.from(JSON.stringify(payload)), sub)
    })
  } catch {
    return 'later'
  }
  if (out.status >= 200 && out.status < 300) return 'sent'
  if (out.status === 404 || out.status === 410) return 'gone'
  if (out.status === 429 || out.status >= 500) return 'later'
  return { refused: `${out.status} ${out.reason ?? ''}`.trim() }
}
