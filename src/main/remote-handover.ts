import crypto from 'crypto'
import { same } from './remote-devices'

// On an iPhone the home screen app keeps its storage apart from Safari's, so it starts without the key Safari was given and had
// to be paired with a second code. Here the paired page gets a ticket instead, which the app opens with. A ticket:
// - is asked for by a phone that is already paired, over its own line, and is 256 random bits;
// - works once, for ten minutes, and only the newest one of a phone works;
// - works only from the same device of the user's Tailscale network it was given to: Tailscale Serve writes that address on the
//   request, a page or another device cannot. With no such address (not opened through Tailscale) there are no tickets;
// - gives a key of its own to one app per phone, listed on the PC, which goes when the phone it came from is removed.
// A phone that got its key this way cannot hand over another one. Anything else falls back to the code from the PC.

export const TICKET_MS = 10 * 60_000

interface Ticket {
  hash: Buffer
  device: string
  peer: string
  until: number
}

const hash = (s: string): Buffer => crypto.createHash('sha256').update(s).digest()

export class Handover {
  private tickets = new Map<string, Ticket>()

  give(device: string, peer: string, now = Date.now()): string {
    if (!peer) throw new Error('Not available')
    const ticket = crypto.randomBytes(32).toString('base64url')
    this.tickets.set(device, { hash: hash(ticket), device, peer, until: now + TICKET_MS })
    return ticket
  }

  /** Uses a ticket up. The device and address it was given to, or undefined: unknown, used, or too old. */
  take(ticket: unknown, now = Date.now()): { device: string; peer: string } | undefined {
    if (typeof ticket !== 'string' || !TICKET.test(ticket)) return undefined
    const h = hash(ticket)
    for (const [id, t] of this.tickets) {
      if (!crypto.timingSafeEqual(t.hash, h)) continue
      this.tickets.delete(id)
      return now < t.until ? { device: t.device, peer: t.peer } : undefined
    }
    return undefined
  }

  drop(device: string): void {
    this.tickets.delete(device)
  }
}

export const TICKET = /^[\w-]{43}$/

/** The address of the device in the user's Tailscale network a request comes from, as Tailscale Serve wrote it; empty when there is none. */
export function tailnetPeer(forwarded: string | string[] | undefined): string {
  const ip = String(Array.isArray(forwarded) ? forwarded.at(-1) : (forwarded ?? '')).split(',').at(-1)!.trim().toLowerCase()
  const four = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip)
  if (four) return Number(four[1]) >= 64 && Number(four[1]) <= 127 ? ip : ''
  return /^fd7a:115c:a1e0:[0-9a-f:]+$/.test(ip) ? ip : ''
}

/** One device has two addresses (IPv4 and IPv6) and may come with either: `nodes` lists the addresses of each device. */
export function samePeer(a: string, b: string, nodes: string[][]): boolean {
  if (!a || !b) return false
  return same(a, b) || nodes.some((n) => n.includes(a) && n.includes(b))
}
