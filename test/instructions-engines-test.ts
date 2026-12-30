// The user's instructions for every conversation, through Jolty's main process with the real engines on mock models: they are in what the
// model is sent, a change reaches a chat that is open already, and nothing is left of them once they are cleared. A small recorder sits in
// front of each mock model and keeps the requests as they were sent.
// Run with: npm run test:instructions-engines   (needs python; OpenCode only when it is installed)
import './tmp-root.mjs'
import { app, dialog } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'
import type { GeminiBrowser, GeminiPage } from '../src/main/engines/gemini-web'
import { ACCOUNT_SCRIPT, ATTACHED_SCRIPT, MENU_SCRIPT, PAGE_LIB, SEND_SCRIPT, STATE_SCRIPT } from '../src/main/engines/gemini-page'
import type { ChatEvent } from '../src/shared/types'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-instreng-'))
const home = path.join(root, 'home')
const realHome = os.homedir()
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_TEST = '1'
process.env.JOLTY_CLAUDE_JSON = path.join(root, 'no-connectors.json')
for (const d of ['data', 'home', 'project']) fs.mkdirSync(path.join(root, d))
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')
// an error is written down and ends the run, instead of a dialog on the desktop
const crash = (e: unknown): void => {
  console.error(e)
  app.exit(1)
}
process.on('uncaughtException', crash)
process.on('unhandledRejection', crash)
dialog.showErrorBox = (title, content) => crash(`${title}: ${content}`)
app.setPath('userData', path.join(root, 'electron'))

const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
const servers: http.Server[] = []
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

/** A mock model with a recorder in front of it: the address for the engine, and the bodies it was sent. */
async function recorded(script: string): Promise<{ port: number; bodies: string[] }> {
  const behind = await freePort()
  mocks.push(spawn(process.platform === 'win32' ? 'python' : 'python3', [path.resolve('test/mocks', script), String(behind), path.join(root, `${script}.log`)], { stdio: 'ignore', windowsHide: true }))
  const bodies: string[] = []
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (d: Buffer) => parts.push(d))
    req.on('end', () => {
      const body = Buffer.concat(parts)
      if (body.length) bodies.push(body.toString('utf8'))
      const on = http.request({ host: '127.0.0.1', port: behind, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode || 502, r.headers)
        r.pipe(res)
      })
      on.on('error', () => res.destroy())
      on.end(body)
    })
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { port: (server.address() as net.AddressInfo).port, bodies }
}

/** A gemini.google.com that answers every message with "ok" and keeps what was typed. */
function geminiPage(typed: string[]): GeminiPage {
  let responses = 1
  return {
    async eval<T>(s: string): Promise<T> {
      const answer = (): unknown => {
        if (s === ACCOUNT_SCRIPT) return { composer: true, signIn: false }
        if (s === MENU_SCRIPT) return { ok: false }
        if (s === ATTACHED_SCRIPT) return { count: 0, loading: 0 }
        if (s === SEND_SCRIPT) {
          responses++
          return { ok: true }
        }
        if (s === STATE_SCRIPT || s.includes('__joltyGemini.next(')) return { responses, busy: false, stop: false, markdown: 'ok', composer: true, url: 'https://gemini.google.com/app/77f449cd2727dd08' }
        if (s !== PAGE_LIB && s.includes('rich-textarea .ql-editor') && s.includes('const t =')) {
          typed.push(/const t = (.*)/.exec(s)![1])
          return { ok: true }
        }
        return true
      }
      return answer() as T
    },
    upload: async () => undefined,
    dispose: async () => undefined
  }
}

