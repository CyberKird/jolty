import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem } from '../src/shared/types'
import { addRef, clock, dropRef, excerptOf, recentRefs, refFor, refLine, REF_MAX, REFS_MAX, splitRefs, withRefs, type MsgRef } from '../src/shared/msg-ref'
import { splitQuote, withQuote } from '../src/shared/quote'

const at = new Date(2026, 11, 15, 14, 5).getTime()

test('excerpt: one line, no Markdown, cut on a word under the limit', () => {
  assert.equal(excerptOf('**Bold** and `code`\n\n- item [link](https://x.y)'), 'Bold and code item link')
  const long = 'cuvant '.repeat(60)
  const ex = excerptOf(long)
  assert.ok(ex.length <= REF_MAX + 1, `${ex.length}`)
  assert.ok(ex.endsWith('…'))
  assert.ok(!/\s…$/.test(ex))
  // one long word still gets cut
  assert.equal(excerptOf('x'.repeat(300)).length, REF_MAX + 1)
  // guillemets inside would close the line early
  assert.equal(excerptOf('spune «da» sau “nu”'), 'spune "da" sau "nu"')
})

test('excerpt skips a quote and earlier mentions in front of the text', () => {
  const sent = withRefs([{ id: 'a', who: 'agent', excerpt: 'old' }], withQuote('quoted text', 'my own words'), 'ro')
  assert.equal(excerptOf(sent), 'my own words')
})

test('reference line in Romanian and English, with and without a time', () => {
  const mine: MsgRef = { id: 'u', who: 'user', at, excerpt: 'Fa butonul mai mare' }
  const theirs: MsgRef = { id: 'a', who: 'agent', excerpt: 'Am schimbat culoarea' }
  assert.equal(refLine(mine, 'ro'), `Referitor la mesajul meu de la ${clock(at)}: «Fa butonul mai mare»`)
  assert.equal(refLine(theirs, 'ro'), 'Referitor la răspunsul tău: «Am schimbat culoarea»')
  assert.equal(refLine(mine, 'en'), `Regarding my message at ${clock(at)}: “Fa butonul mai mare”`)
  assert.equal(refLine(theirs, 'en'), 'Regarding your reply: “Am schimbat culoarea”')
  assert.equal(clock(at), '14:05')
})

test('withRefs and splitRefs round trip, with a quote after them', () => {
  const refs: MsgRef[] = [
    { id: 'u', who: 'user', at, excerpt: 'unu' },
    { id: 'a', who: 'agent', excerpt: 'doi' }
  ]
  for (const lang of ['ro', 'en'] as const) {
    const sent = withRefs(refs, withQuote('citat', 'textul meu'), lang)
    const { refs: back, body } = splitRefs(sent)
    assert.deepEqual(back, [{ who: 'user', time: '14:05', excerpt: 'unu' }, { who: 'agent', excerpt: 'doi' }])
    assert.deepEqual(splitQuote(body), { quote: 'citat', body: 'textul meu' })
  }
  assert.equal(withRefs([], 'x', 'ro'), 'x')
  assert.equal(withRefs(undefined, 'x', 'en'), 'x')
})

test('splitRefs leaves alone text that only looks like a mention', () => {
  const text = 'Referitor la mesajul meu: «a»\nși continuarea pe rândul următor'
  assert.deepEqual(splitRefs(text), { refs: [], body: text })
  assert.deepEqual(splitRefs('hello'), { refs: [], body: 'hello' })
  // CRLF from a pasted message
  assert.equal(splitRefs('Regarding your reply: “x”\r\n\r\nbody').refs.length, 1)
})

test('per-session list: the same message once, at most REFS_MAX, removable', () => {
  let list: MsgRef[] = []
  for (let i = 0; i < REFS_MAX + 2; i++) list = addRef(list, { id: `m${i}`, who: 'user', excerpt: `${i}` })
  assert.equal(list.length, REFS_MAX)
  assert.equal(list[0].id, 'm2')
  list = addRef(list, { id: 'm3', who: 'user', excerpt: 'again' })
  assert.equal(list.length, REFS_MAX)
  assert.equal(list[list.length - 1].excerpt, 'again')
  list = dropRef(list, 'm3')
  assert.ok(!list.some((r) => r.id === 'm3'))
  assert.deepEqual(dropRef(undefined, 'x'), [])
})

const chat: ChatItem[] = [
  { kind: 'user', id: 'u1', text: 'first question', at },
  { kind: 'assistant', id: 'a0', text: 'thinking out loud' },
  { kind: 'tool', id: 't1', name: 'Read', title: 'Read a.ts', status: 'done' } as ChatItem,
  { kind: 'assistant', id: 'a1', text: 'the **answer**', turn: { ms: 65_000 } },
  { kind: 'user', id: 'w', text: 'woken', auto: true },
  { kind: 'user', id: 'u2', text: '> quoted\n\nsecond question' },
  { kind: 'assistant', id: 'a2', text: '   ' }
]

test('refFor: who, when and what of a transcript item', () => {
  assert.deepEqual(refFor(chat, 'u1'), { id: 'u1', who: 'user', at, excerpt: 'first question' })
  assert.deepEqual(refFor(chat, 'a1'), { id: 'a1', who: 'agent', at: at + 65_000, excerpt: 'the answer' })
  assert.deepEqual(refFor(chat, 'a0'), { id: 'a0', who: 'agent', excerpt: 'thinking out loud' })
  assert.deepEqual(refFor(chat, 'u2'), { id: 'u2', who: 'user', excerpt: 'second question' })
  assert.equal(refFor(chat, 't1'), undefined)
  assert.equal(refFor(chat, 'a2'), undefined)
  assert.equal(refFor(chat, 'nope'), undefined)
})

test('recentRefs: newest first, filtered, no Jolty wake notes', () => {
  assert.deepEqual(recentRefs(chat, '').map((r) => r.id), ['u2', 'a1', 'a0', 'u1'])
  assert.deepEqual(recentRefs(chat, 'QUESTION').map((r) => r.id), ['u2', 'u1'])
  assert.deepEqual(recentRefs(chat, '', 2).map((r) => r.id), ['u2', 'a1'])
})
