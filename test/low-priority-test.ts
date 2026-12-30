// Sessions a chat started give way to other programs. That Windows hands the class down is looked at on real processes, two levels deep:
// the engine starts a shell, the shell starts the build. Run with: npm run test:low-priority
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-low-priority-'))
process.env.JOLTY_DATA_DIR = path.join(dir, 'data')
const { givesWay, giveWay, lowSpawner } = await import('../src/main/engines/priority')
const store = await import('../src/main/store')

after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = os.constants.priority
const windows = process.platform === 'win32'

/** waits for a line on its input (the engine's first message), then starts a child, which starts one too; the deepest first, each says its class */
const script = path.join(dir, 'tree.cjs')
fs.writeFileSync(script, `
const os = require('os'), { spawn, spawnSync } = require('child_process')
const depth = Number(process.argv[2])
const go = () => {
  if (depth) spawnSync(process.execPath, [__filename, String(depth - 1)], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
  console.log(depth + ':' + os.getPriority())
}
if (depth === 2) process.stdin.once('data', () => { go(); process.exit(0) })
else go()
`)

const classes = (child: ReturnType<typeof spawn>): Promise<Record<string, number>> =>
  new Promise((resolve, reject) => {
    let out = ''
    child.stdout!.on('data', (d) => (out += d))
    child.on('error', reject)
    child.on('close', () => resolve(Object.fromEntries(out.trim().split(/\s+/).map((l) => l.split(':')).map(([k, v]) => [k, Number(v)]))))
    child.stdin!.write('go\n')
  })

test('lowered right after its start, a process hands the class to what it starts and what that starts', { skip: !windows }, async () => {
  const low = lowSpawner()
  const child = low.spawn({ command: process.execPath, args: [script, '2'], cwd: dir, env: process.env, signal: new AbortController().signal })
  assert.deepEqual(await classes(child), { 0: PRIORITY_BELOW_NORMAL, 1: PRIORITY_BELOW_NORMAL, 2: PRIORITY_BELOW_NORMAL })
})

test('one that is left alone keeps the class this test has', async () => {
  const own = os.getPriority()
  assert.deepEqual(await classes(spawn(process.execPath, [script, '2'], { windowsHide: true })), { 0: own, 1: own, 2: own })
  if (own === PRIORITY_NORMAL) assert.notEqual(own, PRIORITY_BELOW_NORMAL)
})

test('what the process wrote to its error output is kept for the message about its end', async () => {
  const heard: string[] = []
  const low = lowSpawner((t) => heard.push(t))
  const child = low.spawn({ command: process.execPath, args: ['-e', 'console.error("cli_exit_cause=x"); console.error("no such conversation"); process.exit(3)'], env: process.env, signal: new AbortController().signal })
  const code = await new Promise((r) => child.on('close', r))
  assert.equal(code, 3)
  assert.equal(low.errors(), 'no such conversation')
  assert.match(heard.join(''), /no such conversation/)
})

test('an end by the signal of the engine reaches the process', async () => {
  const stop = new AbortController()
  const child = lowSpawner().spawn({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], env: process.env, signal: stop.signal })
  const gone = new Promise((r) => child.on('exit', r))
  child.on('error', () => {})
  stop.abort()
  await gone
})

test('only sessions a chat started, and only while the setting is on', () => {
  assert.equal(givesWay({}), false)
  assert.equal(givesWay({ parentId: 'lead' }), windows)
  store.saveSettings({ childLowPriority: false })
  assert.equal(givesWay({ parentId: 'lead' }), false)
  store.saveSettings({ childLowPriority: true })
  assert.equal(givesWay({ parentId: 'lead' }), windows)
})

test('a process that is gone already is no error', () => {
  giveWay(undefined)
  giveWay(2 ** 22 + 3)
})
