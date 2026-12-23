// Where the strip under a maximized window goes (src/main/edge-strip.ts), from the sizes Electron reports.
import test from 'node:test'
import assert from 'node:assert/strict'
import { openEdge } from '../src/main/edge-strip'

const SCALES = [1, 1.1, 1.25, 1.35, 1.5, 1.75, 2, 2.25, 2.5, 3]
/** what Electron says of a page and a monitor with these real pixels: sizes in DIP are rounded up */
const at = (scale: number, w: number, h: number, short: { w?: number; h?: number; bar?: number } = {}) => {
  const up = (px: number): number => Math.ceil(px / scale - 0.001)
  const [x, y] = [1706, 0]
  const bar = short.bar ?? 0
  const display = { x, y, width: up(w), height: up(h) }
  return openEdge({ x, y, width: up(w - (short.w ?? 0)), height: up(h - bar - (short.h ?? 0)) }, { ...display, height: up(h - bar) }, display, scale)
}
const each = (run: (scale: number, where: string) => void): void => SCALES.forEach((s) => run(s, `${s * 100}%`))

for (const [w, h] of [[3840, 2160], [2560, 1440], [1920, 1080], [2560, 1600], [3440, 1440], [1366, 768], [1680, 1050]]) {
  test(`${w}x${h}: the two rows a hidden taskbar leaves are covered, and little of the page`, () => {
    each((s, where) => {
      const open = at(s, w, h, { h: 2 })
      assert.ok(open, `${where}: found`)
      assert.ok(open.y * s <= h - 2 + 0.01 && (open.y + open.height) * s >= h - 0.01, `${where}: both rows, ${open.y * s} to ${(open.y + open.height) * s}`)
      assert.ok(open.y * s > h - 2.01 - s, `${where}: from ${open.y * s}`)
      assert.ok(open.width * s >= w - 0.01, `${where}: ${open.width * s} wide`)
    })
  })
  test(`${w}x${h}: the same at the right side, up to 200%`, () => {
    each((s, where) => {
      if (s > 2) return
      const open = at(s, w, h, { w: 2 })
      assert.ok(open, `${where}: found`)
      assert.ok((open.x - 1706) * s <= w - 2 + 0.01 && (open.x - 1706 + open.width) * s >= w - 0.01, where)
      assert.ok(open.height * s >= h - 0.01, where)
    })
  })
  test(`${w}x${h}: a page that reaches every edge, or stands on a taskbar, gets no strip`, () => {
    each((s, where) => {
      if (s <= 2) assert.equal(at(s, w, h), undefined, `${where}: whole`)
      assert.equal(at(s, w, h, { bar: Math.round(48 * s) }), undefined, `${where}: taskbar`)
    })
  })
}

test('a taskbar at the top or the left', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1440 }
  assert.deepEqual(openEdge({ x: 0, y: 1, width: 2560, height: 1439 }, area, area, 1.5), { x: 0, y: 0, width: 2560, height: 2 })
  assert.deepEqual(openEdge({ x: 1, y: 0, width: 2559, height: 1440 }, area, area, 1.5), { x: 0, y: 0, width: 2, height: 1440 })
})
test('the 4K screen at 150% it was reported on', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1440 }
  assert.deepEqual(openEdge({ ...area, height: 1439 }, area, area, 1.5), { x: 0, y: 1438, width: 2560, height: 2 })
})
