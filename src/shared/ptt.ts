// Push-to-talk by holding Alt in the composer. Pure: the keys and the timer go in, the next state and what to do come out.

/** how long Alt must be held alone before the recording starts (a quick tap or Alt+1 never gets there) */
export const PTT_HOLD_MS = 350

/**
 * idle: Alt is up. armed: Alt is down alone, the hold timer runs. rec: recording while Alt is held.
 * blocked: something else was pressed, or Esc: nothing happens until Alt is released.
 */
export type PttState = 'idle' | 'armed' | 'rec' | 'blocked'

export type PttEvent =
  | { type: 'down'; key: string; ctrl: boolean; meta: boolean; shift: boolean; repeat: boolean; /** the composer has the focus and nothing else is recording */ ready: boolean }
  | { type: 'up'; key: string }
  | { type: 'timer' }
  /** the window or the field lost the focus: the key-up will never be seen */
  | { type: 'blur' }

/** arm: start the hold timer. disarm: stop it. start / stop (keep the words) / abort (drop them): the recorder. */
export type PttEffect = 'arm' | 'disarm' | 'start' | 'stop' | 'abort'

export interface PttStep {
  state: PttState
  effect?: PttEffect
  /** the key event was Alt's own and belongs to push-to-talk: keep it from toggling a menu bar */
  swallow?: boolean
}

export function pttStep(state: PttState, e: PttEvent): PttStep {
  if (e.type === 'blur') return { state: 'idle', effect: state === 'rec' ? 'abort' : state === 'armed' ? 'disarm' : undefined }
  if (e.type === 'timer') return state === 'armed' ? { state: 'rec', effect: 'start' } : { state }
  if (e.type === 'up') {
    if (e.key !== 'Alt') return { state }
    if (state === 'rec') return { state: 'idle', effect: 'stop', swallow: true }
    if (state === 'armed') return { state: 'idle', effect: 'disarm', swallow: true }
    return { state: 'idle', swallow: state === 'blocked' }
  }
  // a key goes down
  if (e.key === 'Alt') {
    if (state === 'idle' && !e.repeat && e.ready && !e.ctrl && !e.meta && !e.shift) return { state: 'armed', effect: 'arm', swallow: true }
    return { state, swallow: state !== 'idle' }
  }
  if (state === 'armed') return { state: 'blocked', effect: 'disarm' }
  if (state === 'rec') return { state: 'blocked', effect: 'abort' }
  return { state }
}
