import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { WebSocket } from 'ws'
import { Remote } from '../src/main/remote'
import { analyse, mayChange, useRunner, type Ran } from '../src/main/remote-tailscale'

// The address the phone opens (Tailscale Serve): put back when it is missing, never at the price of something the user shares,
// never open to the internet. A made-up command line answers here; the real Tailscale is not asked for anything.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-address-'))
process.env.JOLTY_DATA_DIR = dir
delete process.env.JOLTY_REMOTE_URL
delete process.env.JOLTY_TEST
const PORT = Number(process.env.REMOTE_ADDRESS_TEST_PORT) || 48571
const DNS = 'pc.tail1.ts.net'
const URL_ = `https://${DNS}`
const file = path.join(dir, 'remote.json')

interface Cfg {
  TCP?: Record<string, unknown>
  Web?: Record<string, { Handlers: Record<string, { Proxy?: string; Path?: string }> }>
  AllowFunnel?: Record<string, boolean>
}
/** a small Tailscale: its state, what it shares, and every command that changed something */
const ts = { state: 'Running', cfg: {} as Cfg | string, changes: [] as string[], refuse: '', slow: 0 }
const mine = { TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } } } }
useRunner(async (args): Promise<Ran> => {
  const line = args.join(' ')
  if (line === 'status --json') return { out: JSON.stringify({ BackendState: ts.state, Self: { DNSName: DNS + '.' } }) }
  if (line === 'serve status --json') return typeof ts.cfg === 'string' ? { out: '', err: ts.cfg } : { out: JSON.stringify(ts.cfg) }
  ts.changes.push(line)
  if (ts.slow) await new Promise((r) => setTimeout(r, ts.slow))
  if (ts.refuse) return { out: '', err: ts.refuse }
  assert.equal(args[0], 'serve', 'nothing but serve ever changes anything')
  const cfg = ts.cfg as Cfg
  if (args.at(-1) === 'off') {
    if (args.includes('--set-path=/')) delete cfg.Web![`${DNS}:443`].Handlers['/']
    else ts.cfg = {}
  } else {
    cfg.TCP = { ...cfg.TCP, 443: { HTTPS: true } }
    cfg.Web = { ...cfg.Web, [`${DNS}:443`]: { Handlers: { ...cfg.Web?.[`${DNS}:443`]?.Handlers, '/': { Proxy: args.at(-1) } } } }
    delete cfg.AllowFunnel
  }
  return { out: '' }
})

