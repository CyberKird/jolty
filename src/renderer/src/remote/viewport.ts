/** What remote/phone.ts reads about the visible area of the phone's screen. */
export interface ViewportRead {
  /** a text field has focus: the only time a keyboard can be up */
  typing: boolean
  /** window.visualViewport: height, offsetTop and pageTop (how far the visible area is from the top of the document) */
  vvHeight: number
  vvTop: number
  vvPageTop: number
  /** the tallest the visible area has been with no field in use */
  full: number
  /** Jolty opened from the iPhone's home screen (standalone), where the app always covers the whole screen */
  iphoneApp: boolean
  /** the page starts under the status bar (its top safe area is not 0): only there does iOS give it too little height */
  underBar: boolean
  screenW: number
  screenH: number
  landscape: boolean
}

export interface ViewportFit {
  /** the page takes the visible area's height and offset (--vvh, --vvt) instead of filling the screen by itself */
  follow: boolean
  height?: number
  top?: number
  keyboard: boolean
  /** the least height the page may have: the whole screen of an iPhone home screen app */
  floor?: number
}

/**
 * How tall the phone's page is. With no field in use it fills the screen by itself (a fixed box pinned to all four edges): the visible
 * area's height is not used then, because an iPhone reports it wrong in ways that left a dark band under the app: short by the status
 * bar in a home screen app, and stale (still the keyboard's height) for a while after the keyboard went down. Only while a field has
 * focus does the page follow the visible area, so the box stays above the keyboard that covers the page instead of shrinking it.
 * In a home screen app the document stays as tall as the screen meanwhile (floor). iOS has scrolled it to show the field, by as much as it
 * is taller than what iOS counts (the status bar's height); made shorter under the open keyboard, it kept that scroll with nothing left
 * to scroll: the page was drawn a status bar too high, under the clock, and the caret, which iOS draws itself, a status bar below the
 * text. The page is placed by the document there, so it also stands right while iOS holds on to its scroll.
 * A field that has focus while nothing covers the page (a hardware keyboard, the keyboard not up yet or put away) changes nothing.
 */
export function fitViewport(r: ViewportRead): ViewportFit {
  // iOS does not turn screen.width and height with the phone
  const floor = r.iphoneApp && r.underBar && r.screenW > 0 && r.screenH > 0 ? (r.landscape ? Math.min(r.screenW, r.screenH) : Math.max(r.screenW, r.screenH)) : undefined
  if (r.typing && r.vvHeight < r.full - 1) return { follow: true, height: r.vvHeight, top: floor ? r.vvPageTop : r.vvTop, keyboard: r.vvHeight < r.full - 110, floor }
  return { follow: false, keyboard: false, floor }
}
