// The tools a lead has for the sessions it started (main/session-tools.ts) and pc_status (main/pc-status.ts), without an engine
// and without PowerShell. Run with: npm run test:session-tools
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { bindJoltyTools, handleJoltyTools, JOLTY_READ_TOOLS, joltyToolsPrompt, type ToolHost } from '../src/main/jolty-tools'
import { cpuBusy, diskBusy, gpuBusy, mediaOf, pcStatus, readPc, type PcProbes, type PerfSample, type WinBase } from '../src/main/pc-status'
import { askSummary, checkCwd, formatSessions, parseListArgs, PendingAsks, tail, type SessionView } from '../src/main/session-tools'
import type { ChatEvent, PermissionRequest, SessionMeta } from '../src/shared/types'

const NOW = 10_000_000
const kid = (id: string, more: Partial<SessionMeta> = {}): SessionMeta => ({ id, title: `Job ${id}`, profileId: 'p', engine: 'claude', cwd: '/work', permissionMode: 'full', createdAt: 1, updatedAt: NOW - 60000, parentId: 'lead', ...more })
const ask = (id: string, more: Partial<PermissionRequest> = {}): PermissionRequest => ({ id, toolName: 'Bash', title: 'Run a command', canAllowForSession: false, ...more })
const long = `${'step by step. '.repeat(400)}\n\n| a | b |\nDone: merged.`
const view = (more: Partial<SessionView> = {}): SessionView => ({
  busy: (id) => id === 'run' || id === 'wait',
  waiting: (id) => (id === 'wait' ? 'approval of Bash: Run a command' : undefined),
  problem: (id) => (id === 'bad' ? 'out of context' : id === 'limit' ? 'Stopped at the usage limit of its account' : ''),
  lastAnswer: (_id, max = 1200) => tail(long, max),
  lastActivity: (id) => ({ run: NOW, wait: NOW - 5 * 60000, bad: NOW - 3 * 3600000 })[id],
  ...more
})
const all = [kid('done'), kid('run'), kid('wait', { worktree: { path: '/wt/x', branch: 'jolty/x', base: 'b', root: '/work' } }), kid('bad'), kid('limit'), kid('old', { leadClosed: true })]
const list = (args: Record<string, unknown> = {}, unread: string[] = []): string => formatSessions(view(), all, parseListArgs(args), unread, NOW)

test('the list is short, says each state, and what a session waits on the user for', () => {
  const t = list()
  assert.match(t, /Job run \(id: run\) RUNNING, folder \/work, active just now/)
  assert.match(t, /Job wait \(id: wait\) WAITING FOR THE USER, branch jolty\/x, folder \/wt\/x, last active 5 min ago\n {2}asks the user for approval of Bash: Run a command/)
  assert.match(t, /\(id: bad\) idle with a problem, folder \/work, last active 3 h ago[\s\S]*ENDED WITH A PROBLEM: out of context/)
  assert.match(t, /\(id: limit\)[^\n]*\n[^\n]*\n {2}NOT FINISHED: Stopped at the usage limit/)
  assert.ok(!t.includes('(id: old)') && /1 closed not shown/.test(t))
  assert.match(t, /Done: merged\./, 'the end of the answer, where the result is')
  assert.match(t, /list_sessions with ids and full: true/)
  assert.ok(t.length < 3000, `five sessions with 5000 character answers in ${t.length} characters`)
})

