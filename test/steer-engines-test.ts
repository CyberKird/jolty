// A message written while a model works, through Jolty's main process with the real engines on mock models: Claude Code (the
// path of every endpoint too: NanoGPT, DeepSeek, Xiaomi, local), Codex, and OpenCode's side of the protocol (mock_acp).
// Also: a session started by a lead takes over the lead's computer switch, with the lead's own questions.
// Run with: npm run test:steer-engines   (starts its own mocks, needs python)
import './tmp-root.mjs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent, ChatItem } from '../src/shared/types'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-steer-'))
// not the connectors of this PC: they load when they like, and announce themselves in the middle of a conversation
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(pred: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms
  while (!pred()) {
    if (Date.now() > end) return check(false, `timeout: ${what}`)
    await pause(50)
  }
}
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => resolve(port))
    })
  })
}
async function mock(file: string, env: Record<string, string> = {}): Promise<string> {
  const port = await freePort()
  mocks.push(spawn('python', [path.resolve('test/mocks', file), String(port)], { env: { ...process.env, ...env }, stdio: 'ignore', windowsHide: true }))
  await pause(1200)
  return `http://127.0.0.1:${port}`
}
const statuses = (id: string): string[] => events.filter((e) => e.type === 'status' && e.sessionId === id).map((e) => (e as { status: string }).status)

