// What Jolty has only in memory and must find again after it was closed or restarted for an update (<data>/resume.json):
// which leads still have to hear of their sessions, and which chats were cut in the middle. Written once as Jolty closes,
// read once at the next start and removed.
import type { LeadWakeState, TurnEnd } from '@shared/lead-wake'

export interface Resume {
  v: 1
  at: number
  /** Jolty restarted by itself (an update), so it goes on by itself; closed by the user, it only remembers */
  restart: boolean
  leads: LeadWakeState
  /** chats whose turn was under way */
  cut: string[]
  /** messages of the user (item ids) their engine had not read yet */
  unread: Record<string, string[]>
  /** of the cut ones, those whose engine had not read anything yet: the note about the message says it all */
  untouched: string[]
  /** chats whose model had set itself a timer: it lived in the engine's process */
  timers: string[]
  /** chats that stood in line for something only one session can use (locks.ts): nobody holds anything after a restart */
  lines: string[]
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const pairs = (v: unknown): [string, unknown][] => (Array.isArray(v) ? v.filter((x): x is [string, unknown] => Array.isArray(x) && typeof x[0] === 'string') : [])

/** The file as it was left, or nothing when it is not one of ours. */
export function readResume(raw: unknown): Resume | undefined {
  const r = raw as Partial<Resume> | undefined
  if (!r || typeof r !== 'object' || r.v !== 1 || typeof r.at !== 'number') return undefined
  const end = (v: unknown): v is TurnEnd => Boolean(v) && typeof (v as TurnEnd).job === 'string' && typeof (v as TurnEnd).said === 'string'
  return {
    v: 1,
    at: r.at,
    restart: r.restart === true,
    leads: {
      unseen: pairs(r.leads?.unseen).map(([k, v]) => [k, ids(v)]),
      paused: ids(r.leads?.paused),
      told: pairs(r.leads?.told).filter((x): x is [string, TurnEnd] => end(x[1]))
    },
    cut: ids(r.cut),
    unread: Object.fromEntries(Object.entries(r.unread && typeof r.unread === 'object' ? r.unread : {}).map(([k, v]) => [k, ids(v)])),
    untouched: ids(r.untouched),
    timers: ids(r.timers),
    lines: ids(r.lines)
  }
}

/** The messages each chat has sent that its engine has not said it read. Engines that never say so have read everything once their turn is over. */
export class Unread {
  private all = new Map<string, Set<string>>()
  /** chats whose engine has read something since they went to work */
  private begun = new Set<string>()

  sent(chat: string, item: string): void {
    this.all.set(chat, (this.all.get(chat) ?? new Set()).add(item))
  }

  read(chat: string, item: string): void {
    this.begun.add(chat)
    const s = this.all.get(chat)
    s?.delete(item)
    if (!s?.size) this.all.delete(chat)
  }

  ended(chat: string): void {
    this.all.delete(chat)
    this.begun.delete(chat)
  }

  /** all this chat was given is still unread: there was no answer to cut */
  untouched(chat: string): boolean {
    return this.all.has(chat) && !this.begun.has(chat)
  }

  dump(keep: (chat: string) => boolean): Record<string, string[]> {
    return Object.fromEntries([...this.all].filter(([k]) => keep(k)).map(([k, v]) => [k, [...v]]))
  }
}
