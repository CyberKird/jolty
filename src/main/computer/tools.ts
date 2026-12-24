// The computer tools models can call: looking (screenshot, zoom, windows, UI tree), moving between windows and
// the clipboard here; the ones that press and type are in tools-act.ts.
import path from 'path'
import { tr } from '@shared/i18n'
import { displayAt, displayLine, displayOfRect, toPhysical, toPicture, type DisplayInfo, type View } from './geometry'
import { answer, controlLines, CONTROLS, controlsOf, LOOK, OPENED, windowRegion } from './look'
import type { WinInfo } from './helper'
import { appLabel, blockedReason } from './policy'
import { ACT_TOOLS } from './tools-act'
import { batchTool } from './tools-batch'
import { CONFIRM, SHOW_TOOL } from './skydive'
import { image, num, obj, str, text, UserError, type ToolDef } from './result'
import type { ComputerService, Session } from './service'

const READ = { readOnlyHint: true }

/** Where a window is: its display, and with it the position in the pixels of the latest screenshot when that is the display shown. */
function where(svc: ComputerService, s: Session, w: WinInfo, displays: DisplayInfo[]): string {
  if (w.minimized) return 'minimized'
  const v = svc.ensureView(s)
  const d = displayOfRect(displays, w)
  if (!d) return 'off screen'
  const on = displays.length > 1 ? `display ${d.index}, ` : ''
  if (d.id !== v.display.id) return `${on}not in the latest screenshot (screenshot display ${d.index} to see it)`
  const p = toPicture(v, w.x, w.y)
  return `${on}at (${p.x}, ${p.y}) size ${Math.round(w.w * v.scale)}x${Math.round(w.h * v.scale)}`
}

const flags = (w: WinInfo): string => [w.focused ? 'in front' : '', w.maximized ? 'maximized' : ''].filter(Boolean).join(', ')

/** Watches the screen in slices of a second, so a stop is noticed. Undefined where it cannot be watched. */
async function waitUntil(svc: ComputerService, s: Session, until: 'still' | 'change', total: number): Promise<string | undefined> {
  const region = s.view?.region
  if (!region || !svc.capturer.settle) return undefined
  const start = Date.now()
  await svc.mark(s)
  const spent = (): string => `${((Date.now() - start) / 1000).toFixed(1)} s`
  while (true) {
    const left = total - (Date.now() - start)
    if (left < 50) return `Waited ${spent()}, the screen ${until === 'still' ? 'still moves' : 'did not change'}.`
    const slice = Math.min(1000, left)
    const r = await svc.capturer.settle(s.sid, region, until === 'still' ? { minMs: 600, quietMs: 500, hopeMs: 600, maxMs: slice } : { minMs: 0, quietMs: 0, hopeMs: slice, maxMs: slice }).catch(() => undefined)
    if (svc.stopped(s)) throw new UserError('Stopped.')
    if (!r) return undefined
    if (until === 'still' ? r.still : r.changed) return `Waited ${spent()}: the screen ${until === 'still' ? 'is still' : 'changed'}.`
  }
}

