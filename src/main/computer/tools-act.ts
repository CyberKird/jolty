// The tools that move the pointer, press buttons and type. Each builds a timed plan from the human models and
// hands it to the helper in one piece; the gate in service.ts decides first whether it may run at all.
import { tr } from '@shared/i18n'
import { clickPoint, chordPlan, clickPlan, dragPlan, later, movePlan, parseCombo, planEnd, scrollPlan, typeDuration, typePlan, type Button, type Ev } from './plan'
import { finalClick, finalKeys, finalText, type Final } from './final'
import { brisk } from './human'
import { appLabel, isTerminal, reachesPastApp, secretField } from './policy'
import { answer, LOOK } from './look'
import { num, obj, str, UserError, type ToolDef } from './result'
import { checkCovered, CONTROL, SIZE, target, XY, type Target } from './target'
import type { ComputerService, Session } from './service'
import type { FocusedElement, HelperState, WinInfo } from './helper'
import type { Aim } from './overlay'
import type { View } from './geometry'

const BUTTONS = ['left', 'right', 'middle']

const button = (v: unknown): Button => {
  const b = v === undefined ? 'left' : String(v)
  if (!BUTTONS.includes(b)) throw new UserError('"button" is left, right or middle')
  return b as Button
}

/** Waits for a fresh look at the machine after an approval, since the user may have taken a while. */
async function fresh(svc: ComputerService, s: Session): Promise<HelperState> {
  const st = await svc.input.state()
  svc.checkFront(s, st)
  return st
}

const needFront = (st: HelperState): WinInfo => {
  if (!st.foreground) throw new UserError('No window is in front. Take a screenshot, then focus one with computer_focus_window.')
  return st.foreground
}

/** Skydive: what the model marked itself counts, on top of what Jolty recognises. */
const marked = (v: unknown): Final | undefined => (v === 'send' || v === 'delete' ? v : undefined)

/** Skydive: the name of the control about to be clicked. A program that takes long to say is not waited for. */
async function nameUnder(svc: ComputerService, x: number, y: number): Promise<string | undefined> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((r) => (timer = setTimeout(r, 400, null)))
  const el = await Promise.race([svc.input.elementAt(x, y).catch(() => null), late])
  clearTimeout(timer)
  return el?.name
}

/** What the overlay marks while the pointer goes there: the control, when its size is known. */
const aimOf = (t: Target): Aim | undefined => (t.w && t.h ? { x: t.at.x, y: t.at.y, w: t.w, h: t.h } : undefined)
/** The field that is typed into. One as large as a document says nothing. */
const fieldOf = (f: FocusedElement | null): Aim | undefined =>
  f?.x !== undefined && f.y !== undefined && f.w && f.h && f.h <= 400 ? { x: f.x + f.w / 2, y: f.y + f.h / 2, w: f.w, h: f.h } : undefined

/** Which display a coordinate refers to, for the approval text; empty on a single monitor. */
const onDisplay = (svc: ComputerService, v: View): string => (svc.capturer.displays().length > 1 ? ` on display ${v.display.index}` : '')

/** The key combo as a short readable string for messages. */
const pretty = (combo: string): string => combo.split('+').map((p) => p.trim()).join('+')

