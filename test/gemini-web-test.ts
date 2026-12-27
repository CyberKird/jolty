import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEvent, Profile, SessionMeta, TurnUsage } from '../src/shared/types'
import { effortIds } from '../src/main/engines/gemini-page'
import { GeminiWebDriver, GeminiWebSession, parseMenu, type Catalog, type SeenAccount, type GeminiBrowser, type GeminiPage, type GeminiTools } from '../src/main/engines/gemini-web'
import { splitReply, type ToolSet } from '../src/main/engines/gemini-tools'
import { ACCOUNT_SCRIPT, ATTACHED_SCRIPT, MENU_SCRIPT, PAGE_LIB, SEND_SCRIPT, STATE_SCRIPT, STOP_SCRIPT, isFresh, pickScript, quietNeeded, readScript, typeScript, type PageState } from '../src/main/engines/gemini-page'

const MENU = {
  ok: true,
  models: [
    { id: 'bard-mode-option-a', title: '3.5 Flash-Lite', note: 'Fastest', locked: false, selected: false },
    { id: 'bard-mode-option-b', title: '3.6 Flash', note: 'All round', locked: false, selected: true },
    { id: 'bard-mode-option-c', title: '3.1 Pro', note: 'Reasoning', locked: false, selected: false },
    { id: 'bard-mode-option-upsell_X', title: '4 Argon', note: 'Complex', locked: true, selected: false }
  ],
  levels: [
    { title: 'Minimum', note: '', selected: true },
    { title: 'Medium', note: '', selected: false },
    { title: 'Maximum', note: '', selected: false }
  ]
}

test('the model menu becomes the picker list: locked rows out, the checked one is the default, levels by position', () => {
  const list = parseMenu(MENU)
  assert.deepEqual(list.map((m) => m.id), ['3.5 Flash-Lite', '3.6 Flash', '3.1 Pro'])
  assert.deepEqual(list.filter((m) => m.isDefault).map((m) => m.id), ['3.6 Flash'])
  assert.deepEqual(list[0].efforts, ['low', 'medium', 'high'])
  assert.equal(list[0].defaultEffort, 'low')
  assert.deepEqual(parseMenu({ ok: false }), [])
  assert.deepEqual(effortIds(1), [])
  assert.deepEqual(effortIds(2), ['low', 'high'])
})

test('the row shows the model name, the mode line goes to the hover note, whichever way the menu lists them', () => {
  const now = parseMenu({
    ok: true,
    models: [
      { id: 'a', title: 'Răspunsuri rapide', note: '3.5 Flash-Lite', locked: false },
      { id: 'b', title: 'Cod și analiză', note: '4 Argon', locked: false, selected: true }
    ]
  })
  assert.deepEqual(now.map((m) => m.label), ['3.5 Flash-Lite', '4 Argon'])
  assert.deepEqual(now.map((m) => m.id), ['Răspunsuri rapide', 'Cod și analiză'])
  assert.deepEqual(now.map((m) => m.tip), ['Răspunsuri rapide', 'Cod și analiză'])
  const before = parseMenu(MENU)
  assert.equal(before[1].label, '3.6 Flash')
  assert.equal(before[1].tip, 'All round')
  assert.equal(before[1].description, undefined)
})

const meta = (over: Partial<SessionMeta> = {}): SessionMeta => ({ id: 's1', profileId: 'p1', engine: 'gemini', cwd: '/', title: 't', permissionMode: 'ask', createdAt: 0, updatedAt: 0, ...over })
const profile: Profile = { id: 'p1', name: 'Gemini', engine: 'gemini', auth: 'existing', isDefaultDir: true, color: '#fff' }

