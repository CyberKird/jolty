/** A phone (or other browser) that was paired with this PC. The token itself is only kept by the device. */
export interface RemoteDevice {
  id: string
  name: string
  created: number
  lastSeen?: number
  /** connected to this PC at this moment */
  online?: boolean
  /** the phone this home screen app got its pairing from: removed together with it */
  from?: string
  /** its owner turned notifications on there */
  notify?: boolean
}

/** How a phone reaches this PC: straight, or through a relay (slower, and it works everywhere), and how long a question and its answer take. */
export interface LineTest {
  path: 'direct' | 'relay' | 'unknown'
  /** the relay's short name ("fra") when Tailscale says it */
  relay?: string
  /** round trip through Jolty itself, in ms (the middle one of several) */
  ms: number
}

/** What a phone asks about its own notifications: the key to subscribe with, and the subscription the PC has. */
export interface PushState {
  key: string
  on: boolean
  endpoint?: string
  /** switched off at the PC */
  muted?: boolean
}

/**
 * Why the phone has no address to open: Tailscale is not installed or not connected, its share of this page is missing
 * ("gone": Jolty puts it back), port 443 is used by something else of the user's ("taken"), the address is open to the
 * internet ("public"), Serve waits for a yes in the user's account ("consent", with the page to open), its settings cannot be
 * read, the local port is taken by another program ("port"), or it refused for another reason.
 */
export interface RemoteProblem {
  kind: 'missing' | 'off' | 'gone' | 'taken' | 'public' | 'consent' | 'unreadable' | 'port' | 'failed'
  /** what Tailscale or Windows said */
  detail?: string
  /** the page of the user's own Tailscale account that has to be opened once */
  link?: string
}

export interface RemoteStatus {
  enabled: boolean
  /** the local server is listening */
  running: boolean
  port: number
  /** Tailscale: not installed, installed but signed out, or ready */
  tailscale: 'missing' | 'off' | 'ready'
  /** https address the phone opens (set once Tailscale serves the port) */
  url?: string
  devices: RemoteDevice[]
  /** the PC's screen on the phone: switched on at the PC only, and how many phones look at it now */
  screen: { allowed: boolean; viewers: number }
  /** Remote is on, but the phone cannot reach this PC, or the address is not private */
  problem?: RemoteProblem
  /** the address is being put back right now (`remote:changed` tells when it is done) */
  repairing?: boolean
  /** what went wrong last, in words the user can act on */
  error?: string
}

/** Where a phone asks for this PC to be woken while it is off: a small agent on a device that stays on in the same network. */
export interface WakeConfig {
  url: string
  token: string
}

export interface WakeStatus {
  /** where the agent can be reached (empty until the user sets it) */
  url: string
  /** the secret the agent and the phones share */
  token: string
  /** the address the agent lets in (this PC's page) */
  origin: string
  /** the network cards of this PC, the likely one first */
  macs: Array<{ name: string; mac: string; ip: string }>
}

export interface WakeTest {
  ok: boolean
  /** the MAC the agent was started with */
  mac?: string
  error?: string
}