let remote: Remote
let changed = 0
const made: Remote[] = []
/** Jolty started with Remote on or off */
function start(enabled: boolean, watchMs?: number[]): Remote {
  fs.writeFileSync(file, JSON.stringify({ enabled, port: PORT, devices: [] }))
  changed = 0
  remote = new Remote(() => changed++, dir, watchMs)
  made.push(remote)
  return remote
}
const clean = (cfg: Cfg | string = {}): void => void Object.assign(ts, { state: 'Running', cfg: structuredClone(cfg), changes: [], refuse: '', slow: 0 })
const until = async (f: () => boolean, ms = 3000): Promise<void> => {
  for (let t = 0; t < ms && !f(); t += 20) await new Promise((r) => setTimeout(r, 20))
  assert.ok(f(), 'timed out')
}
const stopAll = async (): Promise<void> => {
  for (const r of made.splice(0)) {
    ;(r as unknown as { address: { unwatch(): void } }).address.unwatch()
    await r.stop()
  }
}
beforeEach(stopAll)
after(async () => {
  await stopAll()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('Remote on, address lost: starting Jolty puts it back, once, privately, and pairing has its link', async () => {
  clean()
  await start(true).init()
  assert.deepEqual(ts.changes, [`serve --bg --yes --https=443 http://127.0.0.1:${PORT}`])
  const st = await remote.status()
  assert.equal(st.url, URL_)
  assert.equal(st.problem, undefined)
  const p = await remote.startPairing()
  assert.equal(p.link, `${URL_}/#pair=${p.code}`)
  assert.equal(ts.changes.length, 1, 'an address that is there is not touched again')
})

test('the address is lost while Jolty runs: opening the Phone panel or pairing puts it back', async () => {
  clean(mine)
  await start(true).init()
  assert.deepEqual(ts.changes, [])
  ts.cfg = {}
  ;(remote as unknown as { address: { seen?: unknown } }).address.seen = undefined
  const p = await remote.startPairing()
  assert.ok(p.link, 'the link is there at the first press')
  assert.equal(ts.changes.length, 1)
})

test('Tailscale connects only later: the address comes by itself and the panel is told', async () => {
  clean()
  ts.state = 'Stopped'
  await start(true, [40, 40, 40]).init()
  const off = await remote.status()
  assert.equal(off.tailscale, 'off')
  assert.equal(off.problem?.kind, 'off')
  assert.equal((await remote.startPairing()).link, undefined)
  assert.deepEqual(ts.changes, [])
  changed = 0
  ts.state = 'Running'
  await until(() => ts.changes.length === 1, 6000)
  await until(() => changed > 0)
  assert.equal((await remote.status()).url, URL_)
})

test('Remote off stays off: nothing is put back at the start, by the panel, by pairing, by Repair or while a repair runs', async () => {
  clean()
  await start(false).init()
  await remote.status()
  await remote.startPairing()
  await remote.repair()
  assert.deepEqual(ts.changes, [])

  // switched off while a repair is on its way: the switch-off comes last and nothing is shared afterwards
  clean()
  ts.slow = 200
  const r = start(true, [20])
  const starting = r.init()
  await until(() => ts.changes.length === 1)
  await r.enable(false)
  await starting
  await new Promise((x) => setTimeout(x, 300))
  assert.deepEqual(ts.cfg, {})
  assert.equal(ts.changes.at(-1), 'serve --https=443 off')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).enabled, false)
})

test('a Jolty that never switched Remote on leaves Tailscale alone when it is switched off or wiped', async () => {
  // how the user lost the address on 2026-12-22: a test copy of Jolty, same port in its settings, was asked to delete its data
  clean(mine)
  await start(false).enable(false)
  assert.deepEqual(ts.changes, [])
  assert.deepEqual(ts.cfg, mine)
})

