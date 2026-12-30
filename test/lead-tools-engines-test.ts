// The lead's tools called by real engines (Claude Code and Codex) on mock models, through Jolty's own server: the short list, a session
// that waits for the user, wait with any, a session in another folder, closing and reopening one, pc_status.
// Run with: npm run test:lead-tools-engines   (starts its own mocks, needs python; own data dir and home)
import './tmp-root.mjs'
import { app } from 'electron'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent, SessionMeta } from '../src/shared/types'

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-leadeng-')))
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_TEST = '1'
for (const d of ['data', 'home']) fs.mkdirSync(path.join(root, d))
process.env.JOLTY_CLAUDE_JSON = path.join(root, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')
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
const python = process.platform === 'win32' ? 'python' : 'python3'
const mock = (file: string, port: number): void => void mocks.push(spawn(python, [path.resolve('test/mocks', file), String(port), path.join(root, `${file}.log`)], { stdio: 'ignore', windowsHide: true }))

app.whenReady().then(async () => {
  // not before Electron is up: it does not start in a home that has no profile folders
  process.env.USERPROFILE = process.env.HOME = path.join(root, 'home')
  const { Jolty } = await import('../src/main/jolty')
  const { nativeBrowser } = await import('../src/main/jbrowser/native')
  const store = await import('../src/main/store')
  const repo = (name: string): string => {
    const dir = path.join(root, name)
    fs.mkdirSync(dir)
    const git = (...a: string[]): void => void execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
    git('init', '-q')
    fs.writeFileSync(path.join(dir, 'README.md'), name)
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    return dir
  }
  const [project, other] = [repo('project'), repo('other')]
  const [claudePort, codexPort] = [await freePort(), await freePort()]
  mock('mock_anthropic.py', claudePort)
  mock('mock_responses.py', codexPort)
  await pause(1200)
  await nativeBrowser.start()
  const jolty = new Jolty((e) => events.push(e))
  const kids = (lead: string): SessionMeta[] => jolty.sessions().filter((s) => s.parentId === lead)
  const until = async (ok: () => boolean, what: string, ms = 90000): Promise<void> => {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) return check(false, `timeout: ${what}`)
      await pause(50)
    }
  }
  const idle = (id: string, from = 0): boolean => events.slice(from).some((e) => e.type === 'status' && e.sessionId === id && e.status !== 'running')

  try {
    const claude = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${claudePort}`, models: ['mock-model'], secret: 'sk-mock' })
    store.saveProfiles(store.loadProfiles().map((x) => (x.id === claude.id ? { ...x, isDefaultDir: undefined } : x)))
    const codex = jolty.createProfile({ name: 'Codex', engine: 'codex', auth: 'subscription' })
    const dir = path.join(process.env.JOLTY_DATA_DIR!, 'profiles', codex.id, 'codex')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock"', `base_url = "http://127.0.0.1:${codexPort}/v1"`, 'wire_api = "responses"', 'supports_websockets = false'].join('\n') + '\n')
    // sessions that ask, so one of them has to wait for the user
    store.saveSettings({ childMode: 'ask', learningLoop: false })

    for (const [name, profileId, prefix] of [['Claude', claude.id, 'mcp__jolty__'], ['Codex', codex.id, '']] as const) {
      const lead = (await jolty.startSession({ profileId, cwd: project, model: 'mock-model', permissionMode: 'full', title: `${name} lead` })).id
      /** the model of the lead calls one tool; what the tool answered */
      const call = async (tool: string, args: object = {}): Promise<string> => {
        // a wake-up may have started a turn of its own: one message at a time
        await pause(200)
        const had = new Set(jolty.history(lead).map((i) => i.id))
        const from = events.length
        await jolty.sendMessage(lead, `Go on. RUN_MCP=${prefix}${tool} MCP_ARGS=${JSON.stringify(args)}`)
        await until(() => idle(lead, from), `${name} ${tool}`)
        await pause(200)
        const done = jolty.history(lead).filter((i) => i.kind === 'tool' && !had.has(i.id) && `${i.name} ${i.title}`.includes(tool))
        const out = done.map((i) => (i.kind === 'tool' ? String(i.output ?? '') : '')).join('\n')
        // Codex shows the answer as the list of parts it got
        return out.trimStart().startsWith('[\n') ? (JSON.parse(out) as { text?: string }[]).map((x) => x.text ?? '').join('\n') : out
      }
      // the brief goes to a Claude session whatever the lead is: its mock can be told to write a file, which has to be approved
      let said = await call('start_session', { title: 'Asks', brief: 'Write it. RUN_WRITE WRITE_NAME=kid.txt WRITE_LINES=2', profile: claude.id })
      const asks = kids(lead)[0]
      check(Boolean(asks) && said.includes(asks?.id ?? '?'), `${name}: starts a session`)
      await until(() => events.some((e) => e.type === 'permission' && e.sessionId === asks.id), 'the approval')
      said = await call('list_sessions', { state: 'waiting' })
      check(/WAITING FOR THE USER[\s\S]*asks the user for approval of Write/.test(said), `${name}: list_sessions says what it waits for (${said.split('\n')[1]?.trim()})`)
      said = await call('close_session', { id: asks.id })
      check(/was not closed/.test(said), `${name}: and it is not closed as it is`)

      said = await call('start_session', { title: 'Elsewhere', brief: 'Say hello.', cwd: other.replace(/\\/g, '/'), profile: claude.id })
      const second = kids(lead).find((k) => k.title === 'Elsewhere')
      check(path.relative(second?.worktree?.root ?? '', other) === '', `${name}: cwd puts a session in another repository (${said.slice(0, 80)})`)
      said = await call('wait_for_sessions', { any: true })
      check(/^- Elsewhere[^\n]* idle[\s\S]*Gata: salut/m.test(said) && /Asks[^\n]*WAITING/.test(said), `${name}: wait with any brings the one that ended`)
      said = await call('close_session', { id: second!.id })
      check(/Closed "Elsewhere"/.test(said) && fs.existsSync(second!.worktree!.path) && jolty.history(second!.id).length > 1, `${name}: close_session keeps the conversation and the worktree`)
      said = await call('list_sessions')
      check(!said.includes(second!.id) && /1 closed not shown/.test(said), `${name}: it is out of the list`)

      const from = events.length
      await call('send_to_session', { id: second!.id, message: 'Hello again.' })
      await until(() => idle(second!.id, from), 'the reopened session')
      const answers = jolty.history(second!.id).filter((i) => i.kind === 'assistant')
      check(answers.length >= 2 && !jolty.history(second!.id).some((i) => i.kind === 'notice' && i.level === 'error'), `${name}: a closed session goes on where it was (${answers.length} answers)`)

      said = await call('close_session', { id: asks.id, stop: true })
      check(/Stopped and closed "Asks"/.test(said) && !fs.existsSync(path.join(asks.worktree!.path, 'kid.txt')), `${name}: stop closes the waiting one, nothing was approved`)
      said = await call('pc_status')
      check(/RAM: [\d.]+ GB free/.test(said) && /Jolty conversations working: \d/.test(said) && (process.platform !== 'win32' || /Committed memory: [\s\S]*C: /.test(said)), `${name}: pc_status answers`)
    }

    // ---- a chat and the session of another chat: the user's click, a message without moving it, taking it over
    const chat = async (title: string): Promise<string> => (await jolty.startSession({ profileId: claude.id, cwd: project, model: 'mock-model', permissionMode: 'full', title })).id
    const [a, b] = [await chat('Chat A'), await chat('Chat B')]
    const use = async (sid: string, tool: string, args: object, answer?: 'allow' | 'deny'): Promise<string> => {
      await pause(300)
      const from = events.length
      const had = new Set(jolty.history(sid).map((i) => i.id))
      const sent = jolty.sendMessage(sid, `Go on. RUN_MCP=mcp__jolty__${tool} MCP_ARGS=${JSON.stringify(args)}`)
      const card = (): Extract<ChatEvent, { type: 'permission' }> | undefined => events.slice(from).find((e): e is Extract<ChatEvent, { type: 'permission' }> => e.type === 'permission' && e.sessionId === sid)
      if (answer) {
        await until(() => Boolean(card()), `the card for ${tool}`)
        jolty.respond(sid, card()!.request.id, answer)
      }
      await sent
      await until(() => idle(sid, from), tool)
      await pause(300)
      if (!answer) check(!card(), `${tool}: no question this time`)
      return jolty.history(sid).filter((i) => i.kind === 'tool' && !had.has(i.id)).map((i) => (i.kind === 'tool' ? String(i.output ?? '') : '')).join('\n')
    }
    await use(a, 'start_session', { title: 'Shared job', brief: 'Say hello.' })
    const job = kids(a)[0]
    await until(() => idle(job.id), 'the job')
    // its lead was woken by it: that turn has to be over
    await until(() => jolty.history(a).some((i) => i.kind === 'user' && i.auto) && !jolty.isBusy(a), 'the wake-up of A')
    check((await use(b, 'list_sessions', { others: true })).includes(job.id), 'B finds the session of A when asked')
    check(/did not allow/.test(await use(b, 'send_to_session', { id: job.id, message: 'Hi' }, 'deny')), 'no means no')
    const sayings = (): number => jolty.history(job.id).filter((i) => i.kind === 'user').length
    const before = sayings()
    const wakes = (): number => jolty.history(a).filter((i) => i.kind === 'user' && i.auto).length
    const woken = wakes()
    check(/stays with the chat "Chat A"/.test(await use(b, 'send_to_session', { id: job.id, message: 'Hi from B' }, 'allow')) && sayings() === before + 1, 'asked in the no-permissions mode too, and the message arrives')
    await until(() => wakes() > woken, 'A is woken')
    check(kids(a).length === 1 && kids(b).length === 0 && !jolty.history(b).some((i) => i.kind === 'user' && i.auto), 'the session stays with A, and A is the one that is woken')
    await until(() => !jolty.isBusy(a), 'A is quiet')
    await use(b, 'send_to_session', { id: job.id, message: 'Once more' })
    await until(() => !jolty.isBusy(job.id) && !jolty.isBusy(a) && wakes() > woken + 1, 'A is woken again')
    check(/another chat, and only its own lead/.test(await use(b, 'close_session', { id: job.id })), 'B does not put it away')
    check(/is yours now/.test(await use(b, 'take_over_session', { id: job.id })) && kids(b).length === 1 && kids(a).length === 0, 'B takes it over')
    check(jolty.history(a).some((i) => i.kind === 'notice' && i.text.includes('Chat B')), 'A shows where it went')
    await use(a, 'list_sessions', {})
    check(fs.readFileSync(path.join(root, 'mock_anthropic.py.log'), 'utf8').split('The user moved your session').length > 1, 'the model of A hears it with the next message')
    const last = wakes()
    await use(b, 'send_to_session', { id: job.id, message: 'Now for B' })
    await until(() => jolty.history(b).some((i) => i.kind === 'user' && i.auto), 'B is woken')
    check(wakes() === last, 'A is not woken any more')
    check(/No session of yours|did not allow|Only a chat/.test(await use(job.id, 'send_to_session', { id: a, message: 'x' })) || !kids(job.id).length, 'a started session controls nobody')
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  fs.writeSync(1, failures ? `\n${failures} FAILED\n` : '\nALL PASSED\n')
  await jolty.shutdown()
  await nativeBrowser.stop?.()
  for (const m of mocks) m.kill()
  app.exit(failures ? 1 : 0)
})