test('filter, limit, whole answers, and a result the lead has not read', () => {
  const ids = (t: string): string[] => [...t.matchAll(/^- .*?\(id: (\w+)\)/gm)].map((m) => m[1])
  assert.deepEqual(ids(list({ state: 'running' })), ['run'])
  assert.deepEqual(ids(list({ state: 'waiting' })), ['wait'])
  assert.deepEqual(ids(list({ state: 'problem' })), ['limit', 'bad'])
  assert.deepEqual(ids(list({ state: 'closed' })), ['old'])
  assert.match(list({ state: 'closed' }), /CLOSED, idle/)
  assert.deepEqual(ids(list({ limit: 2 })), ['run', 'done'])
  assert.match(list({ limit: 2 }), /3 more not shown/)
  assert.ok(list({ full: true, limit: 1 }).includes(long.trim()))
  // unread: first in the list, 1200 characters with its layout
  const t = list({}, ['bad'])
  assert.equal(ids(t)[0], 'bad')
  assert.ok(t.includes('| a | b |\nDone: merged.'))
  assert.throws(() => parseListArgs({ state: 'sleeping' }), /state must be one of all, running, waiting/)
  assert.match(formatSessions(view(), [], parseListArgs({})), /No open session/)
  assert.match(formatSessions(view(), [kid('done')], parseListArgs({ state: 'waiting' })), /None of your sessions/)
})

test('what waits on the user: kept from the events, gone with the answer or the turn', () => {
  const p = new PendingAsks()
  const perm = (request: PermissionRequest): ChatEvent => ({ type: 'permission', sessionId: 'a', request })
  p.track(perm(ask('1')), 5)
  p.track(perm(ask('2')))
  assert.equal(p.of('a'), 'approval of Bash: Run a command (and 1 more waiting)')
  p.track({ type: 'permissionResolved', sessionId: 'a', requestId: '1' })
  assert.ok(p.has('a'))
  p.track({ type: 'status', sessionId: 'a', status: 'running' })
  assert.ok(p.has('a'))
  p.track({ type: 'status', sessionId: 'a', status: 'idle' }, 77)
  assert.equal(p.of('a'), undefined)
  assert.equal(p.lastActivity('a'), 77)
  p.track({ type: 'settingsChanged' })
  p.forget('a')
  assert.equal(p.lastActivity('a'), undefined)
})

test('a request in one line, whatever kind it is', () => {
  assert.match(askSummary(ask('1', { toolName: 'AskUserQuestion', questions: [{ question: 'Which\ncolor?', options: [{ label: 'Red' }, { label: 'Blue' }] }, { question: 'Size?', options: [] }] })), /^an answer: "Which color\?" \(and 1 more\), choices: Red \/ Blue$/)
  assert.equal(askSummary(ask('1', { plan: '\n# Rewrite the parser\nmore' })), 'approval of its plan: # Rewrite the parser')
  assert.match(askSummary(ask('1', { toolName: 'mcp__jolty-computer', title: 'Use Paint' })), /^approval of computer control: Use Paint$/)
  assert.equal(askSummary(ask('1', { detail: 'npm ci\nmore' })), 'approval of Bash: Run a command: npm ci')
  assert.equal(askSummary(ask('1', { detail: '{\n "a": 1' })), 'approval of Bash: Run a command')
  assert.ok(askSummary(ask('1', { detail: 'x'.repeat(900) })).length <= 220)
})

