// A chat moves up the list only when a message goes out or an answer comes in: not for settings, switches or notes, and above all
// not for the Computer kill key (Ctrl+Alt+Esc), which once gave hundreds of old chats today's date. The real main process, on a
// data folder of its own. The kill key itself is never registered or sent.
// Run with: npm run test:chat-dates
import './tmp-root.mjs'
import { app } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChatEvent, SessionMeta } from '../src/shared/types'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-dates-'))
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}

// how often the list of conversations is put on disk
let writes = 0
const rename = fs.renameSync
fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
  if (path.basename(String(to)) === 'sessions.json') writes++
  rename(from, to)
}) as typeof fs.renameSync

app.whenReady().then(async () => {
  try {
    const store = await import('../src/main/store')
    const { Jolty } = await import('../src/main/jolty')
    const { killSwitch } = await import('../src/main/computer/native')
    const events: ChatEvent[] = []

    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-dates-proj-'))
    store.saveProfiles([{ id: 'claude-test', name: 'Test', engine: 'claude', auth: 'existing', color: '#888888' }])
    const day = 86_400_000
    const chats: SessionMeta[] = Array.from({ length: 60 }, (_, i) => ({
      id: `chat-${i}`,
      profileId: 'claude-test',
      engine: 'claude',
      cwd: project,
      title: `Chat ${i}`,
      permissionMode: 'ask',
      // two of three have the Computer switch on, as after weeks of use
      computer: i % 3 !== 0 || undefined,
      createdAt: Date.now() - (i + 2) * day,
      updatedAt: Date.now() - (i + 1) * day
    }))
    store.saveSessions(chats)

    const jolty = new Jolty((e) => events.push(e))
    const core = jolty as unknown as {
      busy: Set<string>
      computerKilled(using: string[]): void
      onEngineEvent(e: ChatEvent): void
      transcript(id: string): Array<{ kind: string }>
      liveSession(id: string): unknown
    }
    const dates = (): string => jolty.sessions().map((s) => `${s.id}:${s.updatedAt}`).join(' ')
    const notes = (): string[] => jolty.sessions().filter((s) => core.transcript(s.id).some((i) => i.kind === 'notice')).map((s) => s.id).sort()
    const meta = (id: string): SessionMeta => jolty.sessions().find((s) => s.id === id)!

    // ---- the kill key: chat-1 has a turn running, chat-2 used the PC a moment ago, the others only had the switch on
    core.busy.add('chat-1')
    let before = dates()
    writes = 0
    core.computerKilled(['chat-2'])
    check(dates() === before, 'kill key: the order and every date stay as they were')
    check(writes === 1, `kill key: the list is saved once for 40 chats (saved ${writes} times)`)
    check(jolty.sessions().every((s) => !s.computer), 'kill key: no chat keeps the computer')
    check(notes().join() === 'chat-1,chat-2', `kill key: the note is only in the chats at work (${notes().join()})`)
    check(events.filter((e) => e.type === 'meta' && !e.meta.computer).length === 40, 'kill key: every window is told of all 40 switches')

    writes = 0
    core.computerKilled([])
    check(writes === 0 && notes().length === 2, 'kill key a second time: nothing is saved or written again')
    core.busy.delete('chat-1')

    // ---- one press, two signals
    let stopped = 0
    let killed = 0
    const told: string[][] = []
    const stop = killSwitch(
      () => stopped++,
      { recent: () => (killed ? [] : ['chat-9']), killAll: async () => (killed++, []) },
      (using) => told.push(using)
    )
    stop()
    stop()
    await new Promise((r) => setTimeout(r, 20))
    check(stopped === 2 && killed === 2, 'one press seen twice: everything is stopped on each signal')
    check(told.length === 1 && told[0].join() === 'chat-9', 'one press seen twice: the chats are told once, with who was at the PC')

    // ---- settings, switches and notes are not activity
    before = dates()
    await jolty.setMcpOff('chat-5', ['magic'])
    await jolty.setModel('chat-6', 'sonnet')
    await jolty.setEffort('chat-6', 'high')
    await jolty.setPermissionMode('chat-7', 'full')
    await jolty.setBrowser('chat-8', false)
    jolty.renameSession('chat-9', 'Alt nume')
    jolty.setFlags(['chat-10'], { pinned: true })
    core.onEngineEvent({ type: 'status', sessionId: 'chat-11', status: 'running' })
    core.onEngineEvent({ type: 'item', sessionId: 'chat-11', item: { kind: 'notice', id: 'n1', level: 'info', text: 'note' } })
    core.onEngineEvent({ type: 'status', sessionId: 'chat-11', status: 'idle' })
    core.onEngineEvent({ type: 'meta', sessionId: 'chat-12', meta: { ...meta('chat-12'), updatedAt: 1 } })
    check(dates() === before, 'settings, a title, a pin, a note and an old engine copy leave every date alone')
    check(meta('chat-5').mcpOff?.join() === 'magic' && meta('chat-9').title === 'Alt nume', 'and what was set is kept')

    // ---- an answer moves the chat, when its turn ends
    core.onEngineEvent({ type: 'status', sessionId: 'chat-20', status: 'running' })
    core.onEngineEvent({ type: 'delta', sessionId: 'chat-20', itemId: 'a1', kind: 'assistant', delta: 'Gata.' })
    core.onEngineEvent({ type: 'status', sessionId: 'chat-20', status: 'idle' })
    check(jolty.sessions()[0].id === 'chat-20', 'an answer puts its chat at the top')

    // ---- a message moves the chat, at once
    core.liveSession = (id) => ({ meta: meta(id), send: async () => undefined })
    const was = meta('chat-30').updatedAt
    await jolty.sendMessage('chat-30', 'salut, ce mai faci cu proiectul')
    check(jolty.sessions()[0].id === 'chat-30' && meta('chat-30').updatedAt > was, 'a sent message puts its chat at the top')
  } catch (err) {
    console.error(err)
    failures++
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  app.exit(failures ? 1 : 0)
})
