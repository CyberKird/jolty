// What a paired phone may ask of this PC. A phone is the owner's own: the whole app works from it. What is refused is what
// only makes sense at the PC (folder dialogs, opening local paths, the phone link itself) and what could cut the phone off
// (installing an update restarts Jolty). A new channel needs a decision before it is reachable from outside.

import { BYTES } from '@shared/wire'

/** Whole groups of channels: each page of the app lives in one. */
const GROUPS = ['profiles:', 'sessions:', 'schedules:', 'skills:', 'system:', 'local:', 'setup:', 'usage:', 'backup:', 'merge:', 'codexImport:', 'browser:', 'composer:', 'power:', 'voice:', 'library:']

/**
 * A phone about itself: its name, its notifications, its line, the pairing of its own home screen app. Answered by remote.ts for the
 * phone that asks, never for another one named in the call.
 */
export const OWN = new Set(['remote:me', 'remote:setMyName', 'remote:pushState', 'remote:pushSet', 'remote:pushOff', 'remote:pushTest', 'remote:testMine', 'remote:handover'])

const ALLOWED = new Set([
  ...OWN,
  'background:state',
  // the phone keeps the way to wake the PC, for when the PC is off and cannot be asked
  'remote:wakeConfig',
  'app:settings',
  'app:saveSettings',
  'app:version',
  'app:projectsFolder',
  'app:sendBugReport',
  'app:notificationsBlocked',
  // what models changed, and its undo: a phone never undoes what is only set at the PC (model-changes.ts)
  'access:changes',
  'access:undo',
  // images inside answers: the phone shows the same chat
  'app:chatImage',
  'app:pathImages',
  'app:pathImage',
  'updates:status',
  'updates:check',
  // "when it is done", and what it waits for; closing Jolty (updates:quit) stays at the PC
  'updates:holds',
  'updates:wait',
  'updates:cancelWait',
  // the phone's own tap is the yes (the PC's dialog is for someone sitting at the PC): Jolty restarts and the phone reconnects by itself
  'updates:installFromPhone'
])

/** Inside the groups: what stays at the PC. */
const REFUSED = new Set([
  'skills:reveal',
  'browser:openExtensionPage',
  'browser:installNative',
  'local:installOllama',
  // the phone's own browser and clipboard are used there (remote/boot.ts)
  'voice:download',
  // sound goes to the phone link as JSON: the live passes of a dictation would not keep up
  'voice:warm',
  'voice:live'
])

/** Preferences a phone may not change: where the PC's own doors are. */
const SETTINGS_REFUSED = new Set(['remoteScreen', 'dataDir', 'uiScale', 'imageFolders', 'projectsDir', 'saveFolders', 'saveExecutables'])

function plain(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Returns the arguments to run the call with, or throws the reason the phone's call is refused. */
export function remoteArgs(channel: string, args: unknown): unknown[] {
  if (REFUSED.has(channel) || !(ALLOWED.has(channel) || GROUPS.some((g) => channel.startsWith(g)))) throw new Error(`Not available from the phone: ${channel}`)
  if (!Array.isArray(args)) throw new Error('Bad request')
  if (channel === 'app:saveSettings') {
    const patch = args[0]
    if (!plain(patch)) throw new Error('Bad request')
    return [Object.fromEntries(Object.entries(patch).filter(([k]) => !SETTINGS_REFUSED.has(k)))]
  }
  // told apart from the PC: some questions are only answered there
  if (channel === 'sessions:respond') return [args[0], args[1], args[2], args[3], true]
  if (channel === 'access:undo') return [args[0], true]
  return args
}

/** What the phone sent, with its bytes as bytes. Anything else is left as it came. */
export function unpack(args: unknown[]): unknown[] {
  return args.map((a) => {
    const text = a && typeof a === 'object' && Object.keys(a).length === 1 ? (a as Record<string, unknown>)[BYTES] : undefined
    return typeof text === 'string' ? new Uint8Array(Buffer.from(text, 'base64')) : a
  })
}
