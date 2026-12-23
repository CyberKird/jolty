import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import type { PushRequest } from '../src/main/remote-webpush'

export interface Shown {
  web_push: number
  notification: Record<string, string>
}

/** A phone's browser for the tests: its subscription, and how it reads the messages it receives. */
export function browser(name = 'a'): { sub: Record<string, string>; open(r: Pick<PushRequest, 'body'>): Shown } {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = crypto.randomBytes(16)
  const derive = (key: Buffer, salt: Buffer, info: Buffer, n: number): Buffer => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, n))
  return {
    sub: { endpoint: `https://web.push.apple.com/${name}`, p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url'), origin: 'https://pc.tail1.ts.net' },
    open: ({ body }) => {
      const salt = body.subarray(0, 16)
      const pc = body.subarray(21, 21 + body[20])
      const secret = derive(ecdh.computeSecret(pc), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), pc]), 32)
      const d = crypto.createDecipheriv('aes-128-gcm', derive(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), derive(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
      const data = body.subarray(21 + body[20])
      d.setAuthTag(data.subarray(-16))
      const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()])
      assert.equal(plain.at(-1), 2, 'the last record')
      return JSON.parse(plain.subarray(0, -1).toString()) as Shown
    }
  }
}
