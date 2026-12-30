// Computer control of started sessions: the setting, the lead's word (start_session, send_to_session), the cap at the lead's own
// permissions, the kill key. The real main process on a data folder of its own; the PC is a fake, so no key is registered, no
// helper runs and nothing moves. Run with: npm run test:child-computer
import './tmp-root.mjs'
import { app } from 'electron'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChatEvent, PermissionMode, SessionMeta } from '../src/shared/types'
import type { ComputerHost } from '../src/main/computer/service'

process.env.JOLTY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-childpc-'))
process.env.CLAUDE_CONFIG_DIR = path.join(process.env.JOLTY_DATA_DIR, 'claude')
process.env.JOLTY_CLAUDE_JSON = path.join(process.env.JOLTY_DATA_DIR, 'no-connectors.json')
fs.writeFileSync(process.env.JOLTY_CLAUDE_JSON, '{}')

let failures = 0
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failures++
}
const refused = async (run: () => Promise<unknown>): Promise<string> => run().then(() => '', (e) => (e instanceof Error ? e.message : String(e)))

app.whenReady().then(async () => {
  try {
    const store = await import('../src/main/store')
    const { Jolty } = await import('../src/main/jolty')
    const { nativeComputer } = await import('../src/main/computer/native')
    const { nativeBrowser } = await import('../src/main/jbrowser/native')
    const { ComputerService } = await import('../src/main/computer/service')
    const { handleJoltyTools } = await import('../src/main/jolty-tools')
    const { viewOf } = await import('../src/main/computer/geometry')

    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-childpc-proj-'))
    store.saveProfiles([
      { id: 'claude-test', name: 'Test', engine: 'claude', auth: 'existing', color: '#888888' },
      { id: 'hermes-test', name: 'Hermes', engine: 'hermes', auth: 'existing', color: '#888888' }
    ])
    const jolty = new Jolty(() => undefined)
    Object.assign(nativeBrowser, { start: async () => undefined })

    // ---- a PC that only counts, in the place of the real one
    let aborts = 0
    let plays = 0
    const asked: string[] = []
    const D = { index: 0, id: 1, x: 0, y: 0, w: 800, h: 600, scaleFactor: 1, primary: true }
    const fg = { hwnd: 1, title: 'Editor', cls: '', pid: 4242, exe: 'app.exe', path: 'C:\\app.exe', x: 0, y: 0, w: 700, h: 500, minimized: false, maximized: false, focused: true, z: 0 }
    const pc = nativeComputer as unknown as { svc: unknown; chats: Pick<ComputerHost, 'mode' | 'enabled' | 'ask' | 'notice'> & { askEach(sid: string): boolean } }
    pc.svc = new ComputerService({
      input: {
        start: async () => undefined, state: async () => ({ x: 1, y: 1, foreground: fg, secure: false, idleMs: 1e9, virtual: D }), idleMs: async () => 1e9, windows: async () => [fg], windowAt: async () => fg, focused: async () => null,
        forget: async () => undefined, abort: async () => void aborts++, play: async () => (plays++, { done: 1, total: 1, reason: 'ok' })
      } as never,
      capturer: { displays: () => [D], grab: async () => ({ jpeg: Buffer.from('x'), view: viewOf(D, D) }) } as never,
      overlay: { active() {}, say() {}, paused() {}, idle() {}, destroy() {} },
      host: {
        settings: () => ({ human: 'fast', paste: false, trusted: [] }), trust() {},
        mode: (s) => pc.chats.mode(s), enabled: (s) => pc.chats.enabled(s), askEach: (s) => pc.chats.askEach(s),
        ask: async (s) => (asked.push(s), 'allow'), notice() {},
        clipboard: { readText: async () => '', writeText: async () => undefined, hasImage: async () => false }, self: { pid: 1, exe: 'C:\\Jolty.exe' }
      },
      sleep: async () => undefined,
      turn: { waitMs: 20 }
    })
    const pcCall = async (sid: string, name: string, args: object = {}): Promise<{ text: string; error: boolean }> => {
      const r = (await nativeComputer.handle(sid, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text?: string }[]; isError?: boolean } }
      return { text: r.result.content.map((c) => c.text ?? '').join(' '), error: r.result.isError === true }
    }

    // ---- engines that take a message and end their turn when told
    const core = jolty as unknown as {
      onEngineEvent(e: ChatEvent): void
      liveSession(id: string): unknown
      computerKilled(using: string[]): void
      startChild(lead: string, i: object): Promise<{ meta: SessionMeta; note: string }>
    }
    const status = (id: string, s: 'running' | 'idle'): void => core.onEngineEvent({ type: 'status', sessionId: id, status: s })
    core.liveSession = (id) => ({ meta: meta(id), send: async () => status(id, 'running') })
    const meta = (id: string): SessionMeta => jolty.sessions().find((s) => s.id === id)!
    const lead = async (permissionMode: PermissionMode, profileId = 'claude-test'): Promise<string> => (await jolty.startSession({ profileId, cwd: project, permissionMode, title: `Lead ${randomUUID().slice(0, 4)}` })).id
    const kids = (id: string): SessionMeta[] => jolty.sessions().filter((s) => s.parentId === id)
    const tool = async (sid: string, name: string, args: object): Promise<{ text: string; error: boolean }> => {
      const r = (await handleJoltyTools(sid, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }
      return { text: r.result.content[0].text, error: r.result.isError === true }
    }
    const start = async (id: string, more: object = {}): Promise<{ text: string; error: boolean; kid?: SessionMeta }> => {
      const had = new Set(kids(id).map((k) => k.id))
      const r = await tool(id, 'start_session', { title: 'Job', brief: 'do it', isolate: false, ...more })
      return { ...r, kid: kids(id).find((k) => !had.has(k.id)) }
    }

    // ---- setting off: as before
    const off = await lead('full')
    check(!(await start(off)).kid?.computer, 'setting off, lead without: the session has no computer')
    const no = await start(off, { computer: true })
    check(no.error && !no.kid && /Computer button of this chat is off/.test(no.text), 'asked for all the same: refused with the reason, and no session is left behind')
    const plain = kids(off)[0].id
    const noSend = await tool(off, 'send_to_session', { id: plain, message: 'go', computer: true })
    check(noSend.error && !meta(plain).computer && /message was not sent/.test(noSend.text), 'send_to_session cannot give it either')
    check(/must be true or false/.test((await start(off, { computer: 'yes' })).text), 'a word instead of true or false is refused')
    await jolty.setComputer(off, true)
    store.saveSettings({ lastComposer: { computer: false } })
    const withLead = await start(off)
    check(withLead.kid?.computer === true && /computer tools/.test(withLead.text), 'a lead with the computer passes it on, as before')
    check(!(await start(off, { computer: false })).kid?.computer, 'computer: false starts one without')
    check(/has the computer tools now/.test((await tool(off, 'send_to_session', { id: plain, message: 'go', computer: true })).text) && meta(plain).computer === true && meta(plain).computerFromLead === true, 'a running session gets it with a message')
    check(/no longer/.test((await tool(off, 'send_to_session', { id: plain, message: 'go', computer: false })).text) && !meta(plain).computer, 'and gives it back')
    check(store.loadSettings().lastComposer?.computer === false, "the user's next new chat does not open with the computer because of it")
    check((await pcCall(plain, 'computer_screenshot')).error, 'taken back: its tools refuse')

    // ---- setting on: also under a lead without the computer
    store.saveSettings({ childComputer: true })
    const on = await lead('full')
    const a = (await start(on)).kid!
    const b = (await start(on, { computer: true })).kid!
    check(a.computer === true && b.computer === true && !meta(on).computer, 'setting on: sessions have it although the lead has not')
    check((await pcCall(on, 'computer_screenshot')).error, 'the lead itself still has none')
    check((await refused(() => core.startChild(a.id, { title: 'x', brief: 'y', isolate: false, computer: true }))) !== '', 'a started session starts none of its own')

    const c = (await start(on)).kid!
    await jolty.setComputer(c.id, false)
    check(/user switched the Computer button/.test((await tool(on, 'send_to_session', { id: c.id, message: 'go', computer: true })).text) && !meta(c.id).computer, 'what the user switched off in a session, its lead cannot switch on')

    // 8 sessions work at once at most
    for (const k of jolty.sessions()) if (k.parentId) status(k.id, 'idle')

    // ---- never freer than the lead
    const under = async (mode: PermissionMode): Promise<string> => (await start(await lead(mode))).kid!.id
    check(pc.chats.mode(a.id) === 'full' && !pc.chats.askEach(a.id), 'lead without questions: none')
    check(pc.chats.mode(await under('auto')) === 'auto', 'lead in Auto: asked per application, though the session itself asks nothing')
    const manual = await under('ask')
    check(pc.chats.askEach(manual), 'lead in Manual: every call is asked about')
    await pcCall(manual, 'computer_screenshot')
    check(asked.includes(manual), 'and the question really comes')
    const planned = await under('plan')
    await pcCall(planned, 'computer_screenshot')
    check(/Plan mode/.test((await pcCall(planned, 'computer_click', { x: 5, y: 5 })).text), 'lead in Plan: the session only looks')
    await jolty.setPermissionMode(on, 'ask')
    check(pc.chats.askEach(a.id), 'a lead made stricter later binds its sessions at once')
    await jolty.setPermissionMode(on, 'full')

    // ---- one drives, with the events of real turns
    await pcCall(a.id, 'computer_screenshot')
    check(!(await pcCall(a.id, 'computer_click', { x: 5, y: 5 })).error && plays === 1, 'the first session clicks')
    await pcCall(b.id, 'computer_screenshot')
    check(/Another session is using the PC/.test((await pcCall(b.id, 'computer_click', { x: 5, y: 5 })).text), 'the second waits')
    aborts = 0
    nativeComputer.interrupt(b.id)
    check(aborts === 0, 'Stop in the waiting one does not cut off the one that drives')
    await nativeComputer.setEnabled(b.id, true)
    status(a.id, 'idle')
    await pcCall(b.id, 'computer_screenshot')
    check(!(await pcCall(b.id, 'computer_click', { x: 5, y: 5 })).error, 'the turn of the first ended: the second drives')
    nativeComputer.interrupt(b.id)
    check(aborts === 1, 'Stop in the one that drives ends its movement')
    await pcCall(a.id, 'computer_screenshot')
    check(!(await pcCall(a.id, 'computer_click', { x: 5, y: 5 })).error, 'and frees the PC')

    // ---- an engine without the tools
    for (const k of jolty.sessions()) if (k.parentId) status(k.id, 'idle')
    const h = await core.startChild(await lead('full', 'hermes-test'), { title: 'x', brief: 'y', isolate: false, computer: true })
    check(!h.meta.computer && /NO computer tools: Hermes cannot use them/.test(h.note), 'an engine without the tools: the session starts, and the lead is told')

    // ---- the kill key beats the setting
    core.computerKilled([])
    check(kids(on).every((k) => !k.computer), 'kill key: every session loses it')
    const after = await start(on, { computer: true })
    check(after.error && /kill key/.test(after.text), 'the lead cannot hand it out again on its own')
    const quiet = await start(on)
    check(!quiet.error && !quiet.kid?.computer, 'a session it starts now has none')
    check((await tool(on, 'send_to_session', { id: a.id, message: 'go', computer: true })).error, 'nor through a message')
    await jolty.sendMessage(on, 'woken by Jolty', [], undefined, false, true)
    check((await start(on, { computer: true })).error, 'a wake-up by Jolty is not the user')
    await jolty.sendMessage(on, 'go on')
    for (const k of kids(on)) status(k.id, 'idle')
    check((await start(on, { computer: true })).kid?.computer === true, 'after the user wrote again it works')

    store.saveSettings({ childComputer: false })
    check((await start(on, { computer: true })).error, 'setting off again: refused again')
  } catch (err) {
    console.error(err)
    failures++
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  app.exit(failures ? 1 : 0)
})
