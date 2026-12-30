// The engines of sessions a chat started run below normal, down to the program a command of theirs starts, and the ones of the user's own
// chats do not: the real engines on mock models run a command that writes down the class it was given.
// Run with: npm run test:low-priority-engines   (starts its own mocks, needs python; Windows)
import './tmp-root.mjs'
import './no-dialogs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-low-engines-'))
process.env.JOLTY_DATA_DIR = data
process.env.JOLTY_CLAUDE_JSON = path.join(data, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

const mocks: ChildProcess[] = []
const taps: http.Server[] = []
let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })

/** The mock with a listener in front of it that keeps the body of every request. */
async function mock(file: string): Promise<{ url: string; bodies: Record<string, unknown>[] }> {
  const port = await freePort()
  mocks.push(spawn('python', [path.resolve('test/mocks', file), String(port)], { stdio: 'ignore', windowsHide: true }))
  await pause(1200)
  const bodies: Record<string, unknown>[] = []
  const tap = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d: Buffer) => parts.push(d))
    req.on('end', () => {
      const body = Buffer.concat(parts)
      try {
        bodies.push(JSON.parse(body.toString('utf8')))
      } catch {
        /* no JSON: a GET */
      }
      const on = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode ?? 500, r.headers)
        r.pipe(res)
      })
      on.on('error', () => res.destroy())
      on.end(body)
    })
  })
  await new Promise<void>((r) => tap.listen(0, '127.0.0.1', r))
  taps.push(tap)
  return { url: `http://127.0.0.1:${(tap.address() as net.AddressInfo).port}`, bodies }
}

void app.whenReady().then(async () => {
  const { Jolty } = await import('../src/main/jolty')
  const store = await import('../src/main/store')
  const jolty = new Jolty(() => undefined)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inside = jolty as any
  try {
    const a = await mock('mock_anthropic.py')
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: a.url, models: ['claude-opus-5-5'], secret: 'sk-mock' })
    const x = await mock('mock_responses.py')
    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    store.saveProfiles(store.loadProfiles().map((p) => ({ ...p, isDefaultDir: undefined })))
    const dir = path.join(data, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "gpt-5.1-codex"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "${x.url}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
    const work = path.join(data, 'work').replace(/\\/g, '/')
    fs.mkdirSync(work)
    // the program a command starts, and one it starts itself
    fs.writeFileSync(path.join(work, 'tree.cjs'), `const os = require('os'), fs = require('fs'), { spawnSync } = require('child_process')
const [file, depth] = process.argv.slice(2)
if (depth !== '0') spawnSync(process.execPath, [__filename, file, '0'], { windowsHide: true, stdio: 'ignore' })
fs.appendFileSync(file, os.getPriority() + ' ')
`)
    const { PRIORITY_BELOW_NORMAL: low } = os.constants.priority
    const own = os.getPriority()
    let n = 0
    /** what the command's program and its child say, in a session a chat started or in one of the user */
    const run = async (profileId: string, parentId: string | undefined): Promise<string> => {
      const file = `${work}/said-${n++}.txt`
      const meta = await jolty.startSession({ profileId, cwd: work, permissionMode: 'full' } as never)
      if (parentId) {
        Object.assign(meta, { parentId })
        inside.saveMeta(meta)
      }
      const command = `node ${work}/tree.cjs ${file} 1`
      const claudes = profileId === claude.id
      await jolty.sendMessage(meta.id, `RUN_MCP=${claudes ? 'Bash' : 'SHELL'} MCP_ARGS=${JSON.stringify(claudes ? { command, description: 'x' } : { cmd: command, command })}`)
      const read = (): string => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '')
      for (let i = 0; i < 300 && read().split(' ').length < 2; i++) await pause(200)
      if (!read()) console.log(JSON.stringify(inside.transcript(meta.id)).slice(-1500))
      return read()
    }
    if (own === low) console.log('NOTE  this test runs below normal itself, so a normal one cannot be told apart')
    for (const [id, what] of [[claude.id, 'Claude Code'], [codex.id, 'Codex']] as const) {
      const mine = await run(id, undefined)
      const started = await run(id, 'lead')
      check(mine === `${own} ${own}`, `${what}, a chat of the user: ${mine}`)
      check(started === `${low} ${low}`, `${what}, a session a chat started: ${started}`)
      store.saveSettings({ childLowPriority: false })
      const off = await run(id, 'lead')
      check(off === `${own} ${own}`, `${what}, started with the setting off: ${off}`)
      store.saveSettings({ childLowPriority: undefined })
    }
    const servers = inside.driver('codex').servers as Map<string, { rpc?: { exited: boolean } }>
    check(servers.size === 2 && [...servers.values()].every((v) => v.rpc && !v.rpc.exited), `Codex has one server for each class: ${[...servers.keys()].length}`)
    inside.driver('codex').reset(codex.id)
    check(servers.size === 0, 'both go when the profile is reset')
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED')
  await jolty.shutdown()
  for (const t of taps) {
    t.closeAllConnections()
    t.close()
  }
  for (const m of mocks) m.kill()
  process.chdir(os.tmpdir())
  await pause(2000)
  try {
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  } catch {
    console.log(`left behind: ${data}`)
  }
  app.exit(failures ? 1 : 0)
})
