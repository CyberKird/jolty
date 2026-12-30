// What the user is told between Enter and the answer, and while a conversation is compacted, through Jolty's main process with the real
// Claude Code on a mock model: received at once, queued, read, one message per id, a compaction that shows from the click on, takes
// messages meanwhile, can be stopped, and leaves Claude Code's own request for the summary as it is.
// Run with: npm run test:ack-engines   (starts its own mock, needs python)
import './tmp-root.mjs'
import { app } from 'electron'
import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import type { ChatEvent } from '../src/shared/types'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ack-'))
// not the connectors of this PC: they load when they like, and announce themselves in the middle of a conversation
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

const t0 = Date.now()
const events: { at: number; e: ChatEvent }[] = []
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
    await pause(20)
  }
}
const port = (): Promise<number> =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: p } = s.address() as net.AddressInfo
      s.close(() => resolve(p))
    })
  })

app.whenReady().then(async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ack-proj-'))
  const log = path.join(process.env.JOLTY_DATA_DIR!, 'mock.log')
  const p = await port()
  const mock = spawn('python', [path.resolve('test/mocks/mock_anthropic.py'), String(p), log], { env: { ...process.env, COMPACT_SECONDS: '5', LOG_ALL: '1' }, stdio: 'ignore', windowsHide: true })
  await pause(1500)
  const { Jolty } = await import('../src/main/jolty')
  const store = await import('../src/main/store')
  const jolty = new Jolty((e) => events.push({ at: Date.now(), e }))
  /** the events of a chat since `from`, as short words */
  const told = (id: string, from: number): string[] =>
    events.slice(from).filter(({ e }) => 'sessionId' in e && e.sessionId === id).flatMap(({ e }) => {
      if (e.type === 'status') return [e.status]
      if (e.type === 'delivery') return [`${e.state}`]
      if (e.type === 'compacting') return [e.active ? 'compacting' : e.stopped ? 'compact-stopped' : e.failed ? 'compact-failed' : 'compacted']
      if (e.type === 'item' && e.item.kind === 'user') return ['message']
      return []
    }).filter((s, i, a) => s !== a[i - 1])
  /** the same without "running", which is told more than once */
  const steps = (id: string, from: number): string => told(id, from).filter((s) => s !== 'running').filter((s, i, a) => s !== a[i - 1]).join(', ')
  const when = (from: number, pred: (e: ChatEvent) => boolean): number => events.slice(from).find(({ e }) => pred(e))?.at ?? NaN

  try {
    const profile = jolty.createProfile({ name: 'Endpoint', engine: 'claude', auth: 'endpoint', baseUrl: `http://127.0.0.1:${p}`, models: ['mock-model'], secret: 'sk-mock' })
    // an endpoint profile works in the real ~/.claude: here it gets a folder of its own, so nothing of the test lands there
    store.saveProfiles(store.loadProfiles().map((x) => (x.id === profile.id ? { ...x, isDefaultDir: undefined } : x)))
    const s = await jolty.startSession({ profileId: profile.id, cwd: project, permissionMode: 'full' })
    const send = (text: string, id: string = randomUUID()): Promise<void> => jolty.sendMessage(s.id, text, [], undefined, false, false, id)
    const answered = (from: number): (() => boolean) => () => told(s.id, from).at(-1) === 'idle'

    // ---- the first message, with Claude Code not even started
    let from = events.length
    const first = randomUUID()
    let at = Date.now()
    const sent = send('hello', first)
    await until(answered(from), 150000, 'the first answer')
    await sent
    const got = when(from, (e) => e.type === 'item' && e.item.id === first) - at
    const read = when(from, (e) => e.type === 'delivery' && e.state === 'read') - at
    const word = when(from, (e) => e.type === 'delta') - at
    console.log(`first message: in the chat after ${got} ms, with the model after ${read} ms, first word after ${word} ms`)
    check(got < 1000, `the message is in the chat at once, under the window's own id (${got} ms)`)
    check(told(s.id, from)[0] === 'running' && steps(s.id, from) === 'message, received, read, idle', `running, message, received, read, idle (${told(s.id, from).join(', ')})`)

    // ---- the same message again (a phone whose answer was lost)
    from = events.length
    await send('hello', first)
    check(jolty.history(s.id).filter((i) => i.id === first).length === 1 && events.length === from, 'the same id again does nothing')

    // ---- one that cannot be delivered never shows as delivered
    const bad = randomUUID()
    const err = await jolty.sendMessage(s.id, 'x', [{ id: '1', name: 'gone.txt', mime: 'text/plain', path: path.join(project, 'gone.txt') }], undefined, false, false, bad).then(() => undefined, (e: Error) => e)
    check(Boolean(err) && !jolty.history(s.id).some((i) => i.id === bad), `a missing file: refused, and not in the chat (${err?.message})`)

    // ---- written while a tool runs
    from = events.length
    void send('RUN_TOOL BASH_CMD=sleep 3; echo done')
    await until(() => jolty.history(s.id).some((i) => i.kind === 'tool' && i.status === 'running'), 30000, 'a tool runs')
    const mid = randomUUID()
    at = Date.now()
    void send('STEER_ME', mid)
    await until(answered(from), 60000, 'the turn with a message in the middle')
    const states = events.slice(from).flatMap(({ e }) => (e.type === 'delivery' && e.itemId === mid ? [e.state] : []))
    check(states.join() === 'queued,read', `a message in the middle of a turn: queued, then read (${states.join(', ')})`)
    check(when(from, (e) => e.type === 'delivery' && e.itemId === mid) - at < 100, 'and told so at once')

    // ---- a compaction, with a message written during it
    from = events.length
    at = Date.now()
    void jolty.compact(s.id)
    const shown = when(from, (e) => e.type === 'compacting' && e.active) - at
    check(shown < 100, `the compaction shows from the click on (${shown} ms)`)
    await pause(2500)
    const during = randomUUID()
    void send('written during it', during)
    await until(() => jolty.history(s.id).at(-1)?.kind === 'assistant' && told(s.id, from).at(-1) === 'idle', 60000, 'the message after the compaction')
    const line = told(s.id, from)
    console.log(line.join(', '))
    check(line.filter((x) => x === 'idle').length === 1 && line.at(-1) === 'idle', 'the chat does not say "done" between the compaction and the message')
    check(line.indexOf('queued') < line.indexOf('compacted') && line.indexOf('compacted') < line.lastIndexOf('read'), 'the message waits for the end of the compaction, then the model reads it')
    const end = events.slice(from).map(({ e }) => e).find((e) => e.type === 'compacting' && !e.active && e.after)
    check(Boolean(end && end.type === 'compacting' && end.before && end.after), 'the end has the sizes')
    const asked = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.compact)
    check(asked.length === 1 && !asked[0].added, `one call for the summary, exactly as Claude Code writes it: Jolty adds nothing that could make it shorter (${asked.length})`)

    // ---- stopped
    from = events.length
    void jolty.compact(s.id)
    await until(() => fs.readFileSync(log, 'utf8').split('"compact": true').length > 2, 30000, 'the second compaction is being written')
    await jolty.interrupt(s.id)
    await pause(1500)
    check(steps(s.id, from) === 'compacting, compact-stopped, idle', `Stop stops it, and it is not called a failure (${told(s.id, from).join(', ')})`)
    from = events.length
    await send('after the stop')
    await until(answered(from), 60000, 'an answer after a stopped compaction')
    check(!told(s.id, from).includes('error'), 'the next message works like any other')

    // ---- the compaction the next message would wait for, done while the chat is idle (compactAhead)
    const dir = store.profileDir(store.loadProfiles().find((x) => x.id === profile.id)!)!
    fs.mkdirSync(dir, { recursive: true })
    // the folder shares the settings of this PC: the test has its own
    fs.rmSync(path.join(dir, 'settings.json'), { force: true })
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoCompactWindow: 100000 }))
    const requests = (): { compact: boolean; from_summary: boolean; all_text: string }[] => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.n_tools)
    const summaries = (): number => requests().filter((r) => r.compact).length
    const turn = async (id: string, text: string): Promise<number> => {
      const start = events.length
      const t = Date.now()
      const itemId = randomUUID()
      await jolty.sendMessage(id, text, [], undefined, false, false, itemId)
      await until(() => told(id, start).at(-1) === 'idle', 90000, `an answer to "${text}"`)
      return when(start, (e) => e.type === 'delta') - t
    }
    const full = async (): Promise<string> => {
      const c = await jolty.startSession({ profileId: profile.id, cwd: project, permissionMode: 'full' })
      await turn(c.id, 'ALPHA one')
      await turn(c.id, 'BETA two')
      check((await jolty.compactAhead(c.id)) === false, 'a chat under the limit of the engine is left alone')
      await turn(c.id, 'BIG_CONTEXT three')
      return c.id
    }
    const over = (id: string, start: number): (() => boolean) => () => events.slice(start).some(({ e }) => e.type === 'compacting' && e.sessionId === id && !e.active && Boolean(e.after || e.failed || e.stopped))

    // as today: the message waits for it
    let id = await full()
    let n = summaries()
    const waited = await turn(id, 'as today')
    check(summaries() === n + 1, 'today: the next message starts the compaction')

    id = await full()
    n = summaries()
    from = events.length
    check(await jolty.compactAhead(id), 'over the limit: it is done while idle')
    await until(over(id, from), 60000, 'the compaction ahead')
    await pause(500)
    check(told(id, from).join() === 'compacting,compacted', `the chat stays idle for everything else: no "running", no "finished" (${told(id, from).join(', ')})`)
    const quick = await turn(id, 'after it')
    console.log(`first word after the message: ${waited} ms when the message starts the compaction, ${quick} ms when it was done ahead`)
    check(summaries() === n + 1 && quick < waited - 3000, 'the message does not wait, and there was one compaction, not two')
    // the MCP servers of this PC connect when they please, and the engine tells the model at that moment: not part of what is compared
    const said = (text: string): string => text.replace(/\nThe following (?:tools|deferred tools|MCP servers) [\s\S]*?(?=\n(?:Gata: |BIG_CONTEXT |CRITICAL: ))/g, '')
    const [today, ahead] = requests().filter((r) => r.compact).slice(-2).map((r) => said(r.all_text))
    const apart = today.split('').findIndex((c, i) => c !== ahead[i])
    if (today !== ahead) console.log(`they part at ${apart}:\n  ${JSON.stringify(today.slice(Math.max(0, apart - 150), apart + 250))}\n  ${JSON.stringify(ahead.slice(Math.max(0, apart - 150), apart + 250))}`)
    check(today === ahead, 'the model that writes the summary is sent the same conversation and the same instructions, to the letter')

    // going back past the compaction still has the whole history
    const beta = jolty.history(id).find((i) => i.kind === 'user' && i.text === 'BETA two')!.id
    const back = await jolty.undoTo(id, beta, false)
    await turn(id, 'after going back')
    const sentBack = requests().at(-1)!
    check(back.exact && !sentBack.from_summary && /ALPHA one/.test(sentBack.all_text) && !/BIG_CONTEXT/.test(sentBack.all_text), 'undo to a message from before the compaction: the real history, not the summary')

    // written while it is under way
    id = await full()
    n = summaries()
    from = events.length
    await jolty.compactAhead(id)
    await pause(1500)
    await turn(id, 'written meanwhile')
    check(told(id, from).filter((x) => x === 'idle').length === 1 && summaries() === n + 1, `a message written meanwhile goes right after it, nothing is done twice (${told(id, from).join(', ')})`)

    // a chat that waits for the sessions it started: nobody reads it, but the wake-up is sure to come
    id = await full()
    n = summaries()
    const kid = await jolty.startSession({ profileId: profile.id, cwd: project, permissionMode: 'full' }, { unwatched: true })
    kid.parentId = id
    ;(jolty as unknown as { saveMeta(m: typeof kid): void }).saveMeta(kid)
    from = events.length
    void jolty.sendMessage(kid.id, 'RUN_TOOL BASH_CMD=sleep 25; echo done')
    await until(() => jolty.history(kid.id).some((i) => i.kind === 'tool' && i.status === 'running'), 30000, 'the session it started works')
    // the end of a turn of the lead, as the engine tells it
    ;(jolty as unknown as { onTurnEnd(id: string): void }).onTurnEnd(id)
    await until(over(id, from), 20000, 'the compaction of a lead that waits')
    check(summaries() === n + 1 && jolty.sessions().find((x) => x.id === kid.id) !== undefined && !told(kid.id, from).includes('idle'), 'a lead over the limit is compacted while the session it started still works')
    await until(() => told(kid.id, from).at(-1) === 'idle' && told(id, from).at(-1) === 'idle' && told(id, from).includes('read'), 60000, 'the wake-up')
    check(summaries() === n + 1, `and the wake-up finds the summary ready: one compaction, not two (${told(id, from).join(', ')})`)
    n = summaries()
    from = events.length
    ;(jolty as unknown as { onTurnEnd(id: string): void }).onTurnEnd(id)
    await pause(2000)
    check(summaries() === n && !told(id, from).includes('compacting'), 'under the limit, or with nothing running, nothing is done')

    // going back while it is under way
    id = await full()
    from = events.length
    await jolty.compactAhead(id)
    await pause(1500)
    const b2 = jolty.history(id).find((i) => i.kind === 'user' && i.text === 'BETA two')!.id
    const undone = await jolty.undoTo(id, b2, false)
    check(undone.exact && told(id, from).includes('compact-stopped'), 'undo during it is not refused: it ends first')
    await turn(id, 'after undoing')
    check(!requests().at(-1)!.from_summary && /ALPHA one/.test(requests().at(-1)!.all_text), 'and the conversation is whole')

    id = await full()
    await jolty.compactAhead(id)
    await pause(1500)
    await jolty.interrupt(id)
    await pause(800)
    check((await jolty.compactAhead(id)) === false, 'stopped by the user: not started again')
    store.saveSettings({ compactAhead: false })
    const off = await full()
    check((await jolty.compactAhead(off)) === false, 'switched off in the settings')
    store.saveSettings({ compactAhead: true })
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoCompactWindow: 100000, hooks: { PreCompact: [{ matcher: 'auto', hooks: [{ type: 'command', command: 'true' }] }] } }))
    check((await jolty.compactAhead(off)) === false, 'a user hook that can tell automatic from asked for: left to the engine')
  } catch (e) {
    check(false, e instanceof Error ? e.stack || e.message : String(e))
  }
  console.log(failures ? `\n${failures} FAILED` : `\nALL PASSED (${Math.round((Date.now() - t0) / 1000)} s)`)
  await jolty.shutdown()
  mock.kill()
  app.exit(failures ? 1 : 0)
})