test('cwd: an existing project folder only, never a drive, the home or the data of Jolty', async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-cwd-')))
  const own = { home: path.join(root, 'users', 'me'), data: path.join(root, 'data') }
  const good = path.join(own.home, 'app')
  const tree = path.join(own.data, 'worktrees', 'x')
  for (const d of [good, tree, path.join(own.data, 'profiles')]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(good, 'a.txt'), '')
  const no = (v: unknown, why: RegExp): Promise<void> => assert.rejects(checkCwd(v, own), (e: Error) => why.test(e.message) && /No session was started/.test(e.message))
  assert.equal(await checkCwd(`  ${good}${path.sep}`, own), good)
  assert.equal(await checkCwd(tree, own), tree, 'the worktree of another session')
  await no(path.join(good, 'nope'), /does not exist/)
  await no(path.join(good, 'a.txt'), /is a file/)
  await no('app', /absolute path/)
  await no('', /absolute path/)
  await no('\\\\server\\share', /network or device/)
  await no('//server/share', /network or device/)
  for (const d of [path.parse(root).root, own.home, path.dirname(own.home), own.data, path.join(own.data, 'profiles'), path.join(own.data, 'worktrees')]) await no(d, /not a project folder/)
  if (process.platform === 'win32') await no('/c/work', /drive letter/)
  // what programs read or run by themselves: a session there could write hooks and settings nobody was asked about
  for (const d of ['.git', '.git/hooks', '.claude', '.vscode']) {
    fs.mkdirSync(path.join(good, d), { recursive: true })
    await no(path.join(good, d), /settings|run by themselves/)
  }
  if (process.platform === 'win32')
    for (const d of ['AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup', 'Documents/WindowsPowerShell']) {
      fs.mkdirSync(path.join(own.home, d), { recursive: true })
      await no(path.join(own.home, d), /run by themselves/)
    }
  // a repository that lies below such a folder is a project like any other (.claude/worktrees/x)
  const below = path.join(good, '.claude', 'worktrees', 'x')
  fs.mkdirSync(path.join(below, 'src'), { recursive: true })
  fs.writeFileSync(path.join(below, '.git'), 'gitdir: elsewhere')
  assert.equal(await checkCwd(path.join(below, 'src'), own), path.join(below, 'src'))
  // a link does not lead around the rule
  fs.symlinkSync(own.data, path.join(good, 'link'), 'junction')
  await no(path.join(good, 'link'), /not a project folder/)
})

test('the tools: any, stop and cwd reach the app, and only what was shown counts as read', async () => {
  const seen: string[][] = []
  const waits: unknown[][] = []
  const starts: unknown[] = []
  const closes: unknown[][] = []
  bindJoltyTools({
    ...view(),
    meta: (id) => [...all, { ...kid('lead'), parentId: undefined }].find((k) => k.id === id),
    children: (id) => (id === 'lead' ? all : []),
    unread: () => ['done'],
    seen: (_l, ids) => void seen.push(ids),
    waitIdle: async (...a) => void waits.push(a),
    startChild: async (_l, input) => (starts.push(input), { meta: kid('new'), note: '' }),
    closeChild: async (...a) => (closes.push(a), 'Closed.'),
    pcStatus: async (id) => `RAM for ${id}`
  } as Partial<ToolHost> as ToolHost)
  const rpc = async (sid: string, method: string, params: object = {}): Promise<{ tools: { name: string }[]; content: { text: string }[]; isError?: boolean }> => ((await handleJoltyTools(sid, { jsonrpc: '2.0', id: 1, method, params })) as { result: never }).result
  const call = async (name: string, args: object = {}): Promise<{ text: string; error: boolean }> => {
    const r = await rpc('lead', 'tools/call', { name, arguments: args })
    return { text: r.content[0].text, error: r.isError === true }
  }
  const mine = (await rpc('lead', 'tools/list')).tools.map((t) => t.name)
  for (const t of ['list_sessions', 'wait_for_sessions', 'close_session', 'pc_status']) assert.ok(mine.includes(t), t)
  const theirs = (await rpc('run', 'tools/list')).tools.map((t) => t.name)
  assert.ok(!theirs.includes('close_session') && theirs.includes('pc_status'))
  assert.ok(JOLTY_READ_TOOLS.includes('pc_status') && !JOLTY_READ_TOOLS.includes('close_session'), 'reading runs unasked, closing follows the permission mode')
  for (const t of ['close_session', 'pc_status', 'WAITING FOR THE USER']) assert.ok(joltyToolsPrompt().includes(t), t)

  await call('list_sessions', { state: 'running' })
  assert.deepEqual(seen.pop(), ['run'], 'a filter does not mark the hidden result as read')
  assert.ok((await call('list_sessions', { state: 'x' })).error)
  await call('wait_for_sessions', { any: true, ids: ['run', 'done', 'old'] })
  assert.deepEqual(waits.pop(), [['done', 'run'], 100000, 'lead', true], 'a closed session is not waited for')
  await call('wait_for_sessions')
  assert.equal(waits.pop()?.[3], false)
  assert.ok((await call('wait_for_sessions', { any: 'yes' })).error)
  await call('start_session', { title: 'T', brief: 'B', cwd: 'C:/x' })
  assert.equal((starts.pop() as { cwd?: string }).cwd, 'C:/x')
  await call('start_session', { title: 'T', brief: 'B' })
  assert.ok(!('cwd' in (starts.pop() as object)))
  assert.ok((await call('start_session', { title: 'T', brief: 'B', cwd: 5 })).error)
  await call('close_session', { id: 'done' })
  await call('close_session', { id: 'run', stop: true })
  assert.deepEqual(closes, [['lead', 'done', false], ['lead', 'run', true]])
  assert.equal((await call('pc_status')).text, 'RAM for lead')
})

