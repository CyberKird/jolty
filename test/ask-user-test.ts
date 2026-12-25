import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askRule, cleanAnswers, DISMISSED, formatAnswers, parseQuestions } from '../src/main/ask-user'
import { bindJoltyTools, handleJoltyTools, type ToolHost } from '../src/main/jolty-tools'
import { explainWish, isWish, othersWish, plainLabel, readAnswer, withNote } from '../src/shared/ask'
import type { AskQuestion, SessionMeta } from '../src/shared/types'

const color = { question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] }

test('questions are cleaned: too few options, empty text and duplicates are dropped, limits are kept', () => {
  const qs = parseQuestions({
    questions: [color, { question: 'Only one?', options: [{ label: 'A' }] }, { question: '', options: ['a', 'b'] }, color, { question: 'Strings?', options: ['x', 'y'], multiSelect: true }]
  })
  assert.equal(qs?.length, 2)
  assert.deepEqual(qs?.[0], { question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: undefined }], multiSelect: false })
  assert.deepEqual(qs?.[1].options.map((o) => o.label), ['x', 'y'])
  assert.equal(qs?.[1].multiSelect, true)
  assert.equal(parseQuestions({ questions: 'nope' }), undefined)
  assert.equal(parseQuestions({ questions: Array.from({ length: 9 }, (_, i) => ({ question: `q${i}`, options: ['a', 'b'] })) })?.length, 4)
})

test('a picture of an option is found in its own field, the preview or the description, and only what a reply may show', () => {
  const of = (o: object) => parseQuestions({ questions: [{ question: 'Which?', options: [o, { label: 'B' }] }] })![0].options[0]
  assert.deepEqual(of({ label: 'A', image: 'C:\\Users\\me\\a b.png' }), { label: 'A', description: undefined, image: 'C:\\Users\\me\\a b.png' })
  assert.deepEqual(of({ label: 'A', preview: '![one](<C:/pics/a (1).png>)' }), { label: 'A', description: undefined, image: 'C:/pics/a (1).png' })
  assert.deepEqual(of({ label: 'A', preview: 'before\n![one](https://example.com/a.png "t")\nafter' }), { label: 'A', description: undefined, preview: 'before\n\nafter', image: 'https://example.com/a.png' })
  assert.deepEqual(of({ label: 'A', description: 'warm ![x](C:/pics/a.png)' }), { label: 'A', description: 'warm', image: 'C:/pics/a.png' })
  for (const image of ['http://example.com/a.png', 'file.png', 'javascript:alert(1)', 'C:/notes.txt', 7]) assert.equal(of({ label: 'A', image }).image, undefined, String(image))
  assert.match(askRule('ask_user'), /image field/)
  assert.match(askRule('AskUserQuestion'), /Markdown image/)
})

test('short facts of an option: lists or one text, a few and short, nothing when there are none', () => {
  const [o, bare] = parseQuestions({ questions: [{ question: 'Which?', options: [{ label: 'A (recommended)', pros: ['fast', '- cheap', '', 'x'.repeat(200), 'e', 'f'], cons: 'needs a key; one more service', cost: ' 2 h ', why: 'It is there already.' }, { label: 'B', pros: [], cons: 3, cost: '' }] }] })![0].options
  assert.deepEqual(o.pros, ['fast', 'cheap', 'x'.repeat(90), 'e'])
  assert.deepEqual([o.cons, o.cost, o.why], [['needs a key', 'one more service'], '2 h', 'It is there already.'])
  assert.deepEqual(bare, { label: 'B', description: undefined })
  assert.equal(plainLabel('A (recommended)'), 'A')
  assert.equal(plainLabel('A (small)'), 'A (small)')
})

test('an answer read back: options, own words, note, and a wish that is no answer', () => {
  const q = { question: 'Which?', options: [{ label: 'Red' }, { label: 'Red, large' }, { label: 'Blue' }] }
  assert.deepEqual(readAnswer(q, withNote('Red, large', 'but softer')), { picked: [{ label: 'Red, large' }], own: '', note: 'but softer' })
  assert.deepEqual(readAnswer(q, 'Red, Blue, and a frame'), { picked: [{ label: 'Red' }, { label: 'Blue' }], own: 'and a frame', note: '' })
  assert.deepEqual(readAnswer(q, 'green'), { picked: [], own: 'green', note: '' })
  assert.ok(isWish(explainWish()) && isWish(othersWish('too bright')) && !isWish('Red'))
})

test('answers keep only the questions that were asked, and the tool result reads well', () => {
  const qs = parseQuestions({ questions: [color] }) as AskQuestion[]
  assert.deepEqual(cleanAnswers(qs, { 'Which color?': ' Blue ', 'Injected?': 'x' }), { 'Which color?': 'Blue' })
  assert.equal(cleanAnswers(qs, { 'Which color?': '' }), undefined)
  assert.equal(cleanAnswers(qs, null), undefined)
  assert.equal(formatAnswers(qs, { 'Which color?': 'Blue' }), 'Which color?\nAnswer: Blue')
  assert.equal(formatAnswers(qs, undefined), DISMISSED)
  assert.match(askRule('ask_user'), /ask_user tool/)
})

test('ask_user is offered to Codex and the like, not to Claude or to sessions nobody watches', async () => {
  const metas: Record<string, Partial<SessionMeta>> = { codex: { engine: 'codex' }, claude: { engine: 'claude' }, job: { engine: 'codex', parentId: 'lead' }, cron: { engine: 'opencode', scheduled: true } }
  const asked: AskQuestion[][] = []
  bindJoltyTools({
    meta: (id: string) => metas[id] as SessionMeta,
    askUser: async (_sid: string, qs: AskQuestion[]) => (asked.push(qs), { [qs[0].question]: 'Red' })
  } as unknown as ToolHost)
  const names = async (sid: string): Promise<string[]> => {
    const r = (await handleJoltyTools(sid, { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: { name: string }[] } }
    return r.result.tools.map((t) => t.name)
  }
  assert.ok((await names('codex')).includes('ask_user'))
  assert.ok(!(await names('claude')).includes('ask_user'))
  assert.ok(!(await names('job')).includes('ask_user'))
  assert.ok(!(await names('cron')).includes('ask_user'))
  const call = async (sid: string): Promise<{ content: { text: string }[]; isError?: boolean }> =>
    ((await handleJoltyTools(sid, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask_user', arguments: { questions: [color] } } })) as { result: { content: { text: string }[]; isError?: boolean } }).result
  assert.equal((await call('codex')).content[0].text, 'Which color?\nAnswer: Red')
  assert.equal((await call('cron')).isError, true)
  assert.equal(asked.length, 1)
})
