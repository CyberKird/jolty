// Sends the anonymous daily count (shared/usage-ping.ts) when the user turned it on. A failure is silent and
// tried again at the next check; the day is only marked done when the server answered 2xx.
import { randomUUID } from 'crypto'
import { app } from 'electron'
import { buildPing, pingDue, PING_URL } from '@shared/usage-ping'
import type { AppSettings } from '@shared/types'
import { loadSettings, saveSettings } from './store'

const EVERY = 6 * 3600e3
let busy = false

export async function send(now = Date.now()): Promise<void> {
  // development and automated runs never count themselves
  if (busy || !app.isPackaged || process.env.JOLTY_TEST) return
  const s = loadSettings()
  if (!pingDue(s, now)) return
  const ping = buildPing(s.pingId || randomUUID(), app.getVersion(), process.platform, s.language || app.getLocale(), now)
  if (!ping) return
  busy = true
  try {
    if (!s.pingId) saveSettings({ pingId: ping.id })
    const res = await fetch(PING_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ping), signal: AbortSignal.timeout(8000) })
    if (res.ok) saveSettings({ lastPing: ping.day })
  } catch {
    // offline or the server is down: the next check tries again
  } finally {
    busy = false
  }
}

export function start(): void {
  setTimeout(() => void send(), 20_000)
  setInterval(() => void send(), EVERY)
}

/** The count was just turned on: the id is made at once, so Settings can show it before the first send. */
export function turnedOn(): AppSettings {
  const s = loadSettings()
  const saved = s.pingId ? s : saveSettings({ pingId: randomUUID() })
  void send()
  return saved
}

/** The count was turned off: the id on this PC is deleted, so turning it on later starts a new one. */
export function forget(): AppSettings {
  return saveSettings({ pingId: undefined, lastPing: undefined })
}
