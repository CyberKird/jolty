// Skydive, the quickest level of computer use, as far as the tools go: what the model is told, how long a program gets to
// answer, the drawing tool. The window with the Stop button is skydive-bar.ts, the way to start it is quick.ts.
import type { SettleTimes } from './helper'
import { obj, num, text, UserError, type ToolDef } from './result'
import { CONTROL, SIZE, target, XY } from './target'

/** Told once per message of the user, with the first answer: short, so it reaches every engine, also in a chat that began on another level. */
export const SKYDIVE_HINT =
  'Skydive mode (the user chose it): be quick. Send every step you can foresee in one computer_do; it can also start programs (do "open") and write on the user\'s screen (do "show"). Every answer already shows the fresh screen, so no extra screenshots or waits. Say what you are doing with a short "show" line in the user\'s language, not in the chat. On a step that sends a message or deletes for good set confirm: the user gets a few seconds to cancel; if they asked for that very message to be sent, that is enough and you need not ask in the chat.'

/** The same for the other levels. */
export const QUICK_HINT =
  'Fewer calls are faster: send every step you can foresee in one computer_do (it can also start programs with do "open"), clicking controls by name or ref. Every answer already shows the screen as it is after the action, so no extra screenshots or waits.'

/** A look this fresh is used again instead of taking another. */
export const REUSE_MS = 80
/** For the two quick levels: as patient as the others when nothing moves yet, quicker once something did. */
export const SKY: Record<'act' | 'step' | 'opened', SettleTimes> = {
  act: { minMs: 80, quietMs: 80, hopeMs: 700, maxMs: 1200, pollMs: 8 },
  step: { minMs: 40, quietMs: 40, hopeMs: 300, maxMs: 800, pollMs: 8 },
  opened: { minMs: 120, quietMs: 120, hopeMs: 900, maxMs: 3000, pollMs: 8 }
}

export const CONFIRM = {
  confirm: { type: 'string', enum: ['send', 'delete'], description: 'Set it when this step sends a message or deletes something for good: the user sees a countdown and can cancel.' }
}

export interface ScreenMark {
  text?: string
  kind?: 'point' | 'circle' | 'arrow'
  /** physical pixels of the desktop: the middle of what is meant, and its size */
  at?: { x: number; y: number; w?: number; h?: number }
  seconds: number
}

const KINDS = ['point', 'circle', 'arrow']

export const SHOW_TOOL: ToolDef = {
  name: 'computer_show',
  description:
    'Writes a short line on the user\'s screen and, if you want, marks a place there (point, circle or arrow): to say what you are doing or to show where something is. Only the user sees it: it cannot be clicked, it is not in your pictures and it goes away by itself. It does not touch the PC.',
  inputSchema: obj({
    text: { type: 'string', description: 'Up to 140 characters, in the user\'s language' },
    mark: { type: 'string', enum: KINDS, description: 'Needs a place: x and y, ref or name' },
    ...XY, ...CONTROL, ...SIZE,
    seconds: { type: 'number', description: '1 to 15, default 4' }
  }),
  annotations: { readOnlyHint: true },
  async run(svc, s, a) {
    await svc.begin(s, 'read')
    // eslint-disable-next-line no-control-regex
    const said = typeof a.text === 'string' ? a.text.replace(/[\u0000-\u0020\u007f]+/g, ' ').trim().slice(0, 140) : ''
    const placed = [a.x, a.y, a.ref, a.name].some((v) => v !== undefined)
    if (a.mark !== undefined && !KINDS.includes(String(a.mark))) throw new UserError(`"mark" is ${KINDS.join(', ')}`)
    if (!said && !placed) throw new UserError('Give "text", or "mark" with a place.')
    if (a.mark !== undefined && !placed) throw new UserError('"mark" needs a place: x and y, ref or name.')
    const seconds = num(a.seconds, 'seconds', { def: 4, min: 1, max: 15 })
    const aim = placed ? await target(svc, s, a) : undefined
    svc.overlay.active(svc.ensureView(s).display)
    svc.overlay.show?.({ text: said || undefined, kind: aim ? ((a.mark as ScreenMark['kind']) ?? 'point') : undefined, at: aim && { ...aim.at, w: aim.w, h: aim.h }, seconds })
    return text(aim ? `Shown to the user at ${aim.label}.` : 'Shown to the user.')
  }
}