export const ACT_TOOLS: ToolDef[] = [
  {
    name: 'computer_mouse_move',
    description: 'Moves the pointer to a point of the latest screenshot (hover, to reveal a menu or tooltip). It glides there at the pace the user chose.',
    inputSchema: obj({ ...XY, ...CONTROL, ...SIZE, ...LOOK }),
    annotations: { readOnlyHint: true },
    async run(svc, s, a) {
      const st = await svc.begin(s, 'read')
      const { at, w, label } = await target(svc, s, a)
      const mode = svc.human(s)
      svc.announce(tr("Mută cursorul"))
      await svc.readingPause(s, st)
      await svc.perform(s, movePlan(st, at, mode, svc.rng, w))
      const under = await svc.input.windowAt(at.x, at.y)
      return answer(svc, s, `Moved the pointer to ${label}${under ? `, over "${under.title}" (${under.exe})` : ''}.`, { look: a.look, plain: '' })
    }
  },
  {
    name: 'computer_click',
    description:
      'Clicks at a point of the latest screenshot: the pointer glides there at the pace the user chose, then presses. Use count 2 for a double click. Optionally hold modifier keys (ctrl, shift, alt) during the click. Works on the window under the point; asks the user once per application. Give x and y, or a control by ref or name.',
    inputSchema: obj(
      { ...XY, ...CONTROL, ...SIZE, button: { type: 'string', enum: BUTTONS, description: 'Default left' }, count: { type: 'number', description: '1 (default), 2 or 3' }, hold: { type: 'string', description: 'Modifier keys held during the click, like "ctrl" or "ctrl+shift"' }, ...LOOK }
    ),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      const btn = button(a.button)
      const count = Math.round(num(a.count, 'count', { def: 1, min: 1, max: 3 }))
      svc.checkFront(s, st)
      const aim = await target(svc, s, a)
      const { w, h, label } = aim
      const mode = svc.human(s)
      const land = clickPoint(aim.at, mode, svc.rng, w, h)
      const win = await svc.input.windowAt(land.x, land.y)
      checkCovered(aim, win)
      const what = `${count === 2 ? 'Double-click' : count === 3 ? 'Triple-click' : btn === 'left' ? 'Click' : `${btn[0].toUpperCase()}${btn.slice(1)}-click`} in ${win?.exe || 'a window'}`
      await svc.authorize(s, win, st, { title: what, detail: `${win?.title ?? ''} at ${label}${onDisplay(svc, svc.ensureView(s))}` })
      if (mode === 'skydive' && btn === 'left') {
        const name = aim.control?.node.name ?? (await nameUnder(svc, land.x, land.y))
        await svc.lastCall(s, finalClick(name) ?? marked(a.confirm), win, name)
      }
      const now = await fresh(svc, s)
      svc.announce(tr("Click în {app}", { app: win ? appLabel(win) : '?' }), win)
      const hit = s.tree && !aim.control ? svc.input.elementAt(land.x, land.y).catch(() => null) : undefined
      await svc.readingPause(s, now)
      const mods = typeof a.hold === 'string' && a.hold ? parseCombo(a.hold) : []
      const path = movePlan(now, land, mode, svc.rng, w)
      const arrive = planEnd(path)
      const click = later(clickPlan(btn, count, mode, svc.rng), arrive + (mode === 'skydive' ? 0 : mode === 'fast' ? 10 : 25))
      const last = planEnd(click)
      const events: Ev[] = [
        ...path,
        ...mods.map((m, i): Ev => ['k', Math.max(0, arrive - 30) + i * 12, m, 1, 0]),
        ...click,
        ...[...mods].reverse().map((m, i): Ev => ['k', last + 25 + i * 14, m, 0, 0])
      ]
      await svc.perform(s, events, { aim: aimOf(aim) })
      svc.acted(s)
      const on = await hit
      return answer(svc, s, `${count > 1 ? `${count} clicks` : 'Clicked'} (${btn}) at ${label}${on?.type ? `, on ${on.type}${on.name ? ` "${on.name.slice(0, 80)}"` : ''}` : ''}.`, { look: a.look })
    }
  },
  {
    name: 'computer_drag',
    description: 'Presses at one point, carries the pointer to another and lets go (move a window, select text, drag a file). Points are pixels of the latest screenshot.',
    inputSchema: obj({ x: XY.x, y: XY.y, to_x: { type: 'number', description: 'Where to let go, screenshot pixel from the left' }, to_y: { type: 'number', description: 'Where to let go, from the top' }, button: { type: 'string', enum: BUTTONS }, ...LOOK }, ['x', 'y', 'to_x', 'to_y']),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      svc.needView(s)
      const from = svc.physical(s, num(a.x, 'x'), num(a.y, 'y'))
      const to = svc.physical(s, num(a.to_x, 'to_x'), num(a.to_y, 'to_y'))
      const btn = button(a.button)
      svc.checkFront(s, st)
      const mode = svc.human(s)
      svc.overlay.avoid?.([from, to])
      const start = clickPoint(from, mode, svc.rng)
      const end = clickPoint(to, mode, svc.rng)
      const w1 = await svc.input.windowAt(start.x, start.y)
      await svc.authorize(s, w1, st, { title: `Drag in ${w1?.exe || 'a window'}`, detail: `from (${a.x}, ${a.y}) to (${a.to_x}, ${a.to_y})${onDisplay(svc, svc.needView(s))}` })
      const w2 = await svc.input.windowAt(end.x, end.y)
      if (w2 && w1 && w2.exe !== w1.exe) await svc.authorize(s, w2, st, { title: `Drop into ${w2.exe}`, detail: `${w2.title} at (${a.to_x}, ${a.to_y})` })
      const now = await fresh(svc, s)
      svc.announce(tr("Trage și plasează"), w1)
      await svc.readingPause(s, now)
      const approach = movePlan(now, start, mode, svc.rng)
      const arrive = planEnd(approach)
      const events: Ev[] = [...approach, ...later(dragPlan(start, end, btn, mode, svc.rng), arrive + (brisk(mode) ? 10 : between(svc, 40, 140)))]
      await svc.perform(s, events)
      svc.acted(s)
      return answer(svc, s, `Dragged from (${a.x}, ${a.y}) to (${a.to_x}, ${a.to_y}).`, { look: a.look })
    }
  },
  {
    name: 'computer_scroll',
    description: 'Scrolls with the mouse wheel in notches, with a short flick-like slowdown. Optionally moves the pointer to a point first (scrolling works on the thing under the pointer).',
    inputSchema: obj({ ...XY, ...CONTROL, direction: { type: 'string', enum: ['down', 'up', 'right', 'left'], description: 'Default down' }, amount: { type: 'number', description: 'Wheel notches, 1 to 40 (default 3)' }, ...LOOK }),
    annotations: { readOnlyHint: true },
    async run(svc, s, a) {
      const st = await svc.begin(s, 'read')
      const mode = svc.human(s)
      const dir = a.direction === undefined ? 'down' : String(a.direction)
      if (!['down', 'up', 'left', 'right'].includes(dir)) throw new UserError('"direction" is down, up, left or right')
      const amount = Math.round(num(a.amount, 'amount', { def: 3, min: 1, max: 40 }))
      const moves: Ev[] = []
      let lead = 0
      let pos = { x: st.x, y: st.y }
      if ([a.x, a.y, a.ref, a.name].some((v) => v !== undefined)) {
        pos = (await target(svc, s, a)).at
        await svc.readingPause(s, st)
        moves.push(...movePlan(st, pos, mode, svc.rng))
        lead = planEnd(moves) + (brisk(mode) ? 10 : 70)
      } else svc.overlay.avoid?.([pos])
      svc.announce(tr("Derulează"))
      const signed = dir === 'down' || dir === 'right' ? amount : -amount
      await svc.perform(s, [...moves, ...later(scrollPlan(signed, dir === 'left' || dir === 'right', mode, svc.rng), lead)])
      const under = await svc.input.windowAt(pos.x, pos.y)
      return answer(svc, s, `Scrolled ${dir} by ${amount} notch${amount > 1 ? 'es' : ''}${under ? ` over "${under.title}"` : ''}.`, { look: a.look, plain: ' Take a screenshot to see the result.' })
    }
  },
  {
    name: 'computer_type',
    description:
      'Types text into the window in front, one key at a time at the pace the user chose in Settings; at the most human one it pauses at word and sentence ends and makes rare slips that it corrects itself. The focus must already be in the field: click it first. Newlines press Enter. Refuses password fields. In a terminal the user is asked about every command.',
    inputSchema: obj({ text: { type: 'string', description: 'What to type' }, paste: { type: 'boolean', description: 'Paste through the clipboard instead of typing; only honoured when the user allowed it in Settings, for long text' }, ...LOOK }, ['text']),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      const body = str(a.text, 'text')
      if (body.length > 20000) throw new UserError('Too much text for one call (limit 20,000 characters). Split it.')
      svc.checkFront(s, st)
      const fg = needFront(st)
      const terminal = isTerminal(fg)
      const settings = svc.host.settings(s.sid)
      await svc.authorize(s, fg, st, {
        title: terminal ? `Type into a terminal (${fg.exe})` : `Type in ${fg.exe}`,
        detail: body.length > 600 ? `${body.slice(0, 600)}... (${body.length} characters)` : body,
        always: terminal
      })
      const line = terminal && s.typed?.hwnd === fg.hwnd ? s.typed.text : ''
      if (settings.human === 'skydive') await svc.lastCall(s, finalText(body, fg, (await svc.input.focused())?.name, line) ?? marked(a.confirm), fg, body)
      const now = await fresh(svc, s)
      const field = await svc.input.focused()
      if (secretField(field)) throw new UserError('The field that has the focus holds a password or another secret. Jolty never types there; ask the user to type it.')
      if (terminal) s.typed = { hwnd: fg.hwnd, text: (line + body).split(/[\r\n]/).at(-1) ?? '' }
      const snippet = body.replace(/\s+/g, ' ').trim()
      svc.announce(`${tr("Scrie în {app}", { app: appLabel(fg) })}${snippet ? `: „${snippet.length > 28 ? `${snippet.slice(0, 28)}…` : snippet}”` : ''}`, fg)
      await svc.readingPause(s, now)
      const front = needFront(now).hwnd
      if (a.paste === true && settings.paste && body.length >= 80) {
        if (await svc.host.clipboard.hasImage()) throw new UserError('The clipboard holds an image that pasting would replace. Type the text instead.')
        const keep = await svc.host.clipboard.readText()
        await svc.host.clipboard.writeText(body)
        try {
          await svc.perform(s, chordPlan(parseCombo('ctrl+v'), 1, settings.human, svc.rng), { guard: front })
          await svc.sleep(250)
        } finally {
          await svc.host.clipboard.writeText(keep)
        }
        svc.acted(s)
        return answer(svc, s, `Pasted ${body.length} characters.`, { look: a.look })
      }
      let chars = body
      const typos = settings.human === 'max' && body.length >= 12 && body.includes(' ') && !terminal
      let speed = 1
      let events = typePlan(chars, settings.human, svc.rng, typos)
      // one call has to finish inside the engine's tool timeout: a long text is typed faster, and cut if it still does not fit
      const budget = 50000
      if (typeDuration(events) > budget) {
        speed = Math.min(3, typeDuration(events) / budget)
        events = typePlan(chars, settings.human, svc.rng, typos, speed)
      }
      let rest = ''
      if (typeDuration(events) > budget) {
        const keep = Math.max(1, Math.floor((chars.length * budget) / typeDuration(events)))
        const cut = chars.lastIndexOf(' ', keep)
        const at = cut > keep * 0.6 ? cut + 1 : keep
        rest = chars.slice(at)
        chars = chars.slice(0, at)
        events = typePlan(chars, settings.human, svc.rng, typos, speed)
      }
      await svc.perform(s, events, { guard: front, aim: fieldOf(field) })
      svc.acted(s)
      // the steps after it (Enter, Save) are meant for the whole text
      if (rest && s.batch) throw new UserError(`only the first ${chars.length} of ${body.length} characters were typed (one call has a time limit). Type the rest first, starting at: ${JSON.stringify(rest.slice(0, 40))}.`)
      return answer(
        svc,
        s,
        rest ? `Typed the first ${chars.length} of ${body.length} characters (one call has a time limit). Call computer_type again with the rest, starting at: ${JSON.stringify(rest.slice(0, 40))}.` : `Typed ${chars.length} characters.`,
        { look: a.look }
      )
    }
  },
  {
    name: 'computer_key',
    description:
      'Presses a key or a chord in the window in front: "enter", "tab", "esc", "ctrl+c", "ctrl+shift+t", "alt+f4", "f5", "pagedown". Modifiers are held in the right order and released in reverse. Use repeat for several presses. Chords with the Windows key ask the user every time.',
    inputSchema: obj({ keys: { type: 'string', description: 'Key or combo joined with +' }, repeat: { type: 'number', description: 'How many times (1 to 20)' }, ...LOOK }, ['keys']),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      const combo = str(a.keys, 'keys')
      const vks = parseCombo(combo)
      const repeat = Math.round(num(a.repeat, 'repeat', { def: 1, min: 1, max: 20 }))
      svc.checkFront(s, st)
      const fg = needFront(st)
      const mode = svc.human(s)
      if (reachesPastApp(vks)) await svc.confirmEach(s, { title: `Press ${pretty(combo)}`, detail: 'A shortcut with the Windows key acts on the whole PC.', always: true })
      else {
        const sends = vks.includes(0x0d) && isTerminal(fg)
        await svc.authorize(s, fg, st, { title: `Press ${pretty(combo)} in ${fg.exe}`, always: sends })
      }
      if (mode === 'skydive') {
        const enter = vks.includes(0x0d)
        const line = s.typed?.hwnd === fg.hwnd ? s.typed.text : ''
        await svc.lastCall(s, finalKeys(vks, fg, enter ? (await svc.input.focused())?.name : undefined, line) ?? marked(a.confirm), fg, line || undefined)
        if (enter) s.typed = undefined
      }
      const now = await fresh(svc, s)
      svc.announce(tr("Apasă {keys}", { keys: pretty(combo) }), fg)
      // a letter, digit or paste could put a secret somewhere: same rule as typing
      const inserts = vks.length === 1 ? (vks[0] >= 0x30 && vks[0] <= 0x5a) || vks[0] === 0x20 : vks.includes(0x56) && vks.includes(0x11)
      if (inserts && secretField(await svc.input.focused())) throw new UserError('The field that has the focus holds a password or another secret. Jolty never types or pastes there.')
      await svc.readingPause(s, now)
      await svc.perform(s, chordPlan(vks, repeat, mode, svc.rng), { guard: needFront(now).hwnd })
      svc.acted(s)
      return answer(svc, s, `Pressed ${pretty(combo)}${repeat > 1 ? ` x${repeat}` : ''}.`, { look: a.look })
    }
  }
]

function between(svc: ComputerService, lo: number, hi: number): number {
  return lo + (hi - lo) * svc.rng()
}
