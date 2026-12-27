// ask_model with an effort, on the real engines with mock models: what leaves the PC is read on the way, so it is the engine that was
// told the level, not only Jolty. Run with: npm run test:ask-effort-engines   (starts its own mocks, needs python)
import './no-dialogs'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import http from 'http'
import net from 'net'
import os from 'os'
import path from 'path'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ask-effort-'))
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
    // who can be asked is not what is looked at here: the two profiles, with the levels their models name
    inside.askProfiles = async () => [
      { profile: store.loadProfiles().find((p) => p.id === claude.id), models: [{ id: 'claude-opus-5-5', label: 'Opus', isDefault: true, efforts: ['off', 'low', 'high'] }] },
      { profile: store.loadProfiles().find((p) => p.id === codex.id), models: [{ id: 'gpt-5.1-codex', label: 'Codex', isDefault: true, efforts: ['low', 'high'] }] }
    ]
    const ask = async (from: { bodies: Record<string, unknown>[] }, profile: string, effort?: string): Promise<{ who: string; sent: string }> => {
      from.bodies.length = 0
      const { who } = await inside.askModel({ profile, question: 'What is two and two?', effort, files: [] })
      const b = from.bodies.filter((q) => JSON.stringify(q).includes('two and two'))
      return { who, sent: JSON.stringify(b.map((q) => ({ output_config: q.output_config, thinking: (q.thinking as { type?: string })?.type, reasoning: (q.reasoning as { effort?: string })?.effort }))) }
    }
    const own = await ask(a, claude.id)
    const high = await ask(a, claude.id, 'high')
    const low = await ask(a, claude.id, 'low')
    const off = await ask(a, claude.id, 'off')
    check(/"effort":"high"/.test(high.sent) && high.who.endsWith(' high'), `Claude Code asked with high: ${high.sent} (${high.who})`)
    check(/"effort":"low"/.test(low.sent), `with low: ${low.sent}`)
    check(/"thinking":"disabled"/.test(off.sent), `off turns the thinking off: ${off.sent}`)
    check(own.who === 'Endpoint (Opus)' && !/"effort":"low"/.test(own.sent), `none named: as before: ${own.sent}`)
    const cown = await ask(x, codex.id)
    const clow = await ask(x, codex.id, 'low')
    const chigh = await ask(x, codex.id, 'high')
    check(/"reasoning":"low"/.test(clow.sent) && /"reasoning":"high"/.test(chigh.sent), `Codex asked with low and high: ${clow.sent} ${chigh.sent}`)
    check(cown.who === 'Codex (Codex)', `none named: as before: ${cown.sent}`)
    const refused = await ask(x, codex.id, 'max').then(() => '', (e: Error) => e.message)
    check(/accepts the efforts low, high, not "max"/.test(refused) && !x.bodies.length, `a level it does not have is refused before anything is sent: ${refused}`)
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
