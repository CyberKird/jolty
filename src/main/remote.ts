import crypto from 'crypto'
import http from 'http'
import path from 'path'
import type { Duplex } from 'stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { getLang, tr } from '@shared/i18n'
import type { LineTest, RemoteProblem, RemoteStatus, WakeConfig, WakeStatus, WakeTest } from '@shared/remote'
import type { ChatEvent } from '@shared/types'
import { DEFAULT_PORT, DeviceStore, deviceName, same, type Stored, type Who } from './remote-devices'
import { Address } from './remote-address'
import { Alarm } from './remote-alarm'
import { Handover, samePeer, TICKET, tailnetPeer, TICKET_MS } from './remote-handover'
import { PhonePush, type PushApp } from './remote-push'
import type { Post } from './remote-webpush'
import * as tailscale from './remote-tailscale'
import { CUT_BACKLOG, EventLog, Once, Outbox, Parts, coalesce, send as sendEvents } from './remote-events'
import { PhoneFiles } from './remote-files'
import { PhoneMedia, type Shrink } from './remote-media'
import { OWN, remoteArgs, unpack } from './remote-policy'
import { lanMacs, validAgentUrl } from './remote-wake'
import type { RemoteScreen, ScreenClient } from './remote-screen'
import { loadSettings } from './store'

// Lets a paired phone use this PC's Jolty: the same page as the desktop window, over a WebSocket that carries the
// same channels as the window's IPC. The server only listens on this PC (127.0.0.1); Tailscale Serve puts HTTPS
// in front of it for the tailnet, so nothing is open to the internet or the local network.

declare const __JOLTY_VERSION__: string | undefined

const PAIR_MINUTES = 5
const MAX_MESSAGE = 30 * 1024 * 1024

type Handler = (...args: unknown[]) => unknown

const COOKIE = 'jolty_dev'

/** The phone's key as the cookie carries it. */
function cookieToken(req: http.IncomingMessage): string | undefined {
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(String(req.headers.cookie || ''))?.[1]
}

/** Only this PC itself and tailnet names are served: a page on another site cannot reach the server through DNS tricks. */
function hostOk(host: string | undefined): boolean {
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host || '')) return false
  const h = (host || '').toLowerCase().replace(/:\d+$/, '')
  return h === '127.0.0.1' || h === 'localhost' || h.endsWith('.ts.net')
}

/** One connected phone. */
interface Client {
  ws: WebSocket
  device: string
  out: Outbox
  /** its address in the user's Tailscale network, empty when it did not come through Tailscale */
  peer: string
  /** the page says it is in view; `spoke` is the last thing it sent by itself (a phone put in a pocket may not get to say it left) */
  view: boolean
  spoke: number
}

/** a page in view asks for a sign of life every ten seconds; silent for longer than this, it is not in view any more */
const VIEW_MS = 25_000

export interface RemoteOptions {
  watchMs?: number[]
  /** tests: what sends the notifications, and its waits */
  push?: ConstructorParameters<typeof PhonePush>[2] & { post?: Post }
  alarmMs?: number
}

export class Remote {
  private handlers = new Map<string, Handler>()
  private devices = new DeviceStore()
  private server?: http.Server
  private wss?: WebSocketServer
  private clients = new Set<Client>()
  private events = new EventLog()
  private media = new PhoneMedia()
  private files: PhoneFiles
  /** per phone: the actions it sent, so one sent again after a lost answer is not done twice */
  private once = new Map<string, Once>()
  /** per phone: a big message that comes in pieces, kept over a cut line */
  private parts = new Map<string, Parts>()
  private pairing?: { code: string; until: number }
  private failures: number[] = []
  private error?: string
  /** the address the phone opens (Tailscale Serve), kept alive while Remote is on */
  private address: Address