test('the sessions of other chats: listed only when asked for, never by a started session; a chat that lost one hears it once', async () => {
  const chats = [{ ...kid('lead'), parentId: undefined, title: 'Mine' }, { ...kid('other'), parentId: undefined, title: 'Theirs' }]
  const kids = [kid('run'), kid('far', { parentId: 'other' }), kid('lost', { parentId: 'nobody' })]
  let news = 'lost it'
  const took: string[][] = []
  bindJoltyTools({
    ...view(),
    sessions: () => [...chats, ...kids],
    meta: (id) => [...chats, ...kids].find((k) => k.id === id),
    children: (id) => kids.filter((k) => k.parentId === id),
    takeOver: async (...a) => (took.push(a), 'yours now'),
    news: () => { const n = news; news = ''; return n }
  } as Partial<ToolHost> as ToolHost)
  const call = async (sid: string, name: string, args: object = {}): Promise<string> => ((await handleJoltyTools(sid, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[] } }).result.content.map((c) => c.text).join('\n')
  const own = await call('lead', 'list_sessions')
  assert.ok(own.startsWith('lost it\n') && own.includes('(id: run)') && !own.includes('(id: far)'))
  const theirs = await call('lead', 'list_sessions', { others: true })
  assert.ok(!theirs.includes('lost it') && !theirs.includes('(id: run)'), theirs)
  assert.match(theirs, /\(id: far\)[^\n]*started by the chat "Theirs"/)
  assert.match(theirs, /\(id: lost\)[^\n]*a removed chat/)
  assert.match(await call('run', 'list_sessions', { others: true }), /Only a chat the user talks to/)
  await call('lead', 'take_over_session', { id: 'far' })
  assert.deepEqual(took, [['lead', 'far']])
  const tools = ((await handleJoltyTools('run', { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: { name: string }[] } }).result.tools
  assert.ok(!tools.some((t) => t.name === 'take_over_session'))
})

// ---------------------------------------------------------------------------------------------------------------- pc_status

const GB = 1024 ** 3
const base: WinBase = {
  commitLimitKB: 72 * 1024 * 1024, commitFreeKB: 18 * 1024 * 1024,
  disks: [{ id: 'C:', size: 900 * GB, free: 230 * GB }, { id: 'E:', size: 1800 * GB, free: 9.5 * GB }, { id: 'X:', size: GB, free: 0 }],
  parts: [{ l: 'C', d: 1 }, { l: 'E', d: 2 }], drives: [{ d: '1', m: 4, b: 17 }, { d: '2', m: 3, b: 7 }],
  gpus: ['Parsec Virtual Display Adapter', 'AMD Radeon RX 6800 XT'], vram: [{ n: 'AMD Radeon RX 6800 XT', b: 16 * GB }, { n: 'An old card', b: GB }],
  procs: [{ n: 'busy', c: 1, ws: 1000, cpu: 2000 }, ...Array.from({ length: 12 }, (_, i) => ({ n: `app${i}`, c: i + 1, ws: (i + 1) * GB, cpu: 0 }))], ms: 1000
}
const sample = (t: number, idleE: number, video: number): PerfSample => ({ disks: [{ n: 'C:', idle: t, ts: t }, { n: 'E:', idle: idleE, ts: t }], vram: 4 * GB, gpuTs: t, engines: { 'luid_1_phys_0_eng_0_engtype_3D': 100, 'luid_1_phys_0_eng_1_engtype_Video Codec 0': video } })
const perf = { a: sample(1000, 500, 0), b: sample(2000, 700, 330) }
const times = (busy: number, idle: number): { user: number; nice: number; sys: number; idle: number; irq: number } => ({ user: busy, nice: 0, sys: 0, idle, irq: 0 })
const probes = (out: () => Promise<string>, platform: NodeJS.Platform = 'win32'): PcProbes => {
  let n = 0
  return {
    platform,
    base: () => ({ os: 'Windows 11', uptimeS: 90000, totalMem: 32 * GB, freeMem: 8 * GB, cpu: 'Ryzen', cores: 12 }),
    cpuTimes: () => (n++ ? [times(400, 700), times(100, 0)] : [times(100, 600), times(0, 0)]),
    sleep: async () => undefined,
    windows: out
  }
}

test('pc_status: the numbers and what they are about', async () => {
  const t = await readPc(probes(async () => `${JSON.stringify(base)}\r\n${JSON.stringify(perf)}\r\n`))
  assert.match(t, /Windows 11, up 1 d 1 h\nCPU: Ryzen, 12 threads, busy 80%\nRAM: 8\.0 GB free of 32\.0 GB \(75% used\)\nCommitted memory: 54\.0 GB of the 72\.0 GB limit \(75%\)/)
  assert.match(t, /C: SSD, 230 GB free of 900 GB, busy 0%\n {2}E: USB HDD, 9\.5 GB free of 1800 GB, busy 80%\n {2}X: type unknown, 0\.0 GB free of 1\.0 GB\n/)
  assert.match(t, /GPU: AMD Radeon RX 6800 XT \(16\.0 GB\), busy 33% \(Video Codec 0\), video memory in use 4\.0 GB/)
  assert.match(t, /app11 x12: 12\.0 GB, CPU 0%/)
  assert.ok(!t.includes('app3') && /Also using the CPU:\n {2}busy: 0\.0 GB, CPU 17%$/.test(t))
})

test('pc_status: what Windows printed before the time ran out is used, and what is missing is said', async () => {
  const half = await readPc(probes(async () => `${JSON.stringify(base)}\r\n{"a":{"dis`))
  assert.match(half, /did not answer in time about how busy[\s\S]*C: SSD, 230 GB free of 900 GB\n[\s\S]*GPU: AMD Radeon RX 6800 XT \(16\.0 GB\)\n/)
  for (const out of [async () => '', async () => Promise.reject(new Error('no PowerShell'))]) assert.match(await readPc(probes(out)), /RAM: 8\.0 GB[\s\S]*did not answer in time about the disks/)
  assert.match(await readPc(probes(async () => assert.fail('no PowerShell on Linux'), 'linux')), /RAM: 8\.0 GB[\s\S]*only on Windows/)
})

test('pc_status: samples that say nothing give no number; one reading serves everyone who asks together', async () => {
  assert.equal(cpuBusy([times(1, 1)], [times(1, 1)]), undefined)
  assert.equal(diskBusy({ a: perf.a, b: perf.a }, 'C:'), undefined)
  assert.equal(diskBusy(perf, 'Z:'), undefined)
  assert.equal(gpuBusy({ a: perf.a, b: { ...perf.b, engines: {} } }), undefined)
  // an engine's processes ended between the samples: its sum fell
  assert.equal(gpuBusy({ a: { ...perf.a, engines: { x: 500 } }, b: { ...perf.b, engines: { x: 10 } } })?.pct, 0)
  assert.deepEqual([mediaOf(3, 11), mediaOf(0, 17), mediaOf(0, 7), mediaOf(undefined, undefined)], ['HDD', 'SSD', 'USB drive', 'type unknown'])
  let runs = 0
  const p = probes(async () => (runs++, ''))
  await Promise.all([pcStatus(p), pcStatus(p), pcStatus(p)])
  await pcStatus(p)
  assert.equal(runs, 1)
})
