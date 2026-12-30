// ask_model with an effort, on the real engines with mock models: what leaves the PC is read on the way, so it is the engine that was
// told the level, not only Jolty. And a video for a model that takes none, asked and in a chat: sheets of frames and the words that go with
// them reach it. Run with: npm run test:ask-effort-engines   (starts its own mocks, needs python)
import './tmp-root.mjs'
import './no-dialogs'
import { app } from 'electron'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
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

    const { ffmpegs } = await import('../src/main/video-frames')
    const [exe] = await ffmpegs()
    if (!exe) console.log('SKIP  no ffmpeg on this PC: videos not tried')
    else {
      const clip = path.join(data, 'clip.mp4')
      execFileSync(exe, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=duration=12', '-c:v', 'mpeg4', '-c:a', 'aac', clip], { windowsHide: true })
      const seen = (from: { bodies: Record<string, unknown>[] }, mark: string): { pictures: number; told: boolean } => {
        const s = from.bodies.map((q) => JSON.stringify(q)).filter((q) => q.includes(mark)).at(-1) ?? ''
        return { pictures: (s.match(/"media_type":"image\/jpeg"|data:image\/jpeg;base64/g) ?? []).length, told: /You cannot watch the video/.test(s) && /sound is not included/.test(s) }
      }
      for (const [from, id, what] of [[a, claude.id, 'Claude Code'], [x, codex.id, 'Codex']] as const) {
        from.bodies.length = 0
        if (id === claude.id) store.saveProfiles(store.loadProfiles().map((p) => (p.id === id ? { ...p, vision: true } : p)))
        inside.askProfiles = async () => [{ profile: store.loadProfiles().find((p) => p.id === id), models: [{ id: id === claude.id ? 'claude-opus-5-5' : 'gpt-5.1-codex', label: 'M', isDefault: true }] }]
        await inside.askModel({ profile: id, question: 'What moves in the clip?', files: [clip] })
        const asked = seen(from, 'What moves in the clip?')
        check(asked.pictures === 2 && asked.told, `${what}, ask_model with a video: ${JSON.stringify(asked)}`)
        const meta = await jolty.startSession({ profileId: id, cwd: data, permissionMode: 'ask' } as never)
        await jolty.sendMessage(meta.id, 'Look at my clip please', [{ id: 'v', name: 'clip.mp4', mime: 'video/mp4', path: clip }])
        for (let i = 0; i < 200 && !seen(from, 'Look at my clip please').pictures; i++) await pause(200)
        const chat = seen(from, 'Look at my clip please')
        check(chat.pictures === 2 && chat.told, `${what}, a video in a chat: ${JSON.stringify(chat)}`)
        check(inside.transcript(meta.id).some((i: { kind: string; text: string }) => i.kind === 'notice' && /18/.test(i.text) && /clip\.mp4/.test(i.text)), `${what}: the chat says that the model sees frames`)
      }

      // the same with a model that lists sound: frames and their sound, in turns
      const model = { id: 'gpt-6.3-astra', label: 'M', isDefault: true, hears: true }
      inside.askProfiles = async () => [{ profile: store.loadProfiles().find((p) => p.id === codex.id), models: [model] }]
      inside.codex.models = async () => [model]
      const order = (mark: string): string => {
        const s = x.bodies.map((q) => JSON.stringify(q)).filter((q) => q.includes(mark)).at(-1) ?? ''
        return (s.match(/data:image\/jpeg;base64|"type":"input_audio"|audio content omitted/g) ?? []).map((m) => (m.startsWith('data') ? 'p' : m.startsWith('audio') ? '-' : 's')).join('') + (/louder at/.test(s) ? ' told' : '')
      }
      x.bodies.length = 0
      await inside.askModel({ profile: codex.id, question: 'What sounds in the clip?', files: [clip] })
      const asked = order('What sounds in the clip?')
      const meta = await jolty.startSession({ profileId: codex.id, cwd: data, model: model.id, permissionMode: 'ask' } as never)
      await jolty.sendMessage(meta.id, 'Hear my clip please', [{ id: 'v', name: 'clip.mp4', mime: 'video/mp4', path: clip }])
      for (let i = 0; i < 200 && !order('Hear my clip please'); i++) await pause(200)
      const chat = order('Hear my clip please')
      check(asked === chat && /^(ps){6} told$/.test(asked), `Codex, a model that hears: ${asked} and in a chat ${chat}`)
      check(inside.live.get(meta.id).meta.heard === 12, `the chat counts the sound it holds: ${inside.live.get(meta.id).meta.heard} s`)
    }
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