  constructor(
    private onChange: () => void = () => undefined,
    root = path.join(__dirname, '../renderer'),
    o: RemoteOptions | number[] = {}
  ) {
    const { watchMs, push, alarmMs } = Array.isArray(o) ? ({ watchMs: o } as RemoteOptions) : o
    this.files = new PhoneFiles(root, () => this.agentOrigin())
    this.address = new Address({
      port: () => this.load().port,
      wanted: () => Boolean(this.server?.listening) && this.load().enabled,
      changed: () => (this.alarm.look(), this.onChange()),
      inUse: () => this.clients.size > 0,
      watchMs
    })
    this.push = new PhonePush(this.devices, { enabled: () => this.load().enabled, visible: (id) => [...this.clients].some((c) => c.device === id && c.view && Date.now() - c.spoke < VIEW_MS) }, push)
    this.alarm = new Alarm({
      trouble: () => this.trouble(),
      warned: () => this.load().warned,
      remember: (warned) => this.save({ ...this.load(), warned }),
      tell: (p, first) => this.onTrouble(p, first),
      waitMs: alarmMs
    })
  }

  /** Notifications on the phones (remote-push.ts). */
  readonly push: PhonePush
  private alarm: Alarm
  private handover = new Handover()

  /** Told once when phones cannot reach this PC and Jolty cannot repair it, and again (undefined) when they can. */
  onTrouble: (p: RemoteProblem | undefined, first: boolean) => void = () => undefined

  port(): number {
    return this.load().port
  }

  usePush(app: PushApp): void {
    this.push.bind(app)
  }

  /** What keeps the paired phones away right now. One that is connected proves that nothing does. */
  private trouble(): RemoteProblem | undefined {
    const s = this.load()
    if (!s.enabled || !s.devices.length) return undefined
    // open to the internet keeps nobody away, and that is what is wrong with it
    if (this.address.problem?.kind === 'public') return this.address.problem
    if (this.clients.size) return undefined
    if (!this.server?.listening) return this.error ? { kind: 'port', detail: this.error } : undefined
    return this.address.problem
  }

  private screen?: RemoteScreen

  /** The PC's screen for the phone (remote-screen.ts); without it a phone's screen requests are refused. */
  useScreen(screen: RemoteScreen): void {
    this.screen = screen
  }

  /** The agent's address and the secret it shares with the phones; the secret is made on first use. */
  async wakeStatus(): Promise<WakeStatus> {
    const s = this.load()
    const wake = s.wake ?? { url: '', token: crypto.randomBytes(24).toString('base64url') }
    if (!s.wake) this.save({ ...s, wake })
    return { url: wake.url, token: wake.token, origin: (await this.status()).url ?? '', macs: lanMacs() }
  }

  async wakeSet(url: string): Promise<WakeStatus> {
    const clean = url.trim() ? validAgentUrl(url) : ''
    const s = this.load()
    const wake = s.wake ?? { url: '', token: crypto.randomBytes(24).toString('base64url') }
    this.save({ ...s, wake: { ...wake, url: clean } })
    return this.wakeStatus()
  }

  /** Asks the agent from this PC: it answers with the MAC it was started with, so a typo shows at once. */
  async wakeTest(): Promise<WakeTest> {
    const w = (await this.wakeStatus())
    if (!w.url) return { ok: false, error: 'No agent address yet' }
    try {
      const res = await fetch(`${w.url}/ping`, { headers: { Authorization: `Bearer ${w.token}` }, signal: AbortSignal.timeout(8000) })
      if (res.status === 401) return { ok: false, error: 'The agent is running with another secret: start it again with the command from here' }
      if (!res.ok) return { ok: false, error: `The agent answered ${res.status}` }
      return { ok: true, mac: String(((await res.json()) as { mac?: string }).mac || '') }
    } catch {
      return { ok: false, error: 'Cannot reach the agent: is it running, and is `tailscale serve` set up on that device?' }
    }
  }

  /** What a paired phone keeps; null while it is not set up. */
  wakeConfig(): WakeConfig | null {
    const w = this.load().wake
    return w?.url ? { url: w.url, token: w.token } : null
  }

  /** The kill key, or Stop at the PC. */
  stopScreen(): void {
    this.screen?.stopAll('stopped')
  }

  /** The desktop registers each IPC channel here too, so the phone reaches the very same code. */
  register(channel: string, fn: Handler): void {
    this.handlers.set(channel, fn)
  }

  /** What is happening now, kept from the events: a phone that connects (or comes back) mid-turn has to learn it, as it never saw the event. */
  private working = new Map<string, number>()
  private asking = new Map<string, unknown>()
  /** chats being compacted: since when, and what is known of it */
  private compacting = new Map<string, { since: number; ev: object }>()

