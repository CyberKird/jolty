// Connectors through Jolty's main process with the real engines on mock models and mock MCP servers: every connector a chat loads is listed,
// one switched off is out of reach in that chat only, it comes back, and the default applies to new chats.
// Run with: npm run test:connectors-engines   (needs python; OpenCode only when it is installed)
import './tmp-root.mjs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent } from '../src/shared/types'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-conn-'))
const home = path.join(root, 'home')
const realHome = os.homedir()
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_TEST = '1'
process.env.JOLTY_CLAUDE_JSON = path.join(home, '.claude.json')
fs.mkdirSync(process.env.JOLTY_DATA_DIR)
fs.mkdirSync(home)
// the browser button only looks whether the extension's folder is there; without it Jolty would open the user's own browser
for (const kind of ['browser-extension', 'browser-extension-firefox']) {
  fs.mkdirSync(path.join(process.env.JOLTY_DATA_DIR, kind))
  fs.writeFileSync(path.join(process.env.JOLTY_DATA_DIR, kind, 'manifest.json'), '{}')
}
// Electron keeps its own files out of the way too
app.setPath('userData', path.join(root, 'electron'))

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

const calls = path.join(root, 'mcp.log')
const python = process.platform === 'win32' ? 'python' : 'python3'
const stdio = (name: string): { command: string; args: string[] } => ({ command: python, args: [path.resolve('test/mocks/mock_mcp.py'), name, 'stdio', calls] })
const logged = (): string[] => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').split(/\r?\n/).filter(Boolean) : [])
const run = (...args: string[]): void => void mocks.push(spawn(python, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, LOG_ALL: '1' } }))

