// What a lead does with the sessions it started, in the real main process with engines that only take messages: waiting for the first
// one, a session that waits for the user, closing one, a folder of its own. Real engines: lead-tools-engines-test.ts.
// Run with: npm run test:lead-tools
import './tmp-root.mjs'
import { app } from 'electron'
import { execFileSync } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChatEvent, SessionMeta } from '../src/shared/types'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-leadtools-'))
process.env.JOLTY_TEST = '1'
process.env.CLAUDE_CONFIG_DIR = path.join(process.env.JOLTY_DATA_DIR, 'claude')
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

let failures = 0
const check = (ok: boolean, what: string): void => {
  fs.writeSync(1, `${ok ? 'PASS' : 'FAIL'}  ${what}\n`)
  if (!ok) failures++
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  try {
    const store = await import('../src/main/store')
    const { Jolty } = await import('../src/main/jolty')
    const { handleJoltyTools } = await import('../src/main/jolty-tools')
    const folder = (name: string): string => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `jolty-leadtools-${name}-`)))
    const [project, other] = [folder('proj'), folder('other')]
    const git = (...a: string[]): string => execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim()
    git('init', '-q')
    fs.writeFileSync(path.join(other, 'README.md'), 'other\n')
    git('add', '.')
    git('commit', '-q', '-m', 'first')
    store.saveProfiles([{ id: 'claude-test', name: 'Test', engine: 'claude', auth: 'existing', color: '#888888' }])
    const jolty = new Jolty(() => undefined)

    const closed: string[] = []
    const prompts = new Map<string, string[]>()
    const core = jolty as unknown as { onEngineEvent(e: ChatEvent): void; liveSession(id: string): unknown; live: Map<string, unknown> }
    const status = (id: string, s: 'running' | 'idle'): void => core.onEngineEvent({ type: 'status', sessionId: id, status: s })
    core.liveSession = (id) => {
      const had = core.live.get(id)
      if (had) return had
      const s = {
        meta: meta(id),
        send: async (p: string) => {
          prompts.set(id, [...(prompts.get(id) ?? []), p])
          s.meta.engineSessionId ??= `engine-${id}`
          status(id, 'running')
        },
        interrupt: async () => undefined,
        close: async () => void closed.push(id)
      }
      core.live.set(id, s)
      return s
    }
    const meta = (id: string): SessionMeta => jolty.sessions().find((s) => s.id === id)!
    const end = (id: string, text: string): void => {
      core.onEngineEvent({ type: 'item', sessionId: id, item: { kind: 'assistant', id: randomUUID(), text } })
      status(id, 'idle')
    }
    const asks = (id: string, requestId: string): void => core.onEngineEvent({ type: 'permission', sessionId: id, request: { id: requestId, toolName: 'Bash', title: 'npm install', canAllowForSession: false } })
    const lead = (await jolty.startSession({ profileId: 'claude-test', cwd: project, permissionMode: 'full', title: 'Lead' })).id
    // the lead is in its turn all along: no wake-ups in this test but the ones asked for
    status(lead, 'running')
    const tool = async (name: string, args: object = {}): Promise<{ text: string; error: boolean }> => {
      const r = (await handleJoltyTools(lead, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }
      return { text: r.result.content[0].text, error: r.result.isError === true }
    }
    const start = async (title: string, more: object = {}): Promise<{ text: string; error: boolean; id: string }> => {
      const r = await tool('start_session', { title, brief: 'do it', isolate: false, ...more })
      return { ...r, id: /\(id: ([0-9a-f-]+)\)/.exec(r.text)?.[1] ?? '' }
    }
    /** a wait that is still open after a moment, and what it says once `then` happened */
    const waiting = async (args: object, then: () => void): Promise<string | undefined> => {
      let said: string | undefined
      const p = tool('wait_for_sessions', args).then((r) => (said = r.text))
      await pause(150)
      if (said !== undefined) return undefined
      then()
      await Promise.race([p, pause(2000)])
      return said
    }

    // ---- wait: all, the first one, one nobody read yet
    const [a, b, c] = [(await start('Alpha')).id, (await start('Beta')).id, (await start('Gamma')).id]
    let t = await waiting({ any: true }, () => end(b, `${'b'.repeat(500)} beta is done`))
    check(Boolean(t && t.startsWith('- Beta') && /RUNNING/.test(t)), `any: returns when the first one ends, that one first (${t?.slice(0, 60)})`)
    check(Boolean(t && t.includes('b'.repeat(500))), 'and its report is longer than 300 characters: it was not read yet')
    check(!(await tool('list_sessions', { ids: [b] })).text.includes('b'.repeat(400)), 'read once, it is short')
    end(a, 'alpha is done')
    const at = Date.now()
    t = (await tool('wait_for_sessions', { any: true })).text
    check(Date.now() - at < 500 && t.startsWith('- Alpha'), 'any: one that ended before the call returns at once')
    t = await waiting({ any: true }, () => end(c, 'gamma is done'))
    check(Boolean(t?.startsWith('- Gamma')), 'any: the ones already read do not end the next wait')

    // ---- one that waits for the user
    for (const id of [a, b]) await tool('send_to_session', { id, message: 'more' })
    t = await waiting({}, () => asks(a, 'q1'))
    check(Boolean(t && /Alpha[^\n]*WAITING FOR THE USER[^\n]*\n {2}asks the user for approval of Bash: npm install/.test(t)), 'a question to the user ends the wait and is told')
    check(/Alpha/.test((await tool('list_sessions', { state: 'waiting' })).text) && !/Beta/.test((await tool('list_sessions', { state: 'waiting' })).text), 'the filter finds it')
    t = await waiting({}, () => end(b, 'beta again'))
    check(Boolean(t && /Beta/.test(t)), 'the others are still waited for; with only waiting ones left there is nothing to wait for')
    core.onEngineEvent({ type: 'permissionResolved', sessionId: a, requestId: 'q1' })
    check(/Alpha[^\n]*RUNNING/.test((await tool('list_sessions')).text), 'answered: it runs again')

    // ---- close
    const no = await tool('close_session', { id: a })
    check(no.error && /still working/.test(no.text) && !meta(a).leadClosed, 'a working session is not closed without stop')
    asks(a, 'q2')
    check(/waits for the user, for approval of Bash/.test((await tool('close_session', { id: a })).text), 'nor one that waits for the user')
    const before = jolty.history(b).length
    check(/^Closed "Beta"/.test((await tool('close_session', { id: b })).text) && closed.join() === b && !core.live.has(b), 'a finished one is closed and its engine let go')
    check(meta(b).leadClosed === true && jolty.history(b).length === before, 'its conversation is still there')
    check(/closed already/.test((await tool('close_session', { id: b })).text), 'closing twice says so')
    t = (await tool('list_sessions')).text
    check(!t.includes(b) && /1 closed not shown/.test(t), 'it is out of the list')
    check((await tool('list_sessions', { state: 'closed' })).text.includes(b), 'and in the list of the closed ones')
    check(/^Stopped and closed "Alpha"/.test((await tool('close_session', { id: a, stop: true })).text) && !/RUNNING|WAITING/.test((await tool('list_sessions', { state: 'closed' })).text), 'with stop, a working one is stopped first')
    check((await tool('close_session', { id: lead })).error && (await tool('close_session', { id: 'nope' })).error, 'only sessions this chat started')

    // the user goes on in a closed one: no business of the lead
    await jolty.sendMessage(b, 'one more thing')
    status(lead, 'idle')
    end(b, 'done for the user')
    await pause(3600)
    check((prompts.get(lead) ?? []).length === 0, 'a closed session does not wake the lead')
    await tool('send_to_session', { id: b, message: 'back to work' })
    check(!meta(b).leadClosed && /Beta[^\n]*RUNNING/.test((await tool('list_sessions')).text), 'send_to_session opens it again')
    asks(b, 'q3')
    await tool('send_to_session', { id: c, message: 'more' })
    end(c, 'gamma again')
    await pause(3600)
    check(/Still running: 1 \(Beta: WAITING FOR THE USER, for approval of Bash: npm install\)/.test(prompts.get(lead)?.[0] ?? ''), 'a wake-up says which of the others waits for the user')
    status(lead, 'running')

    // ---- a folder of its own
    const count = jolty.sessions().length
    for (const [cwd, why] of [[path.join(other, 'nope'), /does not exist/], [path.join(other, 'README.md'), /is a file/], [os.homedir(), /not a project folder/], [store.dataDir(), /not a project folder/], ['relative', /absolute/]] as const) {
      const r = await start('Bad', { cwd })
      check(r.error && why.test(r.text), `refused: ${path.basename(cwd) || cwd}`)
    }
    check(jolty.sessions().length === count, 'and none of them left a session behind')
    const own = await start('Elsewhere', { cwd: other, isolate: true })
    const w = meta(own.id).worktree
    check(Boolean(w && path.relative(w.root, other) === '' && git('branch', '--list', w.branch).includes(w.branch)), 'its worktree is cut from the repository of that folder')
    // uncommitted work in that folder: named in the answer, and taken along only when asked
    fs.writeFileSync(path.join(other, 'draft.txt'), 'draft')
    const dry = await start('Without', { cwd: other, isolate: true })
    check(/1 uncommitted file \(draft\.txt\) that is NOT in its worktree/.test(dry.text) && !fs.existsSync(path.join(meta(dry.id).cwd, 'draft.txt')), 'uncommitted work: the lead is told it stayed out')
    const wet = await start('With', { cwd: other, isolate: true, uncommitted: true })
    check(/went with it \(1 file: draft\.txt\)/.test(wet.text) && fs.existsSync(path.join(meta(wet.id).cwd, 'draft.txt')) && /holds the lead's uncommitted changes/.test(prompts.get(wet.id)![0]), 'uncommitted: true takes it along, and the session knows')
    const old = await start('From', { cwd: other, isolate: true, from: git('rev-parse', 'HEAD') })
    check(!old.error && meta(old.id).worktree?.base === git('rev-parse', 'HEAD'), 'from: another commit')
    for (const [more, why] of [[{ from: 'nope' }, /not a branch, tag or commit/], [{ from: 'HEAD', uncommitted: true }, /do not go together/], [{ isolate: false, uncommitted: true }, /its own worktree/]] as const) {
      const r = await start('Bad', { cwd: other, isolate: true, ...more })
      check(r.error && why.test(r.text), `refused: ${JSON.stringify(more)}`)
    }
    for (const k of [dry, wet, old]) await tool('close_session', { id: k.id, stop: true })
    fs.rmSync(path.join(other, 'draft.txt'))
    const plain = await start('In place', { cwd: other })
    check(meta(plain.id).cwd === other && /works in the folder .* itself/.test(plain.text), 'isolate false: in that folder itself')
    check(/You work in the folder/.test(prompts.get(plain.id)?.[0] ?? '') && !/lead's folder/.test(prompts.get(plain.id)?.[0] ?? ''), 'and the session is told so')
    end(own.id, 'done')
    check(/worktree .* and its branch .* are kept/.test((await tool('close_session', { id: own.id })).text) && fs.existsSync(w!.path) && git('branch', '--list', w!.branch) !== '', 'closed: worktree and branch stay')

    // ---- things only one session can use at a time
    const as = async (id: string, args: object): Promise<string> => {
      const r = (await handleJoltyTools(id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'resource_lock', arguments: args } })) as { result: { content: { text: string }[] } }
      return r.result.content[0].text
    }
    const said = (id: string): string => prompts.get(id)?.at(-1) ?? ''
    for (const k of jolty.sessions().filter((s) => s.parentId === lead && !s.leadClosed)) await tool('close_session', { id: k.id, stop: true })
    const [x, y, z] = [(await start('Xeno')).id, (await start('Yoda')).id, (await start('Zed')).id]
    ;(jolty as unknown as { lockWait: { long: number } }).lockWait.long = 200
    check(/"Unity" is yours until you release it or your turn ends/.test(await as(x, { action: 'take', name: 'Unity', reason: 'a build' })), 'lock: taken')
    t = await as(y, { action: 'take', name: 'unity' })
    check(/held by the session "Xeno" since just now \("a build"\)\. Your place in line is kept \(number 1\)/.test(t), `lock: the next one waits and is told who has it (${t})`)
    check(jolty.history(y).some((i) => i.kind === 'notice' && /Unity.*Xeno/.test(i.text)), 'lock: its chat says what it waits for')
    const calls = as(z, { action: 'take', name: 'Unity' })
    await pause(50)
    await jolty.sendMessage(z, 'the user writes')
    const wrote = Date.now()
    check(/number 2/.test(await calls) && Date.now() - wrote < 100, 'lock: a message of the user ends the wait, the place stays')
    end(y, 'I wait for Unity')
    t = (await tool('list_sessions')).text
    check(/Yoda[^\n]*RUNNING[^\n]*\n {2}stands in line: "unity" is held by the session "Xeno"|Yoda[^\n]*RUNNING[^\n]*\n {2}stands in line: "Unity" is held by the session "Xeno"/.test(t) && /Xeno[^\n]*\n {2}holds "Unity"/.test(t), 'lock: for the lead it is still at work, and the list says why')
    const n = prompts.get(y)!.length
    end(x, 'built')
    await pause(100)
    check(prompts.get(y)!.length === n + 1 && /"unity" is free and yours now/.test(said(y)), 'lock: free when the turn of the holder ends, and the next one is written to')
    check(/number 1/.test(await as(z, { action: 'take', name: 'Unity' })), 'lock: the line moved on')
    // the user stops the holder: the last one is at work, so it hears when its turn ends
    await jolty.interrupt(y)
    check(/held by you/.test(await as(z, { action: 'list' })), 'lock: a stopped session gives everything back')
    end(z, 'waiting')
    await pause(1200)
    check(/is free and yours now/.test(said(z)), 'lock: given in the middle of a turn, it is told after the turn')
    check(/yours until you release it, also after/.test(await as(z, { action: 'take', name: 'Unity', keep: true })), 'lock: keep')
    await tool('send_to_session', { id: x, message: 'again' })
    await as(x, { action: 'take', name: 'Unity' })
    end(x, 'waiting for Zed')
    check(/Xeno[^\n]*RUNNING/.test((await tool('list_sessions')).text), 'lock: in line behind a session at work counts as working')
    t = await waiting({ ids: [x] }, () => end(z, 'left it open'))
    check(Boolean(t && /Xeno[^\n]*idle with a problem/.test(t) && /NOT FINISHED|Not finished: it stands in line for "Unity", held by the session "Zed"/.test(t)), 'lock: behind one that is idle and keeps it, the lead hears of it')
    await tool('close_session', { id: z })
    await pause(100)
    check(/is free and yours now/.test(said(x)), 'lock: closing the holder frees it')
    // the lead itself has it: a session in line for it must not look busy to the lead, both would wait for ever
    await as(lead, { action: 'take', name: 'Blender' })
    await as(x, { action: 'take', name: 'Blender' })
    end(x, 'needs Blender')
    t = (await tool('wait_for_sessions', { ids: [x] })).text
    check(/held by you/.test(t) && !/RUNNING/.test(t), 'lock: a session that waits for its own lead is told to the lead at once')
    await as(lead, { action: 'release', name: 'blender' })
    await pause(100)
    check(/"Blender" is free and yours/.test(said(x)), 'lock: and goes on when the lead lets go')
  } catch (err) {
    fs.writeSync(1, `${err instanceof Error ? err.stack : String(err)}\n`)
    failures++
  }
  fs.writeSync(1, failures ? `${failures} FAILED\n` : 'ALL PASSED\n')
  app.exit(failures ? 1 : 0)
})
