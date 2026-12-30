// "Ask another model" without an engine: what goes out (and what never does), who receives it, the consent, the comparison, the
// choice the chat's own model is told about, stopping, and answers left behind by a closed Jolty.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { AppSettings, ChatItem, Profile } from '../src/shared/types'
import { companyOf, nameNote, pendingPick, readNote, sumUsage, type Council } from '../src/shared/council'
import { comparePrompt, councilContext, redact } from '../src/main/council-context'
import { CouncilDesk, type CouncilHost, type CouncilTarget } from '../src/main/council'

const P = (id: string, engine: Profile['engine'], extra: Partial<Profile> = {}): Profile => ({ id, name: id, engine, auth: 'subscription', isDefaultDir: true, color: '#fff', ...extra })

test('the company that receives the text is named, and a model on this PC has none', () => {
  assert.equal(companyOf(P('a', 'claude')), 'Anthropic')
  assert.equal(companyOf(P('a', 'claude', { auth: 'apiKey' })), 'Anthropic')
  assert.equal(companyOf(P('a', 'codex')), 'OpenAI')
  assert.equal(companyOf(P('a', 'gemini')), 'Google')
  const at = (baseUrl: string): string => companyOf(P('a', 'claude', { auth: 'endpoint', baseUrl }))
  assert.equal(at('https://api.deepseek.com/anthropic'), 'DeepSeek')
  assert.equal(at('https://openrouter.ai/api'), 'OpenRouter')
  assert.equal(at('https://nano-gpt.com/api'), 'NanoGPT')
  assert.equal(at('https://evil-deepseek.com/x'), 'evil-deepseek.com', 'a look-alike is not the company')
  assert.equal(at('https://deepseek.com.evil.io/x'), 'deepseek.com.evil.io')
  assert.equal(at('https://llm.firma.ro/v1'), 'llm.firma.ro')
  assert.equal(at('http://127.0.0.1:11434'), '')
  assert.equal(at('http://localhost:4000'), '')
  assert.equal(at('http://192.168.1.9:4000'), '192.168.1.9', 'another machine is not this PC')
  assert.equal(companyOf(P('a', 'opencode'), 'opencode/big-pickle'), 'OpenCode')
  assert.equal(companyOf(P('a', 'opencode'), 'groq/llama'), 'groq (OpenCode)')
})

test('keys and passwords are taken out of the text, code that only names them is not', () => {
  const key = `sk-ant-${'a1b2'.repeat(6)}`
  const r = redact(`cheia e ${key} și parola: hunter2 iar API_KEY=abcd1234efgh`)
  assert.equal(r.hidden, 3)
  assert.ok(!/a1b2a1b2|hunter2|abcd1234efgh/.test(r.text), r.text)
  assert.equal(redact('-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----\nrest').text, '[secret removed]\nrest')
  assert.equal(redact('-----BEGIN PRIVATE KEY-----\ncut off').text, '[secret removed]')
  for (const code of ['const token = await getToken()', 'password: string', 'apiKey: process.env.API_KEY2', 'token = req.headers.auth1', 'password: ${DB_PASS1}', "type: 'password'", 'token: accessToken']) assert.equal(redact(code, true).hidden, 0, code)
  for (const real of ['DB_PASSWORD=s3cr3t-value', "apiKey: 'a8f7d6e5c4b3'", '"client_secret": "GOCSPX-abcdef12345"']) assert.equal(redact(real, true).hidden, 1, real)
})

function project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-test-'))
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'src', 'db.ts'), 'export const file = "data.sqlite"\n')
  fs.writeFileSync(path.join(dir, 'src', 'new.ts'), 'export const added = 1\n')
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=TOPSECRETENV')
  fs.writeFileSync(path.join(dir, 'config.ts'), 'export const apiKey = "TOPSECRET123456"\n')
  fs.writeFileSync(path.join(dir, 'big.txt'), 'x'.repeat(50 * 1024))
  fs.writeFileSync(path.join(dir, 'a.bin'), Buffer.from([1, 0, 2]))
  return dir
}

