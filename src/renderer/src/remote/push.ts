// Notifications on this phone, also with Jolty closed (Web Push). Off until its owner turns them on here, in Settings, with a tap:
// browsers ask for that tap, and on an iPhone only the home screen app may ask at all (iOS 16.4 and newer).
import { api } from '../store'
import { isIos, PUSH_ON, standalone } from './device'

/** 'install': only as a home screen app; 'none': this browser cannot; 'blocked': refused in the phone's settings */
export type PushView = 'on' | 'off' | 'install' | 'none' | 'blocked'

const able = (): boolean => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export function pushView(): PushView {
  if (isIos() && !standalone()) return 'install'
  if (!able()) return 'none'
  if (Notification.permission === 'denied') return 'blocked'
  return localStorage.getItem(PUSH_ON) === 'on' && Notification.permission === 'granted' ? 'on' : 'off'
}

const bytes = (key: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const text = (b: ArrayBuffer | null): string => btoa(String.fromCharCode(...new Uint8Array(b ?? new ArrayBuffer(0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const same = (sub: PushSubscription, key: string): boolean => text(sub.options.applicationServerKey) === key

/** Makes sure the browser has a subscription for the PC's key and the PC has that subscription. */
async function subscribe(key: string, known?: string): Promise<void> {
  // a worker that could not start never becomes ready: said after a while instead of waiting for good
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_r, no) => setTimeout(() => no(new Error('service worker not ready')), 15_000))])
  let sub = await reg.pushManager.getSubscription()
  // made for another Jolty, or for one whose data was deleted: it cannot be used any more
  if (sub && !same(sub, key)) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
  if (sub.endpoint === known) return
  await api.remote.pushSet({ endpoint: sub.endpoint, p256dh: text(sub.getKey('p256dh')), auth: text(sub.getKey('auth')), origin: location.origin })
}

/** The tap on "on". The permission is asked for first, before anything is waited for: only then does it count as this tap's. */
export async function pushOn(): Promise<PushView> {
  const answer = await Notification.requestPermission()
  if (answer !== 'granted') return pushView()
  const { key } = await api.remote.pushState()
  await subscribe(key)
  localStorage.setItem(PUSH_ON, 'on')
  return pushView()
}

export async function pushOff(): Promise<PushView> {
  localStorage.removeItem(PUSH_ON)
  // the PC first: with it told, nothing is sent even if the browser keeps its side
  await api.remote.pushOff()
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  await sub?.unsubscribe().catch(() => false)
  return pushView()
}

/** On every new line to the PC: what one side lost is made again, and a switch-off made at the PC is followed here. */
export async function syncPush(): Promise<void> {
  if (pushView() !== 'on') return
  try {
    const s = await api.remote.pushState()
    if (s.muted) localStorage.removeItem(PUSH_ON)
    else await subscribe(s.key, s.on ? s.endpoint : undefined)
  } catch {
    // tried again the next time the phone connects
  }
  window.dispatchEvent(new Event('jolty:push'))
}