  private track(e: { type?: string; sessionId?: string; status?: string; active?: boolean; request?: { id?: string }; requestId?: string }): void {
    if (!e.sessionId) return
    if (e.type === 'status') {
      if (e.status === 'running') {
        if (!this.working.has(e.sessionId)) this.working.set(e.sessionId, Date.now())
      }
      else {
        this.working.delete(e.sessionId)
        this.compacting.delete(e.sessionId)
        for (const [id, ev] of this.asking) if ((ev as { sessionId?: string }).sessionId === e.sessionId) this.asking.delete(id)
      }
    } else if (e.type === 'compacting') {
      const was = this.compacting.get(e.sessionId)
      if (e.active) this.compacting.set(e.sessionId, { since: was?.since ?? Date.now(), ev: { ...was?.ev, ...e } })
      else this.compacting.delete(e.sessionId)
    } else if (e.type === 'permission' && e.request?.id) this.asking.set(e.request.id, e)
    else if (e.type === 'permissionResolved' && e.requestId) this.asking.delete(e.requestId)
  }

  /**
   * The turns running now, the compactions and the questions waiting for a yes, as the events that would have told them: for a phone
   * that connects, and for the window of the PC after a reload (Ctrl+R), which otherwise shows every running chat as idle.
   */
  replay(): ChatEvent[] {
    const running = [...this.working].map(([sessionId, since]) => ({ type: 'status', sessionId, status: 'running', ageMs: Date.now() - since }))
    const compacting = [...this.compacting.values()].map(({ since, ev }) => ({ ...ev, ageMs: Date.now() - since }))
    return [...running, ...compacting, ...this.asking.values()] as ChatEvent[]
  }

  /** Pushes an event (a streamed chunk, a status) to every connected phone. */
  broadcast(channel: string, data: unknown): void {
    if (channel === 'jolty:event' && data && typeof data === 'object') this.track(data as Parameters<Remote['track']>[0])
    if (channel === 'jolty:event' && data && typeof data === 'object') this.push.event(data as ChatEvent)
    // numbered and kept even with no phone connected: a phone that comes back asks for what it missed
    const phone = this.media.event(channel, data)
    const d = phone as { type?: string; delta?: string }
    const size = d && d.type === 'delta' && typeof d.delta === 'string' ? d.delta.length + 120 : (JSON.stringify(phone)?.length ?? 8)
    const ev = this.events.add(channel, phone, size)
    for (const c of this.clients) if (c.ws.readyState === 1) c.out.push(ev)
  }

  /** Pictures in the phone's conversations are made smaller with this (the PC passes Electron's image tools). */
  useImages(shrink: Shrink): void {
    this.media.useShrink(shrink)
  }

  private load(): Stored {
    return this.devices.load()
  }

  private save(s: Stored): void {
    this.devices.save(s)
  }

  /** Called once the app is ready: starts the server again when the user left it on. */
  async init(waitMs = 1000): Promise<void> {
    // the list cannot be read yet (held by the old process during an update, a drive not mounted yet): waited for, for up
    // to ten minutes, instead of leaving the phones without a server until the next start of Jolty
    for (let waited = 0; this.load() && this.devices.degraded && waited < 600_000; waited += waitMs) await new Promise((r) => setTimeout(r, waitMs))
    if (!this.load().enabled) return
    await this.firstListen()
    // the address can be gone (Tailscale's settings were reset), or Tailscale connects only later: put back now, looked at again later
    await this.address.check()
    this.alarm.look()
    this.keepUp()
  }

  /** While Remote is on: a server that could not start (its port was taken) is tried again, and the address is looked at. */
  private keepUp(): void {
    this.address.watch(async () => {
      this.alarm.look()
      if (this.server?.listening || !this.load().enabled) return
      await this.listen().then(
        () => ((this.error = undefined), this.onChange()),
        () => undefined
      )
    })
  }

