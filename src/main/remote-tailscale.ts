import { execFile } from 'child_process'
import fs from 'fs'

// Tailscale Serve, through its command line: is Jolty's page shared inside the user's own network, and at what address.
// Two rules hold for every command that changes something: what the user shares with Serve is never replaced, and nothing
// is ever opened to the internet (no Funnel).

const WIN_PATH = 'C:\\Program Files\\Tailscale\\tailscale.exe'

function binary(): string {
  return process.platform === 'win32' && fs.existsSync(WIN_PATH) ? WIN_PATH : 'tailscale'
}

export interface Ran {
  out: string
  err?: string
}
export type Runner = (args: string[], timeout: number, refusal?: RegExp) => Promise<Ran>

let fake: Runner | undefined
/** Tests answer for the command line: the real Tailscale of the PC they run on is never touched. */
export function useRunner(r?: Runner): void {
  fake = r
}

/** JOLTY_TAILSCALE (only with JOLTY_TEST): a script that plays the command line in tests of the whole app. */
const script = (): string | undefined => (process.env.JOLTY_TEST && process.env.JOLTY_TAILSCALE) || undefined

/**
 * May this Jolty change what Tailscale shares? Never in a test run: on 2026-12-22 a test copy of Jolty with its own data folder
 * removed the address the user's phone was using. `auto` (nobody clicked): also not a copy started on another data folder.
 */
export function mayChange(auto: boolean): boolean {
  if (fake || script()) return true
  if (process.env.JOLTY_TEST) return false
  return !(auto && (process.env.JOLTY_DATA_DIR || process.env.JOLTY_REMOTE_URL))
}

/** Runs the CLI. `refusal`: output that means it will wait for the user (Serve switched on in the account): stop at once and report it. */
function run(args: string[], timeout = 15000, refusal?: RegExp): Promise<Ran> {
  if (fake) return fake(args, timeout, refusal)
  const js = script()
  const [file, argv, env] = js ? [process.execPath, [js, ...args], { ...process.env, ELECTRON_RUN_AS_NODE: '1' }] : [binary(), args, process.env]
  return new Promise((resolve) => {
    let done = false
    const finish = (r: Ran): void => {
      if (!done) resolve(r)
      done = true
    }
    const child = execFile(file, argv, { windowsHide: true, timeout, maxBuffer: 1 << 20, env }, (error, stdout, stderr) =>
      // the CLI explains a refusal on stdout ("Serve is not enabled on your tailnet. To enable, visit: ...")
      finish({ out: String(stdout), err: error ? (String(stderr).trim() || String(stdout).trim() || error.message).slice(0, 500) : undefined })
    )
    if (refusal) {
      let seen = ''
      child.stdout?.on('data', (c: Buffer) => {
        seen += c
        if (refusal.test(seen)) {
          finish({ out: seen, err: seen.trim().slice(0, 500) })
          child.kill()
        }
      })
    }
  })
}

export interface TailscaleInfo {
  state: 'missing' | 'off' | 'ready'
  /** this PC's name on the tailnet, e.g. aron.tail1234.ts.net */
  dns?: string
}

export async function info(): Promise<TailscaleInfo> {
  const r = await run(['status', '--json'], 8000)
  if (!r.out.trim()) return { state: r.err && /ENOENT|not recognized|not found/i.test(r.err) ? 'missing' : 'off' }
  try {
    const j = JSON.parse(r.out) as { BackendState?: string; Self?: { DNSName?: string } }
    const dns = j.Self?.DNSName?.replace(/\.$/, '')
    return j.BackendState === 'Running' && dns ? { state: 'ready', dns } : { state: 'off' }
  } catch {
    return { state: 'off' }
  }
}

interface ServeConfig {
  TCP?: Record<string, { HTTPS?: boolean; HTTP?: boolean; TCPForward?: string }>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  AllowFunnel?: Record<string, boolean>
  /** shares that live as long as a `tailscale serve` left open in a terminal */
  Foreground?: Record<string, ServeConfig>
}

export type ServeProblem = 'taken' | 'public' | 'unreadable'

export interface ServeState extends TailscaleInfo {
  /** where Jolty is shared now */
  url?: string
  /** something else is shared on 443, Jolty is (or would be) open to the internet, or the settings cannot be read */
  problem?: ServeProblem
  /** port 443 of this PC's name holds Jolty's page, and nothing but it */
  own?: { root: boolean; only: boolean }
}

/** Reads Serve's settings for this PC's name: is `port` shared, and is it safe to add it. */
export function analyse(cfg: ServeConfig, dns: string, port: number): Pick<ServeState, 'url' | 'problem' | 'own'> {
  const ours = (h?: { Proxy?: string }): boolean => new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${port}/?$`).test(h?.Proxy || '')
  const all = [cfg, ...Object.values(cfg.Foreground || {})]
  const web = all.flatMap((c) => Object.entries(c.Web || {}))
  const funnel = new Set(all.flatMap((c) => Object.entries(c.AllowFunnel || {})).filter(([, on]) => on).map(([host]) => host.toLowerCase()))
  const name = `${dns.toLowerCase()}:`
  // a PC renamed in Tailscale keeps the old name in these settings: that address no longer opens, so it does not count
  const mine = web.filter(([host, c]) => host.toLowerCase().startsWith(name) && ours(c.Handlers?.['/'])).map(([host]) => host)
  const best = mine.find((host) => host.endsWith(':443')) ?? mine[0]
  const on443 = web.filter(([host]) => host.endsWith(':443')).flatMap(([, c]) => Object.values(c.Handlers || {}))
  const root = mine.some((host) => host.endsWith(':443'))
  const only = on443.every(ours)
  const raw = all.some((c) => c.TCP?.['443'] && !c.TCP['443'].HTTPS)
  const url = best ? `https://${best.replace(/:443$/, '')}` : undefined
  const open = best ? mine.some((host) => funnel.has(host.toLowerCase())) : funnel.has(`${name}443`)
  return { url, own: { root, only }, problem: !url && (!only || raw) ? 'taken' : open ? 'public' : undefined }
}