export const TOOLS: ToolDef[] = [
  {
    name: 'computer_screenshot',
    description:
      'Takes a screenshot of one display (default: the primary one) with the mouse pointer drawn in. All coordinates you use afterwards are pixels of this image, origin top-left, and they only reach that display: to work on another monitor, take a screenshot of it first. The answer lists the displays, the pointer position and the window in front.',
    inputSchema: obj({ display: { type: 'number', description: 'Display index from computer_displays or the list in a previous answer (0 = primary). Default: primary.' }, area: { type: 'string', enum: ['display', 'window'], description: '"window": only the window in front, in more detail (sharper small text, exact clicks). Default: the whole display.' }, controls: CONTROLS }),
    annotations: READ,
    async run(svc, s, a) {
      const st = await svc.begin(s, 'read')
      const displays = svc.capturer.displays()
      const index = a.display === undefined ? Math.max(0, displays.findIndex((d) => d.primary)) : num(a.display, 'display', { min: 0, max: displays.length - 1 })
      const close = a.area === 'window' ? (st.foreground && windowRegion(st.foreground, displays)) : undefined
      if (a.area === 'window' && !close) throw new UserError('No window is in front to look at. Take a screenshot of the display.')
      const d = close?.display ?? displays[index]
      if (!d) throw new UserError(`No display ${index}. Displays: ${displays.map((x) => x.index).join(', ')}.`)
      const shot = await svc.capturer.grab(d, close?.region, { x: st.x, y: st.y }, { key: s.sid })
      const seen: View = close ? { ...shot.view, window: st.foreground?.hwnd } : shot.view
      svc.setView(s, seen)
      // the glow and the words on screen belong to the chat that drives
      if (!svc.otherDrives(s.sid)) {
        svc.overlay.active(d)
        svc.announce(tr("Se uită la ecran"))
      }
      s.seenFg = st.foreground?.hwnd ?? 0
      const v = shot.view
      const cur = toPicture(v, st.x, st.y)
      const onIt = cur.x >= 0 && cur.y >= 0 && cur.x < v.width && cur.y < v.height
      return {
        content: [
          { type: 'text', text: [
            `Screenshot of ${close ? `the window in front, on display ${d.index}` : `display ${d.index}${d.primary ? ' (primary)' : ''}`}: ${v.width}x${v.height} px (${close ? 'it' : 'the display'} is ${v.region.w}x${v.region.h} physical px). Coordinates: pixels of this image, origin top-left, x to the right, y down.`,
            `Pointer: ${onIt ? `at (${cur.x}, ${cur.y})` : 'not on this display'}.`,
            st.foreground ? `Window in front: "${st.foreground.title}" (${st.foreground.exe}), ${where(svc, s, st.foreground, displays)}.` : 'No window is in front.',
            ...(displays.length > 1 ? [`${displays.length} displays (screenshot another with display=N; computer_windows says which display each window is on):`, ...displays.map((x) => `- ${displayLine(x, displays)}`)] : [])
          ].join('\n') },
          image(shot.jpeg),
          ...(a.controls === true ? await controlsOf(svc, s) : [])
        ]
      }
    }
  },
  {
    name: 'computer_displays',
    description:
      'Lists the monitors: index, name, where each sits next to the primary one, physical size, origin in desktop pixels (negative when left of or above the primary) and Windows scaling. Says which one the latest screenshot shows, which one the pointer is on and which one the window in front is on. Take a screenshot with display=N to look at one.',
    inputSchema: obj({}),
    annotations: READ,
    async run(svc, s) {
      const st = await svc.begin(s, 'read')
      const displays = svc.capturer.displays()
      const shown = s.view?.display
      const ptr = displayAt(displays, st.x, st.y)
      const fg = st.foreground && !st.foreground.minimized ? displayOfRect(displays, st.foreground) : undefined
      const lines = displays.map((d) => `- ${displayLine(d, displays)}${[d.id === shown?.id ? 'latest screenshot' : '', d.id === ptr?.id ? 'pointer here' : '', d.id === fg?.id ? 'window in front here' : ''].filter(Boolean).map((x, i) => (i ? `, ${x}` : `; ${x}`)).join('')}`)
      return text(`${displays.length} display${displays.length > 1 ? 's' : ''}:\n${lines.join('\n')}`, displays.length > 1 ? 'One screenshot covers one display. Click coordinates are pixels of that screenshot and cannot reach another display.' : '')
    }
  },
  {
    name: 'computer_zoom',
    description: 'Looks closer at a rectangle of the latest screenshot (small print, icons) and returns it enlarged. Coordinates stay those of the screenshot; this does not change them.',
    inputSchema: obj(
      { x: { type: 'number', description: 'Left edge, screenshot pixels' }, y: { type: 'number', description: 'Top edge' }, width: { type: 'number' }, height: { type: 'number' } },
      ['x', 'y', 'width', 'height']
    ),
    annotations: READ,
    async run(svc, s, a) {
      const st = await svc.begin(s, 'read')
      const v = svc.needView(s)
      const x = num(a.x, 'x', { min: 0, max: v.width - 1 })
      const y = num(a.y, 'y', { min: 0, max: v.height - 1 })
      const w = Math.min(num(a.width, 'width', { min: 8 }), v.width - x)
      const h = Math.min(num(a.height, 'height', { min: 8 }), v.height - y)
      const tl = toPhysical(v, x, y)
      const region = { x: tl.x, y: tl.y, w: Math.max(1, Math.round(w / v.scale)), h: Math.max(1, Math.round(h / v.scale)) }
      const shot = await svc.capturer.grab(v.display, region, { x: st.x, y: st.y })
      const zoom = shot.view.scale / v.scale
      s.lookedSinceAct = true
      return {
        content: [
          { type: 'text', text: `Zoomed on screenshot region x=${x}, y=${y}, ${w}x${h}: this image is ${shot.view.width}x${shot.view.height}, ${zoom.toFixed(2)}x. A point (px, py) in it is (${x} + px/${zoom.toFixed(3)}, ${y} + py/${zoom.toFixed(3)}) in screenshot coordinates; click using those, not the zoomed ones.` },
          image(shot.jpeg)
        ]
      }
    }
  },
  {
    name: 'computer_windows',
    description: 'Lists the open windows from front to back: id (hwnd), title, program, position in screenshot pixels, and which one is in front. Use the id with computer_focus_window.',
    inputSchema: obj({}),
    annotations: READ,
    async run(svc, s) {
      const st = await svc.begin(s, 'read')
      const displays = svc.capturer.displays()
      const list = await svc.input.windows()
      s.seenFg = st.foreground?.hwnd ?? 0
      const lines = list.slice(0, 40).map((w) => `- id ${w.hwnd}: "${w.title.slice(0, 90)}" (${w.exe || 'unknown'}) ${where(svc, s, w, displays)}${flags(w) ? `; ${flags(w)}` : ''}`)
      return text(`${list.length} windows, front to back:\n${lines.join('\n')}`, s.view ? '' : 'Positions use the primary display until you take a screenshot.')
    }
  },
  {
    name: 'computer_focus_window',
    description: 'Brings a window to the front (and restores it if minimized). Give its id from computer_windows, or part of its title.',
    inputSchema: obj({ id: { type: 'number', description: 'Window id from computer_windows' }, title: { type: 'string', description: 'Part of the window title (when no id)' }, ...LOOK }),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      const list = await svc.input.windows()
      const win =
        a.id !== undefined ? list.find((w) => w.hwnd === num(a.id, 'id')) : list.find((w) => w.title.toLowerCase().includes(str(a.title, 'title').toLowerCase()))
      if (!win) throw new UserError('No such window. List them with computer_windows.')
      await svc.authorize(s, win, st, { title: `Bring "${win.title}" to the front`, detail: `${win.exe}` })
      svc.overlay.active(svc.ensureView(s).display)
      svc.announce(tr("Deschide {app}", { app: appLabel(win) }), win)
      const ok = await svc.input.focus(win.hwnd)
      svc.acted(s)
      // in a computer_do the next steps are meant for this window
      if (ok && s.batch) s.seenFg = win.hwnd
      return answer(svc, s, ok ? `Brought "${win.title}" to the front.` : `Asked Windows to bring "${win.title}" to the front, but it did not come (another program may hold the focus).`, { look: a.look, times: OPENED, pauseMs: 220 })
    }
  },
  {
    name: 'computer_open_app',
    description: 'Starts a program or opens a file or link the way the Start menu or Explorer would: a program name (notepad, calc), a full path, or a link (https://..., ms-settings:). No arguments. Asks the user every time.',
    inputSchema: obj({ target: { type: 'string', description: 'Program name, path, or link' }, ...LOOK }, ['target']),
    async run(svc, s, a) {
      const st = await svc.begin(s, 'act')
      const target = str(a.target, 'target').trim()
      // eslint-disable-next-line no-control-regex
      if (target.length > 400 || /[\u0000-\u001f]/.test(target)) throw new UserError('That is not a program name, path or link.')
      if (st.secure) throw new UserError(blockedReason({ exe: '', title: '' }, true) as string)
      await svc.confirmEach(s, { title: `Open ${target}`, detail: target })
      svc.overlay.active(svc.ensureView(s).display)
      svc.announce(tr("Deschide {app}", { app: path.basename(target) }))
      const before = new Set((await svc.input.windows()).map((w) => w.hwnd))
      const pid = await svc.input.launch(target)
      svc.acted(s)
      let opened: WinInfo | undefined
      // a program that is open already often takes a link or file into the window it has: that window in front is the answer then
      let taken: WinInfo | undefined
      const end = Date.now() + 8400
      const link = /^[a-z][a-z0-9+.-]+:/i.test(target) && !/^[a-z]:/i.test(target)
      for (let i = 0; i < 168 && Date.now() < end && !opened; i++) {
        await svc.sleep(50)
        opened = (await svc.input.windows()).find((w) => !before.has(w.hwnd))
        if (opened || i < 12) continue
        const fg = (await svc.input.state()).foreground
        const came = fg && (fg.hwnd !== st.foreground?.hwnd || (link && fg.title !== st.foreground.title)) ? fg : undefined
        // twice in a row, so a window that only flashed by does not count
        if (came && taken?.hwnd === came.hwnd) break
        taken = came
      }
      // a "open" step of Skydive's computer_do: the next steps are meant for the window it brings up
      for (let i = 0; s.batch && opened && i < 20; i++) {
        svc.alive(s)
        if ((await svc.input.state()).foreground?.hwnd === opened.hwnd) {
          s.seenFg = opened.hwnd
          break
        }
        await svc.sleep(100)
      }
      return answer(
        svc,
        s,
        opened ? `Started ${path.basename(target)}${pid > 0 ? ` (process ${pid})` : ''}. A new window appeared: id ${opened.hwnd} "${opened.title}" (${opened.exe}).` : taken ? `Opened ${target}. No new window: "${taken.title}" (${taken.exe}) is in front now.` : `Started ${target}${pid > 0 ? ` (process ${pid})` : ''}, but no new window showed up yet.`,
        { look: a.look, times: OPENED, pauseMs: 200 }
      )
    }
  },
  {
    name: 'computer_ui_tree',
    description:
      'Lists the controls of a window (the one in front by default) from Windows UI Automation: type, name, automation id, center position in screenshot pixels, size, state. More exact than reading positions off the picture: click one by its number with ref. Password fields are marked and their values never shown. Some programs (games, custom-drawn apps) expose little.',
    inputSchema: obj({ id: { type: 'number', description: 'Window id from computer_windows. Default: the window in front.' }, max_nodes: { type: 'number', description: 'Default 150, up to 400' } }),
    annotations: READ,
    async run(svc, s, a) {
      const st = await svc.begin(s, 'read')
      const hwnd = a.id !== undefined ? num(a.id, 'id') : (st.foreground?.hwnd ?? 0)
      const win = (await svc.input.windows()).find((w) => w.hwnd === hwnd) ?? (st.foreground?.hwnd === hwnd ? st.foreground : undefined)
      if (!win) throw new UserError('No such window. List them with computer_windows.')
      const blocked = blockedReason({ exe: win.exe, title: win.title, cls: win.cls }, st.secure)
      if (blocked) throw new UserError(blocked)
      const max = Math.min(400, num(a.max_nodes, 'max_nodes', { def: 150, min: 10 }))
      const r = await svc.input.uiTree(hwnd, max, 14, s.sid)
      s.tree = true
      if (r.error && !r.nodes.length) throw new UserError(`The window did not give its controls: ${r.error}`)
      const v = svc.ensureView(s)
      s.seenFg = st.foreground?.hwnd ?? 0
      svc.looked(s)
      const wd = displayOfRect(svc.capturer.displays(), win)
      const elsewhere = wd && wd.id !== v.display.id ? `This window is on display ${wd.index}, not on the screenshot's display ${v.display.index}: the positions below fall outside your screenshot. Screenshot display ${wd.index} first.` : ''
      const note = [elsewhere, r.truncated ? `Cut after ${r.nodes.length} controls; ask for another window or raise max_nodes.` : '', r.error ? `(${r.error})` : '', win.focused ? '' : 'This window is not in front.'].filter(Boolean).join(' ')
      return text(`Controls of "${win.title}" (${win.exe}); @(x, y) is the center in screenshot pixels${s.view ? '' : ' of the primary display (take a screenshot before clicking)'}:\n${controlLines(v, r.nodes) || '(none exposed)'}`, note)
    }
  },
  {
    name: 'computer_wait',
    description: 'Waits (for a window to open, a page to load) up to 30 seconds. With until it goes on as soon as the screen changes, or is still. Shows the screen afterwards.',
    inputSchema: obj({ seconds: { type: 'number', description: '0.2 to 30, the longest wait' }, until: { type: 'string', enum: ['still', 'change'], description: '"still": until nothing moves any more (a page finished loading). "change": until something on the screen changes.' }, ...LOOK }, ['seconds']),
    annotations: READ,
    async run(svc, s, a) {
      await svc.begin(s, 'read')
      const total = num(a.seconds, 'seconds', { min: 0.2, max: 30 }) * 1000
      if (a.until !== undefined && a.until !== 'still' && a.until !== 'change') throw new UserError('"until" is still or change')
      const said = a.until ? await waitUntil(svc, s, a.until, total) : undefined
      if (said) return answer(svc, s, said, { look: a.look, plain: '' })
      for (let t = 0; t < total; t += 500) {
        await svc.sleep(Math.min(500, total - t))
        if (svc.stopped(s)) throw new UserError('Stopped.')
      }
      return answer(svc, s, `Waited ${(total / 1000).toFixed(1)} s.`, { look: a.look, plain: '' })
    }
  },
  {
    name: 'computer_clipboard',
    description: 'Reads the clipboard text, or replaces it. Asks the user every time.',
    inputSchema: obj({ action: { type: 'string', enum: ['read', 'write'] }, text: { type: 'string', description: 'The text to put on the clipboard (write)' } }, ['action']),
    async run(svc, s, a) {
      await svc.begin(s, 'act')
      const write = a.action === 'write'
      if (!write && a.action !== 'read') throw new UserError('"action" is read or write')
      const body = write ? str(a.text, 'text') : ''
      await svc.confirmEach(s, { title: write ? 'Replace the clipboard' : 'Read the clipboard', detail: write ? body.slice(0, 400) : undefined })
      svc.overlay.active(svc.ensureView(s).display)
      svc.announce(tr("Clipboard"))
      svc.acted(s)
      if (write) {
        await svc.host.clipboard.writeText(body)
        return text(`Clipboard replaced (${body.length} characters).`)
      }
      const t = await svc.host.clipboard.readText()
      return text(t ? `Clipboard text (${t.length} characters):\n${t.length > 20000 ? t.slice(0, 20000) + '\n[cut]' : t}` : (await svc.host.clipboard.hasImage()) ? 'The clipboard holds an image, not text.' : 'The clipboard is empty.')
    }
  },
  ...ACT_TOOLS
]
TOOLS.push(batchTool(TOOLS))

/** The same tools with what only Skydive has: the drawing one, `confirm` on what can send or delete, two more kinds of step. */
const withConfirm = (t: ToolDef): ToolDef => {
  if (!['computer_click', 'computer_key', 'computer_type'].includes(t.name)) return t
  const schema = t.inputSchema as { properties: Record<string, unknown> }
  return { ...t, inputSchema: { ...schema, properties: { ...schema.properties, ...CONFIRM } } }
}
const quick = [...TOOLS.filter((t) => t.name !== 'computer_do').map(withConfirm), SHOW_TOOL]
export const SKY_TOOLS: ToolDef[] = [...quick, batchTool(quick, true)]