app.whenReady().then(async () => {
  // not before Electron is up: it does not start in a home that has no profile folders
  process.env.USERPROFILE = process.env.HOME = home
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  const { HERMES } = await import('../src/main/engines/acp-agent')
  const { JsonRpcProcess } = await import('../src/main/engines/jsonrpc')
  const project = path.join(root, 'project')
  const [claude, codex, chat] = [await recorded('mock_anthropic.py'), await recorded('mock_responses.py'), await recorded('mock_chat.py')]
  await pause(1200)
  await nativeBrowser.start()
  const hermesSaw: string[] = []
  HERMES.launch = () => {
    const rpc = new JsonRpcProcess(process.env.npm_node_execpath || 'node', [path.resolve('test/mocks/mock_acp.cjs')], { ...process.env } as Record<string, string>, { jsonrpc: true, label: 'Hermes' })
    const ask = rpc.request.bind(rpc) as typeof rpc.request
    rpc.request = ((method: string, params?: unknown, ms?: number) => {
      if (method === 'session/prompt') hermesSaw.push(JSON.stringify(params))
      return ask(method, params as never, ms)
    }) as typeof rpc.request
    return rpc
  }
  const jolty = new Jolty((e) => events.push(e))
  const say = async (id: string, text: string): Promise<void> => {
    const from = events.length
    await jolty.sendMessage(id, text)
    const end = Date.now() + 90000
    while (!events.slice(from).some((e) => e.type === 'status' && e.sessionId === id && e.status !== 'running')) {
      if (Date.now() > end) return check(false, `timeout: ${text}`)
      await pause(50)
    }
    await pause(300)
  }
  /** What the model was sent for a message: only the requests that carry it (engines also ask for titles and the like). */
  const sent = async (bodies: string[], id: string, text: string): Promise<string> => {
    const from = bodies.length
    await say(id, text)
    return bodies.slice(from).filter((b) => b.includes(text)).at(-1) ?? ''
  }
  const RULES = ['RULE-ONE: be brief', 'RULE-TWO: answer in one line']
  /** The same for each engine: the first message has them, the next one does not repeat them, a change comes after the old ones, and taking them back is told. */
  const follows = async (name: string, bodies: string[], start: () => Promise<{ id: string }>): Promise<void> => {
    const count = (body: string, what: string): number => body.split(what).length - 1
    store.saveSettings({ globalInstructions: RULES[0] })
    const { id } = await start()
    const first = await sent(bodies, id, 'question alpha')
    check(count(first, 'RULE-ONE') === 1, `${name}: the first message carries them`)
    const again = await sent(bodies, id, 'question beta')
    check(count(again, 'RULE-ONE') <= 1, `${name}: the second does not repeat them`)
    store.saveSettings({ globalInstructions: RULES[1] })
    const changed = await sent(bodies, id, 'question gamma')
    check(changed.includes('RULE-TWO') && (/They replace the ones/.test(changed) || changed.lastIndexOf('RULE-TWO') > changed.lastIndexOf('RULE-ONE')), `${name}: a change reaches the open chat with its next message`)
    store.saveSettings({ globalInstructions: undefined })
    const cleared = await sent(bodies, id, 'question delta')
    check(/no longer apply|user_instructions/.test(cleared) && cleared.lastIndexOf('question gamma') < cleared.lastIndexOf('question delta'), `${name}: taking them back is told too`)
    const none = await sent(bodies, (await start()).id, 'question omega')
    check(none !== '' && !/RULE-|user_instructions|no longer apply/.test(none), `${name}: a new chat has nothing of them`)
  }

  try {
    // an API key at a provider, and a model on this PC: both run on Claude Code
    for (const [name, local] of [['API key profile', false], ['local model', true]] as const) {
      const p = jolty.createProfile({ name, engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${claude.port}`, models: ['mock-model'], secret: 'sk-mock', ...(local ? { local } : {}) })
      store.saveProfiles(store.loadProfiles().map((x) => (x.id === p.id ? { ...x, isDefaultDir: undefined } : x)))
      await follows(`Claude Code, ${name}`, claude.bodies, () => jolty.startSession({ profileId: p.id, cwd: project, permissionMode: 'full' }))
    }

    const x = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', x.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${codex.port}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
    await follows('Codex', codex.bodies, () => jolty.startSession({ profileId: x.id, cwd: project, permissionMode: 'full', model: 'mock-model' }))

    // Hermes speaks the same protocol as the mock; what it was sent is read back from it
    const h = jolty.profiles().find((y) => y.engine === 'hermes') ?? jolty.createProfile({ name: 'Hermes', engine: 'hermes', auth: 'existing' })
    await follows('Hermes', hermesSaw, () => jolty.startSession({ profileId: h.id, cwd: project, permissionMode: 'ask' }))

    // Gemini's page: what is typed in its message box
    const typed: string[] = []
    ;(jolty.gemini as unknown as { browser: GeminiBrowser }).browser = { open: async () => geminiPage(typed) }
    const g = jolty.profiles().find((y) => y.engine === 'gemini') ?? jolty.createProfile({ name: 'Gemini', engine: 'gemini', auth: 'existing' })
    await follows('Gemini', typed, () => jolty.startSession({ profileId: g.id, cwd: project, permissionMode: 'ask' }))

    const exe = path.join(realHome, '.opencode', 'bin', process.platform === 'win32' ? 'opencode.exe' : 'opencode')
    if (!fs.existsSync(exe)) fs.writeSync(1, 'SKIP  OpenCode is not installed\n')
    else {
      store.saveSettings({ opencodePath: exe })
      const conf = path.join(home, '.config', 'opencode')
      fs.mkdirSync(conf, { recursive: true })
      const models = { m: { name: 'm', limit: { context: 200000, output: 8000 } } }
      fs.writeFileSync(path.join(conf, 'opencode.json'), JSON.stringify({ model: 'mock/m', provider: { mock: { npm: '@ai-sdk/openai-compatible', name: 'Mock', options: { baseURL: `http://127.0.0.1:${chat.port}/v1`, apiKey: 'x' }, models } } }))
      const op = jolty.profiles().find((y) => y.engine === 'opencode') ?? jolty.createProfile({ name: 'OpenCode', engine: 'opencode', auth: 'existing' })
      await follows('OpenCode', chat.bodies, () => jolty.startSession({ profileId: op.id, cwd: project, permissionMode: 'full' }))
    }
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  fs.writeSync(1, failures ? `\n${failures} FAILED\n` : '\nALL PASSED\n')
  await jolty.shutdown()
  await nativeBrowser.stop()
  for (const s of servers) s.close()
  for (const m of mocks) m.kill()
  app.exit(failures ? 1 : 0)
})