  private async firstListen(): Promise<void> {
    // after an update the old process can still hold the port for a few seconds: try again before giving up
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        await this.listen()
        this.error = undefined
        return
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
        if (!/already used/.test(this.error)) return
        await new Promise((r) => setTimeout(r, 2500))
      }
    }
  }

  async status(): Promise<RemoteStatus> {
    await this.address.check()
    this.alarm.look()
    const s = this.load()
    const running = Boolean(this.server?.listening)
    return {
      enabled: s.enabled,
      running,
      port: s.port,
      tailscale: this.address.state,
      url: this.address.url,
      problem: !s.enabled ? undefined : running ? this.address.problem : this.error ? { kind: 'port', detail: this.error } : undefined,
      repairing: (s.enabled && !running && !this.error) || this.address.repairing || undefined,
      devices: s.devices.map(({ id, name, created, lastSeen, from, push }) => ({ id, name, created, lastSeen, online: [...this.clients].some((c) => c.device === id), ...(from ? { from } : {}), ...(push ? { notify: true } : {}) })),
      screen: { allowed: loadSettings().remoteScreen === true, viewers: this.screen?.viewing() ?? 0 },
      error: this.error
    }
  }

  async enable(on: boolean): Promise<RemoteStatus> {
    const was = this.load().enabled
    this.error = undefined
    if (on) {
      try {
        await this.listen()
        await this.address.on()
        // read again: a phone paired or removed while Tailscale was answering stays that way
        this.save({ ...this.load(), enabled: true })
        this.keepUp()
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
        // it was on already: the server stays for the phones, the address is what has the problem
        if (!was) await this.stop()
      }
    } else {
      this.address.unwatch()
      await this.stop()
      this.pairing = undefined
      // written down before Tailscale is asked: a Jolty closed meanwhile does not come back switched on
      this.save({ ...this.load(), enabled: false })
      // a Jolty that never shared anything leaves Tailscale alone (a second copy, or a test, would take the real one's address down)
      if (was) await this.address.off()
    }
    this.onChange()
    return this.status()
  }

  /** The user's click on Repair, while Remote is on: the server and the address, whatever is missing of them. */
  async repair(): Promise<RemoteStatus> {
    if (this.load().enabled) {
      this.error = undefined
      try {
        await this.listen()
        await this.address.repair()
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
      }
      this.keepUp()
      this.onChange()
    }
    return this.status()
  }

  /** A one-time code the phone enters (or opens as a link) to receive its own key. It expires in a few minutes. */
  async startPairing(): Promise<{ code: string; link?: string; minutes: number }> {
    const code = crypto.randomBytes(5).toString('hex').toUpperCase()
    this.pairing = { code, until: Date.now() + PAIR_MINUTES * 60_000 }
    // the address is read now, and put back when it is gone: a link without it is a missing QR code
    await this.address.check()
    const { url } = this.address
    return { code, link: url ? `${url}/#pair=${code}` : undefined, minutes: PAIR_MINUTES }
  }

  revoke(id: string): void {
    const gone = this.devices.revoke(id)
    for (const c of this.clients) if (gone.includes(c.device)) c.ws.close(4401, 'revoked')
    for (const d of gone) this.handover.drop(d)
    this.onChange()
  }

  /** A phone's name, given at the PC or on the phone itself. */
  rename(id: string, name: unknown): void {
    const label = deviceName(name)
    if (!label) return
    this.devices.patch(id, { name: label })
    this.onChange()
  }

  /** The PC's own switch for a phone's notifications: only off, on is said on the phone. */
  quiet(id: string): void {
    this.push.off(id, true)
    this.onChange()
  }

  /** How a connected phone reaches this PC and how fast: Tailscale says the way, the line itself is timed. */
  async testLine(id: string): Promise<LineTest> {
    const c = [...this.clients].find((x) => x.device === id && x.ws.readyState === 1)
    if (!c) throw new Error(tr("Telefonul nu e conectat acum. Deschide Jolty pe el și încearcă din nou."))
    // the way first: asking for it is what makes Tailscale look for a straight one, and the time is measured on what it found
    const way = c.peer ? await tailscale.route(c.peer) : { path: 'unknown' as const }
    const took: number[] = []
    for (let i = 0; i < 6; i++) {
      const ms = await this.pong(c.ws)
      if (ms === undefined) break
      took.push(ms)
    }
    // the first one can include waking the phone's radio
    const list = (took.length > 1 ? took.slice(1) : took).sort((a, b) => a - b)
    if (!list.length) throw new Error(tr("Telefonul nu a răspuns. Conexiunea e foarte slabă sau tocmai s-a întrerupt."))
    return { ...way, ms: Math.max(1, Math.round(list[Math.floor(list.length / 2)])) }
  }

  private pong(ws: WebSocket): Promise<number | undefined> {
    return new Promise((resolve) => {
      const mark = crypto.randomBytes(4)
      const at = performance.now()
      const end = (ms?: number): void => {
        clearTimeout(t)
        ws.off('pong', on)
        resolve(ms)
      }
      const on = (data: Buffer): void => void (mark.equals(data) && end(performance.now() - at))
      const t = setTimeout(() => end(), 4000)
      ws.on('pong', on)
      if (ws.readyState === 1) ws.ping(mark)
      else end()
    })
  }

  /** What a phone asks about itself (remote-policy.ts, OWN): `c` is the phone that asks. */
  private async own(c: Client, channel: string, args: unknown[]): Promise<unknown> {
    const me = this.load().devices.find((d) => d.id === c.device)
    if (!me) throw new Error('Not available')
    switch (channel) {
      case 'remote:me':
        return { id: me.id, name: me.name }
      case 'remote:setMyName':
        this.rename(me.id, args[0])
        return { id: me.id, name: this.load().devices.find((d) => d.id === me.id)?.name ?? me.name }
      case 'remote:pushState':
        return this.push.state(me.id)
      case 'remote:pushSet':
        this.push.set(me.id, args[0])
        this.onChange()
        return this.push.state(me.id)
      case 'remote:pushOff':
        this.push.off(me.id)
        this.onChange()
        return undefined
      case 'remote:pushTest':
        return this.push.test(me.id)
      case 'remote:testMine':
        return this.testLine(me.id)
      case 'remote:handover':
        if (me.from) throw new Error('Not available')
        return { ticket: this.handover.give(me.id, c.peer), minutes: TICKET_MS / 60_000 }
    }
    throw new Error(`Not available: ${channel}`)
  }

  /** Cuts every phone off at once, without removing their pairing. */
  disconnectAll(): void {
    for (const c of this.clients) c.ws.close(4000, 'disconnected')
  }

  async stop(): Promise<void> {
    this.push.stop()
    this.alarm.stop()
    const open = [...(this.wss?.clients ?? [])]
    for (const ws of open) ws.close(1012, 'restart')
    this.wss?.close()
    this.wss = undefined
    const server = this.server
    this.server = undefined
    if (!server) return
    // a phone asleep in a pocket never answers the goodbye: it is not waited for (that held this up for half a minute)
    const cut = setTimeout(() => {
      for (const ws of open) ws.terminate()
      server.closeAllConnections()
    }, 700)
    await new Promise<void>((resolve) => server.close(() => resolve()))
    clearTimeout(cut)
  }

  private starting?: Promise<void>

  private listen(): Promise<void> {
    if (this.server?.listening) return Promise.resolve()
    return (this.starting ??= this.open().finally(() => (this.starting = undefined)))
  }

  private open(): Promise<void> {
    const { port } = this.load()
    const server = http.createServer((req, res) => this.serve(req, res))
    // text messages (transcripts, lists) are compressed: on a poor connection that is most of the wait; pictures and video are sent as they are
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_MESSAGE,
      perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 3 }, serverNoContextTakeover: true, clientNoContextTakeover: true, concurrencyLimit: 4 }
    })
    server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head, wss))
    wss.on('connection', (ws, req) => this.connection(ws, req))
    this.wss = wss
    this.server = server
    return new Promise((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        this.server = undefined
        reject(new Error(e.code === 'EADDRINUSE' ? `Port ${port} is already used by another program` : e.message))
      })
      server.listen(port, '127.0.0.1', () => {
        resolve()
        // the page's files compressed ahead, in the background, for the first phone that comes
        setTimeout(() => void this.files.warm(), 3000)
      })
    })
  }

  private upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer, wss: WebSocketServer): void {
    const origin = req.headers.origin
    let originHost = ''
    try {
      originHost = origin ? new URL(origin).host : ''
    } catch {
      // malformed Origin: refused below
    }
    if (req.url !== '/ws' || !hostOk(req.headers.host) || (origin && originHost !== req.headers.host)) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  }

  private connection(ws: WebSocket, req: http.IncomingMessage): void {
    let device: string | undefined
    let client: Client | undefined
    const peer = tailnetPeer(req.headers['x-forwarded-for'])
    // a slow line can take a while to deliver the first message: that is not a wrong key (4408 is retried by the phone, 4401 is not)
    const waiting = setTimeout(() => ws.close(4408, 'no key'), 20_000)
    // a phone that went away without closing (out of signal, the browser killed) is found by its silence and cut, so nothing
    // piles up for it; one so far behind that what waits for it is huge is cut too, and catches up when it connects again
    let heard = Date.now()
    let read = 0
    ws.on('pong', () => (heard = Date.now()))
    const alive = setInterval(() => {
      if (ws.readyState !== 1) return
      // a long recording or a picture on its way over a slow line: nothing else gets through meanwhile, but the line is alive
      if (req.socket.bytesRead !== read) {
        read = req.socket.bytesRead
        heard = Date.now()
      }
      if (Date.now() - heard > 50_000 || ws.bufferedAmount > CUT_BACKLOG) return ws.terminate()
      ws.ping()
    }, 20_000)
    const reply = (v: unknown): void => {
      if (ws.readyState === 1) ws.send(JSON.stringify(v))
    }
    const out = new Outbox({ send: (text) => ws.readyState === 1 && ws.send(text), backlog: () => ws.bufferedAmount })
    const view: ScreenClient = {
      id: crypto.randomBytes(6).toString('hex'),
      send: reply,
      sendBinary: (data) => ws.readyState === 1 && ws.send(data, { binary: true, compress: false }),
      backlog: () => ws.bufferedAmount
    }
    ws.on('close', () => {
      clearTimeout(waiting)
      clearInterval(alive)
      out.stop()
      if (client && this.clients.delete(client)) this.onChange()
      this.screen?.drop(view)
    })
    ws.on('message', (raw) => {
      heard = Date.now()
      let m: { t?: string; token?: string; id?: number; channel?: string; args?: unknown; k?: unknown; since?: { epoch?: unknown; seq?: unknown }; on?: unknown }
      try {
        m = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!device) {
        if (m.t !== 'auth' || typeof m.token !== 'string') return ws.close(4400, 'bad first message')
        // the key is kept in the phone's storage and, set by this server, in a cookie: either one names the phone (a storage that was cleared,
        // or a cookie that expired, is not "unpaired"). Only a key revoked at the PC is told "revoked"; a list that cannot be read now is "try again".
        const who = this.devices.whoOf([m.token, cookieToken(req)])
        if (who === 'unavailable') return ws.close(1013, 'try again')
        if (who === 'revoked') return ws.close(4401, 'revoked')
        if (who === 'unknown') return ws.close(4401, 'unknown key')
        device = who.id
        clearTimeout(waiting)
        client = { ws, device, out, peer, view: false, spoke: Date.now() }
        this.clients.add(client)
        this.alarm.look()
        this.onChange()
        // a phone coming back says the number of the last event it got: when this run still has what came after, it gets exactly that
        const missed = m.since ? this.events.since(m.since.epoch, m.since.seq) : undefined
        reply({ t: 'ready', lang: getLang(), version: typeof __JOLTY_VERSION__ === 'string' ? __JOLTY_VERSION__ : 'dev', epoch: this.events.epoch, seq: this.events.seq, resumed: Boolean(missed), parts: true })
        if (missed) {
          if (missed.length) sendEvents(out.sink, coalesce(missed.map((e) => [e.channel, e.data, e.seq])))
          return
        }
        for (const data of this.replay()) reply({ t: 'ev', channel: 'jolty:event', data })
        return
      }
      if (client) client.spoke = Date.now()
      // the page came into view or left it: a phone that shows Jolty needs no notification, and its owner sees what waits
      if (m.t === 'view' && client) {
        if (m.on === true && !client.view) this.push.cameBack()
        client.view = m.on === true
        return
      }
      // the phone checks the line is alive (a connection that went quiet in a pocket says nothing when it dies)
      if (m.t === 'ping') return reply({ t: 'pong' })
      if (m.t === 'screen') {
        if (this.screen) this.screen.handle(view, m as Record<string, unknown>)
        else reply({ t: 'screen', op: 'denied', reason: 'none' })
        return
      }
      if (m.t === 'part') {
        let mine = this.parts.get(device)
        if (!mine) this.parts.set(device, (mine = new Parts(MAX_MESSAGE)))
        const p = m as { k?: unknown; i?: unknown; n?: unknown; d?: unknown; id?: unknown; more?: unknown }
        // the phone goes on from pieces that are not here any more: it starts that message over
        if (p.more && !mine.has(p.k)) return reply({ t: 'part', k: p.k, again: true })
        const whole = mine.add(p.k, p.i, p.n, p.d)
        if (whole === false) return ws.close(1009, 'too big')
        reply({ t: 'part', k: p.k, i: p.i })
        if (whole === undefined) return
        try {
          m = { ...(JSON.parse(whole) as typeof m), id: p.id as number }
        } catch {
          return
        }
      }
      if (m.t !== 'call' || typeof m.channel !== 'string' || typeof m.id !== 'number') return
      const channel = m.channel
      let once = this.once.get(device)
      if (!once) this.once.set(device, (once = new Once()))
      // kept answers are the phone's form of them: a picture's bytes are not held for the minutes an answer is kept
      const from = client!
      const again = (): Promise<unknown> => this.run(channel, m.args, from)
      void once.run(m.k, async () => this.media.result(channel, await again(), again)).then(
        (value) => {
          // the text still waiting to be sent is in this history already: after it, the phone would add it a second time
          if (channel === 'sessions:history') from.out.flush()
          reply({ t: 'res', id: m.id, ok: true, value: value === undefined ? null : value })
        },
        (e: unknown) => reply({ t: 'res', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) })
      )
    })
  }

  private async run(channel: string, args: unknown, from: Client): Promise<unknown> {
    const checked = remoteArgs(channel, args)
    if (OWN.has(channel)) return this.own(from, channel, checked)
    // looked at on the phone, whatever the PC's window shows
    if (channel === 'sessions:seen') this.push.seen(String(checked[0]))
    const fn = this.handlers.get(channel)
    if (!fn) throw new Error(`Not available: ${channel}`)
    return fn(...unpack(checked))
  }

  private locked(): boolean {
    const now = Date.now()
    this.failures = this.failures.filter((t) => now - t < 60_000)
    return this.failures.length >= 5
  }

  private claim(code: unknown, name: unknown): { token: string } | 'locked' | undefined {
    const locked = this.locked()
    if (locked || typeof code !== 'string' || !this.pairing || Date.now() > this.pairing.until || !same(this.pairing.code, code.trim().toUpperCase())) {
      this.failures.push(Date.now())
      return locked ? 'locked' : undefined
    }
    const label = deviceName(name) || 'Phone'
    // the code is used up only once the phone is written down (a list that cannot be read now keeps the code for another try)
    const { token } = this.devices.add(label)
    this.pairing = undefined
    this.onChange()
    return { token }
  }

  /** The home screen app of a paired phone, opened with the ticket that phone was given (remote-handover.ts). */
  private async claimTicket(ticket: unknown, name: unknown, peer: string): Promise<{ token: string } | undefined> {
    // used up before anything else is asked, so two at once cannot both have it
    const t = this.handover.take(ticket)
    if (!t || !samePeer(t.peer, peer, t.peer === peer ? [] : await tailscale.nodes())) return undefined
    const parent = this.load().devices.find((d) => d.id === t.device)
    if (!parent || parent.from) return undefined
    const before = this.load().devices.filter((d) => d.from === parent.id).map((d) => d.id)
    const { token } = this.devices.add(deviceName(`${parent.name.slice(0, 34)} (app)`) || deviceName(name) || 'Phone', parent.id)
    for (const c of this.clients) if (before.includes(c.device)) c.ws.close(4401, 'revoked')
    this.onChange()
    return { token }
  }

  private serve(req: http.IncomingMessage, res: http.ServerResponse): void {
    const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' }
    const end = (code: number, body: string | Buffer = '', type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}): void => {
      res.writeHead(code, { ...headers, 'Content-Type': type, ...extra })
      res.end(body)
    }
    if (!hostOk(req.headers.host)) return end(421, 'Wrong host')
    const url = new URL(req.url || '/', 'http://x')
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    const keep = (token: string): Record<string, string> => ({ 'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict${secure}` })
    const body = (then: (j: Record<string, unknown>) => void): void => {
      let text = ''
      req.on('data', (c: Buffer) => {
        text += c
        if (text.length > 2000) req.destroy()
      })
      req.on('end', () => {
        let j: unknown
        try {
          j = JSON.parse(text)
        } catch {
          return end(400, '{"error":"Bad request"}', 'application/json')
        }
        if (!j || typeof j !== 'object') return end(400, '{"error":"Bad request"}', 'application/json')
        then(j as Record<string, unknown>)
      })
    }
    if (url.pathname === '/api/pair' && req.method === 'POST') {
      return body((j) => {
        if (j.ticket !== undefined)
          return void this.claimTicket(j.ticket, j.name, tailnetPeer(req.headers['x-forwarded-for'])).then(
            (got) => (got ? end(200, JSON.stringify(got), 'application/json', keep(got.token)) : end(403, '{"error":"Code not valid or expired"}', 'application/json')),
            () => end(503, '{"error":"Try again in a moment"}', 'application/json')
          )
        let out: ReturnType<Remote['claim']>
        try {
          out = this.claim(j.code, j.name)
        } catch {
          return end(503, '{"error":"Try again in a moment"}', 'application/json')
        }
        // the right code is refused too while it is locked: the phone says to wait instead of "wrong code"
        if (out === 'locked') return end(403, '{"error":"Too many tries. Wait a minute"}', 'application/json')
        if (!out) return end(403, '{"error":"Code not valid or expired"}', 'application/json')
        end(200, JSON.stringify(out), 'application/json', keep(out.token))
      })
    }
    // is this phone still paired? GET asks by the cookie alone; POST brings the key the phone keeps and renews the cookie with it, so the
    // cookie and the phone's own copies keep each other alive. "revoked" is the only answer after which the phone forgets its key.
    if (url.pathname === '/api/session' && (req.method === 'GET' || req.method === 'POST')) {
      const answer = (who: Who, token?: string): void => {
        if (typeof who === 'object') return end(200, '{"ok":true}', 'application/json', token ? keep(token) : {})
        if (who === 'unavailable') return end(503, '{"ok":false,"retry":true}', 'application/json')
        end(401, JSON.stringify({ ok: false, revoked: who === 'revoked' }), 'application/json', who === 'revoked' ? { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure}` } : {})
      }
      if (req.method === 'GET') return answer(this.devices.whoOf([cookieToken(req)]))
      return body((j) => {
        const token = typeof j.token === 'string' ? j.token : ''
        const who = this.devices.whoOf([token])
        answer(typeof who === 'object' || !cookieToken(req) ? who : this.devices.whoOf([token, cookieToken(req)]), typeof who === 'object' ? token : undefined)
      })
    }
    // the version tells the page it is an old copy kept on the phone (after an update of Jolty): it then loads the new one
    // a picture of a conversation, made smaller for the phone (remote-media.ts): the link itself is the permission
    if (url.pathname.startsWith('/api/img/') && req.method === 'GET') {
      const send = (img: { data: Buffer; mime: string } | undefined): void => (img ? end(200, img.data, img.mime, { 'Cache-Control': 'private, max-age=31536000, immutable' }) : end(404, 'Not found'))
      const full = url.searchParams.has('full')
      const file = this.media.serveFile(url.pathname, full ? 'full' : url.searchParams.has('thumb') ? 'thumb' : 'screen')
      return file ? void file.then(send) : send(this.media.serve(url.pathname, full))
    }
    if (url.pathname === '/lang.js') return end(200, `window.joltyLang=${JSON.stringify(getLang())};window.joltyVersion=${JSON.stringify(typeof __JOLTY_VERSION__ === 'string' ? __JOLTY_VERSION__ : 'dev')};`, 'text/javascript; charset=utf-8')
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405)
    // the page of a phone that got a ticket names this one: the app added to the home screen opens with the ticket (any other text is ignored)
    const app = url.pathname === '/manifest.webmanifest' ? url.searchParams.get('app') : null
    if (app && TICKET.test(app)) return this.files.manifest(app, end)
    this.files.serve(url.pathname, req.headers.host || '', req, end)
  }

  /** The wake agent's address, allowed in the page's security policy so the phone can ask it while the PC is off. */
  private agentOrigin(): string {
    try {
      const u = this.load().wake?.url
      return u ? ` ${new URL(u).origin}` : ''
    } catch {
      return ''
    }
  }
}
