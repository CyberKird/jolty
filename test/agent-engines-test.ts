// Agents started by the real Claude Code and Codex on mock models: the card's data from start to end, in the saved chat, and an approval an
// agent asks for reaching the user. Run with: npm run test:agent-engines (starts its own mocks, needs python; own data folder and home)
import './tmp-root.mjs'
import './no-dialogs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent, ChatItem } from '../src/shared/types'

type Tool = Extract<ChatItem, { kind: 'tool' }>
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-agenteng-')))
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_TEST = '1'
for (const d of ['data', 'home', 'project']) fs.mkdirSync(path.join(root, d))
process.env.JOLTY_CLAUDE_JSON = path.join(root, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')
app.setPath('userData', path.join(root, 'electron'))
const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
let failures = 0
const say = (s: string): void => void fs.writeSync(1, `${s}\n`)
const check = (ok: boolean, what: string): void => {
  say(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const freePort = (): Promise<number> => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)) })
})
const mock = (file: string, port: number): void => void mocks.push(spawn(process.platform === 'win32' ? 'python' : 'python3', [path.resolve('test/mocks', file), String(port), path.join(root, `${file}.log`)], { stdio: 'ignore', windowsHide: true, env: { ...process.env, MOCK_RESPONSE_DELAY: '0.4' } }))

app.whenReady().then(async () => {
  process.env.USERPROFILE = process.env.HOME = path.join(root, 'home')
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  const [cp, xp] = [await freePort(), await freePort()]
  mock('mock_anthropic.py', cp)
  mock('mock_responses.py', xp)
  await pause(1200)
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(structuredClone(e)))
  const until = async (ok: () => boolean, what: string, ms = 60000): Promise<void> => {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) return check(false, `timeout: ${what}`)
      await pause(50)
    }
  }
  const card = (id: string): Tool | undefined => jolty.history(id).find((x): x is Tool => x.kind === 'tool' && x.name === 'Agent')
  const cwd = path.join(root, 'project')
  try {
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${cp}`, models: ['mock-model'], secret: 'sk-mock' })
    store.saveProfiles(store.loadProfiles().map((x) => (x.id === claude.id ? { ...x, isDefaultDir: undefined } : x)))
    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${xp}/v1"`, 'wire_api = "responses"', 'supports_websockets = false'].join('\n') + '\n')
    store.saveSettings({ learningLoop: false })

    for (const background of [false, true]) {
      const args = JSON.stringify({ description: 'Check it', subagent_type: 'general-purpose', prompt: 'Look around RUN_TOOL', run_in_background: background })
      const { id } = await jolty.startSession({ profileId: claude.id, cwd, model: 'mock-model', permissionMode: 'ask', title: 'Agents' })
      await jolty.sendMessage(id, `RUN_MCP=Agent MCP_ARGS=${args}`)
      const who = `claude ${background ? 'background' : 'foreground'}`
      const ask = (): Extract<ChatEvent, { type: 'permission' }> | undefined => events.find((e): e is Extract<ChatEvent, { type: 'permission' }> => e.type === 'permission' && e.sessionId === id)
      await until(() => Boolean(ask()) || (card(id)?.agent?.state ?? 'running') !== 'running', `${who}: asks or ends`)
      const r = ask()
      if (r) {
        check(r.request.agent === card(id)?.agent?.key && Boolean(r.request.agent), `${who}: the approval says which agent asks (${r.request.agent})`)
        jolty.respond(id, r.request.id, 'allow')
      } else say(`      ${who}: nothing asked`)
      await until(() => card(id)?.agent?.state === 'done', `${who}: done`)
      say(`      ${JSON.stringify(card(id)?.agent)}`)
      const n = card(id)?.agent
      check(Boolean(n?.key && n.startedAt && n.endedAt && n.tokens && n.tools), `${who}: id, times, tokens and steps are on the call`)
      if (background) check(Boolean(n?.answer), `${who}: its last words are kept`)
      check(!jolty.history(id).some((x) => x.kind === 'assistant' && /Rulez comanda/.test(x.text)), `${who}: its words are not in the chat`)
      await jolty.interrupt(id)
    }

    const { id } = await jolty.startSession({ profileId: codex.id, cwd, model: 'mock-model', permissionMode: 'ask', title: 'Agents' })
    await jolty.sendMessage(id, 'go RUN_MCP=spawn_agent MCP_ARGS={"message":"Check the report RUN_TOOL"}')
    const ask = (): Extract<ChatEvent, { type: 'permission' }> | undefined => events.find((e): e is Extract<ChatEvent, { type: 'permission' }> => e.type === 'permission' && e.sessionId === id)
    await until(() => Boolean(ask()), 'codex: the agent asks')
    check(Boolean(ask()?.request.agent) && ask()?.request.agent === card(id)?.agent?.key, 'codex: an approval of an agent reaches the user, marked')
    if (ask()) jolty.respond(id, ask()!.request.id, 'allow')
    await until(() => card(id)?.agent?.state === 'done', 'codex: done')
    say(`      ${JSON.stringify(card(id)?.agent)}`)
    const n = card(id)?.agent
    check(Boolean(n?.model && n.tokens && n.tools && n.answer && n.endedAt), 'codex: model, tokens, steps and answer are on the call')
    const did = await jolty.agentItems(id, n?.key ?? '')
    check(did.some((x) => x.kind === 'tool') && did.some((x) => x.kind === 'assistant'), `codex: what it did can be opened (${did.map((x) => x.kind).join()})`)
    check((await jolty.agentItems(id, 'another-thread')).length === 0, 'codex: a thread that is not of this chat is not read')
  } catch (e) {
    say(String((e as Error).stack))
    failures++
  }
  await Promise.race([jolty.shutdown(), pause(8000)])
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  await pause(1500)
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }) } catch { say(`left behind: ${root}`) }
  say(failures ? `${failures} FAILED` : 'all passed')
  app.exit(failures ? 1 : 0)
})
