// Where the time of computer use goes, on this very PC, without touching it: the real helper only looks (screen, windows, controls,
// nothing is played, focused or started). Not part of npm test: npm run test:computer-timing. Prints medians in milliseconds.
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { compileHelper } from '../src/main/computer/helper'
import { fitScale } from '../src/main/computer/geometry'

/** the only commands this script may send: they read */
const READS = new Set(['hello', 'state', 'idle', 'windows', 'windowAt', 'elementAt', 'focused', 'uitree', 'element', 'find', 'grab', 'mark', 'settle', 'spot', 'forget', 'warm'])

async function main(): Promise<void> {
  const exe = await compileHelper(path.join(os.tmpdir(), 'jolty-computer-timing'))
  const t0 = performance.now()
  const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const wait = new Map<number, (v: Record<string, never>) => void>()
  let buf = '', seq = 0
  child.stdout.setEncoding('utf8').on('data', (d: string) => {
    buf += d
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i))
      wait.get(m.id)?.(m)
    }
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = (cmd: string, o: Record<string, unknown> = {}): Promise<any> => {
    if (!READS.has(cmd)) throw new Error(`${cmd} is not a read`)
    return new Promise((r) => (wait.set(++seq, r), child.stdin.write(JSON.stringify({ id: seq, cmd, ...o }) + '\n')))
  }
  const time = async (label: string, n: number, f: () => Promise<unknown>): Promise<void> => {
    const ts: number[] = []
    for (let i = 0; i < n; i++) {
      const t = performance.now()
      await f()
      ts.push(performance.now() - t)
    }
    const first = ts[0]
    ts.sort((a, b) => a - b)
    console.log(`${label.padEnd(58)} first ${first.toFixed(1).padStart(7)}   median ${ts[n >> 1].toFixed(1).padStart(7)}   max ${ts[n - 1].toFixed(1).padStart(7)}`)
  }
  try {
    const hi = await call('hello')
    console.log(`helper up in ${(performance.now() - t0).toFixed(0)} ms, version ${hi.version}, desktop ${JSON.stringify(hi.virtual)}`)
    if (process.argv.includes('--warm')) await Promise.all([call('warm'), call('warm', { looks: 1 })]).then(() => console.log(`warm after ${(performance.now() - t0).toFixed(0)} ms`))
    const W = Number(process.env.W || 3840), H = Number(process.env.H || 2160), k = fitScale(W, H)
    const at = { x: 0, y: 0, w: W, h: H, key: 't' }
    const pic = { ...at, ow: Math.round(W * k), oh: Math.round(H * k), quality: 82, maxBlackPct: 60 }
    console.log(`--- looking, ${W}x${H} -> ${pic.ow}x${pic.oh}`)
    await time('grab: capture, compare, shrink, jpeg', 12, () => call('grab', pic))
    const g = await call('grab', pic)
    console.log(`    jpeg ${Math.round((g.jpeg.length * 3) / 4 / 1024)} kB`)
    await time('mark: capture and signature', 12, () => call('mark', at))
    await time('grab again within 80 ms (picture reused)', 8, async () => (await call('mark', at), call('grab', { ...pic, reuseMs: 200 })))
    await time('grab, nothing changed (skipSame)', 8, () => call('grab', { ...pic, skipSame: 1 }))
    await time('spot 60x30', 12, () => call('spot', { x: 900, y: 600, w: 60, h: 30, key: 't' }))
    const still = { ...at }
    for (const [name, t] of [['act', { minMs: 200, quietMs: 100, hopeMs: 700, maxMs: 1500 }], ['step', { minMs: 120, quietMs: 70, hopeMs: 300, maxMs: 1000 }], ['opened', { minMs: 250, quietMs: 200, hopeMs: 900, maxMs: 3000 }], ['skydive act', { minMs: 80, quietMs: 80, hopeMs: 700, maxMs: 1200, pollMs: 8 }]] as const) {
      await call('mark', still)
      await time(`settle ${name}, on whatever the screen does now`, 3, () => call('settle', { ...still, ...t }))
    }
    console.log('--- windows and controls')
    await time('idle', 20, () => call('idle'))
    await time('state', 20, () => call('state'))
    await time('windows', 10, () => call('windows'))
    await time('windowAt', 20, () => call('windowAt', { x: 800, y: 600 }))
    await time('focused', 5, () => call('focused'))
    await time('elementAt', 5, () => call('elementAt', { x: 800, y: 600 }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = (await call('windows')).value.filter((w: any) => !w.minimized).slice(0, 5)
    for (const w of list) {
      let n = 0
      await time(`uitree 150 of ${w.exe}`, 3, async () => (n = (await call('uitree', { hwnd: w.hwnd, maxNodes: 150, maxDepth: 14, key: 't' })).nodes.length))
      await time(`find by name in ${w.exe} (${n} controls)`, 3, () => call('find', { hwnd: w.hwnd, name: 'no such control' }))
    }
    await time('element (one control again)', 5, () => call('element', { key: 't', ref: 1 }))
    // what a click asks for at once: the name under the pointer and the mark before the press
    await time('elementAt and mark together', 6, () => Promise.all([call('elementAt', { x: 800, y: 600 }), call('mark', at)]))
  } finally {
    child.stdin.end()
    child.kill()
  }
}
void main()