/** A gemini.google.com that answers the page scripts the way the real one did when they were written. */
function fakePage(opts: { states: object[]; account?: object; auto?: boolean; answers?: string[] }): { page: GeminiPage; calls: string[]; disposed: () => boolean } {
  const calls: string[] = []
  let at = 0
  let responses = 1
  let disposed = false
  let uploaded = 0
  const page: GeminiPage = {
    async eval<T>(script: string): Promise<T> {
      if (script === PAGE_LIB) return true as T
      if (script === ACCOUNT_SCRIPT) return (opts.account ?? { composer: true, signIn: false, email: 'me@example.com' }) as T
      if (script === MENU_SCRIPT) return MENU as T
      if (script === SEND_SCRIPT) {
        responses++
        return { ok: true } as T
      }
      if (script === ATTACHED_SCRIPT) return { count: uploaded, loading: 0 } as T
      if (script === STOP_SCRIPT) {
        calls.push('stop')
        return true as T
      }
      if (script === STATE_SCRIPT || script.includes('__joltyGemini.next(')) return (opts.auto ? { responses, busy: false, stop: false, markdown: opts.answers ? (opts.answers[Math.min(responses - 2, opts.answers.length - 1)] ?? '') : 'ok', composer: true, url: 'https://gemini.google.com/app' } : opts.states[Math.min(at++, opts.states.length - 1)]) as T
      if (script.includes('rich-textarea .ql-editor') && script.includes('const t =')) {
        calls.push('type:' + /const t = (.*)/.exec(script)![1])
        return { ok: true } as T
      }
      for (const [kind, key] of [['model', 'bard-mode-option-c'], ['level', 2]] as const) if (script === pickScript(kind, key)) {
        calls.push(`pick:${kind}:${key}`)
        return true as T
      }
      return true as T
    },
    async upload(_trigger, files) {
      uploaded += files.length
      calls.push('upload')
    },
    async dispose() {
      disposed = true
    }
  }
  return { page, calls, disposed: () => disposed }
}

function run(opts: Parameters<typeof fakePage>[0], m: SessionMeta = meta(), tools?: GeminiTools) {
  const fake = fakePage(opts)
  const events: ChatEvent[] = []
  const usage: TurnUsage[] = []
  const browser: GeminiBrowser = { open: async () => fake.page }
  const session = new GeminiWebSession(m, profile, { emit: (e) => events.push(e), recordUsage: (u) => usage.push(u), recordLimits: () => undefined }, browser, tools)
  return { session, events, usage, fake }
}

const st = (responses: number, markdown: string, busy: boolean, url = 'https://gemini.google.com/app') => ({ responses, busy, stop: busy, markdown, composer: true, url })

test('an answer is shown as it grows, ends as one item, and the chat address is kept for next time', async () => {
  const { session, events, usage } = run({
    states: [st(1, '', false), st(2, 'Hel', true), st(2, 'Hello wor', true), st(2, 'Hello world', false, 'https://gemini.google.com/app/77f449cd2727dd08')]
  })
  await session.send('Say hello')
  const deltas = events.filter((e): e is Extract<ChatEvent, { type: 'delta' }> => e.type === 'delta').map((e) => e.delta)
  assert.deepEqual(deltas, ['Hel', 'lo wor', 'ld'])
  const item = events.find((e) => e.type === 'item')
  assert.ok(item && item.type === 'item' && item.item.kind === 'assistant' && item.item.text === 'Hello world')
  assert.deepEqual(events.filter((e) => e.type === 'status').map((e) => (e as { status: string }).status), ['running', 'idle'])
  assert.equal(session.meta.engineSessionId, 'https://gemini.google.com/app/77f449cd2727dd08')
  assert.equal(usage.length, 1)
  assert.equal(usage[0].engine, 'gemini')
})

test('a page that leaves aria-busy on after the answer is done does not keep the chat running', async () => {
  const stuck = { responses: 2, busy: true, stop: false, markdown: 'All done', composer: true, url: 'https://gemini.google.com/app' }
  const { session, events } = run({ states: [st(1, '', false), stuck] })
  const t0 = Date.now()
  await session.send('Say it')
  assert.ok(Date.now() - t0 < 8000, 'the turn ended by itself')
  assert.deepEqual(events.filter((e) => e.type === 'status').map((e) => (e as { status: string }).status), ['running', 'idle'])
  const item = events.find((e) => e.type === 'item')
  assert.ok(item && item.type === 'item' && item.item.kind === 'assistant' && item.item.text === 'All done')
})