app.whenReady().then(async () => {
  // not before Electron is up: it does not start in a home that has no profile folders
  process.env.USERPROFILE = process.env.HOME = home
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  const project = path.join(root, 'project')
  fs.mkdirSync(project)
  const [remote, claudePort, codexPort] = [await freePort(), await freePort(), await freePort()]
  run(path.resolve('test/mocks/mock_mcp.py'), 'remote', String(remote), calls)
  run(path.resolve('test/mocks/mock_anthropic.py'), String(claudePort), path.join(root, 'claude.log'))
  const codexLog = path.join(root, 'codex.log')
  run(path.resolve('test/mocks/mock_responses.py'), String(codexPort), codexLog)
  // both of the user's scope: the stdio one runs once, shared through Jolty; the remote one belongs to Claude Code
  fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON!, JSON.stringify({ hasCompletedOnboarding: true, mcpServers: { shared: stdio('shared'), remote: { type: 'http', url: `http://127.0.0.1:${remote}/` } } }))
  fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { site: stdio('site') } }))
  await pause(1200)
  await nativeBrowser.start()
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
  /** Whether a tool of a connector can be called from the chat: it runs, or it does not exist there. */
  const reaches = async (id: string, connector: string): Promise<boolean> => {
    // the servers of a process that has just started connect while it works on its first message
    await say(id, 'hello')
    for (let i = 0; i < 50 && Object.values(await state(id)).includes('pending'); i++) await pause(100)
    const before = logged().filter((l) => l.startsWith(`${connector} CALL`)).length
    await say(id, `RUN_MCP=mcp__${connector}__${connector}_t0 MCP_ARGS={"text":"a"}`)
    return logged().filter((l) => l.startsWith(`${connector} CALL`)).length > before
  }
  const state = async (id: string): Promise<Record<string, string>> => Object.fromEntries((await jolty.connectors(id)).items.map((c) => [c.name, c.status]))
  const text = (v: unknown): string => JSON.stringify(v)

  try {
    // ------------------------------------------------------------------ Claude Code
    const p = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${claudePort}`, models: ['mock-model'], secret: 'sk-mock' })
    store.saveProfiles(store.loadProfiles().map((x) => (x.id === p.id ? { ...x, isDefaultDir: undefined } : x)))
    const own = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', p.id, 'claude', '.claude.json')
    const start = (): ReturnType<typeof jolty.startSession> => jolty.startSession({ profileId: p.id, cwd: project, permissionMode: 'full' })
    const a = await start()
    check(text(Object.keys(await state(a.id)).sort()) === text(['remote', 'shared', 'site']), `Claude: listed before the first message, from the files (${text(await state(a.id))})`)
    await say(a.id, 'hello')
    let now = await state(a.id)
    check(['remote', 'shared', 'site'].every((n) => now[n] === 'connected'), `Claude: all connected after it (${text(now)})`)
    for (const n of ['shared', 'site', 'remote']) check(await reaches(a.id, n), `Claude: the model reaches ${n}`)

    // the first use of each is told once, with the reason; until then only the names of the tools are in the context
    const told = (id: string): string[] => jolty.history(id).flatMap((i) => (i.kind === 'notice' && /remote|shared|site|own|oc/.test(i.text) && /_t0/.test(i.text) ? [i.text] : []))
    check(told(a.id).length === 3, `Claude: each first use is told in the chat (${told(a.id).join(' | ')})`)
    await reaches(a.id, 'site')
    check(told(a.id).length === 3 && (await jolty.connectors(a.id)).items.every((c) => c.used), 'Claude: and only the first one')

    await jolty.setMcpOff(a.id, ['shared'])
    await pause(500)
    check((await state(a.id)).shared === 'off', 'Claude: a shared connector is off at once')
    check(!(await reaches(a.id, 'shared')), 'Claude: and out of reach, without a new process')
    const talk = jolty.sessions().find((s) => s.id === a.id)!.engineSessionId
    await jolty.setMcpOff(a.id, ['shared', 'site', 'remote'])
    now = await state(a.id)
    check(Object.keys(now).length === 3 && Object.values(now).every((s) => s === 'off'), `Claude: all off, all still listed (${text(now)})`)
    const starts = logged().filter((l) => l === 'site START').length
    for (const n of ['shared', 'site', 'remote']) check(!(await reaches(a.id, n)), `Claude: ${n} is out of reach`)
    check(logged().filter((l) => l === 'site START').length === starts, 'Claude: the project server is not even started')
    check(jolty.sessions().find((s) => s.id === a.id)!.engineSessionId === talk, 'Claude: the same conversation goes on')

    const b = await start()
    await say(b.id, 'hello')
    now = await state(b.id)
    check(Object.values(now).every((s) => s === 'connected'), `Claude: another chat of the same folder keeps them all (${text(now)})`)
    check(await reaches(b.id, 'site'), 'Claude: and reaches them')
    check(!/"disabledMcpServers":\s*\[\s*"/.test(fs.readFileSync(own, 'utf8')), "Claude: nothing is written into Claude Code's own configuration")

    await jolty.setMcpOff(a.id, [])
    for (const n of ['shared', 'site', 'remote']) check(await reaches(a.id, n), `Claude: ${n} is back`)

    // what an older Jolty left behind: off in Claude Code for the whole folder
    await jolty.setMcpOff(b.id, ['remote'])
    const conf = JSON.parse(fs.readFileSync(own, 'utf8'))
    await jolty.shutdown()
    await pause(1500)
    const folder = project.replace(/\\/g, '/')
    conf.projects = { ...conf.projects, [folder]: { ...conf.projects?.[folder], disabledMcpServers: ['site'] } }
    fs.writeFileSync(own, JSON.stringify(conf))
    check((await state(b.id)).site === 'disabled', 'Claude: one switched off in Claude Code shows as off')
    await jolty.setMcpOff(b.id, ['remote'], 'site')
    check(await reaches(b.id, 'site'), 'Claude: switching it on here lifts that')
    check(!(await reaches(b.id, 'remote')), 'Claude: what the user switched off stays off')

    // always in the context: its tools are given with the first message, nothing is announced
    const defs = (): string[] => JSON.parse(fs.readFileSync(path.join(root, 'claude.log'), 'utf8').trim().split('\n').filter((l) => JSON.parse(l).n_tools).at(-1)!).mcp_defs
    const w = await start()
    await say(w.id, 'hello')
    check(defs().every((n) => !n.includes('shared')), `Claude: on auto no definition is sent (${text(defs())})`)
    await jolty.setMcpAlways(w.id, ['shared'])
    check((await jolty.connectors(w.id)).items.find((c) => c.name === 'shared')?.always === true, 'Claude: always is listed')
    const z = await start()
    await jolty.setMcpAlways(z.id, ['shared'])
    await say(z.id, 'hello')
    check(defs().filter((n) => n.startsWith('mcp__shared__')).length === 3 && !defs().some((n) => n.startsWith('mcp__site__')), 'Claude: always: its tools are there from the first message, the others still wait')
    check((await reaches(z.id, 'shared')) && told(z.id).length === 0, 'Claude: and using it is no news')

    // the default
    store.saveSettings({ mcpOffDefault: ['site'] })
    const d = await start()
    check(!(await reaches(d.id, 'site')) && (await reaches(d.id, 'shared')), 'Claude: a new chat starts with the default list')
    store.saveSettings({ mcpOffDefault: [] })
    await jolty.connectorDefaultsChanged()
    check(await reaches(d.id, 'site'), 'Claude: a chat that follows the default follows its change')

    // ------------------------------------------------------------------ Codex
    const x = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', x.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    const toml = (name: string): string[] => [`[mcp_servers.${name}]`, `command = ${text(stdio(name).command)}`, `args = ${text(stdio(name).args)}`]
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${codexPort}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false', ...toml('own'), ...toml('shared')].join('\n') + '\n')
    const c = await jolty.startSession({ profileId: x.id, cwd: project, permissionMode: 'full', model: 'mock-model' })
    check(text(Object.keys(await state(c.id)).sort()) === text(['own', 'shared']), `Codex: listed (${text(await state(c.id))})`)
    const from = events.length
    const codexReaches = async (name: string): Promise<boolean> => {
      const before = logged().filter((l) => l.startsWith(`${name} CALL`)).length
      await say(c.id, `RUN_MCP=${name}_t0 MCP_ARGS={"text":"a"}`)
      return logged().filter((l) => l.startsWith(`${name} CALL`)).length > before
    }
    check(await codexReaches('own'), 'Codex: reaches its own')
    check(!events.slice(from).some((e) => e.type === 'item' && e.item.kind === 'notice' && e.item.level === 'error'), 'Codex: the same name in config.toml and in the shared servers is no error')
    check(await codexReaches('shared'), 'Codex: and that one works')
    check(told(c.id).length === 2, `Codex: the first use is told (${told(c.id).join(' | ')})`)
    await jolty.setMcpOff(c.id, ['own'])
    check(!(await codexReaches('own')) && (await codexReaches('shared')), 'Codex: one off, the other still there, in a chat that runs')
    now = await state(c.id)
    check(now.own === 'off' && now.shared !== 'off', `Codex: listed so (${text(now)})`)
    await jolty.setMcpOff(c.id, null)
    check(await codexReaches('own'), 'Codex: back again')
    const lines = (): { tools?: string[] }[] => fs.readFileSync(codexLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    await jolty.setBrowser(c.id, true)
    await say(c.id, 'hello')
    check(text(lines().at(-1)!.tools).includes('mcp__jolty_browser'), 'Codex: the browser switched on in a chat that runs reaches the model')

    // ------------------------------------------------------------------ OpenCode
    const exe = path.join(realHome, '.opencode', 'bin', process.platform === 'win32' ? 'opencode.exe' : 'opencode')
    if (!fs.existsSync(exe)) fs.writeSync(1, 'SKIP  OpenCode is not installed\n')
    else {
      store.saveSettings({ opencodePath: exe })
      const chatPort = await freePort()
      run(path.resolve('test/mocks/mock_chat.py'), String(chatPort))
      const conf = path.join(home, '.config', 'opencode')
      fs.mkdirSync(conf, { recursive: true })
      const oc = { type: 'local', command: [stdio('oc').command, ...stdio('oc').args] }
      fs.writeFileSync(path.join(conf, 'opencode.json'), JSON.stringify({
        model: 'mock/m', provider: { mock: { npm: '@ai-sdk/openai-compatible', name: 'Mock', options: { baseURL: `http://127.0.0.1:${chatPort}/v1`, apiKey: 'x' }, models: { m: { name: 'm', limit: { context: 200000, output: 8000 } } } } }, mcp: { servers: { oc } }
      }))
      const op = jolty.profiles().find((y) => y.engine === 'opencode') ?? jolty.createProfile({ name: 'OpenCode', engine: 'opencode', auth: 'existing' })
      const o = await jolty.startSession({ profileId: op.id, cwd: project, permissionMode: 'full' })
      check(text(Object.keys(await state(o.id)).sort()) === text(['oc', 'shared']), `OpenCode: listed (${text(await state(o.id))})`)
      const ocReaches = async (name: string): Promise<boolean> => {
        const before = logged().filter((l) => l.startsWith(`${name} CALL`)).length
        // OpenCode does not wait for its servers either
        await say(o.id, 'hello')
        await pause(2000)
        await say(o.id, `EXEC<<return await tools.${name}.${name}_t0({text:'a'})>>`)
        return logged().filter((l) => l.startsWith(`${name} CALL`)).length > before
      }
      check((await ocReaches('oc')) && (await ocReaches('shared')), 'OpenCode: reaches both')
      check(told(o.id).length === 2, `OpenCode: the first use is told (${told(o.id).join(' | ')})`)
      await jolty.setMcpOff(o.id, ['oc'])
      check(!(await ocReaches('oc')) && (await ocReaches('shared')), 'OpenCode: its own one off')
      await jolty.setMcpOff(o.id, ['shared'])
      check((await ocReaches('oc')) && !(await ocReaches('shared')), 'OpenCode: the shared one off, its own back')
    }
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  fs.writeSync(1, failures ? `\n${failures} FAILED\n` : '\nALL PASSED\n')
  await jolty.shutdown()
  await nativeBrowser.stop()
  for (const m of mocks) m.kill()
  app.exit(failures ? 1 : 0)
})
