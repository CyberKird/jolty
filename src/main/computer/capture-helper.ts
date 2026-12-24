// Screenshots taken by the native helper: capture, resize and encoding in one go, plus the watching of the screen.
// Free of Electron; capture.ts is the other way of taking a picture and the fallback here.
import type { Capturer, Shot } from './capture'
import { fitScale, viewOf } from './geometry'
import type { NativeInput, Rect } from './helper'

/** Picture pixels per physical pixel: a zoom may enlarge (up to 4x) so small print becomes readable, a whole screen is only ever reduced. */
export const grabScale = (reg: Rect, zoom: boolean): number => (zoom ? Math.min(4, 1568 / Math.max(reg.w, reg.h), Math.sqrt(1_150_000 / (reg.w * reg.h))) : fitScale(reg.w, reg.h))

export const QUALITY = 82
export const arrowSize = (scale: number): number => Math.max(18, 19 * scale * 1.2)
export const contains = (r: Rect, p: { x: number; y: number }): boolean => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h

/** More black than this and the helper's picture is not trusted: Electron looks again, by its own way. */
const BLACK_PCT = 60

/** The helper's eyes, with `fallback` for whatever they cannot see. */
export function helperCapturer(input: Pick<NativeInput, 'grab' | 'mark' | 'settle' | 'spot'>, fallback: Capturer): Capturer {
  return {
    displays: () => fallback.displays(),
    async grab(display, region, cursor, o = {}): Promise<Shot> {
      const reg = region ?? { x: display.x, y: display.y, w: display.w, h: display.h }
      const view = viewOf(display, reg, grabScale(reg, region !== undefined && !o.key))
      const shown = cursor && contains(reg, cursor) ? { x: (cursor.x - reg.x) * view.scale, y: (cursor.y - reg.y) * view.scale, size: arrowSize(view.scale) } : undefined
      const g = await input
        .grab({ x: reg.x, y: reg.y, w: reg.w, h: reg.h, key: o.key ?? '' }, { ow: Math.max(1, view.width), oh: Math.max(1, view.height), quality: QUALITY, skipSame: o.skipSame, reuseMs: o.reuseMs, maxBlackPct: BLACK_PCT, cursor: shown })
        .catch(() => undefined)
      const c = g?.changed
      const changed = c && c.w !== undefined ? { x: c.x as number, y: c.y as number, w: c.w, h: c.h as number } : undefined
      if (g?.same) return { jpeg: Buffer.alloc(0), view, same: true }
      if (!g?.jpeg) return fallback.grab(display, region, cursor, o)
      return { jpeg: Buffer.from(g.jpeg, 'base64'), view, changed }
    },
    mark: (key, r, reuseMs) => input.mark({ x: r.x, y: r.y, w: r.w, h: r.h, key }, reuseMs),
    settle: (key, r, t) => input.settle({ x: r.x, y: r.y, w: r.w, h: r.h, key }, t),
    spot: (key, r) => input.spot({ x: r.x, y: r.y, w: r.w, h: r.h, key })
  }
}