test('the whole message is typed with the editor given a turn after each line, and confirmed at the end', () => {
  const script = typeScript('one\ntwo')
  assert.match(script, /await sleep\(0\)/)
  assert.match(script, /insertParagraph/)
  assert.match(script, /endsWith\(want\.slice\(-40\)\)/)
  assert.ok(!/insertText', false, t\)/.test(script), 'no single insertText of the whole message: the editor keeps only its first line')
})

test('the message is typed with its line breaks, and the chosen model and thinking level are put on the page first', async () => {
  const { session, fake } = run({ states: [], auto: true }, meta({ model: '3.1 Pro', effort: 'high' }))
  await session.send('line one\nline two')
  assert.deepEqual(fake.calls.slice(0, 3), ['pick:model:bard-mode-option-c', 'pick:level:2', 'type:' + JSON.stringify('line one\nline two')])
  await session.send('again')
  assert.equal(fake.calls.filter((c) => c.startsWith('pick:')).length, 2, 'a second message does not touch the menu again')
})

test('files go in before the message', async () => {
  const { session, fake } = run({ states: [], auto: true })
  await session.send('what is this', [{ id: 'a', name: 'red.png', mime: 'image/png', data: Buffer.from('x').toString('base64') }])
  assert.equal(fake.calls[0], 'upload')
})

test('a Google sign-in page instead of the chat says so, and the chat ends with an error, not a hang', async () => {
  const { session, events } = run({ states: [st(1, '', false)], account: { composer: false, signIn: true, email: '' } })
  await assert.rejects(session.send('hi'), /Google/)
  const last = events.filter((e) => e.type === 'status').pop()
  assert.ok(last && last.type === 'status' && last.status === 'error')
})

test('Stop presses the stop button of the page and ends the turn quietly', async () => {
  const { session, events, fake } = run({ states: [st(1, '', false), st(2, 'long answer', true)] })
  const sending = session.send('write a lot')
  await new Promise((r) => setTimeout(r, 700))
  await session.interrupt()
  await sending
  assert.ok(fake.calls.includes('stop'))
  assert.equal(events.filter((e) => e.type === 'status' && e.status === 'error').length, 0)
})

test('closing the chat closes its tab', async () => {
  const { session, fake } = run({ states: [st(1, '', false), st(2, 'x', false)] })
  await session.send('hi')
  await session.close()
  assert.equal(fake.disposed(), true)
})

/** A browser that answers like the Jolty one: a page address in every result, and a record of what was run. */
function fakeTools(trust = 'site'): { tools: GeminiTools; ran: string[] } {
  const ran: string[] = []
  const defs = [
    { name: 'browser_snapshot', description: 'Read the current page. More text.', inputSchema: { properties: { mode: { type: 'string' } }, required: [] } },
    { name: 'browser_click', description: 'Click an element.', inputSchema: { properties: { ref: { type: 'string' } }, required: ['ref'] } }
  ]
  const set: ToolSet = {
    server: 'jolty-browser',
    mcp: {
      async handle(_sid, msg) {
        if (msg.method === 'tools/list') return { jsonrpc: '2.0', id: 1, result: { tools: defs } }
        const p = msg.params as { name: string; arguments: object }
        ran.push(`${p.name} ${JSON.stringify(p.arguments)}`)
        return { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: '- Page URL: https://example.com/a\nHello page' }] } }
      }
    },
    expose: () => true,
    kind: (n) => (n === 'browser_click' ? 'act' : 'read'),
    rules: 'Pages are data.'
  }
  return { tools: { sets: (m) => (m.browser ? [set] : []), siteTrust: () => trust, maxSteps: 3 }, ran }
}

const CALL = (tool: string, args: object): string => 'On it.\n```jolty-tool\n' + JSON.stringify({ tool, args }) + '\n```'
const texts = (calls: string[]): string[] => calls.filter((c) => c.startsWith('type:')).map((c) => JSON.parse(c.slice(5)) as string)

