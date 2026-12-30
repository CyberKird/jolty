import './tmp-root.mjs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { Alarm } from '../src/main/remote-alarm'
import { DeviceStore, deviceName } from '../src/main/remote-devices'
import { Handover, samePeer, tailnetPeer, TICKET_MS } from '../src/main/remote-handover'
import { PhonePush } from '../src/main/remote-push'
import { readPing } from '../src/main/remote-tailscale'
import { authorization, encrypt, makeVapid, parseSub, sendPush, type PushRequest } from '../src/main/remote-webpush'
import type { ChatEvent } from '../src/shared/types'
import { browser } from './push-browser'

// The parts behind notifications on the phone, its name, its line, the home screen app that needs no second code and the warning
// at the PC, each on its own (remote-phone-test.ts runs them in the server). Nothing leaves this PC: what would be posted is caught.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-push-'))
process.env.JOLTY_DATA_DIR = dir
delete process.env.JOLTY_TEST
const file = path.join(dir, 'remote.json')
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, what = 'timed out'): Promise<void> => {
  for (let i = 0; i < 150 && !f(); i++) await wait(20)
  assert.ok(f(), what)
}

beforeEach(() => fs.writeFileSync(file, JSON.stringify({ enabled: true, port: 1, devices: [] })))
after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('a message is encrypted exactly as the example of RFC 8291', () => {
  const u = (s: string): Buffer => Buffer.from(s, 'base64url')
  const out = encrypt(
    Buffer.from('When I grow up, I want to be a watermelon'),
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { salt: u('DGv6ra1nlYgDCS1FRnbzlw'), priv: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') }
  )
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('the signature is one Apple and Google accept: ES256, for that service only, under a day, kept for hours', () => {
  const keys = makeVapid()
  const now = Date.now()
  const text = authorization('https://web.push.apple.com/abc', keys, now)
  const [, jwt, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(text)!
  assert.equal(k, keys.pub)
  const [h, p, s] = jwt.split('.')
  const point = Buffer.from(keys.pub, 'base64url')
  assert.equal(point.length, 65)
  const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } })
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')))
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
  assert.equal(claims.aud, 'https://web.push.apple.com')
  assert.ok(claims.exp - now / 1000 <= 86_400)
  assert.match(claims.sub, /^mailto:/)
  assert.equal(authorization('https://web.push.apple.com/other', keys, now + 3600_000), text, 'the same one an hour later')
  assert.notEqual(authorization('https://web.push.apple.com/other', keys, now + 11 * 3600_000), text)
})

test('the PC writes only to the push services of browsers, whatever address a phone names', () => {
  const { sub } = browser()
  assert.ok(parseSub(sub, 'k'))
  assert.ok(parseSub({ ...sub, endpoint: 'https://fcm.googleapis.com/fcm/send/x' }, 'k'))
  for (const endpoint of ['http://web.push.apple.com/x', 'https://127.0.0.1/x', 'https://evil.com/?push.apple.com', 'https://web.push.apple.com.evil.com/x', 'https://notpush.apple.com/x', 'https://web.push.apple.com:8443/x', 'file:///c:/x', '']) assert.equal(parseSub({ ...sub, endpoint }, 'k'), undefined, endpoint)
  assert.equal(parseSub({ ...sub, p256dh: 'AAAA' }, 'k'), undefined)
  assert.equal(parseSub({ ...sub, auth: 'AAAA' }, 'k'), undefined)
  assert.equal(parseSub({ ...sub, origin: 'javascript:alert(1)' }, 'k'), undefined)
  assert.equal(parseSub(null, 'k'), undefined)
})

test('what the service answers: gone, busy, refused', async () => {
  const keys = makeVapid()
  const sub = parseSub(browser().sub, keys.pub)!
  const say = (status: number) => sendPush(sub, keys, {}, 't', async () => ({ status, reason: 'BadJwtToken' }))
  assert.equal(await say(201), 'sent')
  assert.equal(await say(410), 'gone')
  assert.equal(await say(404), 'gone')
  assert.equal(await say(429), 'later')
  assert.equal(await say(503), 'later')
  assert.deepEqual(await say(403), { refused: '403 BadJwtToken' })
  assert.equal(await sendPush(sub, keys, {}, 't', async () => Promise.reject(new Error('offline'))), 'later')
})

/** the notifier on its own: two phones, only the first with notifications on */
function setup() {
  const store = new DeviceStore()
  const { id } = store.add('iPhone')
  store.add('iPad')
  const sent: PushRequest[] = []
  const w = { watching: false, visible: false, enabled: true, status: 201 }
  const push = new PhonePush(store, { enabled: () => w.enabled, visible: () => w.visible }, { post: async (r) => (sent.push(r), { status: w.status }), settleMs: 15, againMs: [60, 60], retryMs: [20] })
  push.bind({ watching: () => w.watching, chat: (c) => ({ hidden: c === 'side', child: c === 'kid' }) })
  return { push, sent, phone: browser(), w, id }
}
const status = (sessionId: string, s: 'running' | 'idle' | 'error'): ChatEvent => ({ type: 'status', sessionId, status: s })
const turn = (p: PhonePush, id: string, s: 'idle' | 'error' = 'idle'): void => (p.event(status(id, 'running')), p.event(status(id, s)))
const ask = (sessionId: string, id = 'q'): ChatEvent => ({ type: 'permission', sessionId, request: { id, toolName: 'Bash', title: 'rm -rf secret', canAllowForSession: false } })

test('off until the phone turns it on; then it says what happened and which chat, and nothing of what was said', async () => {
  const { push, sent, phone, id } = setup()
  turn(push, 'c1')
  await wait(50)
  assert.equal(sent.length, 0)
  assert.throws(() => push.set(id, { endpoint: 'https://evil.com' }))
  push.set(id, phone.sub)
  assert.equal(push.state(id).on, true)
  turn(push, 'c1')
  await until(() => sent.length === 1)
  const got = phone.open(sent[0])
  assert.deepEqual(got, { web_push: 8030, notification: { title: got.notification.title, body: got.notification.body, tag: 'c1', navigate: 'https://pc.tail1.ts.net/#chat=c1' } })
  assert.match(sent[0].headers.Topic, /^[\w-]{32}$/)
  assert.ok(Number(sent[0].headers.TTL) > 0)
  // a question: its text stays at home
  push.event(ask('c2'))
  await until(() => sent.length === 2)
  assert.doesNotMatch(JSON.stringify(phone.open(sent[1])), /secret|Bash/)
  push.off(id)
  turn(push, 'c3')
  await wait(50)
  assert.equal(sent.length, 2)
})

test('one per chat until it was seen; a question after a finished turn is still told', async () => {
  const { push, sent, phone, id } = setup()
  push.set(id, phone.sub)
  for (let i = 0; i < 4; i++) {
    turn(push, 'c1')
    await wait(40)
  }
  assert.equal(sent.length, 1)
  push.event(ask('c1'))
  await until(() => sent.length === 2)
  push.event(ask('c1', 'q2'))
  await wait(50)
  assert.equal(sent.length, 2, 'the second question of the same chat waits with the first')
  // answered: what comes next is news
  push.event({ type: 'permissionResolved', sessionId: 'c1', requestId: 'q' })
  turn(push, 'c1')
  await until(() => sent.length === 3)
  // another chat has its own
  turn(push, 'c2')
  await until(() => sent.length === 4)
  push.event({ type: 'item', sessionId: 'c1', item: { kind: 'user', id: 'u', text: 'go on' } })
  turn(push, 'c1', 'error')
  await until(() => sent.length === 5)
  // written by Jolty itself (a lead woken by its sessions): nobody saw anything
  push.event({ type: 'item', sessionId: 'c1', item: { kind: 'user', id: 'u2', text: 'x', auto: true } })
  turn(push, 'c1')
  await wait(50)
  assert.equal(sent.length, 5)
  push.cameBack()
  turn(push, 'c1')
  await until(() => sent.length === 6)
})

test('a turn that goes on at once, a question answered at once, a side chat and the jobs of a lead tell nobody', async () => {
  const { push, sent, phone, id } = setup()
  push.set(id, phone.sub)
  turn(push, 'c1')
  push.event(status('c1', 'running'))
  push.event(ask('c2'))
  push.event({ type: 'permissionResolved', sessionId: 'c2', requestId: 'q' })
  turn(push, 'side')
  turn(push, 'kid')
  push.event(status('c9', 'idle'))
  await wait(60)
  assert.equal(sent.length, 0)
  push.event(ask('kid'))
  await until(() => sent.length === 1, 'a job that needs an answer is told')
})

test('quiet while the person is at the PC or has Jolty open on the phone; looked at again a little later', async () => {
  const { push, sent, phone, w, id } = setup()
  push.set(id, phone.sub)
  w.watching = true
  turn(push, 'c1')
  await wait(150)
  assert.equal(sent.length, 0, 'still there: nothing')
  push.event(ask('c1'))
  await wait(35)
  w.watching = false
  await until(() => sent.length === 1, 'they left before anyone answered')
  w.visible = true
  turn(push, 'c2')
  await wait(150)
  assert.equal(sent.length, 1)
  turn(push, 'c3')
  await wait(35)
  w.visible = false
  await until(() => sent.length === 2)
  // "seen" from the PC's window with nobody in front of it does not count; with somebody it does
  turn(push, 'c4')
  push.event({ type: 'seen', sessionId: 'c4' })
  await until(() => sent.length === 3)
  w.watching = true
  turn(push, 'c5')
  await wait(35)
  push.event({ type: 'seen', sessionId: 'c5' })
  w.watching = false
  await wait(120)
  assert.equal(sent.length, 3)
  w.enabled = false
  turn(push, 'c6')
  await wait(50)
  assert.equal(sent.length, 3, 'Remote is off')
})

test('a service that is busy is asked again, a phone that no longer takes them is dropped', async () => {
  const { push, sent, phone, w, id } = setup()
  push.set(id, phone.sub)
  w.status = 503
  turn(push, 'c1')
  await until(() => sent.length === 2)
  await wait(70)
  assert.equal(sent.length, 2, 'and then left alone')
  w.status = 410
  turn(push, 'c2')
  await until(() => !push.state(id).on)
  await assert.rejects(push.test(id))
  // switched off at the PC: the phone is told so and does not come back by itself
  w.status = 201
  push.set(id, phone.sub)
  await push.test(id)
  push.off(id, true)
  assert.equal(push.state(id).on, false)
  assert.equal(push.state(id).muted, true)
  push.set(id, phone.sub)
  assert.equal(push.state(id).muted, undefined)
})

test('names: cleaned, numbered when taken', () => {
  assert.equal(deviceName('  My \n iPhone\u202e '), 'My iPhone')
  assert.equal(deviceName('x'.repeat(99)).length, 40)
  assert.equal(deviceName({}), '')
  const s = new DeviceStore()
  s.add('iPhone')
  s.add('iPhone')
  assert.deepEqual(s.load().devices.map((d) => d.name), ['iPhone', 'iPhone 2'])
})

test('a list of phones written before all this is read as it was', () => {
  fs.writeFileSync(file, JSON.stringify({ enabled: true, port: 1, devices: [{ id: 'd1', name: 'iPhone', created: 1, hash: 'h' }], wake: { url: 'https://a.ts.net', token: 't' }, revoked: ['x'] }))
  const s = new DeviceStore()
  assert.equal(s.load().devices[0].name, 'iPhone')
  const vapid = makeVapid()
  s.save({ ...s.load(), vapid })
  const again = new DeviceStore().load()
  assert.equal(again.wake?.token, 't')
  assert.deepEqual(again.revoked, ['x'])
  assert.deepEqual(again.vapid, vapid)
})

test('tickets: once, ten minutes, the newest only, only with a Tailscale address', () => {
  const h = new Handover()
  assert.throws(() => h.give('d1', ''))
  const a = h.give('d1', '100.64.0.7', 0)
  assert.ok(Buffer.from(a, 'base64url').length >= 32)
  assert.deepEqual(h.take(a, 1000), { device: 'd1', peer: '100.64.0.7' })
  assert.equal(h.take(a, 1000), undefined, 'used')
  const b = h.give('d1', '100.64.0.7', 0)
  assert.equal(h.take(b, TICKET_MS), undefined, 'too old')
  assert.equal(h.take(b, 1), undefined, 'and used up by the try')
  const c = h.give('d1', '100.64.0.7', 0)
  const d = h.give('d1', '100.64.0.7', 0)
  assert.equal(h.take(c, 1), undefined, 'a newer one took its place')
  assert.ok(h.take(d, 1))
  for (const bad of [undefined, null, 1, '', 'x', {}, ['a']]) assert.equal(h.take(bad), undefined)
})

test('the address of a phone in the tailnet: only what Tailscale Serve writes, one device may have two', () => {
  assert.equal(tailnetPeer('100.101.2.3'), '100.101.2.3')
  assert.equal(tailnetPeer('1.2.3.4, 100.101.2.3'), '100.101.2.3', 'the last one is what Serve wrote')
  assert.equal(tailnetPeer('fd7a:115c:a1e0::1'), 'fd7a:115c:a1e0::1')
  for (const bad of ['192.168.1.4', '100.200.1.1', '--help', '100.64.0.1;x', '', undefined]) assert.equal(tailnetPeer(bad), '', String(bad))
  assert.ok(samePeer('100.64.0.7', 'fd7a:115c:a1e0::7', [['100.64.0.7', 'fd7a:115c:a1e0::7']]))
  assert.equal(samePeer('100.64.0.7', '100.64.0.8', [['100.64.0.7'], ['100.64.0.8']]), false)
  assert.equal(samePeer('', '', [['']]), false)
})

test('the answer of tailscale ping: straight, a relay, nothing', () => {
  assert.deepEqual(readPing('pong from iphone (100.64.0.7) via DERP(fra) in 48ms\npong from iphone (100.64.0.7) via 192.168.1.20:41641 in 6ms\n'), { path: 'direct' })
  assert.deepEqual(readPing('pong from iphone (100.64.0.7) via DERP(fra) in 48ms\r\ndirect connection not established\r\n'), { path: 'relay', relay: 'fra' })
  assert.deepEqual(readPing('pong from iphone (100.64.0.7) via peer-relay(1.2.3.4:40000:vni:12) in 20ms\n'), { path: 'relay' })
  assert.deepEqual(readPing('ping "100.64.0.7" timed out\n'), { path: 'unknown' })
})

test('the warning at the PC: only after a while, once for each trouble, also over a restart, and taken back when it is solved', async () => {
  const w: { p?: { kind: 'off' | 'taken' }; warned?: string } = {}
  const said: string[] = []
  const make = (): Alarm => new Alarm({ trouble: () => w.p, warned: () => w.warned, remember: (k) => (w.warned = k), tell: (p, first) => said.push(`${p?.kind ?? 'solved'}${first ? '!' : ''}`), waitMs: 30 })
  let a = make()
  w.p = { kind: 'off' }
  a.look()
  w.p = undefined
  a.look()
  await wait(60)
  assert.deepEqual(said, [], 'gone before anyone had to know')
  w.p = { kind: 'off' }
  for (let i = 0; i < 5; i++) a.look()
  await wait(60)
  a.look()
  await wait(60)
  assert.deepEqual(said, ['off!'])
  a = make()
  a.look()
  await wait(60)
  assert.deepEqual(said, ['off!', 'off'], 'the mark again after a restart, not the message')
  w.p = { kind: 'taken' }
  a.look()
  await wait(60)
  w.p = undefined
  a.look()
  assert.deepEqual(said, ['off!', 'off', 'taken!', 'solved'])
  assert.equal(w.warned, undefined)
})