const read = (id: string, file: string, status: 'done' | 'error' = 'done'): ChatItem => ({ kind: 'tool', id, name: 'Read', title: file, status, input: { file_path: file } })
const png = 'data:image/png;base64,AQID'

function chat(dir: string): ChatItem[] {
  return [
    { kind: 'user', id: 'u1', text: 'Fă un magazin' },
    { kind: 'assistant', id: 'a1', text: 'Gata, folosește SQLite.', turn: { ms: 5 } },
    { kind: 'user', id: 'u2', text: 'Ce bază de date aleg? parola: hunter2', images: [{ name: 'p.png', dataUrl: png }], files: [{ name: 'note.pdf', mime: 'application/pdf' }] },
    read('t1', path.join(dir, 'src', 'db.ts')),
    read('t2', path.join(dir, '.env')),
    read('t3', path.join(dir, 'config.ts')),
    read('t4', path.join(dir, 'big.txt')),
    read('t5', path.join(dir, 'a.bin')),
    read('t6', path.join(os.tmpdir(), 'council-outside.txt')),
    read('t7', path.join(dir, 'gone.txt')),
    { kind: 'tool', id: 't8', name: 'Write', title: 'new', status: 'done', input: { file_path: path.join(dir, 'src', 'new.ts') }, diffs: [{ path: path.join(dir, 'src', 'new.ts'), kind: 'add', diff: '+x' }] },
    { kind: 'assistant', id: 'a2', text: 'Rămâi pe SQLite.', turn: { ms: 9 } },
    { kind: 'user', id: 'u3', text: 'LATER_MESSAGE' },
    { kind: 'assistant', id: 'a3', text: 'Bine.' }
  ]
}