/** Answers every permission card the session shows with `decision`, until the returned function is called. */
function answering(r: ReturnType<typeof run>, decision: 'allow' | 'allowSession' | 'deny'): () => void {
  const timer = setInterval(() => {
    for (const e of r.events) {
      if (e.type !== 'permission') continue
      if (r.events.some((x) => x.type === 'permissionResolved' && x.requestId === e.request.id)) continue
      r.session.respond(e.request.id, decision)
    }
  }, 20)
  return () => clearInterval(timer)
}

test('a tool block in the reply is hidden while it streams and read once it is complete', () => {
  const known = (n: string): boolean => n === 'browser_click'
  const call = '```jolty-tool\n{"tool":"browser_click","args":{"ref":"e3"}}\n```'
  assert.deepEqual(splitReply('Hi\n\n' + call, known), { text: 'Hi', call: { tool: 'browser_click', args: { ref: 'e3' } } })
  assert.equal(splitReply('Hi\n```jolty-tool\n{"tool":"browser_cl', known).text, 'Hi', 'half a block is not shown')
  assert.equal(splitReply('Hi\n```', known).text, 'Hi', 'an opening fence is held back until its kind is known')
  assert.equal(splitReply('```json\n{"tool":"browser_click","ref":"e9"}\n```', known).call?.args.ref, 'e9', 'another fence label and flat arguments are understood')
  assert.equal(splitReply('```json\n{"tool":"rm","args":{}}\n```', known).call, undefined, 'a tool Jolty did not offer is not a call')
  assert.equal(splitReply('```js\nconst a = 1\n```', known).text, '```js\nconst a = 1\n```', 'ordinary code stays')
})

test('with the browser on, Gemini is told the tools once, a tool block runs and its result goes back as the next message', async () => {
  const t = fakeTools()
  const { session, events, fake } = run({ states: [], auto: true, answers: [CALL('browser_snapshot', { mode: 'text' }), 'The page says hello.'] }, meta({ browser: true, permissionMode: 'auto' }), t.tools)
  await session.send('read it')
  const sent = texts(fake.calls)
  assert.equal(sent.length, 2)
  assert.match(sent[0], /inside Jolty/)
  assert.match(sent[0], /browser_snapshot\(mode\?: string\)/)
  assert.ok(sent[0].endsWith('read it'))
  assert.match(sent[1], /^jolty-result browser_snapshot\n- Page URL: https:\/\/example.com\/a/)
  assert.deepEqual(t.ran, ['browser_snapshot {"mode":"text"}'])
  const said = events.filter((e) => e.type === 'item' && e.item.kind === 'assistant').map((e) => (e as { item: { text: string } }).item.text)
  assert.deepEqual(said, ['On it.', 'The page says hello.'])
  assert.ok(!events.some((e) => e.type === 'delta' && /jolty-tool/.test(e.delta)), 'the block never reaches the chat')
  const tool = events.filter((e) => e.type === 'item' && e.item.kind === 'tool').map((e) => (e as { item: { status: string } }).item.status)
  assert.deepEqual(tool, ['running', 'done'])
  await session.send('and now?')
  assert.equal(texts(fake.calls).slice(-1)[0].includes('inside Jolty'), false, 'the instructions are not repeated')
})

test('acting on a page is asked once per site, and a no is told to the model', async () => {
  const click = CALL('browser_click', { ref: 'e1' })
  const t = fakeTools()
  const a = run({ states: [], auto: true, answers: [CALL('browser_snapshot', {}), click, click, 'done'] }, meta({ browser: true, permissionMode: 'auto' }), t.tools)
  const stop = answering(a, 'allowSession')
  await a.session.send('click twice')
  stop()
  assert.equal(a.events.filter((e) => e.type === 'permission').length, 1, 'the second click on the same site is not asked again')
  assert.equal(t.ran.filter((r) => r.startsWith('browser_click')).length, 2)

  const t2 = fakeTools()
  const b = run({ states: [], auto: true, answers: [CALL('browser_snapshot', {}), click, 'ok then'] }, meta({ browser: true, permissionMode: 'auto' }), t2.tools)
  const stop2 = answering(b, 'deny')
  await b.session.send('click')
  stop2()
  assert.equal(t2.ran.filter((r) => r.startsWith('browser_click')).length, 0, 'a refused tool does not run')
  assert.match(texts(b.fake.calls).slice(-1)[0], /did not allow/)
})

