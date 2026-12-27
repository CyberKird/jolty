// "Update when it is done": what still runs in Jolty and would be cut by a restart. Shared by the main process,
// which waits for it (main/update-wait.ts), and the interface, which shows it.
import { dateLocale, tr } from './i18n'

export type HoldKind =
  /** a model answers */
  | 'working'
  /** a model waits for the user: a question, an approval */
  | 'waiting'
  /** the answer is over, but a command or an agent it started still runs */
  | 'background'
  /** the model set a timer inside its engine (wake up at, cron): it is gone with the process */
  | 'timer'
  /** a session just ended and the conversation that leads it is about to hear of it */
  | 'lead'
  /** a scheduled task starts in a moment */
  | 'task'
  /** the user writes in Jolty right now */
  | 'typing'
  /** the new version is still coming down */
  | 'download'

export interface UpdateHold {
  kind: HoldKind
  sessionId?: string
  title: string
  /** when it is over by itself, when that is known */
  until?: number
  /** never over by itself (a repeating timer): only the user can decide */
  endless?: boolean
}

/** 'restart': install and open again; 'quit': the user closed Jolty, so it installs and stays closed */
export type UpdateWaitMode = 'restart' | 'quit'

export interface UpdateWait {
  mode: UpdateWaitMode
  holds: UpdateHold[]
  /** everything is quiet: it happens at this time unless something starts */
  at?: number
}

const hour = (ms: number): string => new Date(ms).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })

/** What one of them does, in a few words, next to its title. */
export function holdText(h: UpdateHold): string {
  switch (h.kind) {
    case 'working':
      return tr("lucrează")
    case 'waiting':
      return tr("așteaptă un răspuns de la tine")
    case 'background':
      return tr("are ceva pornit în fundal")
    case 'timer':
      return h.endless ? tr("are un ceas care se repetă și nu se termină singur") : h.until ? tr("s-a programat să continue la {time}", { time: hour(h.until) }) : tr("s-a programat să continue")
    case 'lead':
      return tr("primește rezultatul unei sesiuni")
    case 'task':
      return h.until ? tr("sarcină programată la {time}", { time: hour(h.until) }) : tr("sarcină programată")
    case 'typing':
      return tr("scrii acum")
    case 'download':
      return tr("se descarcă")
  }
}
