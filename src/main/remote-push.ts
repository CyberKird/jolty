import fs from 'fs'
import { tr } from '@shared/i18n'
import type { PushState } from '@shared/remote'
import type { ChatEvent } from '@shared/types'
import type { DeviceStore } from './remote-devices'
import { makeVapid, parseSub, sendPush, type Post, type PushSub, type VapidKeys } from './remote-webpush'

// Tells a phone, also with Jolty closed on it, that a chat finished or waits for an answer.
// - Only phones whose owner turned it on there; each phone on its own.
// - The message says what kind of thing happened and which chat to open (its id), never a title or a word of the conversation.
// - One per chat until the person comes back to Jolty (looks at the chat, opens Jolty on the phone, returns to it on the PC);
//   the one exception is a chat that finished and then needs an answer.
// - Nothing while they are at the PC with Jolty in front, or while Jolty is open on that phone. When that was only just so, it
//   is looked at once more a little later: a question nobody saw is still told.

type Kind = 'done' | 'error' | 'plan' | 'question' | 'approval'
const asks = (k?: Kind): boolean => k === 'plan' || k === 'question' || k === 'approval'

export interface PushHost {
  enabled(): boolean
  /** is Jolty open and in view on this phone now */
  visible(device: string): boolean
}

export interface PushApp {
  /** what is known of a chat: one the phone cannot open is not told, and a job of a lead ends into its lead, not into a pocket */
  chat(id: string): { hidden: boolean; child: boolean }
  /** the person is at the PC, with Jolty in front */
  watching(): boolean
}

/** a turn's end or a question that is over at once (the next message goes out by itself, a rule answers) tells nobody */
const SETTLE_MS = 3000
/** looked at again: after someone was at the PC, and after a phone that had Jolty open */
const AGAIN_PC_MS = 130_000
const AGAIN_PHONE_MS = 35_000
const RETRY_MS = [5000, 60_000]

/** JOLTY_PUSH_LOG (only with JOLTY_TEST): messages are written to this file instead of being sent. */
const testPost = (): Post | undefined => {
  const file = process.env.JOLTY_TEST ? process.env.JOLTY_PUSH_LOG : undefined
  if (!process.env.JOLTY_TEST) return undefined
  return async (r) => {
    if (file) fs.appendFileSync(file, JSON.stringify({ url: r.url, headers: r.headers, body: r.body.toString('base64url') }) + '\n')
    return { status: 201 }
  }
}

export class PhonePush {
  private app?: PushApp
  private running = new Set<string>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** `<device>|<chat>`: what that phone was told and nobody came to see yet */
  private told = new Map<string, Kind>()

  constructor(
    private devices: DeviceStore,
    private host: PushHost,
    private o: { post?: Post; settleMs?: number; againMs?: [number, number]; retryMs?: number[] } = {}
  ) {}

  bind(app: PushApp): void {
    this.app = app
  }

  /** The public key phones subscribe with, made on first use and kept with the list of phones. */
  private keys(): VapidKeys {
    const s = this.devices.load()
    if (s.vapid) return s.vapid
    const vapid = makeVapid()
    this.devices.save({ ...s, vapid })
    return vapid
  }

  /** What a phone asks when it connects: the key to subscribe with, and whether the PC would tell it. */
  state(device: string): PushState {
    const { pub } = this.keys()
    const sub = this.sub(device)
    const muted = this.devices.load().devices.find((d) => d.id === device)?.muted
    return { key: pub, on: Boolean(sub), endpoint: sub?.endpoint, ...(muted ? { muted } : {}) }
  }

  private sub(device: string): PushSub | undefined {
    const s = this.devices.load()
    const sub = s.devices.find((d) => d.id === device)?.push
    return sub && sub.key === s.vapid?.pub ? sub : undefined
  }

  set(device: string, raw: unknown): void {
    const sub = parseSub(raw, this.keys().pub)
    if (!sub) throw new Error('Bad request')
    this.devices.patch(device, { push: sub, muted: undefined })
  }

  /** `muted`: said at the PC, so the phone does not subscribe again by itself the next time it connects. */
  off(device: string, muted?: boolean): void {
    this.devices.patch(device, { push: undefined, muted: muted || undefined })
    for (const k of this.told.keys()) if (k.startsWith(`${device}|`)) this.told.delete(k)
  }

  /** The button on the phone: one message, now, so its owner sees that it works (and what it looks like). */
  async test(device: string): Promise<void> {
    const out = await this.send(device, '', tr("Jolty: notificările merg"), tr("Așa te anunță când termină sau când are nevoie de tine."))
    if (out === 'sent') return
    if (out === 'gone') throw new Error(tr("Telefonul nu mai primește notificări de la Jolty. Oprește-le și pornește-le din nou."))
    throw new Error(tr("Serviciul de notificări nu a răspuns. Verifică internetul PC-ului și încearcă din nou."))
  }