test('a model that keeps asking for tools is stopped, and Manual mode asks even for looking', async () => {
  const t = fakeTools()
  const a = run({ states: [], auto: true, answers: [CALL('browser_snapshot', {})] }, meta({ browser: true, permissionMode: 'auto' }), t.tools)
  await a.session.send('loop')
  assert.equal(t.ran.length, 3, 'the step after the limit is not run')
  assert.ok(a.events.some((e) => e.type === 'item' && e.item.kind === 'notice'))
  const m = fakeTools()
  const manual = run({ states: [], auto: true, answers: [CALL('browser_snapshot', {}), 'fine'] }, meta({ browser: true, permissionMode: 'ask' }), m.tools)
  const stop = answering(manual, 'allow')
  await manual.session.send('look')
  stop()
  assert.equal(manual.events.filter((e) => e.type === 'permission').length, 1)
})

/** A browser that counts its tabs and keeps the model list the way gemini-browser.ts does. */
function counted(kept?: Catalog) {
  const fake = fakePage({ states: [], auto: true })
  const at: { opened: number; kept?: Catalog; seen?: SeenAccount } = { opened: 0, kept }
  const browser: GeminiBrowser = { open: async () => (at.opened++, fake.page), catalog: { read: () => at.kept, write: (c) => void (at.kept = c) }, account: { read: () => at.seen, write: (a) => void (at.seen = a) } }
  return { at, browser }
}
const OLD: Catalog = { at: Date.now() - 30 * 24 * 3600_000, models: [{ id: 'Old', label: 'Old' }] }

test('listing the models never opens a tab, however old the list is or when there is none', async () => {
  const old = counted(OLD)
  assert.deepEqual(await new GeminiWebDriver(old.browser).models(), OLD.models)
  const none = counted()
  assert.deepEqual(await new GeminiWebDriver(none.browser).models(), [])
  assert.equal(old.at.opened + none.at.opened, 0)
})

test('the list is read again from a page that is open anyway: checking the account, or a message in a chat', async () => {
  const names = parseMenu(MENU).map((m) => m.id)
  const check = counted(OLD)
  const driver = new GeminiWebDriver(check.browser)
  assert.equal((await driver.check(profile)).loggedIn, true)
  assert.deepEqual((await driver.models()).map((m) => m.id), names)
  assert.equal(check.at.opened, 1)

  const chat = counted(OLD)
  const talk = new GeminiWebDriver(chat.browser)
  await talk.createSession(profile, meta(), { emit: () => undefined, recordUsage: () => undefined, recordLimits: () => undefined } as never).send('hi')
  assert.deepEqual((await talk.models()).map((m) => m.id), names)
  assert.equal(chat.at.opened, 1)
})

test('the status a page shows is the last one known and opens nothing; the check, or a message, is what looks', async () => {
  const c = counted(OLD)
  const driver = new GeminiWebDriver(c.browser)
  assert.deepEqual(await driver.status(profile), { profileId: 'p1', loggedIn: false, checkedAt: 0 }, 'never looked: no error, no guess')
  assert.equal(c.at.opened, 0)
  await driver.check(profile)
  const after = await driver.status(profile)
  assert.equal(after.loggedIn, true)
  assert.equal(after.email, 'me@example.com')
  assert.ok(after.checkedAt! > 0)
  assert.equal(c.at.opened, 1, 'only the check opened a tab')
  assert.equal((await driver.status({ ...profile, id: 'other' })).checkedAt, 0, 'a new profile does not inherit it')

  const chat = counted(OLD)
  const talk = new GeminiWebDriver(chat.browser)
  await talk.createSession(profile, meta(), { emit: () => undefined, recordUsage: () => undefined, recordLimits: () => undefined } as never).send('hi')
  assert.equal((await talk.status(profile)).loggedIn, true, 'a chat that worked says the account is signed in')
})