test('what goes out: the question, what was said before, the project files of the turn; never a secret, never the first answer', () => {
  const dir = project()
  const outside = path.join(os.tmpdir(), 'council-outside.txt')
  fs.writeFileSync(outside, 'OUTSIDE_TEXT')
  try {
    const c = councilContext(chat(dir), 'a2', dir)!
    assert.deepEqual(c.draft.files.map((f) => [f.name, f.changed]), [['src/db.ts', false], ['src/new.ts', true]])
    assert.deepEqual(c.draft.skipped, [
      { name: '.env', why: 'secret' },
      { name: 'config.ts', why: 'secret' },
      { name: 'big.txt', why: 'big' },
      { name: 'a.bin', why: 'other' },
      { name: 'council-outside.txt', why: 'outside' }
    ])
    assert.equal(c.draft.hidden, 1)
    assert.equal(c.draft.messages, 2)
    assert.deepEqual([c.draft.images, c.draft.attached], [1, ['note.pdf']])
    const p = c.prompt([], true).text
    assert.ok(p.includes('Ce bază de date aleg?') && p.includes('Fă un magazin') && p.includes('data.sqlite') && p.includes('note.pdf') && p.includes('1 picture(s) you cannot see'))
    assert.ok(!/hunter2|TOPSECRET|OUTSIDE_TEXT|LATER_MESSAGE/.test(p), 'no secret, nothing from outside, nothing said later')
    assert.ok(!p.includes('Rămâi pe SQLite.'), 'the first answer is not shown: the other one stays independent')
    assert.ok(!p.includes(dir) && !p.includes(os.homedir()), 'no path of this PC')
    assert.ok(!c.prompt(['src/db.ts'], false).text.includes('data.sqlite'), 'a file the user unticked stays here')
    fs.writeFileSync(path.join(dir, 'src', 'new.ts'), 'NEW'.repeat(9000))
    const tight = councilContext(chat(dir), 'a2', dir)!.prompt([], false, 20000)
    assert.deepEqual(tight.left, ['src/new.ts'], 'a message box with a limit: the longest file stays out')
    assert.ok(tight.text.length <= 20000 && tight.text.includes('data.sqlite') && tight.text.includes('too long to include: src/new.ts') && !tight.text.includes('NEWNEW'))
    assert.ok(comparePrompt('q', ['x'.repeat(50000), 'y'.repeat(50000)], 1, 30000).length < 30000)
    assert.equal(councilContext(chat(dir), 'nope', dir), undefined)
    assert.equal(councilContext([{ kind: 'assistant', id: 'x', text: 'hi' }], 'x', dir), undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(outside, { force: true })
  }
})

test('the comparison is read whether or not the model keeps the format, and the letters become names', () => {
  assert.deepEqual(readNote('DIFFERENT\n- [A] x'), { verdict: 'different', text: '- [A] x' })
  assert.deepEqual(readNote('**Same**: all agree'), { verdict: 'same', text: 'all agree' })
  assert.deepEqual(readNote('They differ a lot'), { text: 'They differ a lot' })
  assert.equal(nameNote('[A] da, [B] nu, [D] ?, [C](http://x)', 'Primul', ['GPT', 'Gemini']), '**Primul** da, **GPT** nu, [D] ?, [C](http://x)')
  assert.deepEqual(sumUsage([{ in: 1, out: 2, cached: 3 }, undefined, { in: 1, out: 1, cached: 0, costUsd: 0.5, rough: true }]), { in: 2, out: 3, cached: 3, costUsd: 0.5, rough: true })
  assert.equal(sumUsage([undefined]), undefined)
})

interface Rig {
  desk: CouncilDesk
  items: ChatItem[]
  council(): Council
  settings: Partial<AppSettings>
  asked: { profile: string; prompt: string; images: number; sealed?: boolean }[]
  recorded: number
  answers: Record<string, () => Promise<string>>
}

function rig(items: ChatItem[] = chat(os.tmpdir()), settings: Partial<AppSettings> = {}): Rig {
  const profiles: Record<string, CouncilTarget> = {
    gpt: { profile: P('gpt', 'codex'), model: { id: 'gpt-x', label: 'GPT X' } },
    gem: { profile: P('gem', 'gemini'), model: { id: 'pro', label: 'Pro' } },
    blind: { profile: P('blind', 'claude', { auth: 'endpoint', baseUrl: 'https://api.deepseek.com/a', vision: false }), model: { id: 'd', label: 'D', vision: false } }
  }
  const r: Rig = { items, settings, asked: [], recorded: 0, answers: {}, desk: undefined as never, council: () => (items.find((i) => i.id === 'a2') as Extract<ChatItem, { kind: 'assistant' }>).council! }
  const host: CouncilHost = {
    items: () => items,
    cwd: () => os.tmpdir(),
    resolve: async (p) => {
      if (!profiles[p.profileId]) throw new Error('no such account')
      return profiles[p.profileId]
    },
    ask: async (t, prompt, images, opts) => {
      r.asked.push({ profile: t.profile.id, prompt, images: images.length, sealed: opts.sealed })
      const compare = prompt.includes('where the answers disagree')
      const out = await (r.answers[compare ? 'compare' : t.profile.id] ?? (async () => (compare ? 'PARTLY\n- [A] vs [B]' : `answer of ${t.profile.id}`)))()
      if (t.profile.engine !== 'gemini') opts.usage?.({ inputTokens: 100, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, costUsd: 0.01 })
      return out
    },
    record: (u) => {
      r.recorded++
      return u
    },
    put: (_s, item) => {
      const i = items.findIndex((x) => x.id === item.id)
      if (i >= 0) items[i] = item
    },
    settings: () => r.settings as AppSettings,
    save: (patch) => void Object.assign(r.settings, patch)
  }
  r.desk = new CouncilDesk(host)
  return r
}

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(ok(), 'timed out')
}
const both = [{ profileId: 'gpt', model: 'gpt-x' }, { profileId: 'gem', model: 'pro' }]

