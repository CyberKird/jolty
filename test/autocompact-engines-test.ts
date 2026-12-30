// The autocompact setting on the real engines with mock models: Claude Code says itself whether it compacts and at how many tokens, before
// and after the setting changes, in a running process and in a new one. Codex gets its limit in the thread's config.
// Run with: npm run test:autocompact-engines   (starts its own mocks, needs python)
import './tmp-root.mjs'
import './no-dialogs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent } from '../src/shared/types'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-autocompact-'))
process.env.JOLTY_DATA_DIR = data
process.env.JOLTY_CLAUDE_JSON = path.join(data, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')
const project = path.join(data, 'project')
fs.mkdirSync(project)

const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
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
async function mock(file: string): Promise<string> {
  const port = await freePort()
  mocks.push(spawn('python', [path.resolve('test/mocks', file), String(port)], { stdio: 'ignore', windowsHide: true }))
  await pause(1200)
  return `http://127.0.0.1:${port}`
}

void app.whenReady().then(async () => {
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(e))
  const turn = async (id: string, text: string): Promise<void> => {
    const from = events.length
    await jolty.sendMessage(id, text)
    const end = Date.now() + 60_000
    while (!events.slice(from).some((e) => e.type === 'status' && e.sessionId === id && e.status !== 'running')) {
      if (Date.now() > end) throw new Error(`no answer to "${text}"`)
      await pause(50)
    }
  }
  const set = async (patch: Record<string, unknown>): Promise<void> => {
    store.saveSettings(patch as never)
    await jolty.autoCompactChanged()
  }
  try {
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: await mock('mock_anthropic.py'), models: ['claude-opus-5-5'], secret: 'sk-mock' })
    store.saveProfiles(store.loadProfiles().map((p) => (p.id === claude.id ? { ...p, isDefaultDir: undefined } : p)))
    const c = await jolty.startSession({ profileId: claude.id, cwd: project, permissionMode: 'full', model: 'claude-opus-5-5' })
    const cold = await jolty.autoCompact(c.id)
    check(cold.enabled && !cold.live && cold.at === undefined, `before the engine runs: on, no made-up number (${JSON.stringify(cold)})`)
    await turn(c.id, 'hello')
    const own = await jolty.autoCompact(c.id)
    check(own.live && own.enabled && Boolean(own.at), `nothing chosen: Claude Code compacts by itself in Jolty's SDK session, at ${own.at}`)
    await set({ autoCompactWindow: 200_000 })
    await turn(c.id, 'hello again')
    const small = await jolty.autoCompact(c.id)
    check(small.live && small.enabled && small.at! < 200_000 && small.at! > 100_000, `200k counts from the next message of an open chat: at ${small.at}`)
    await set({ autoCompact: false })
    const off = await jolty.autoCompact(c.id)
    check(off.live && !off.enabled && off.at === undefined, 'off reaches the running process')
    await set({ autoCompact: true, autoCompactWindow: undefined })
    await turn(c.id, 'and again')
    const back = await jolty.autoCompact(c.id)
    check(back.enabled && back.at === own.at, `on and recommended again: back at ${back.at}`)
    // a threshold of its own, on the same general setting: this chat takes it, another one does not
    const other = await jolty.startSession({ profileId: claude.id, cwd: project, permissionMode: 'full', model: 'claude-opus-5-5' })
    await turn(other.id, 'hello')
    await jolty.setAutoCompactWindow(c.id, 200_000)
    await turn(c.id, 'mine alone')
    await turn(other.id, 'as before')
    const [mine, theirs] = [await jolty.autoCompact(c.id), await jolty.autoCompact(other.id)]
    check(mine.at === small.at && theirs.at === own.at, `a threshold of one chat: ${mine.at} there, ${theirs.at} in the other`)
    check(store.loadSessions().find((m) => m.id === c.id)?.autoCompactWindow === 200_000, 'and it is saved with the chat')
    await jolty.setAutoCompactWindow(c.id, null)
    await turn(c.id, 'general again')
    check((await jolty.autoCompact(c.id)).at === own.at, 'null: the general one again')
    check(await jolty.setAutoCompactWindow(c.id, 5).then(() => false, () => true), 'a size the engines refuse is refused')
    // a started session: the setting for those
    store.saveSessions(store.loadSessions().map((m) => (m.id === other.id ? { ...m, parentId: c.id } : m)))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(jolty as any).live.get(other.id).meta.parentId = c.id
    await set({ childAutoCompactWindow: 200_000 })
    await turn(other.id, 'as a worker')
    await turn(c.id, 'as its lead')
    const [kid, lead] = [await jolty.autoCompact(other.id), await jolty.autoCompact(c.id)]
    check(kid.at === small.at && lead.at === own.at, `the threshold of started sessions: ${kid.at}, their lead keeps ${lead.at}`)
    await set({ childAutoCompactWindow: undefined })
    await set({ autoCompact: false })
    const n = await jolty.startSession({ profileId: claude.id, cwd: project, permissionMode: 'full', model: 'claude-opus-5-5' })
    await turn(n.id, 'hello')
    check(!(await jolty.autoCompact(n.id)).enabled, 'a new process starts with it off')
    await set({ autoCompact: undefined, autoCompactWindow: undefined })

    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(data, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "${await mock('mock_responses.py')}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
    const x = await jolty.startSession({ profileId: codex.id, cwd: project, permissionMode: 'full', model: 'mock-model' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpc = await (jolty.codex as any).server(jolty.profile(codex.id)).get()
    const request = rpc.request.bind(rpc)
    const limits: unknown[] = []
    rpc.request = (method: string, params: { config?: Record<string, unknown> }, ...rest: unknown[]) => {
      if (method === 'thread/start' || method === 'thread/resume') limits.push(params.config?.model_auto_compact_token_limit)
      return request(method, params, ...rest)
    }
    await turn(x.id, 'hello')
    await set({ autoCompactWindow: 100_000 })
    await turn(x.id, 'and again')
    check(limits.length === 2 && limits[0] === undefined && limits[1] === 100_000, `Codex: its own limit first, then the chosen one with the next message (${JSON.stringify(limits)})`)
    const s = await jolty.autoCompact(x.id)
    check(s.control === 'size' && s.enabled, 'Codex: said to be always on')
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED')
  await jolty.shutdown()
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  process.chdir(os.tmpdir())
  await pause(3000)
  try {
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  } catch {
    console.log(`left behind: ${data}`)
  }
  app.exit(failures ? 1 : 0)
})