/** Is Tailscale connected, and does it share `port`. */
export async function look(port: number): Promise<ServeState> {
  const [i, s] = await Promise.all([info(), run(['serve', 'status', '--json'], 8000)])
  if (i.state !== 'ready' || !i.dns) return i
  try {
    if (s.err && !s.out.trim()) throw new Error(s.err)
    return { ...i, ...analyse((JSON.parse(s.out || '{}') as ServeConfig | null) || {}, i.dns, port) }
  } catch {
    // not "nothing is shared": adding to settings that cannot be read could replace something of the user's
    return { ...i, problem: 'unreadable' }
  }
}

export type RefusalKind = 'missing' | 'off' | ServeProblem | 'gone' | 'consent' | 'failed'

export class ServeRefused extends Error {
  constructor(
    readonly kind: RefusalKind,
    message: string
  ) {
    super(message)
  }
}

const CONSENT = /https:\/\/login\.tailscale\.com\/\S+/

/**
 * Makes `port` reachable at https://<this PC>.ts.net, only inside the tailnet. Already shared: nothing is changed. Throws the CLI's
 * own message when Tailscale refuses. `auto`: nobody clicked, so anything out of the ordinary is left alone and reported.
 */
export async function serve(port: number, auto = false): Promise<string> {
  const s = await look(port)
  if (s.state !== 'ready' || !s.dns) throw new ServeRefused(s.state === 'missing' ? 'missing' : 'off', s.state === 'missing' ? 'Tailscale is not installed' : 'Tailscale is signed out')
  if (s.url && !s.problem) return s.url
  if (s.problem === 'taken') throw new ServeRefused('taken', 'Tailscale Serve already shares something else on port 443. Turn that off first (tailscale serve reset), or choose another way.')
  if (s.problem === 'unreadable') throw new ServeRefused('unreadable', 'Tailscale did not say what it shares now, so nothing was changed. Try again in a moment.')
  if (s.problem === 'public' && auto) throw new ServeRefused('public', 'Tailscale Funnel is on for port 443')
  if (!mayChange(auto)) throw new ServeRefused('gone', 'This copy of Jolty does not change Tailscale')
  // `serve` (not `funnel`) on a port also closes it to the internet
  const r = await run(['serve', '--bg', '--yes', '--https=443', `http://127.0.0.1:${port}`], 20000, CONSENT)
  if (r.err) throw new ServeRefused(CONSENT.test(r.err) ? 'consent' : 'failed', r.err)
  const after = await look(port)
  if (after.problem === 'public') throw new ServeRefused('public', 'Tailscale Funnel is still on for this address: turn it off in Tailscale')
  if (after.state === 'ready' && !after.url && !after.problem) throw new ServeRefused('failed', 'Tailscale did not keep the address')
  return after.url ?? `https://${s.dns}`
}

/** Stops sharing, but only what this app shared: the user's own Serve settings stay. */
export async function unserve(port: number): Promise<void> {
  const s = await look(port)
  if (!s.own?.root || !mayChange(false)) return
  // the user added paths of their own beside Jolty's: only Jolty's goes
  await run(['serve', '--https=443', ...(s.own.only ? [] : ['--set-path=/']), 'off'], 10000)
}

/** The addresses of each device in the user's network, this PC's own included: one device has an IPv4 and an IPv6 one. */
export async function nodes(): Promise<string[][]> {
  try {
    const j = JSON.parse((await run(['status', '--json'], 8000)).out) as { Peer?: Record<string, { TailscaleIPs?: string[] }>; Self?: { TailscaleIPs?: string[] } }
    return [j.Self, ...Object.values(j.Peer ?? {})].map((p) => (p?.TailscaleIPs ?? []).map((x) => x.toLowerCase()))
  } catch {
    return []
  }
}

/** What `tailscale ping` said, by its last answer: straight, or through a relay (Tailscale's own, or a device of the user's). */
export function readPing(out: string): { path: 'direct' | 'relay' | 'unknown'; relay?: string } {
  const via = [...out.matchAll(/^pong from .* via (\S+) in /gm)].at(-1)?.[1]
  if (!via) return { path: 'unknown' }
  const derp = /^DERP\(([\w-]+)\)$/.exec(via)
  if (derp) return { path: 'relay', relay: derp[1] }
  return { path: via.startsWith('peer-relay') ? 'relay' : 'direct' }
}

/** How a device is reached now. It only asks (nothing is changed), and stops at the first straight answer. `ip` was checked by tailnetPeer. */
export async function route(ip: string): Promise<ReturnType<typeof readPing>> {
  return readPing((await run(['ping', '--c=4', '--timeout=2s', ip], 12_000)).out)
}
