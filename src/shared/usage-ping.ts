// Anonymous daily user count. Off until the user says yes. What leaves the PC is exactly a Ping, nothing else:
// a random id, the version, the operating system, the language and the day. The server side is
// joltarise-v2 src/app/api/jolty/ping; its validation matches these shapes.
export const PING_URL = 'https://www.joltarise.com/api/jolty/ping'

export interface Ping {
  id: string
  v: string
  os: string
  lang: string
  day: string
}

const OS = ['win32', 'darwin', 'linux']
const LANG = /^[a-z]{2,3}(-[a-z]{2,4})?$/

export const utcDay = (t: number): string => new Date(t).toISOString().slice(0, 10)

/** The count to send, or null when this build has no plain x.y.z version or runs on an unlisted system. */
export function buildPing(id: string, version: string, os: string, language: string | undefined, now: number): Ping | null {
  const v = version.match(/^\d{1,3}\.\d{1,3}\.\d{1,3}/)?.[0]
  if (!v || !OS.includes(os)) return null
  const lang = (language || '').toLowerCase().replace('_', '-')
  return { id, v, os, lang: LANG.test(lang) ? lang : 'en', day: utcDay(now) }
}

/** Sent once per UTC day, and only after a yes. */
export function pingDue(s: { usagePing?: boolean | null; lastPing?: string }, now: number): boolean {
  return s.usagePing === true && s.lastPing !== utcDay(now)
}
