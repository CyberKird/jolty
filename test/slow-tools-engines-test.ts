// A tool of Jolty that answers late (wait_for_sessions waits for minutes), called by real engines on mock models: the answer has to arrive.
// Claude Code gives a remote server 60 seconds to begin its answer unless the server's entry says otherwise.
// Run with: npm run test:slow-tools-engines   (starts its own mocks, needs python; takes as long as SLOW_SECONDS says, 75 by default;
// SLOW_SECONDS=330 also needs TEST_LIMIT_S=900)
import './tmp-root.mjs'
import './no-dialogs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent } from '../src/shared/types'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-slow-tools-')))
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_TEST = '1'
for (const d of ['data', 'home', 'project']) fs.mkdirSync(path.join(root, d))
process.env.JOLTY_CLAUDE_JSON = path.join(root, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')
app.setPath('userData', path.join(root, 'electron'))

const seconds = (process.env.SLOW_SECONDS || '75').split(',').map(Number)
const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
let failures = 0
const check = (ok: boolean, what: string): void => {
  fs.writeSync(1, `${ok ? 'PASS' : 'FAIL'}  ${what}\n`)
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
const mock = (file: string, port: number): void => void mocks.push(spawn(process.platform === 'win32' ? 'python' : 'python3', [path.resolve('test/mocks', file), String(port)], { stdio: 'ignore', windowsHide: true }))

void app.whenReady().then(async () => {
  process.env.USERPROFILE = process.env.HOME = path.join(root, 'home')
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  const [claudePort, codexPort] = [await freePort(), await freePort()]
  mock('mock_anthropic.py', claudePort)
  mock('mock_responses.py', codexPort)
  await pause(1200)
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(e))
  const cwd = path.join(root, 'project')
  // how long the tool takes, by the chat that calls it
  const takes = new Map<string, number>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(jolty as any).waitIdle = (_ids: string[], _ms: number, sid: string) => pause((takes.get(sid) ?? 0) * 1000)
  try {
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${claudePort}`, models: ['mock-model'], secret: 'sk-mock' })
    store.saveProfiles(store.loadProfiles().map((x) => (x.id === claude.id ? { ...x, isDefaultDir: undefined } : x)))
    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${codexPort}/v1"`, 'wire_api = "responses"', 'supports_websockets = false'].join('\n') + '\n')
    store.saveSettings({ ...store.loadSettings(), learningLoop: false })
    const one = async (name: string, profileId: string, prefix: string, secs: number): Promise<void> => {
      const base = { profileId, cwd, model: 'mock-model', permissionMode: 'full' as const }
      const lead = (await jolty.startSession({ ...base, title: `${name} ${secs}` })).id
      const kid = await jolty.startSession({ ...base, title: 'Kid' })
      store.saveSessions(store.loadSessions().map((s) => (s.id === kid.id ? { ...s, parentId: lead } : s)))
      takes.set(lead, secs)
      await pause(500)
      const t = Date.now()
      const from = events.length
      await jolty.sendMessage(lead, `Go on. RUN_MCP=${prefix}wait_for_sessions MCP_ARGS={}`)
      while (!events.slice(from).some((e) => e.type === 'status' && e.sessionId === lead && e.status !== 'running') && Date.now() - t < (secs + 60) * 1000) await pause(200)
      const out = jolty.history(lead).filter((i) => i.kind === 'tool').map((i) => (i.kind === 'tool' ? String(i.output ?? '') : '')).join('\n')
      check(/Kid/.test(out), `${name}, an answer after ${secs} s: ${out.replace(/\s+/g, ' ').slice(0, 120)}${events.slice(from).map((e) => (e.type === 'status' && e.sessionId === lead && e.error ? ` ERROR ${e.error}` : '')).join('')} (${Math.round((Date.now() - t) / 1000)} s)`)
    }
    await Promise.all(seconds.flatMap((s) => [one('Claude Code', claude.id, 'mcp__jolty__', s), one('Codex', codex.id, '', s)]))
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  fs.writeSync(1, failures ? `\n${failures} FAILED\n` : '\nALL PASSED\n')
  await jolty.shutdown()
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  process.chdir(os.tmpdir())
  await pause(500)
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    /* an engine still closes: the folder is a temporary one */
  }
  app.exit(failures ? 1 : 0)
})