app.whenReady().then(async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-steer-proj-'))
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const { nativeComputer } = await import('../src/main/computer/native')
  const store = await import('../src/main/store')
  // the switch alone is looked at: the helper that holds the real mouse and keyboard never starts
  nativeComputer.setEnabled = async () => undefined
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(e))
  const said = (id: string, kind: ChatItem['kind']): string => jolty.history(id).filter((i) => i.kind === kind).map((i) => ('text' in i ? i.text : '')).join('|')

  /** Two messages, the second in the middle of the first one's turn, a third after it: never an error, never idle in between. */
  async function talk(name: string, id: string, first: string, ready: () => boolean): Promise<void> {
    // like the chat window: a send that rejects is what shows "stopped with an error"
    const errors: string[] = []
    const send = (text: string): void => void jolty.sendMessage(id, text).catch((e) => errors.push(String(e)))
    send(first)
    await until(ready, 60000, `${name}: the first turn works`)
    send('STEER_ME please')
    await until(() => statuses(id).includes('idle'), 90000, `${name}: the turn ends`)
    await until(() => /\[steered\]/.test(said(id, 'assistant')), 30000, `${name}: the model read the second message`)
    await pause(1500)
    check(errors.length === 0, `${name}: nothing is refused (${errors.join(' ')})`)
    check(!statuses(id).includes('error'), `${name}: no error state (${statuses(id).join(', ')})`)
    // the chat's own view of it: running once, then over once
    const seen = statuses(id).filter((s, i, a) => s !== a[i - 1])
    check(seen.join() === 'running,idle', `${name}: shown as live from the first message to the last answer (${seen.join(', ')})`)
    send('and one more')
    await until(() => statuses(id).filter((s) => s === 'idle').length >= 2, 60000, `${name}: the next message is answered`)
    check(errors.length === 0 && statuses(id).at(-1) === 'idle', `${name}: the next message works like any other`)
    // Stop in the middle of a turn, then a new message
    const before = events.length
    send(first)
    await until(() => events.slice(before).some((e) => e.type === 'status' && e.sessionId === id && e.status === 'running'), 30000, `${name}: a turn to stop`)
    await pause(300)
    await jolty.interrupt(id)
    check(statuses(id).at(-1) === 'idle', `${name}: Stop stops`)
    send('after the stop')
    await until(() => said(id, 'user').endsWith('after the stop') && statuses(id).at(-1) === 'idle' && jolty.history(id).at(-1)?.kind !== 'user', 90000, `${name}: answers after a Stop`)
    check(errors.length === 0, `${name}: no error after a Stop (${errors.join(' ')})`)
  }
  const toolRuns = (id: string) => (): boolean => jolty.history(id).some((i) => i.kind === 'tool' && i.status === 'running')

  try {
    const anthropic = await mock('mock_anthropic.py')
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: anthropic, models: ['mock-model'], secret: 'sk-mock' })
    // an endpoint profile works in the real ~/.claude: here it gets a folder in the test's own data, so its conversations stay there
    store.saveProfiles(store.loadProfiles().map((p) => (p.id === claude.id ? { ...p, isDefaultDir: undefined } : p)))
    const c = await jolty.startSession({ profileId: claude.id, cwd: project, permissionMode: 'full' })
    await talk('Claude Code on an endpoint', c.id, 'RUN_TOOL BASH_CMD=sleep 4; echo done', toolRuns(c.id))

    const responses = await mock('mock_responses.py', { MOCK_RESPONSE_DELAY: '2' })
    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "${responses}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
    const x = await jolty.startSession({ profileId: codex.id, cwd: project, permissionMode: 'full', model: 'mock-model' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpc = await (jolty.codex as any).server(jolty.profile(codex.id)).get()
    const request = rpc.request.bind(rpc)
    const steered: string[] = []
    rpc.request = async (method: string, ...rest: unknown[]) => {
      const answer = await request(method, ...rest)
      if (method === 'turn/steer') steered.push(method)
      return answer
    }
    await talk('Codex', x.id, 'hello RUN_TOOL', () => statuses(x.id).includes('running') && Boolean(jolty.sessions().find((s) => s.id === x.id)?.engineSessionId))

    check(steered.length === 1, 'Codex: took the message into the running turn itself (turn/steer)')

    // node runs the file called "acp" in the working folder: a stand-in for opencode.exe that speaks like it
    fs.writeFileSync(path.join(project, 'acp'), `require(${JSON.stringify(path.resolve('test/mocks/mock_acp.cjs'))})`)
    process.chdir(project)
    process.env.MOCK_BUSY = 'refuse'
    store.saveSettings({ opencodePath: process.env.NODE_EXE || process.env.npm_node_execpath || 'node' })
    const opencode = jolty.profiles().find((p) => p.engine === 'opencode') ?? jolty.createProfile({ name: 'OpenCode', engine: 'opencode', auth: 'existing' })
    const o = await jolty.startSession({ profileId: opencode.id, cwd: project, permissionMode: 'full' })
    await talk('OpenCode', o.id, 'long tool 3000ms', toolRuns(o.id))

    // ---------------- computer access of a started session
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inner = jolty as any
    const start = async (lead: string): Promise<{ computer?: boolean; mode: string; each: boolean; note: string }> => {
      const { meta, note } = await inner.startChild(lead, { title: 'Job', brief: 'do it', isolate: false })
      const saved = jolty.sessions().find((s) => s.id === meta.id)!
      const cap = inner.computerCap(meta.id)
      return { computer: saved.computer, mode: cap?.mode ?? saved.permissionMode, each: cap?.askEach === true, note }
    }
    const remembered = (): boolean | undefined => store.loadSettings().lastComposer?.computer
    const lead = await jolty.startSession({ profileId: claude.id, cwd: project, permissionMode: 'auto' })
    const without = await start(lead.id)
    check(!without.computer, 'a lead without the computer gives none')
    await jolty.setComputer(lead.id, true)
    store.saveSettings({ lastComposer: { computer: false } })
    const auto = await start(lead.id)
    check(auto.computer === true, 'a session started by a lead with the computer has it too')
    check(auto.mode === 'auto' && !auto.each, `a lead that is asked per application passes that on, though the session itself asks nothing (${auto.mode})`)
    check(/computer tools/.test(auto.note), 'the lead is told so')
    check(remembered() === false, 'new chats of the user do not start with the computer because of it')
    await jolty.setPermissionMode(lead.id, 'ask')
    const manual = await start(lead.id)
    check(manual.computer === true && manual.each, 'under a lead in Manual mode every computer call is asked about')
    await jolty.setPermissionMode(lead.id, 'full')
    const full = await start(lead.id)
    check(full.mode === 'full' && !full.each, 'under a lead without questions there are none')
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED')
  await jolty.shutdown()
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  app.exit(failures ? 1 : 0)
})