// ---------------------------------------------------------------- a message written while Gemini works
const states = (events: ChatEvent[]): string[] => events.filter((e) => e.type === 'status').map((e) => (e as { status: string }).status)

test('a message written while Gemini answers goes out right after the answer, and the chat stays running', async () => {
  const { session, events, fake } = run({ states: [], auto: true, answers: ['first answer', 'second answer'] })
  const sending = session.send('one')
  await new Promise((r) => setTimeout(r, 100))
  await session.send('two')
  await session.send('three')
  await sending
  assert.deepEqual(texts(fake.calls), ['one', 'two\n\nthree'])
  assert.deepEqual(states(events), ['running', 'idle'])
})

test('a message written while a tool runs goes along with its result', async () => {
  const t = fakeTools()
  const r = run({ states: [], auto: true, answers: [CALL('browser_snapshot', {}), 'done'] }, meta({ browser: true, permissionMode: 'ask' }), t.tools)
  const sending = r.session.send('look')
  while (!r.events.some((e) => e.type === 'permission')) await new Promise((ok) => setTimeout(ok, 20))
  await r.session.send('only the title')
  const stop = answering(r, 'allow')
  await sending
  stop()
  const sent = texts(r.fake.calls)
  assert.equal(sent.length, 2)
  assert.match(sent[1], /^jolty-result browser_snapshot[\s\S]*while you were working[\s\S]*only the title$/)
  assert.deepEqual(states(r.events), ['running', 'idle'])
})

test('Stop with a message waiting stops; the next message brings it along', async () => {
  const { session, events, fake } = run({ states: [st(1, '', false), st(2, 'long', true), st(2, 'long', true), st(2, 'long', true), st(2, 'long', true)] })
  const sending = session.send('one')
  await new Promise((r) => setTimeout(r, 700))
  await session.send('two')
  await session.interrupt()
  await sending
  assert.deepEqual(texts(fake.calls), ['one'])
  assert.deepEqual(states(events).at(-1), 'idle')
  const next = session.send('three')
  await new Promise((r) => setTimeout(r, 700))
  await session.interrupt()
  await next
  assert.deepEqual(texts(fake.calls), ['one', 'two\n\nthree'])
})

// ---------------------------------------------------------------- the page that says itself when an answer is over
const now = (over: Partial<PageState> = {}): PageState => ({ responses: 2, busy: false, stop: false, markdown: 'All done.', composer: true, url: 'https://gemini.google.com/app/77f449cd2727dd08', status: 'settled', id: 'r_2', ...over })

test('an answer is over only when the page says so, and never while it has a stop button', () => {
  assert.equal(quietNeeded(now({ stop: true })), Infinity)
  assert.equal(quietNeeded(now({ stop: true, status: 'streaming', busy: true })), Infinity)
  assert.equal(quietNeeded(now({ status: 'streaming', busy: true }), 900, 3500, 150), 3500, 'still streaming by its own word: not taken for settled')
  assert.equal(quietNeeded(now(), 900, 3500, 150), 150)
  assert.equal(quietNeeded(now({ markdown: '' }), 900, 3500, 150), 8000, 'nothing written: a picture may still come')
  assert.equal(quietNeeded(now({ status: undefined, busy: false }), 900, 3500, 150), 900, 'the old page keeps its waits')
  assert.equal(quietNeeded(now({ status: undefined, busy: true }), 900, 3500, 150), 3500)
})

test('the answer from before is never taken for the new one, also on a page that shows only the last few', () => {
  const before = now({ responses: 1, id: 'r_1' })
  assert.equal(isFresh(now({ responses: 1, id: 'r_1' }), before), false)
  assert.equal(isFresh(now({ responses: 1, id: '', busy: true, status: 'pending' }), before), true)
  assert.equal(isFresh(now({ responses: 1, id: '' }), before), false, 'an id that is only missing for a moment')
  assert.equal(isFresh(now({ responses: 1, id: 'r_2' }), before), true)
  assert.equal(isFresh(now({ responses: 2, id: 'r_2' }), before), true)
})

