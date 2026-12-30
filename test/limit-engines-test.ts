// A usage limit in the middle of real turns of Claude Code and Codex, on mock servers: the work goes on elsewhere once, whole, and
// the command that already ran does not run again.
// Needs both mocks with LIMIT_FILE=<file> and LOG_ALL=1; MOCK_ANTHROPIC, MOCK_RESPONSES (urls), MOCK_ANTHROPIC_LOG, MOCK_RESPONSES_LOG.
import './tmp-root.mjs'
import { app } from 'electron'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChatEvent, SessionMeta } from '../src/shared/types'
import { Jolty } from '../src/main/jolty'
import { nativeBrowser } from '../src/main/jbrowser/native'
import * as store from '../src/main/store'

const events: ChatEvent[] = []
let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const wait = async (pred: () => boolean, what: string, ms = 60000): Promise<void> => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) return check(false, `TIMEOUT ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}
const ends = (id: string): number => events.filter((e) => e.type === 'status' && e.sessionId === id && e.status !== 'running').length
const limited = (v: Record<string, string>): void => fs.writeFileSync(process.env.LIMIT_FILE!, JSON.stringify(v))
const rows = (file: string): Record<string, any>[] => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const requests = (key: string): Record<string, any>[] => rows(process.env.MOCK_ANTHROPIC_LOG!).filter((r) => r.path.endsWith('/messages') && r.stream && r.auth.includes(key))

app.whenReady().then(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-limit-home-'))
  process.env.HOME = process.env.USERPROFILE = home
  delete process.env.CLAUDE_CONFIG_DIR
  delete process.env.CODEX_HOME
  process.env.JOLTY_CLAUDE_JSON = path.join(home, '.claude.json')
  process.env.JOLTY_DATA_DIR = path.join(home, 'jolty-data')
  process.env.JOLTY_TEST = '1'
  const project = path.join(home, 'project')
  fs.mkdirSync(project, { recursive: true })
  const git = (...a: string[]): string => execFileSync('git', a, { cwd: project, encoding: 'utf8' })
  git('init', '-q')
  fs.writeFileSync(path.join(project, 'README.md'), '# test\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one')
  await nativeBrowser.start()
  const jolty = new Jolty((e) => void events.push(e))
  const url = process.env.MOCK_ANTHROPIC!
  // agents installed on this PC get a profile by themselves: a test never talks to a real one
  for (const p of jolty.profiles()) await jolty.removeProfile(p.id)
  const claude = (name: string, secret: string, local: boolean): string => jolty.createProfile({ name, engine: 'claude', auth: 'endpoint', baseUrl: url, models: ['mock-model'], secret, local }).id
  // "local" accounts stand in for subscriptions: nothing is paid per use, same provider
  const a = claude('Account A', 'sk-aaa', true)
  const k = claude('Paid key', 'sk-kkk', false)
  const b = claude('Account B', 'sk-bbb', true)
  const x = jolty.createProfile({ name: 'Codex X', engine: 'codex', auth: 'subscription' }).id
  const dir = path.join(process.env.JOLTY_DATA_DIR, 'profiles', x, 'codex')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'config.toml'), ['model = "mock-model"', 'model_provider = "mock"', '[model_providers.mock]', 'name = "Mock Responses"', `base_url = "${process.env.MOCK_RESPONSES}/v1"`, 'wire_api = "responses"', 'supports_websockets = false', 'requires_openai_auth = false'].join('\n') + '\n')
  // the mock provider has no account to be signed in to
  jolty.codex.status = async (p) => ({ profileId: p.id, loggedIn: true })
  const meta = (id: string): SessionMeta => jolty.sessions().find((s) => s.id === id)!
  const start = (profileId: string, model = 'mock-model'): Promise<SessionMeta> => jolty.startSession({ profileId, cwd: project, permissionMode: 'full', model })
  const lines = (f: string): number => (fs.existsSync(path.join(project, f)) ? fs.readFileSync(path.join(project, f), 'utf8').trim().split('\n').length : 0)
  const answered = (id: string): boolean => jolty.history(id).some((i) => i.kind === 'assistant' && /Gata:|ok from mock/.test(i.text))

  // 1. off (the default): the turn dies after its command, the card offers the places, one click goes on with everything
  limited({ 'sk-aaa': 'tool' })
  const one = await start(a)
  await jolty.sendMessage(one.id, 'RUN_TOOL BASH_CMD=echo one >> one.txt')
  await wait(() => ends(one.id) === 1, 'the limited turn ends')
  check(Boolean(meta(one.id).limit) && !answered(one.id) && lines('one.txt') === 1, 'off: the chat stops at the limit, with a card and the command run once')
  await new Promise((r) => setTimeout(r, 500))
  check(ends(one.id) === 1 && requests('sk-bbb').length === 0, 'off: nothing goes anywhere on its own')
  const stamp = jolty.history(one.id).flatMap((i) => (i.kind === 'assistant' && i.turn ? [i.turn.end] : []))
  check(stamp.length === 1 && stamp[0] === 'error', 'the cut off turn is not marked as finished')
  const t = await jolty.offerTargets(one.id)
  console.log('   targets:', t.map((y) => `${y.profileName}/${y.model}/${y.keeps}${y.paid ? '/paid' : ''}${y.auto ? '/auto' : ''}`).join(', '))
  check(t[t.length - 1]?.profileId === k && t[t.length - 1].paid, 'the paid key comes last')
  check(!t.some((y) => y.profileId === a), 'the account that ran out is not offered')
  const pick = t.find((y) => y.profileId === b)!
  await Promise.all([jolty.limitContinue(one.id, pick), jolty.limitContinue(one.id, pick)])
  await wait(() => ends(one.id) === 2, 'the turn on B ends')
  const got = requests('sk-bbb')
  check(got.length === 1 && got[0].all_text.includes('RUN_TOOL') && got[0].all_text.includes('TOOL_RESULT') && !got[0].handoff, `B gets the whole conversation, once (${got.length})`)
  check(meta(one.id).profileId === b && !meta(one.id).limit && answered(one.id), 'the same chat, finished on B')
  check(lines('one.txt') === 1, 'the command did not run again')

  // 2. on: by itself, with no "finished" in between, never on the paid key
  store.saveSettings({ limitAuto: true })
  const two = await start(a)
  await jolty.sendMessage(two.id, 'RUN_TOOL BASH_CMD=echo two >> two.txt')
  await wait(() => ends(two.id) >= 1, 'the automatic one ends')
  check(ends(two.id) === 1 && answered(two.id) && meta(two.id).profileId === b, 'on: it goes on by itself and ends once')
  check(lines('two.txt') === 1, 'on: the command ran once')
  check(jolty.history(two.id).some((i) => i.kind === 'notice' && i.text.includes('Account B')), 'on: the chat says where it went')
  limited({ 'sk-aaa': 'all', 'sk-bbb': 'all' })
  const three = await start(b)
  await jolty.sendMessage(three.id, 'hello three')
  await wait(() => ends(three.id) >= 1, 'nowhere to go')
  check(Boolean(meta(three.id).limit) && requests('sk-kkk').length === 0, 'with only a paid key and another company left it stops, with its card')

  // 3. another company, once the user ticked it: a brief with the request and what was done
  store.saveSettings({ limitAutoProfiles: [x] })
  limited({ 'sk-aaa': 'tool', 'sk-bbb': 'all' })
  const four = await start(a)
  fs.writeFileSync(path.join(home, 'notes.pdf'), 'x')
  await jolty.sendMessage(four.id, 'RUN_TOOL BASH_CMD=echo four >> four.txt', [{ id: 'f', name: 'notes.pdf', mime: 'application/pdf', path: path.join(home, 'notes.pdf') }])
  await wait(() => ends(four.id) >= 1, 'it goes on with Codex', 90000)
  const said = rows(process.env.MOCK_RESPONSES_LOG!).map((r) => r.text ?? '').find((s) => s.includes('four.txt')) ?? ''
  check(meta(four.id).engine === 'codex' && answered(four.id), 'ticked: Codex takes over in the same chat')
  check(said.includes('You are taking over a conversation started in Claude Code') && said.includes('[done] Bash: echo four') && said.includes('notes.pdf'), 'the brief names the old engine, the command already run and the file of the message')
  check(lines('four.txt') === 1, 'the command did not run on Codex again')
  check(Boolean(meta(four.id).pastEngineIds?.length), 'the old engine conversation stays known')

  // 4. Codex at its own limit
  limited({ codex: 'all' })
  // half an hour later: A may be asked again
  ;(jolty.limits as any).empty.clear()
  store.saveSettings({ limitAuto: false })
  const five = await start(x)
  await jolty.sendMessage(five.id, 'hello five')
  // the first "idle" can come before Codex announces its turn: the stop itself is what counts
  await wait(() => Boolean(meta(five.id).limit), 'Codex at its limit', 90000)
  console.log('   codex statuses:', events.flatMap((e) => (e.type === 'status' && e.sessionId === five.id ? [e.status] : [])).join(' > '))
  check(Boolean(meta(five.id).limit), `Codex says it is out of usage (${jolty.history(five.id).map((i) => (i.kind === 'notice' ? i.text : '')).filter(Boolean).join(' | ').slice(0, 160)})`)
  const back = (await jolty.limitTargets(five.id)).find((y) => y.profileId === a)
  check(Boolean(back), 'A is offered to it')
  if (back) await jolty.limitContinue(five.id, back)
  await wait(() => answered(five.id), 'five answered on A')
  check(meta(five.id).engine === 'claude' && requests('sk-aaa').some((r) => r.handoff && r.all_text.includes('hello five')), 'from Codex to Claude Code with the brief')

  // by itself from Codex: its stop is told once, so there is one move
  store.saveSettings({ limitAuto: true, limitAutoProfiles: [a] })
  ;(jolty.limits as any).empty.clear()
  const six = await start(x)
  await jolty.sendMessage(six.id, 'hello six')
  await wait(() => answered(six.id) && events.some((e) => e.type === 'status' && e.sessionId === six.id && e.status === 'idle' && meta(six.id).profileId === a), 'six answered on A', 90000)
  check(requests('sk-aaa').filter((r) => r.all_text.includes('hello six')).length === 1 && !events.some((e) => e.type === 'status' && e.sessionId === six.id && e.status === 'error'), 'from Codex by itself: once, with no error in between')
  store.saveSettings({ limitAuto: false })

  // 5. a started session, resumed at the reset by the scheduler
  limited({ 'sk-aaa': 'all' })
  const lead = await start(a)
  const kid = (await (jolty as any).startChild(lead.id, { title: 'Kid', brief: 'hello kid', isolate: true })).meta as SessionMeta
  await wait(() => ends(kid.id) >= 1, 'the kid stops')
  check((jolty as any).lastProblem(kid.id).startsWith('Stopped at the usage limit'), 'the lead is told why its session stopped')
  const m = (jolty as any).live.get(kid.id).meta as SessionMeta
  m.limit = { ...m.limit!, resetsAt: Date.now() + 1500 }
  jolty.limits.resumeAtReset(kid.id, true)
  const plan = jolty.scheduler.list()
  check(plan.length === 1 && plan[0].resumes === kid.id && Boolean(JSON.parse(fs.readFileSync(path.join(process.env.JOLTY_DATA_DIR!, 'schedules.json'), 'utf8')).length), 'the plan is on the Scheduled list, on disk')
  await jolty.scheduler.tick()
  check(!answered(kid.id), 'not before its time')
  limited({})
  await new Promise((r) => setTimeout(r, 1600))
  const before = ends(kid.id)
  await Promise.all([jolty.scheduler.tick(Date.now() + 60000), jolty.scheduler.tick(Date.now() + 60000)])
  await wait(() => ends(kid.id) > before && answered(kid.id), 'the kid goes on')
  check(requests('sk-aaa').filter((r) => r.last.includes('Jolty: the last turn') || r.all_text.includes('The limit has reset')).length === 1, 'resumed once')
  check(meta(kid.id).parentId === lead.id && Boolean(meta(kid.id).worktree) && jolty.scheduler.list().length === 0, 'still the session of its lead, in its worktree; the plan is gone')

  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  await jolty.shutdown()
  app.exit(failures ? 1 : 0)
}).catch((e) => {
  console.error(e)
  app.exit(1)
})