  /** Every event of the app passes here; all but a few leave at the first line. */
  event(e: ChatEvent): void {
    if (e.type === 'status') {
      if (e.status === 'running') {
        this.running.add(e.sessionId)
        this.cancel(e.sessionId)
      } else if (this.running.delete(e.sessionId)) this.later(e.sessionId, e.status === 'error' ? 'error' : 'done')
    } else if (e.type === 'permission') this.later(e.sessionId, e.request.plan ? 'plan' : e.request.questions ? 'question' : 'approval')
    // answered, or not needed any more: what comes next in this chat is news again
    else if (e.type === 'permissionResolved') this.seen(e.sessionId)
    else if (e.type === 'item' && e.item.kind === 'user' && !e.item.auto) this.seen(e.sessionId)
    // the PC's window says "seen" for the chat it shows, also with nobody in front of it
    else if (e.type === 'seen' && this.app?.watching()) this.seen(e.sessionId)
  }

  /** Someone looked at this chat, wrote in it or answered it. */
  seen(chat: string): void {
    this.cancel(chat)
    for (const k of this.told.keys()) if (k.endsWith(`|${chat}`)) this.told.delete(k)
  }

  /** The person is back in Jolty, on the PC or on a phone, where the list shows what finished and what waits. */
  cameBack(): void {
    this.told.clear()
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }

  private cancel(chat: string): void {
    clearTimeout(this.timers.get(chat))
    this.timers.delete(chat)
  }

  private later(chat: string, kind: Kind, ms = this.o.settleMs ?? SETTLE_MS, again = false): void {
    this.cancel(chat)
    const t = setTimeout(() => {
      this.timers.delete(chat)
      this.tell(chat, kind, again)
    }, ms)
    t.unref?.()
    this.timers.set(chat, t)
  }

  private tell(chat: string, kind: Kind, again: boolean): void {
    if (!this.app || !this.host.enabled()) return
    const phones = this.devices.load().devices.filter((d) => d.push)
    if (!phones.length) return
    const what = this.app.chat(chat)
    if (what.hidden || (what.child && !asks(kind))) return
    const [pc, phone] = this.o.againMs ?? [AGAIN_PC_MS, AGAIN_PHONE_MS]
    if (this.app.watching()) {
      this.cameBack()
      if (!again) this.later(chat, kind, pc, true)
      return
    }
    let open = false
    for (const d of phones) {
      if (this.host.visible(d.id)) {
        open = true
        continue
      }
      const key = `${d.id}|${chat}`
      const before = this.told.get(key)
      if (before && (asks(before) || !asks(kind))) continue
      this.told.set(key, kind)
      void this.deliver(d.id, chat, kind)
    }
    if (open && !again) this.later(chat, kind, phone, true)
  }

  private async deliver(device: string, chat: string, kind: Kind): Promise<void> {
    const title =
      kind === 'done' ? tr("Jolty: gata") : kind === 'error' ? tr("Jolty: s-a oprit cu o eroare") : kind === 'plan' ? tr("Jolty: planul așteaptă aprobarea ta") : kind === 'question' ? tr("Jolty: are o întrebare pentru tine") : tr("Jolty: are nevoie de acordul tău")
    for (const wait of [0, ...(this.o.retryMs ?? RETRY_MS)]) {
      if (wait) await new Promise((r) => setTimeout(r, wait).unref?.())
      // seen, answered or switched off while this waited
      if (this.told.get(`${device}|${chat}`) !== kind) return
      if ((await this.send(device, chat, title, tr("Atinge ca să deschizi conversația."))) !== 'later') return
    }
  }

  private async send(device: string, chat: string, title: string, body: string): Promise<'sent' | 'gone' | 'later' | 'refused'> {
    const sub = this.sub(device)
    if (!sub) return 'gone'
    // written so a browser that knows declarative push (Safari 18.4 and newer) shows and opens it by itself, and the others through sw.js
    const payload = { web_push: 8030, notification: { title, body, tag: chat || 'jolty-test', navigate: `${sub.origin}/${chat ? `#chat=${encodeURIComponent(chat)}` : ''}` } }
    const out = await sendPush(sub, this.keys(), payload, chat || 'test', this.o.post ?? testPost())
    if (out === 'gone' && this.sub(device)?.endpoint === sub.endpoint) this.off(device)
    if (typeof out === 'object') {
      console.error(`[jolty] push refused: ${out.refused}`)
      return 'refused'
    }
    return out
  }
}
