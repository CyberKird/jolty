// A lead is woken once for each thing its started sessions have to say: not again for a second "idle", for the same limit
// message, or for what it read itself with wait_for_sessions, and not at all while its own account refuses it. The real main
// process on a data folder of its own, with engines that only write down what they are sent.
// Run with: npm run test:wake-dupes
import './tmp-root.mjs'
import { app } from 'electron'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChatEvent, SessionMeta } from '../src/shared/types'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-wakes-'))
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
// a wake-up goes 3 s after the last session that ended
const settle = (): Promise<void> => pause(3600)

app.whenReady().then(async () => {
  try {
    const store = await import('../src/main/store')
    const { Jolty } = await import('../src/main/jolty')

    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-wakes-proj-'))
    store.saveProfiles([{ id: 'claude-test', name: 'Test', engine: 'claude', auth: 'existing', color: '#888888' }])
    const chat = (id: string, title: string, parentId?: string): SessionMeta => ({
      id, title, parentId, profileId: 'claude-test', engine: 'claude', cwd: project, permissionMode: 'full', titled: true, createdAt: 1, updatedAt: 1
    })
    store.saveSessions([chat('lead', 'Lead'), chat('a', 'Alpha', 'lead'), chat('b', 'Beta', 'lead'), chat('c', 'Gamma', 'lead')])

    const jolty = new Jolty(() => undefined)
    const core = jolty as unknown as {
      onEngineEvent(e: ChatEvent): void
      liveSession(id: string): unknown
      readByLead(lead: string, ids: string[]): void
    }
    const emit = (e: ChatEvent): void => core.onEngineEvent(e)
    const status = (id: string, s: 'running' | 'idle' | 'error'): void => emit({ type: 'status', sessionId: id, status: s })
    const say = (id: string, text: string): void => emit({ type: 'item', sessionId: id, item: { kind: 'assistant', id: randomUUID(), text } })
    /** a message to a started session, as send_to_session puts it there, and the turn that answers it */
    const job = (id: string): void => {
      emit({ type: 'item', sessionId: id, item: { kind: 'user', id: randomUUID(), text: 'do it' } })
      status(id, 'running')
    }
    const end = (id: string, text: string): void => {
      say(id, text)
      status(id, 'idle')
    }

    // what reaches the lead's model
    const wakes: string[] = []
    let refuse = false
    core.liveSession = (id) => ({
      meta: jolty.sessions().find((s) => s.id === id),
      send: async (prompt: string) => {
        if (id !== 'lead') return
        wakes.push(prompt)
        status('lead', 'running')
        if (!refuse) {
          say('lead', 'ok')
          return status('lead', 'idle')
        }
        // as an engine refuses a turn at the limit of its account
        const error = "You've hit your 5-hour limit, resets 10:50pm (Europe/Berlin)"
        emit({ type: 'item', sessionId: 'lead', item: { kind: 'notice', id: randomUUID(), level: 'error', text: error } })
        emit({ type: 'status', sessionId: 'lead', status: 'error', error })
      }
    })
    const none = 'None of your sessions is running now'

    for (const id of ['a', 'b', 'c']) job(id)
    for (const id of ['a', 'b', 'c']) end(id, `${id} done`)
    await settle()
    check(wakes.length === 1 && /3 sessions you started have/.test(wakes[0]), `three that end together: one wake-up with all three (${wakes.length})`)
    check(wakes[0]?.split(none).length === 2, 'and "none is running" is in it once')

    for (const id of ['a', 'b', 'c']) {
      status(id, 'idle')
      status(id, 'error')
      status(id, 'idle')
    }
    await settle()
    check(wakes.length === 1, `a second idle, or an error after it, ends no turn: no new wake-up (${wakes.length})`)

    // the engine takes turns of its own and says the same thing again (a usage limit does this)
    for (let i = 0; i < 3; i++) {
      status('a', 'running')
      end('a', 'a done')
      await settle()
    }
    check(wakes.length === 1, `turns that bring the same words wake nothing (${wakes.length})`)

    status('b', 'running')
    end('b', 'b: the background test passed too')
    await settle()
    check(wakes.length === 2 && /already heard from/.test(wakes[1]), 'news on a job already reported comes as a follow-up')
    check(!wakes[1]?.includes(none) && /answer in one line/.test(wakes[1] ?? ''), 'a follow-up does not say again that nothing is running')

    job('a')
    end('a', 'a done')
    await settle()
    check(wakes.length === 3 && wakes[2].includes(none), 'a new job answered with the same words is reported, once')

    job('c')
    end('c', 'c: second job')
    core.readByLead('lead', ['c'])
    await settle()
    status('c', 'running')
    end('c', 'c: second job')
    await settle()
    check(wakes.length === 3, `what the lead read with wait_for_sessions never wakes it (${wakes.length})`)

    // the lead at its limit: its turn is refused, then the sessions end one by one
    fs.writeFileSync(path.join(process.env.JOLTY_DATA_DIR!, 'limits.json'), JSON.stringify({ 'claude-test': { profileId: 'claude-test', windows: [{ label: '5 h', usedPercent: 100, resetsAt: Date.now() + 3_600_000 }], updatedAt: Date.now() } }))
    refuse = true
    job('a')
    end('a', 'a: third job')
    await settle()
    check(wakes.length === 4, 'the lead is asked, and refused')
    for (const id of ['b', 'c']) {
      job(id)
      end(id, "You've hit your limit")
      await settle()
    }
    check(wakes.length === 4, `a refused lead is not woken again for each session that ends (${wakes.length})`)

    // the account opens again: what waited comes in one wake-up
    fs.writeFileSync(path.join(process.env.JOLTY_DATA_DIR!, 'limits.json'), '{}')
    refuse = false
    await jolty.sendMessage('lead', 'continua')
    await settle()
    check(wakes.length === 6 && /2 sessions you started have/.test(wakes[5]), `after the reset the held results arrive together (${wakes.length - 4})`)
  } catch (err) {
    console.error(err)
    failures++
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  app.exit(failures ? 1 : 0)
})
