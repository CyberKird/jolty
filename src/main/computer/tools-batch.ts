// computer_do: several actions in one call. Each step is the ordinary tool, run through the very same gate (switched on,
// user's hands off, approval of the program, blocked windows, secret fields, kill key), and the call stops at the first
// thing the model could not have foreseen: another window in front, a spot that no longer looks like its picture, the
// user at the mouse, a refusal. Then it looks once, at the end.
import { answer, CONTROLS, OPENED } from './look'
import { fail, num, obj, TakenOver, UserError, type ToolDef, type ToolResult } from './result'
import type { ComputerService, Session } from './service'
import { CONFIRM, SKY } from './skydive'

const DO: Record<string, string> = { click: 'computer_click', drag: 'computer_drag', scroll: 'computer_scroll', move: 'computer_mouse_move', type: 'computer_type', key: 'computer_key', focus: 'computer_focus_window', open: 'computer_open_app', wait: 'computer_wait' }
/** one more kind of step in Skydive */
const SKY_DO: Record<string, string> = { ...DO, show: 'computer_show' }
const MAX_STEPS = 20
/** No step starts after this long: one call has to end inside the engines' tool timeout. */
const BUDGET_MS = 40000
const WINDOW_MS = 5000
/** More of the spot than this looking different means it is no longer what the model saw. */
const SPOT_SHARE = 0.25

type Step = Record<string, unknown>

const N = (description: string): Record<string, unknown> => ({ type: 'number', description })
const T = (description: string): Record<string, unknown> => ({ type: 'string', description })

const words = (r: ToolResult): string => r.content.map((c) => (c.type === 'text' ? c.text : '')).join(' ').trim()

/** The properties a tool accepts, so a step is held to the same ones. */
const accepts = (def: ToolDef): string[] => Object.keys((def.inputSchema as { properties: Record<string, unknown> }).properties)

/** Some models send a list as its JSON text. */
function parsed(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}

/** Before a spot is compared the screen is watched this long at least, and until it rests. Only steps aimed by x and y pay it. */
const SPOT_REST = { minMs: 100, quietMs: 80, hopeMs: 100, maxMs: 1000 }

/** Why the next step must not run, or undefined. */
async function surprise(svc: ComputerService, s: Session, step: Step, since: number): Promise<string | undefined> {
  // injected input does not count here, only the real mouse and keyboard
  if ((await svc.input.idleMs()) < Date.now() - since) throw new TakenOver('The user touched the mouse or keyboard, so Jolty stopped. Wait a few seconds, take a screenshot, and continue only if the screen is as expected.')
  if (step.do !== 'click' && step.do !== 'drag') return undefined
  if (step.x === undefined || step.ref !== undefined || step.name !== undefined) return undefined
  // the quick wait after a step can end on a hover, before what the click did is painted: the spot would still look right
  await svc.settle(s, SPOT_REST, SPOT_REST.minMs)
  const v = svc.needView(s)
  const f = v.display.scaleFactor
  const points: [unknown, unknown][] = step.do === 'drag' ? [[step.x, step.y], [step.to_x, step.to_y]] : [[step.x, step.y]]
  for (const [x, y] of points) {
    const p = svc.physical(s, num(x, 'x'), num(y, 'y'))
    const w = Math.round(Math.min(240 * f, Math.max(28 * f, num(step.w, 'w', { def: 0 }) / v.scale)))
    const h = Math.round(Math.min(120 * f, Math.max(20 * f, num(step.h, 'h', { def: 0 }) / v.scale)))
    const differs = await svc.capturer.spot?.(s.sid, { x: p.x - Math.round(w / 2), y: p.y - Math.round(h / 2), w, h }).catch(() => -1)
    if (differs === undefined || differs < 0) return `the spot (${x}, ${y}) could not be compared with your last picture`
    if (differs > SPOT_SHARE) return `the spot (${x}, ${y}) no longer looks like it did in your last picture`
  }
  return undefined
}

/** The window the model announced has to come to the front; it then becomes the one the next steps work in. */
async function expectWindow(svc: ComputerService, s: Session, want: string): Promise<string | undefined> {
  const w = want.toLowerCase()
  const end = Date.now() + WINDOW_MS
  while (true) {
    svc.alive(s)
    const fg = (await svc.input.state()).foreground
    if (fg && (fg.title.toLowerCase().includes(w) || fg.exe.toLowerCase().includes(w))) {
      s.seenFg = fg.hwnd
      await svc.settle(s, svc.skydive(s) ? { ...SKY.opened, hopeMs: 300, maxMs: 1500 } : { minMs: 120, quietMs: 100, hopeMs: 300, maxMs: 1500 })
      return undefined
    }
    if (Date.now() >= end) return `no window with "${want}" in its title came to the front (now ${fg ? `"${fg.title}" (${fg.exe})` : 'none'})`
    await svc.sleep(40)
  }
}