test('what the user shares is never replaced, and the panel says so', async () => {
  for (const cfg of [
    { TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } },
    { TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/files': { Path: 'C:\\files' } } } } },
    { TCP: { 443: { TCPForward: '127.0.0.1:22' } } },
    { Foreground: { x: { TCP: { 443: { HTTPS: true } }, Web: { [`${DNS}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } } } }
  ] as Cfg[]) {
    clean(cfg)
    await start(true).init()
    assert.equal((await remote.status()).problem?.kind, 'taken')
    assert.equal((await remote.repair()).problem?.kind, 'taken', 'not even with a click')
    assert.deepEqual(ts.changes, [])
    assert.equal(remote ? (await remote.status()).running : false, true, 'the server stays up')
    await stopAll()
  }
})

test('settings that cannot be read are not taken for empty ones', async () => {
  clean('timed out')
  await start(true).init()
  assert.equal((await remote.status()).problem?.kind, 'unreadable')
  assert.equal((await remote.repair()).problem?.kind, 'unreadable')
  assert.deepEqual(ts.changes, [])
})

test('open to the internet: never made so, said plainly, closed with a click', async () => {
  // Funnel left on for the port with nothing on it: sharing there by itself would publish Jolty
  clean({ AllowFunnel: { [`${DNS}:443`]: true } })
  await start(true).init()
  assert.equal((await remote.status()).problem?.kind, 'public')
  assert.deepEqual(ts.changes, [])
  const st = await remote.repair()
  assert.equal(st.problem, undefined)
  assert.equal(st.url, URL_)
  assert.ok(ts.changes.every((c) => !c.includes('funnel')))

  await stopAll()
  clean({ ...mine, AllowFunnel: { [`${DNS}:443`]: true } })
  await start(true).init()
  assert.equal((await remote.status()).problem?.kind, 'public', 'already shared and public: said, not touched')
  assert.deepEqual(ts.changes, [])
})

test('Serve needs a yes in the account: the page to open is given, and it is not asked for again and again', async () => {
  clean()
  ts.refuse = 'Serve is not enabled on your tailnet. To enable, visit:\n\n https://login.tailscale.com/f/serve?node=abc'
  await start(true, [20]).init()
  const st = await remote.status()
  assert.equal(st.problem?.kind, 'consent')
  assert.equal(st.problem?.link, 'https://login.tailscale.com/f/serve?node=abc')
  await new Promise((r) => setTimeout(r, 200))
  await remote.status()
  assert.equal(ts.changes.length, 1)
  // the user said yes there and presses Repair
  ts.refuse = ''
  assert.equal((await remote.repair()).url, URL_)
})

test('a PC renamed in Tailscale gets its address under the new name', async () => {
  clean({ TCP: { 443: { HTTPS: true } }, Web: { 'old.tail1.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } } } })
  await start(true).init()
  assert.equal((await remote.status()).url, URL_)
})

test('switching off takes only what Jolty shared', async () => {
  const both = structuredClone(mine) as Cfg
  both.Web![`${DNS}:443`].Handlers['/files'] = { Path: 'C:\\files' }
  clean(both)
  await start(true).init()
  assert.equal((await remote.status()).url, URL_)
  await remote.enable(false)
  assert.deepEqual(ts.changes, ['serve --https=443 --set-path=/ off'])
  // Jolty on another port the user chose, something else of theirs on 443: that stays
  const other = analyse({ Web: { [`${DNS}:8443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${PORT}` } } }, [`${DNS}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } }, DNS, PORT)
  assert.deepEqual(other, { url: `${URL_}:8443`, own: { root: false, only: false }, problem: undefined })
})

test('a test run never changes the real Tailscale; a copy on another data folder does it only when asked', async () => {
  clean()
  const asked: string[] = []
  useRunner(undefined)
  assert.equal(mayChange(true), false, 'another data folder, nobody clicked')
  assert.equal(mayChange(false), true, 'another data folder, the user clicked')
  process.env.JOLTY_TEST = '1'
  assert.equal(mayChange(true), false)
  assert.equal(mayChange(false), false, 'a test: never')
  process.env.JOLTY_TAILSCALE = path.join(dir, 'fake.cjs')
  fs.writeFileSync(process.env.JOLTY_TAILSCALE, `const a=process.argv.slice(2).join(' ');require('fs').appendFileSync(${JSON.stringify(path.join(dir, 'asked.txt'))},a+'\\n');if(a==='status --json')console.log(JSON.stringify({BackendState:'Running',Self:{DNSName:'${DNS}.'}}));else console.log('{}')`)
  await start(true).init()
  asked.push(...fs.readFileSync(path.join(dir, 'asked.txt'), 'utf8').trim().split('\n'))
  assert.ok(asked.includes('status --json'), 'the script answers for the command line')
  delete process.env.JOLTY_TEST
  delete process.env.JOLTY_TAILSCALE
})

test('switching off does not wait for a phone that is asleep, nor for one that never said its key', async () => {
  clean(mine)
  await start(true).init()
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`)
  await new Promise((r) => ws.on('open', r))
  // asleep: nothing it receives is read or answered
  ;(ws as unknown as { _socket: { pause(): void } })._socket.pause()
  const t = Date.now()
  await remote.enable(false)
  assert.ok(Date.now() - t < 2500, `took ${Date.now() - t} ms`)
  ws.terminate()
})