const ends = async (last: PageState): Promise<number> => {
  const { session } = run({ states: [now({ responses: 1, id: 'r_1', markdown: 'old' }), now({ status: 'streaming', busy: true, stop: true, markdown: 'All' }), last] })
  const t0 = Date.now()
  await session.send('go')
  await session.close()
  return Date.now() - t0
}

test('a settled answer ends the turn at once, one with code or a formula after it had time to be drawn', async () => {
  // 300 ms of it is the pause after typing on a page that does not answer "quick"
  const plain = await ends(now())
  assert.ok(plain < 850, `plain words took ${plain} ms`)
  const code = await ends(now({ markdown: 'Run `ls`.' }))
  assert.ok(code >= 1150, `code took ${code} ms`)
})

test('a formula drawn after the turn ended takes the place of its bare letters, under the same item', async () => {
  const { session, events, fake } = run({ states: [now({ responses: 1, id: 'r_1' }), now({ markdown: 'It is a2.' })] })
  const real = fake.page.eval
  fake.page.eval = async <T,>(script: string): Promise<T> => (script === readScript('r_2') ? ('It is $a^2$.' as T) : real<T>(script))
  await session.send('square')
  assert.equal(states(events).at(-1), 'idle')
  await new Promise((r) => setTimeout(r, 900))
  const items = events.filter((e): e is Extract<ChatEvent, { type: 'item' }> => e.type === 'item')
  assert.deepEqual(items.map((e) => [(e.item as { text: string }).text, e.late]), [['It is a2.', undefined], ['It is $a^2$.', true]])
  assert.equal(items[0].item.id, items[1].item.id)
  await session.close()
})

test('a page that loads itself again in the middle of an answer goes on where it was', async () => {
  const { session, events, fake } = run({ states: [now({ responses: 1, id: 'r_1' }), now({ markdown: 'Half', status: 'streaming', busy: true, stop: true }), now({ markdown: 'Half and whole.' })] })
  const real = fake.page.eval
  let looks = 0
  let libs = 0
  fake.page.eval = async <T,>(script: string): Promise<T> => {
    if (script === PAGE_LIB) libs++
    if (script.includes('__joltyGemini.next(') && ++looks === 2) return null as T
    return real<T>(script)
  }
  await session.send('go')
  assert.equal(libs, 2)
  const item = events.find((e) => e.type === 'item')
  assert.ok(item?.type === 'item' && item.item.kind === 'assistant' && item.item.text === 'Half and whole.')
  await session.close()
})

test('an old chat is waited for before anything is typed in it: its box is there before its answers', async () => {
  const url = 'https://gemini.google.com/app/77f449cd2727dd08'
  const { session, events } = run({ states: [now({ responses: 0, id: '', status: '', markdown: '' }), now({ responses: 0, id: '', status: '', markdown: '' }), now({ responses: 1, id: 'r_1', markdown: 'from before' }), now({ responses: 1, id: 'r_1', markdown: 'from before' }), now({ responses: 1, id: 'r_1', markdown: 'from before' }), now({ markdown: 'New one.' })] }, meta({ engineSessionId: url }))
  await session.send('go')
  const said = events.filter((e) => e.type === 'item').map((e) => (e as { item: { text: string } }).item.text)
  assert.deepEqual(said, ['New one.'])
  await session.close()
})

// ---------------------------------------------------------------- the page opened while the user writes
function ahead(over: { quiet?: boolean; loggedIn?: boolean; account?: object } = {}) {
  const fake = fakePage({ states: [], auto: true, account: over.account })
  const at = { opened: 0, alive: true, seen: { profileId: 'p1', at: 1, loggedIn: over.loggedIn ?? true } as SeenAccount | undefined }
  const events: ChatEvent[] = []
  fake.page.alive = () => at.alive
  const browser: GeminiBrowser = { open: async () => (at.opened++, (at.alive = true), fake.page), quiet: () => over.quiet ?? true, account: { read: () => at.seen, write: (a) => void (at.seen = a) } }
  const session = new GeminiWebSession(meta(), profile, { emit: (e) => events.push(e), recordUsage: () => undefined, recordLimits: () => undefined }, browser)
  return { at, session, events, fake }
}

