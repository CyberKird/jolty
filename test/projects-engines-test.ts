// A chat started without a project (main/projects.ts) on the engines other than Claude Code (that one: effort-project-ui.mjs):
// the real Codex on a mock model, OpenCode's side of the protocol (mock_acp), the setup helper, moves to another account, plan mode.
// Run with: npm run test:projects-engines   (starts its own mocks, needs python; own data dir and home)
import './tmp-root.mjs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent } from '../src/shared/types'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-projeng-'))
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
for (const d of ['data', 'home']) fs.mkdirSync(path.join(root, d))
process.env.JOLTY_CLAUDE_JSON = path.join(root, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

const events: ChatEvent[] = []
const mocks: ChildProcess[] = []
let failures = 0
// Electron on Windows loses what it prints when its output is piped: LOG=<file> keeps it
const keep = process.env.LOG && path.resolve(process.env.LOG)
const print = (line: string): void => {
  console.log(line)
  if (keep) fs.appendFileSync(keep, line + '\n')
}
const check = (ok: boolean, what: string): void => {
  print(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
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

app.whenReady().then(async () => {
  // not before Electron is up: it does not start in a home that has no profile folders
  process.env.USERPROFILE = process.env.HOME = path.join(root, 'home')
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(e))
  const general = path.join(process.env.JOLTY_DATA_DIR!, 'projects')
  const get = (id: string): ReturnType<typeof jolty.sessions>[number] => jolty.sessions().find((s) => s.id === id)!
  /** Sends and waits for the end of the turn. */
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
  try {
    const log = path.join(root, 'responses.log')
    const port = await freePort()
    mocks.push(spawn('python', [path.resolve('test/mocks/mock_responses.py'), String(port), log], { stdio: 'ignore', windowsHide: true }))
    await pause(1200)
    const seen = (): { general?: boolean; project_tool?: boolean; stream?: boolean; mcp_call?: unknown; found?: boolean }[] => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const makeCodex = (name: string): string => {
      const p = jolty.createProfile({ name, engine: 'codex', auth: 'subscription' })
      const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', p.id, 'codex')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${port}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
      return p.id
    }
    const codex = makeCodex('Codex')
    const c = await jolty.startSession({ profileId: codex, cwd: '', autoProject: true, permissionMode: 'autoEdit', model: 'mock-model' })
    check(c.cwd === general && c.engineCwd === general && fs.existsSync(general), 'Codex: starts in the general folder')
    fs.mkdirSync(path.join(general, 'other-work'))
    fs.writeFileSync(path.join(general, 'other-work', 'keep.txt'), 'before')
    await say(c.id, 'Make a game RUN_MCP=project_folder MCP_ARGS={"name":"space-game","create":true}')
    const game = path.join(general, 'space-game')
    const first = seen()
    check(first.some((r) => r.general), 'Codex: told how to pick a project')
    check(first.some((r) => r.found), `Codex: has the tool (${JSON.stringify(first.map((r) => r.mcp_call).filter(Boolean))})`)
    check(get(c.id).cwd === game && get(c.id).engineCwd === general, `Codex: moved to the project (${get(c.id).cwd})`)
    // undo of that first message: only the project goes back, the work of another chat beside it stays as it is now
    fs.writeFileSync(path.join(game, 'main.js'), 'x')
    fs.writeFileSync(path.join(general, 'other-work', 'keep.txt'), 'changed meanwhile by another chat')
    const msg = jolty.history(c.id).find((i) => i.kind === 'user')!
    const back = await jolty.rewind(c.id, msg.id, false)
    check(back.files.length === 1 && !fs.existsSync(path.join(game, 'main.js')), `Codex: undo takes back what the message made (${back.files.join()})`)
    check(fs.readFileSync(path.join(general, 'other-work', 'keep.txt'), 'utf8').startsWith('changed'), 'Codex: undo never touches the other projects')
    await say(c.id, 'go on')
    check(jolty.history(c.id).filter((i) => i.kind === 'assistant').length >= 2, 'Codex: the conversation goes on')

    // another account of the same provider: the same chat; still one project
    const moved = await jolty.handoff(c.id, makeCodex('Codex 2'), 'mock-model', undefined, true)
    check(moved.cwd === game && moved.engineCwd === undefined, 'a new chat that takes over starts right in the project')

    const plan = await jolty.startSession({ profileId: codex, cwd: '', autoProject: true, permissionMode: 'plan', model: 'mock-model' })
    await say(plan.id, 'Plan a shop RUN_MCP=project_folder MCP_ARGS={"name":"shop","create":true}')
    check(get(plan.id).cwd === general && !fs.existsSync(path.join(general, 'shop')), 'plan mode: no folder is made')
    const takes = await jolty.handoff(plan.id, codex, 'mock-model', undefined, true)
    check(takes.cwd === general && takes.engineCwd === general, 'a chat with no project yet hands that over too')

    const by = path.join(root, 'by-hand')
    fs.mkdirSync(by)
    const n = seen().length
    const h = await jolty.startSession({ profileId: codex, cwd: by, permissionMode: 'autoEdit', model: 'mock-model' })
    await say(h.id, 'plain')
    check(seen().slice(n).every((r) => !r.general && !r.project_tool), 'a folder chosen by hand: no note, no tool')

    // OpenCode's protocol
    fs.writeFileSync(path.join(general, 'acp'), `require(${JSON.stringify(path.resolve('test/mocks/mock_acp.cjs'))})`)
    process.chdir(general)
    store.saveSettings({ opencodePath: process.env.NODE_EXE || process.env.npm_node_execpath || 'node' })
    const open = jolty.profiles().find((p) => p.engine === 'opencode') ?? jolty.createProfile({ name: 'OpenCode', engine: 'opencode', auth: 'existing' })
    const o = await jolty.startSession({ profileId: open.id, cwd: '', autoProject: true, permissionMode: 'autoEdit' })
    await say(o.id, 'hello')
    check(jolty.history(o.id).some((i) => i.kind === 'assistant') && get(o.id).cwd === general, 'OpenCode: answers from the general folder')

    // the setup helper works in the same general folder; switched off, in ~/Jolty as before
    const helper = await jolty.startSetupHelper(open.id, undefined)
    check(helper.cwd === general && helper.engineCwd === general, 'the setup helper starts in the general folder')
    store.saveSettings({ autoProject: false })
    const old = await jolty.startSetupHelper(open.id, undefined)
    check(old.cwd === path.join(os.homedir(), 'Jolty') && old.engineCwd === undefined, `switched off: where it always worked (${old.cwd})`)
    await pause(1500)
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  print(failures ? `\n${failures} FAILED` : '\nALL PASSED')
  await jolty.shutdown()
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  app.exit(failures ? 1 : 0)
})
