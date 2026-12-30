import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { after, beforeEach, test } from 'node:test'
import { WebSocket } from 'ws'
import { bindJoltyTools, handleJoltyTools, type ToolHost } from '../src/main/jolty-tools'
import { Remote } from '../src/main/remote'
import { useRunner } from '../src/main/remote-tailscale'
import type { PushRequest } from '../src/main/remote-webpush'
import type { ChatEvent } from '../src/shared/types'
import { browser } from './push-browser'

// What a phone may ask about itself, in the running server: notifications, its name, its line, the ticket for its own home screen
// app; and the warning at the PC. A made-up Tailscale answers, and nothing is posted anywhere.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-phone-'))
process.env.JOLTY_DATA_DIR = dir
delete process.env.JOLTY_REMOTE_URL
delete process.env.JOLTY_TEST
const file = path.join(dir, 'remote.json')
const PORT = Number(process.env.REMOTE_PHONE_TEST_PORT) || 48613
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const until = async (f: () => boolean, what = 'timed out'): Promise<void> => {
  for (let i = 0; i < 150 && !f(); i++) await wait(20)
  assert.ok(f(), what)
}

const DNS = 'pc.tail1.ts.net'
const PHONE = '100.64.0.7'
const PHONE6 = 'fd7a:115c:a1e0::7'
const asked: string[] = []
let ts = 'Running'
useRunner(async (args) => {
  const line = args.join(' ')
  asked.push(line)
  if (line === 'status --json') return { out: JSON.stringify({ BackendState: ts, Self: { DNSName: DNS + '.', TailscaleIPs: ['100.64.0.1'] }, Peer: { a: { TailscaleIPs: [PHONE, PHONE6] }, b: { TailscaleIPs: ['100.64.0.9'] } } }) }
  if (line === 'serve status --json') return { out: JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } } } }) }
  if (args[0] === 'ping') return { out: `pong from iphone (${PHONE}) via DERP(fra) in 48ms\n`, err: 'direct connection not established' }
  return { out: '', err: 'unexpected' }
})

const web = path.join(dir, 'web')
fs.mkdirSync(web, { recursive: true })
fs.writeFileSync(path.join(web, 'manifest.webmanifest'), JSON.stringify({ id: '/', name: 'Jolty Remote', start_url: '/', display: 'standalone' }))

let running: Remote | undefined
beforeEach(() => fs.writeFileSync(file, JSON.stringify({ enabled: true, port: PORT, devices: [] })))
after(async () => {
  await running?.stop()
  fs.rmSync(dir, { recursive: true, force: true })
})

async function server(o: ConstructorParameters<typeof Remote>[2] = {}): Promise<Remote> {
  await running?.stop()
  running = new Remote(undefined, web, o)
  await (running as unknown as { listen(): Promise<void> }).listen()
  return running
}

function ask(p: string, body?: object, from = PHONE): Promise<{ status: number; json: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, agent: false, path: p, method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(from ? { 'X-Forwarded-For': from } : {}) } }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => resolve({ status: res.statusCode || 0, json: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}

interface Conn {
  ws: WebSocket
  call(channel: string, ...args: unknown[]): Promise<unknown>
  closed: Promise<string>
}
function connect(token: string, from = PHONE): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: from ? { 'X-Forwarded-For': from } : {} })
    let n = 0
    const waiting = new Map<number, (m: Record<string, unknown>) => void>()
    const closed = new Promise<string>((r) => ws.on('close', (_code, why) => r(String(why))))
    const call = (channel: string, ...args: unknown[]): Promise<unknown> =>
      new Promise((ok, no) => {
        const id = ++n
        waiting.set(id, (r) => (r.ok ? ok(r.value) : no(new Error(String(r.error)))))
        ws.send(JSON.stringify({ t: 'call', id, channel, args }))
      })
    ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token })))
    ws.on('error', reject)
    ws.on('message', (d) => {
      const m = JSON.parse(String(d))
      if (m.t === 'ready') resolve({ ws, closed, call })
      if (m.t === 'res') waiting.get(m.id)?.(m)
    })
  })
}
const pair = async (r: Remote, name = 'iPhone'): Promise<string> => (await ask('/api/pair', { code: (await r.startPairing()).code, name })).json.token