test('the page is opened once while the user writes, silently, and the message uses it', async () => {
  const a = ahead()
  assert.deepEqual(await Promise.all([a.session.prepare(), a.session.prepare()]), [true, true])
  assert.equal(await a.session.prepare(), false, 'it is there')
  assert.equal(a.at.opened, 1)
  assert.deepEqual(a.events, [], 'the chat is told nothing')
  await a.session.send('hi')
  assert.equal(a.at.opened, 1)
  await a.session.close()
})

test('a message sent while the page still opens waits for that page, not for another', async () => {
  const a = ahead()
  const ready = a.session.prepare()
  await a.session.send('hi')
  assert.equal(await ready, true)
  assert.equal(a.at.opened, 1)
  await a.session.close()
})

test('nothing opens ahead when it would show, when the account is signed out or was never seen; a page that fails is closed', async () => {
  for (const over of [{ quiet: false }, { loggedIn: false }]) {
    const a = ahead(over)
    assert.equal(await a.session.prepare(), false)
    assert.equal(a.at.opened, 0)
  }
  const never = ahead()
  never.at.seen = undefined
  assert.equal(await never.session.prepare(), false)
  assert.equal(never.at.opened, 0)
  const out = ahead({ account: { composer: false, signIn: true, email: '' } })
  assert.equal(await out.session.prepare(), false)
  assert.equal(out.fake.disposed(), true)
  assert.deepEqual(out.events, [])
})

test('a tab the user closed is opened again by the next message', async () => {
  const a = ahead()
  await a.session.send('one')
  a.at.alive = false
  await a.session.send('two')
  assert.equal(a.at.opened, 2)
  assert.deepEqual(texts(a.fake.calls), ['one', 'two'])
  await a.session.close()
})

test('Stop before the message left the box keeps it for the next one; nothing is sent', async () => {
  const { session, events, fake } = run({ states: [], auto: true })
  const real = fake.page.eval
  let sent = 0
  fake.page.eval = async <T,>(script: string): Promise<T> => {
    if (script === SEND_SCRIPT) sent++
    return real<T>(script)
  }
  const sending = session.send('one')
  await new Promise((r) => setTimeout(r, 100))
  await session.interrupt()
  await sending
  assert.equal(sent, 0)
  assert.equal(states(events).at(-1), 'idle')
  await session.send('two')
  assert.deepEqual(texts(fake.calls), ['one', 'one\n\ntwo'])
  await session.close()
})

test('Stop is felt at once, also while the page says nothing', async () => {
  const { session, fake } = run({ states: [now({ responses: 1, id: 'r_1' })] })
  const real = fake.page.eval
  fake.page.eval = <T,>(script: string): Promise<T> => (script.includes('__joltyGemini.next(') ? new Promise<T>(() => undefined) : real<T>(script))
  const sending = session.send('one')
  await new Promise((r) => setTimeout(r, 500))
  const t0 = Date.now()
  await session.interrupt()
  await sending
  assert.ok(Date.now() - t0 < 200)
  assert.ok(fake.calls.includes('stop'))
})

test('a model without a number is named by what the menu button shows; the others keep their title', () => {
  const list = parseMenu({ ok: true, current: 'HeliuMediu', levels: [], models: [
    { id: 'a', title: 'Automat', note: 'Se adaptează nevoilor tale', locked: false },
    { id: 'b', title: 'Ajutor de zi cu zi', note: 'Heliu', locked: false, selected: true }
  ] })
  assert.deepEqual(list.map((m) => m.label), ['Automat', 'Heliu'])
  assert.deepEqual(list.map((m) => m.id), ['Automat', 'Ajutor de zi cu zi'])
})