export const batchTool = (tools: ToolDef[], sky = false, kinds = sky ? SKY_DO : DO): ToolDef => ({
  name: 'computer_do',
  description:
    'Runs several actions in one go and then shows the screen: the quick way when you already know the next steps (start a program and type into it, fill a form, open a menu and pick an entry, save under a name). Each step is an ordinary action with the same arguments: click, drag, scroll, move, type, key, focus (a window), open (a program), wait' +
    (sky ? ', show (a line or a mark on the user\'s screen)' : '') +
    '. It stops at the first surprise and says at which step: another window came to the front, a spot no longer looks like your last picture, the user took the mouse, something was refused. When a step should bring up a new window, say so with expect_window. Prefer name or ref over x and y for steps after the screen has changed. Not for steps that send, buy, delete, install or accept something: look first, and ask the user.',
  inputSchema: obj(
    {
      steps: {
        type: 'array',
        description: `1 to ${MAX_STEPS} steps, in order. Example: [{"do":"key","keys":"ctrl+s","expect_window":"Save As"},{"do":"type","text":"report.txt"},{"do":"click","name":"Save"}]`,
        items: obj(
          {
            do: { type: 'string', enum: Object.keys(kinds) },
            x: N('click, drag, scroll, move: pixel of your latest picture'),
            y: N('Same, from the top'),
            ref: N('Instead of x and y: control number from computer_ui_tree'),
            name: T('Instead of x and y: exact name of a control in the window in front or its open menu'),
            w: N('Width of the target, optional'),
            h: N('Height of the target, optional'),
            to_x: N('drag: where to let go'),
            to_y: N('drag: where to let go'),
            button: { type: 'string', enum: ['left', 'right', 'middle'] },
            count: N('click: 2 = double click'),
            hold: T('click: modifier keys held, like "ctrl"'),
            direction: { type: 'string', enum: ['down', 'up', 'right', 'left'] },
            amount: N('scroll: notches'),
            text: T('type: the text'),
            paste: { type: 'boolean', description: 'type: like in computer_type' },
            keys: T('key: like "enter" or "ctrl+s"'),
            repeat: N('key: how many times'),
            id: N('focus: window id'),
            title: T('focus: part of the window title'),
            seconds: N('wait: 0.2 to 20'),
            until: { type: 'string', enum: ['still', 'change'], description: 'wait: go on as soon as that happens' },
            target: T('open: program name, path or link'),
            ...(sky ? { mark: { type: 'string', enum: ['point', 'circle', 'arrow'], description: 'show: at x and y, ref or name' }, ...CONFIRM } : {}),
            expect_window: T('Part of the title (or program name) of the window this step brings to the front. The next step waits for it, up to 5 seconds, and runs only if it came.')
          },
          ['do']
        )
      },
      look: { type: 'boolean', description: 'Default true: a picture of the screen at the end.' },
      controls: CONTROLS
    },
    ['steps']
  ),
  async run(svc, s, a) {
    await svc.begin(s, 'act')
    if (svc.manual(s)) throw new UserError('In Manual mode the user approves every action by itself: call the single tools (computer_click, computer_type, ...) one at a time.')
    const steps = (typeof a.steps === 'string' ? parsed(a.steps) : a.steps) as Step[]
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) throw new UserError(`"steps" is a list of 1 to ${MAX_STEPS} actions.`)
    const defs = steps.map((step, i) => {
      const def = tools.find((t) => t.name === kinds[String(step?.do)])
      if (!def) throw new UserError(`Step ${i + 1}: "do" is one of ${Object.keys(kinds).join(', ')}. Nothing was run.`)
      const ok = accepts(def)
      const odd = Object.keys(step).filter((k) => k !== 'do' && k !== 'expect_window' && !ok.includes(k))
      if (odd.length) throw new UserError(`Step ${i + 1}: "${step.do}" does not take ${odd.join(', ')}. Nothing was run.`)
      if (step.do === 'wait' && Number(step.seconds) > 20) throw new UserError(`Step ${i + 1}: wait at most 20 seconds inside computer_do. Nothing was run.`)
      return def
    })
    const lines: string[] = []
    const t0 = Date.now()
    let since = 0
    let stop: string | undefined
    let handsOff = false
    s.batch = true
    let opens = false
    try {
      for (const [i, step] of steps.entries()) {
        const at = `Step ${i + 1} of ${steps.length} (${step.do})`
        try {
          if (i > 0) {
            if (Date.now() - t0 > BUDGET_MS) stop = `${at} was not run: one call has a time limit.`
            else {
              const why = await surprise(svc, s, step, since)
              if (why) stop = `${at} was not run: ${why}.`
            }
            if (stop) break
          }
          svc.overlay.steps?.(i + 1, steps.length)
          s.last = i === steps.length - 1
          // a window that comes up needs longer to settle than an answer to a click
          opens = step.do === 'focus' || step.do === 'open' || typeof step.expect_window === 'string'
          const args = Object.fromEntries(Object.entries(step).filter(([k]) => k !== 'do' && k !== 'expect_window'))
          const r = await defs[i].run(svc, s, args)
          // real input during the action itself stopped it already; what comes after it is caught here
          since = s.lastActEnd > t0 ? s.lastActEnd : since || Date.now()
          lines.push(`${i + 1}. ${words(r)}`)
          if (r.isError) stop = `${at} failed.`
          else if (typeof step.expect_window === 'string' && step.expect_window.trim()) {
            const why = await expectWindow(svc, s, step.expect_window.trim())
            if (why) stop = `Stopped after step ${i + 1}: ${why}.`
          } else if (i < steps.length - 1) {
            const fg = (await svc.input.state()).foreground
            if ((fg?.hwnd ?? 0) !== s.seenFg) stop = `Stopped after step ${i + 1}: another window came to the front: ${fg ? `"${fg.title}" (${fg.exe})` : 'none'}.`
          }
          if (stop) break
        } catch (e) {
          handsOff = e instanceof TakenOver
          stop = `${at}: ${e instanceof Error ? e.message : String(e)}`
          break
        }
      }
    } finally {
      s.batch = s.last = false
      svc.overlay.steps?.()
    }
    const said = `${lines.join('\n')}${stop ? `${lines.length ? '\n' : ''}${stop}${lines.length < steps.length ? ' The steps after it were not run.' : ''}` : ''}`
    // the user has the mouse, or switched it off: nothing more happens on this PC, not even a look
    if (stop && (handsOff || svc.stopped(s))) return fail(said)
    const r = await answer(svc, s, said, { look: a.look, times: opens ? OPENED : undefined, controls: a.controls === true })
    return stop ? { ...r, isError: true } : r
  }
})