test('a phone turns its own notifications on, in view it gets none, put away it does; the PC can switch them off', async () => {
  const sent: PushRequest[] = []
  const r = await server({ push: { post: async (x) => (sent.push(x), { status: 201 }), settleMs: 15, againMs: [60, 60] } })
  r.usePush({ watching: () => false, chat: () => ({ hidden: false, child: false }) })
  const turn = (id: string): void => {
    for (const status of ['running', 'idle'] as const) r.broadcast('jolty:event', { type: 'status', sessionId: id, status } satisfies ChatEvent)
  }
  const c = await connect(await pair(r))
  const phone = browser()
  const st = (await c.call('remote:pushState')) as { key: string; on: boolean }
  assert.equal(st.on, false)
  assert.equal(Buffer.from(st.key, 'base64url').length, 65)
  await c.call('remote:pushSet', phone.sub)
  assert.equal((await r.status()).devices[0].notify, true)
  assert.doesNotMatch(JSON.stringify(await r.status()), /push\.apple|p256dh|vapid|hash/, 'the panel is not given the keys')
  c.ws.send(JSON.stringify({ t: 'view', on: true }))
  await wait(30)
  turn('s1')
  await wait(150)
  assert.equal(sent.length, 0)
  c.ws.send(JSON.stringify({ t: 'view', on: false }))
  await wait(30)
  turn('s1')
  await until(() => sent.length === 1)
  assert.equal(phone.open(sent[0]).notification.tag, 's1')
  const { id } = (await r.status()).devices[0]
  r.quiet(id)
  assert.equal((await r.status()).devices[0].notify, undefined)
  assert.equal(((await c.call('remote:pushState')) as { muted?: boolean }).muted, true)
  // removed at the PC: its subscription goes with it
  await c.call('remote:pushSet', phone.sub)
  r.revoke(id)
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /push\.apple/)
  assert.doesNotMatch(fs.readFileSync(`${file}.bak`, 'utf8'), /push\.apple/)
})

test('a phone names itself, the PC names it too, and no phone can touch another or the PC side', async () => {
  const r = await server()
  const c = await connect(await pair(r))
  assert.equal(((await c.call('remote:setMyName', 'Pocket')) as { name: string }).name, 'Pocket')
  const [d] = (await r.status()).devices
  r.rename(d.id, 'My iPhone')
  assert.deepEqual(await c.call('remote:me'), { id: d.id, name: 'My iPhone' })
  r.rename(d.id, '   ')
  assert.equal((await r.status()).devices[0].name, 'My iPhone', 'never without a name')
  for (const ch of ['remote:rename', 'remote:quiet', 'remote:testLine', 'remote:pair', 'remote:revoke', 'remote:status']) await assert.rejects(c.call(ch, d.id), /Not available/)
  c.ws.close()
})

test('the line is tested: the way from Tailscale, the time from the line itself', async () => {
  const r = await server()
  const c = await connect(await pair(r))
  const { id } = (await r.status()).devices[0]
  asked.length = 0
  const t = await r.testLine(id)
  assert.equal(t.path, 'relay')
  assert.equal(t.relay, 'fra')
  assert.ok(t.ms >= 1 && t.ms < 500)
  assert.deepEqual(asked, [`ping --c=4 --timeout=2s ${PHONE}`], 'it only asks')
  assert.equal(((await c.call('remote:testMine')) as { path: string }).path, 'relay')
  c.ws.close()
  await c.closed
  await wait(30)
  await assert.rejects(r.testLine(id))
})

test('the home screen app starts with the ticket of the paired page: a key of its own, tied to that phone', async () => {
  const r = await server()
  const token = await pair(r)
  const c = await connect(token)
  const give = async (): Promise<string> => ((await c.call('remote:handover')) as { ticket: string }).ticket
  const ticket = await give()
  const m = await ask(`/manifest.webmanifest?app=${ticket}`)
  assert.equal(m.json.start_url, `/#app=${ticket}`)
  assert.equal(m.json.id, '/', 'the same app, whatever it starts with')
  assert.equal((await ask('/manifest.webmanifest?app=%22%3E%3Cscript%3E')).json.start_url, '/')
  // another device of the tailnet, or no tailnet at all: refused, and the ticket is gone
  assert.equal((await ask('/api/pair', { ticket: await give() }, '100.64.0.9')).status, 403)
  assert.equal((await ask('/api/pair', { ticket: await give() }, '')).status, 403)
  // the other address of the same phone is the same phone
  const mine = await give()
  const two = await Promise.all([ask('/api/pair', { ticket: mine }, PHONE6), ask('/api/pair', { ticket: mine }, PHONE6)])
  assert.deepEqual(two.map((x) => x.status).sort(), [200, 403], 'two at once: one of them')
  const first = two.find((x) => x.status === 200)!.json.token
  assert.notEqual(first, token)
  let list = (await r.status()).devices
  assert.deepEqual(list.map((d) => d.name), ['iPhone', 'iPhone (app)'])
  assert.equal(list[1].from, list[0].id)
  const app = await connect(first)
  await assert.rejects(app.call('remote:handover'), /Not available/, 'a key handed over hands nothing over')
  // put on the home screen again: the new one takes the place of the old
  const second = (await ask('/api/pair', { ticket: await give() })).json.token
  assert.equal(await app.closed, 'revoked')
  list = (await r.status()).devices
  assert.deepEqual(list.map((d) => d.name), ['iPhone', 'iPhone (app)'])
  // wrong tickets never lock the real code out, and a code still works as before
  for (let i = 0; i < 8; i++) assert.equal((await ask('/api/pair', { ticket: 'x'.repeat(43) })).status, 403)
  assert.ok(await pair(r, 'iPad'))
  // the phone is removed: its app goes with it, the other phone stays; a ticket given before that is worth nothing
  const late = await give()
  const app2 = await connect(second)
  r.revoke(list[0].id)
  assert.equal(await app2.closed, 'revoked')
  assert.equal((await ask('/api/pair', { ticket: late })).status, 403)
  assert.deepEqual((await r.status()).devices.map((d) => d.name), ['iPad'])
  // a phone that did not come through Tailscale gets no ticket
  const local = await connect(await pair(r, 'Local'), '')
  await assert.rejects(local.call('remote:handover'), /Not available/)
  local.ws.close()
})

