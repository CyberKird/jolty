// What kind of device this page runs on, and whether it is the home screen app.

/** Opened from the phone's home screen (an app of its own), not in the browser. */
export const standalone = (): boolean => (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches

export function deviceKind(): 'iPhone' | 'iPad' | 'Android' | 'Browser' {
  const ua = navigator.userAgent
  // an iPad says it is a Mac; only its touch screen tells
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'Browser'
}

export const isIos = (): boolean => deviceKind() === 'iPhone' || deviceKind() === 'iPad'

/** This phone's own choice about notifications (push.ts), kept here: the subscription is made again when the browser drops it. */
export const PUSH_ON = 'jolty-push'
