// When the taskbar hides itself, Windows (and Chromium with it) keeps two rows of pixels of a maximized window out of the page, so the
// pointer can still call the taskbar there. Nobody paints them: whatever window lies behind shows through as a thin line along the edge.
// A strip of our own, in the window's background colour, closes them. It takes no clicks and no focus and goes with the window.
import { BaseWindow, screen, type BrowserWindow, type Rectangle } from 'electron'

/** Where the open rows are, in DIP; undefined when the page reaches every edge. `area`: the display without a taskbar that stands there.
 *  Electron rounds both up, so two missing pixels show as a DIP or two up to a scale of 200%. Over that they can be lost in the rounding:
 *  then the bottom gets its strip anyway. One too many hides a pixel or two at the page's edge, one too few leaves the line. */
export function openEdge(content: Rectangle, area: Rectangle, display: Rectangle, scale: number): Rectangle | undefined {
  const across = area.width - content.width
  const down = area.height - content.height
  if (across < 0 || across > 3 || down < 0 || down > 3) return undefined
  const lost = scale > 2 && !across && !down && area.height === display.height && area.width === display.width
  if (!across && !down && !lost) return undefined
  // the page's last DIP can hold the first open pixel
  const shared = scale === 1 || scale === 2 ? 0 : 1
  const strip = (page: number, size: number, whole: number, edge: number): [number, number] =>
    page > edge ? [edge, Math.ceil(2 / scale)] : [page + size - shared, whole - size + shared]
  if (across > down) {
    const [x, width] = strip(content.x, content.width, area.width, area.x)
    return { x, y: content.y, width, height: area.height }
  }
  const [y, height] = strip(content.y, content.height, area.height, area.y)
  return { x: content.x, y, width: area.width, height }
}

/** Keeps the strip in step with the window. `colour`: what the page's edge looks like now; undefined: a see-through window, which needs none. */
export function closeEdge(win: BrowserWindow, colour: () => string | undefined): () => void {
  let strip: BaseWindow | undefined
  const drop = (): void => {
    if (strip && !strip.isDestroyed()) strip.destroy()
    strip = undefined
  }
  const look = (): void => {
    if (win.isDestroyed()) return drop()
    const c = colour()
    const d = screen.getDisplayMatching(win.getBounds())
    const at = c && win.isVisible() && win.isMaximized() && !win.isFullScreen() ? openEdge(win.getContentBounds(), d.workArea, d.bounds, d.scaleFactor) : undefined
    if (!at || !c) return drop()
    if (!strip || strip.isDestroyed()) {
      strip = new BaseWindow({ ...at, parent: win, frame: false, thickFrame: false, hasShadow: false, roundedCorners: false, resizable: false, movable: false, minimizable: false, maximizable: false, focusable: false, skipTaskbar: true, show: false, backgroundColor: c })
      strip.setIgnoreMouseEvents(true)
    }
    strip.setBackgroundColor(c)
    strip.setBounds(at)
    // Windows makes no window this thin (56 px at least): the rest is cut off, or it would lie over the page or a monitor beside this one
    strip.setShape([{ x: 0, y: 0, width: at.width, height: at.height }])
    if (!strip.isVisible()) strip.showInactive()
  }
  // the content's size follows the state a moment later; whether a taskbar hides itself Chromium asks Windows aside, which can take longer
  let timer: NodeJS.Timeout | undefined
  let again: NodeJS.Timeout | undefined
  const soon = (): void => {
    clearTimeout(timer)
    clearTimeout(again)
    timer = setTimeout(look, 60)
    again = setTimeout(look, 600)
  }
  for (const e of ['maximize', 'unmaximize', 'minimize', 'restore', 'show', 'hide', 'resized', 'moved', 'enter-full-screen', 'leave-full-screen'] as const) win.on(e as 'maximize', soon)
  // the taskbar was set to hide itself, or not to
  screen.on('display-metrics-changed', soon)
  win.on('closed', () => {
    clearTimeout(timer)
    clearTimeout(again)
    screen.off('display-metrics-changed', soon)
    drop()
  })
  soon()
  return soon
}