test('paired phones locked out by Tailscale: the PC is told, and told again when it is over', async () => {
  const r = await server({ alarmMs: 30 })
  const said: Array<string | undefined> = []
  r.onTrouble = (p) => said.push(p?.kind)
  ts = 'Stopped'
  try {
    await r.status()
    await wait(60)
    assert.deepEqual(said, [], 'no phone is paired: nobody is locked out')
    await pair(r)
    await r.status()
    await until(() => said.length === 1)
    assert.equal(said[0], 'off')
  } finally {
    ts = 'Running'
  }
  // what Tailscale said is good for three seconds
  await wait(3100)
  await r.status()
  assert.deepEqual(said, ['off', undefined])
})

test('the phone link asked for in a chat: a card, and nothing in the answer that opens anything', async () => {
  const cards: string[] = []
  let on = true
  bindJoltyTools({
    meta: (id: string) => (id === 'kid' ? { id, parentId: 'x' } : { id }),
    showPhoneLink: async (id: string) => (cards.push(id), { on, address: true })
  } as unknown as ToolHost)
  const call = async (sid: string): Promise<{ content: { text: string }[]; isError?: boolean }> =>
    ((await handleJoltyTools(sid, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_phone_link', arguments: {} } })) as { result: never }).result
  const a = await call('s1')
  assert.deepEqual(cards, ['s1'])
  assert.doesNotMatch(a.content[0].text, /https?:|ts\.net|pair=|[0-9A-F]{10}/)
  on = false
  assert.match((await call('s1')).content[0].text, /switched off/)
  assert.equal((await call('kid')).isError, true, 'nobody looks at the chat of a job')
  assert.equal(cards.length, 2)
})

test('the phone shows every message, a broken one too, and a tap goes to its chat without loading the page again', async () => {
  const on: Record<string, (e: unknown) => void> = {}
  const shown: Array<{ title: string; o: { tag: string; body: string; data: { url: string } } }> = []
  const did: string[] = []
  const pages: Array<{ visibilityState: string; postMessage(m: { hash: string }): void; focus(): Promise<void> }> = []
  const self = {
    addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f),
    location: { origin: 'https://pc.tail1.ts.net' },
    registration: { showNotification: async (title: string, o: never) => void shown.push({ title, o }) },
    clients: { matchAll: async () => pages, openWindow: async (u: string) => void did.push(`open ${u}`) }
  }
  vm.runInNewContext(fs.readFileSync(path.resolve('src/renderer/public/sw.js'), 'utf8'), { self, URL, caches: {}, fetch: () => undefined })
  const fire = async (kind: string, e: object): Promise<void> => {
    let work: unknown
    on[kind]({ ...e, waitUntil: (p: unknown) => (work = p) })
    await work
  }
  const notification = { title: 'Jolty: done', body: 'Tap', tag: 's1', navigate: 'https://pc.tail1.ts.net/#chat=s1' }
  await fire('push', { data: { json: () => ({ web_push: 8030, notification }) } })
  await fire('push', { data: null })
  assert.deepEqual(shown.map((x) => [x.title, x.o.tag, x.o.data.url]), [['Jolty: done', 's1', notification.navigate], ['Jolty', 'jolty', '/']])
  const tap = (url: string): Promise<void> => fire('notificationclick', { notification: { close: () => did.push('close'), data: { url } } })
  await tap(notification.navigate)
  assert.deepEqual(did.splice(0), ['close', `open ${notification.navigate}`])
  await tap('https://evil.com/')
  assert.deepEqual(did.splice(0), ['close', 'open /'], 'never another site')
  pages.push({ visibilityState: 'hidden', postMessage: (m) => did.push(`tell ${m.hash}`), focus: async () => void did.push('focus') })
  await tap(notification.navigate)
  assert.deepEqual(did, ['close', 'tell #chat=s1', 'focus'])
})