test('nothing is chosen for the user, and nothing goes to a company they were not told about', async () => {
  const r = rig()
  assert.deepEqual(r.desk.draft('s', 'a2').picks, [])
  assert.deepEqual(r.desk.draft('s', 'a2').told, [])
  await assert.rejects(r.desk.ask('s', 'a2', { picks: [] }))
  await assert.rejects(r.desk.ask('s', 'a2', {}))
  await assert.rejects(r.desk.ask('s', 'a2', { picks: [...both, { profileId: 'blind', model: 'd' }] }))
  await assert.rejects(r.desk.ask('s', 'a2', { picks: both, agreed: ['OpenAI'] }), /Google/)
  await assert.rejects(r.desk.ask('s', 'a2', { picks: [{ profileId: 'x', model: 'y' }] }), /no such account/)
  assert.equal(r.asked.length, 0)
  assert.deepEqual(r.settings, {}, 'a refused question changes nothing')
  assert.equal(r.council(), undefined)
})

test('two models answer, sealed, the first of them compares, the usage is counted and the choice is remembered', async () => {
  const r = rig()
  await r.desk.ask('s', 'a2', { picks: both, agreed: ['OpenAI', 'Google'] })
  assert.deepEqual(r.council().answers.map((a) => a.status), ['running', 'running'])
  await until(() => r.council().note?.status === 'done')
  const c = r.council()
  assert.deepEqual(c.answers.map((a) => [a.label, a.company, a.text]), [['GPT X', 'OpenAI', 'answer of gpt'], ['Pro', 'Google', 'answer of gem']])
  assert.deepEqual([c.note!.verdict, c.note!.by, c.note!.of], ['partly', c.answers[0].id, c.answers.map((a) => a.id)])
  assert.deepEqual(c.answers[0].usage, { in: 100, out: 10, cached: 5, costUsd: 0.01 })
  assert.equal(c.answers[1].usage?.rough, true, 'Gemini reports nothing: counted from the text, and said so')
  assert.equal(r.recorded, 3)
  assert.ok(r.asked.every((a) => a.sealed), 'every question is asked without tools')
  assert.deepEqual(r.asked.map((a) => [a.profile, a.images]), [['gpt', 1], ['gem', 1], ['gpt', 0]])
  assert.deepEqual([r.settings.councilPicks, r.settings.councilTold], [both, ['OpenAI', 'Google']])
  assert.deepEqual(r.desk.draft('s', 'a2').picks, both)
  const it = r.items.find((i) => i.id === 'a2') as Extract<ChatItem, { kind: 'assistant' }>
  assert.deepEqual([it.text, it.turn], ['Rămâi pe SQLite.', { ms: 9 }], 'the original answer is untouched')
})

test('a model that cannot see says so; one that fails can be tried again in its place, without becoming the remembered choice', async () => {
  const r = rig(undefined, { councilTold: ['OpenAI', 'DeepSeek'] })
  r.answers.blind = async () => {
    throw new Error('out of credit')
  }
  const picks = [{ profileId: 'gpt', model: 'gpt-x' }, { profileId: 'blind', model: 'd' }]
  await r.desk.ask('s', 'a2', { picks })
  await until(() => r.council().note?.status === 'done')
  assert.deepEqual(r.council().answers.map((a) => [a.status, a.error, a.blind]), [['done', undefined, undefined], ['error', 'out of credit', 1]])
  assert.deepEqual(r.council().note!.of.length, 1, 'only what was answered is compared')
  delete r.answers.blind
  await r.desk.ask('s', 'a2', { picks: [picks[1]] })
  assert.equal(r.council().note, undefined)
  await until(() => r.council().note?.status === 'done')
  assert.deepEqual(r.council().answers.map((a) => a.status), ['done', 'done'])
  assert.deepEqual(r.settings.councilPicks, picks)
  // the same model again when it did answer: one more answer, up to the limit
  await r.desk.ask('s', 'a2', { picks })
  await until(() => r.council().note?.status === 'done')
  assert.equal(r.council().answers.length, 4)
  await assert.rejects(r.desk.ask('s', 'a2', { picks: [picks[0]] }))
})

