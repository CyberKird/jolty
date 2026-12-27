import { tr } from './i18n'

/** One session a lead started, as the wake-up message describes it. */
export interface KidReport {
  id: string
  title: string
  branch?: string
  folder?: string
  answer: string
  problem?: string
  /** the lead heard from this session about this job before: it has only added to its report */
  again?: boolean
}

/** What an ended turn of a session has to say: the job it answers (the last message to it) and the words. */
export interface TurnEnd {
  job: string
  said: string
}

/** LeadWake as plain data (resume.json). */
export interface LeadWakeState {
  unseen: [string, string[]][]
  paused: string[]
  told: [string, TurnEnd][]
}

/**
 * Which leads to wake when a turn ends. A started session that stops is remembered for its lead; the lead is
 * woken only once its own turn is over, so a lead that waits with wait_for_sessions (and reads the result
 * there) is never woken twice for the same session. Waiting costs nothing: the next model turn starts only on an event.
 */
export class LeadWake {
  /** lead id -> started sessions that ended a turn the lead has not seen yet */
  private unseen = new Map<string, Set<string>>()
  /** leads the user stopped: no wake-up until the user writes to them again */
  private paused = new Set<string>()
  /** started session id -> what its lead already knows of it */
  private told = new Map<string, TurnEnd>()

  /** the lead now knows this (a wake-up, list_sessions, wait_for_sessions) */
  heard(id: string, end: TurnEnd): void {
    this.told.set(id, end)
  }

  /** 'new': the first word about this job; 'more': the same job has said something else since; undefined: nothing the lead does not know */
  news(id: string, end: TurnEnd): 'new' | 'more' | undefined {
    const was = this.told.get(id)
    if (!was || was.job !== end.job) return 'new'
    return was.said === end.said ? undefined : 'more'
  }

  /** a session ended its turn; returns the lead to wake now, if any */
  turnEnded(id: string, parentId: string | undefined, busy: (id: string) => boolean): string | undefined {
    if (parentId) {
      this.unseen.set(parentId, (this.unseen.get(parentId) ?? new Set()).add(id))
      return this.ready(parentId, busy) ? parentId : undefined
    }
    return this.ready(id, busy) ? id : undefined
  }

  /** the lead read these sessions (list_sessions, wait_for_sessions): what it saw idle needs no wake-up */
  seen(lead: string, ids: string[], busy: (id: string) => boolean): void {
    const set = this.unseen.get(lead)
    if (!set) return
    for (const id of ids) if (!busy(id)) set.delete(id)
    if (!set.size) this.unseen.delete(lead)
  }

  /** the ones among `ids` that ended a turn the lead has not read yet */
  unread(lead: string, ids: string[], busy: (id: string) => boolean): string[] {
    const set = this.unseen.get(lead)
    return set ? ids.filter((id) => set.has(id) && !busy(id)) : []
  }

  ready(lead: string, busy: (id: string) => boolean): boolean {
    return !busy(lead) && !this.paused.has(lead) && Boolean(this.unseen.get(lead)?.size)
  }

  /** takes the finished sessions to report (those still idle), forgetting them */
  take(lead: string, busy: (id: string) => boolean): string[] {
    const ids = [...(this.unseen.get(lead) ?? [])].filter((id) => !busy(id))
    this.unseen.delete(lead)
    return ids
  }

  pause(lead: string): void {
    this.paused.add(lead)
  }

  isPaused(lead: string): boolean {
    return this.paused.has(lead)
  }

  resume(lead: string): void {
    this.paused.delete(lead)
  }

  /** what a restart of Jolty must not forget: who still has to hear of what */
  dump(): LeadWakeState {
    return { unseen: [...this.unseen].map(([lead, ids]) => [lead, [...ids]]), paused: [...this.paused], told: [...this.told] }
  }

  load(s: LeadWakeState): void {
    for (const [lead, ids] of s.unseen) this.unseen.set(lead, new Set(ids))
    for (const id of s.paused) this.paused.add(id)
    for (const [id, end] of s.told) this.told.set(id, end)
  }

  /** the leads with something to hear */
  leads(): string[] {
    return [...this.unseen.keys()]
  }

  forget(id: string): void {
    this.unseen.delete(id)
    this.paused.delete(id)
    this.told.delete(id)
    for (const set of this.unseen.values()) set.delete(id)
  }
}

/** For the model, not the user: kept in English whatever the interface language. */
export function wakePrompt(done: KidReport[], running: string[]): string {
  const list = done
    .map((k) => {
      const where = k.branch ? `, branch ${k.branch}, folder ${k.folder}` : ''
      const problem = k.problem ? `\n  ENDED WITH A PROBLEM: ${k.problem}` : ''
      return `- ${k.title} (id: ${k.id}) idle${where}\n  last answer: ${k.answer || '(none)'}${problem}`
    })
    .join('\n')
  const still = running.length
    ? `Still running: ${running.length} (${running.join(', ')}). When only waiting is left, end your turn with a line for the user (no wait loop): Jolty wakes you again when the next one ends.`
    : ''
  // a follow-up is not a new ending: "nothing is running" was said already, and there may be nothing to do
  if (done.every((k) => k.again))
    return `[Jolty: ${done.length === 1 ? 'a session you already heard from has' : `${done.length} sessions you already heard from have`} added to the report.]\n${list}\n\n${still ? `${still}\n` : ''}If this changes nothing for the user, answer in one line.`
  return `[Jolty: ${done.length === 1 ? 'a session you started has' : `${done.length} sessions you started have`} ended a turn after yours. Waiting cost nothing; Jolty wakes you only on such an event.]\n${list}\n\n${still || 'None of your sessions is running now.'}\nCheck the result, integrate or merge what is ready, and tell the user in a few lines what came in and what is next.`
}

/** The line the chat shows in place of the message the model gets. */
export function wakeDisplay(done: string[], running: number): string {
  const head = done.length === 1 ? tr("Sesiunea „{title}” a terminat.", { title: done[0] }) : tr("{n} sesiuni au terminat.", { n: done.length })
  return running ? `${head} ${running === 1 ? tr("Mai lucrează una.") : tr("Mai lucrează {n}.", { n: running })}` : head
}

/** The quiet status of a lead that ended its turn while its sessions still work. */
export function awaitingText(n: number): string {
  return n === 1 ? tr("Așteaptă o sesiune") : tr("Așteaptă {n} sesiuni", { n })
}