test('stop ends one answer or all; the chat going back or being removed leaves nothing behind', async () => {
  const r = rig(undefined, { councilTold: ['OpenAI', 'Google'] })
  r.answers.gem = () => new Promise(() => undefined)
  await r.desk.ask('s', 'a2', { picks: both })
  await until(() => r.council().answers[0].status === 'done')
  assert.equal(r.council().note, undefined, 'the comparison waits for the other answer')
  r.desk.stop('s', 'a2', r.council().answers[1].id)
  await until(() => r.council().note?.status === 'done')
  assert.deepEqual(r.council().answers.map((a) => a.status), ['done', 'stopped'])

  const gone = rig(undefined, { councilTold: ['OpenAI', 'Google'] })
  await gone.desk.ask('s', 'a2', { picks: both })
  gone.items.splice(0)
  await new Promise((x) => setTimeout(x, 40))
  assert.deepEqual(gone.items, [], 'an answer for a message that is gone is dropped')
  assert.equal(gone.asked.length, 2, 'and nothing more is asked')

  const failed = rig(undefined, { councilTold: ['OpenAI', 'Google'] })
  failed.answers.compare = async () => {
    throw new Error('busy')
  }
  await failed.desk.ask('s', 'a2', { picks: both })
  await until(() => failed.council().note?.status === 'error')
  assert.ok(failed.council().answers.every((a) => a.status === 'done'), 'the answers stay when only the comparison fails')
  delete failed.answers.compare
  await failed.desk.compareAgain('s', 'a2')
  await until(() => failed.council().note?.status === 'done')
})

test('the chosen answer reaches the chat model once, comes back after an undo, and is told again after a move', async () => {
  const r = rig(undefined, { councilTold: ['OpenAI', 'Google'] })
  assert.equal(r.desk.carry('s', false).note, '')
  await r.desk.ask('s', 'a2', { picks: both })
  assert.throws(() => r.desk.pick('s', 'a2', r.council().answers[0].id), 'an answer still being written cannot be chosen')
  await until(() => r.council().note?.status === 'done')
  assert.equal(r.desk.carry('s', false).note, '', 'the chat model does not hear of answers nobody chose')
  const [gpt] = r.council().answers
  r.desk.pick('s', 'a2', gpt.id)
  const c = r.desk.carry('s', false)
  assert.ok(c.note.includes('answer of gpt') && c.note.includes('GPT X') && !c.note.includes('answer of gem') && !c.note.includes('hunter2'))
  assert.equal(pendingPick(r.council(), r.items)?.pick?.id, gpt.id, 'not told until it was sent')
  r.items.push({ kind: 'user', id: 'u9', text: 'go' })
  c.sent('u9')
  assert.equal(r.desk.carry('s', false).note, '')
  assert.ok(r.desk.carry('s', true).note.includes('answer of gpt'), 'a chat that starts from a brief hears it again')
  r.items.pop()
  assert.ok(r.desk.carry('s', false).note.includes('answer of gpt'), 'the message that told it was undone')
  r.items.push({ kind: 'user', id: 'u9', text: 'go' })
  r.desk.pick('s', 'a2', undefined)
  const back = r.desk.carry('s', false)
  assert.match(back.note, /goes back to your own answer/)
  back.sent('u9')
  assert.equal(r.desk.carry('s', false).note, '')
  assert.equal(r.desk.carry('s', true).note, '')
})

test('answers nobody writes any more (Jolty closed, a copied branch) are shown as stopped; those still running are left alone', async () => {
  const r = rig(undefined, { councilTold: ['OpenAI', 'Google'] })
  r.answers.gem = () => new Promise(() => undefined)
  await r.desk.ask('s', 'a2', { picks: both })
  await until(() => r.council().answers[0].status === 'done')
  r.desk.settle('s', r.items)
  assert.equal(r.council().answers[1].status, 'running')
  const copy = r.items.map((x) => ({ ...x }))
  new CouncilDesk({} as CouncilHost).settle('s', copy)
  const c = (copy.find((i) => i.id === 'a2') as Extract<ChatItem, { kind: 'assistant' }>).council!
  assert.deepEqual(c.answers.map((a) => a.status), ['done', 'stopped'])
  assert.equal(r.council().answers[1].status, 'running', 'the original is not touched through the copy')
  r.desk.drop('s')
})
