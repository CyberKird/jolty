import assert from 'node:assert/strict'
import { test } from 'node:test'
import { awaitingText, LeadWake, wakeDisplay, wakePrompt } from '../src/shared/lead-wake'

const busyOf = (...ids: string[]) => (id: string): boolean => ids.includes(id)

test('a lead that ended its turn is woken when one of its sessions ends', () => {
  const w = new LeadWake()
  assert.equal(w.turnEnded('k1', 'lead', busyOf('k2')), 'lead')
  assert.deepEqual(w.take('lead', busyOf('k2')), ['k1'])
  // reported once: the next turn end of the lead wakes nothing
  assert.equal(w.turnEnded('lead', undefined, busyOf('k2')), undefined)
})

test('a lead still in its turn is not woken; it gets the result when its turn ends', () => {
  const w = new LeadWake()
  assert.equal(w.turnEnded('k1', 'lead', busyOf('lead')), undefined)
  assert.equal(w.turnEnded('lead', undefined, busyOf()), 'lead')
  assert.deepEqual(w.take('lead', busyOf()), ['k1'])
})

test('what the lead read with wait_for_sessions does not wake it again', () => {
  const w = new LeadWake()
  w.turnEnded('k1', 'lead', busyOf('lead'))
  w.seen('lead', ['k1'], busyOf('lead'))
  assert.equal(w.turnEnded('lead', undefined, busyOf()), undefined)
})

test('a lead the user stopped stays quiet until the user writes to it', () => {
  const w = new LeadWake()
  w.pause('lead')
  assert.equal(w.turnEnded('k1', 'lead', busyOf()), undefined)
  w.resume('lead')
  assert.equal(w.ready('lead', busyOf()), true)
})

test('a session that started working again is not reported as finished', () => {
  const w = new LeadWake()
  w.turnEnded('k1', 'lead', busyOf('lead'))
  assert.deepEqual(w.take('lead', busyOf('k1')), [])
})

test('a removed session is forgotten', () => {
  const w = new LeadWake()
  w.turnEnded('k1', 'lead', busyOf('lead'))
  w.forget('lead')
  assert.equal(w.ready('lead', busyOf()), false)
})

test('the wake-up message carries the result and says what still runs', () => {
  const text = wakePrompt([{ id: 'k1', title: 'Tests', branch: 'jolty/abc', folder: 'E:/wt', answer: 'All green.' }], ['Docs'])
  assert.match(text, /Tests \(id: k1\) idle, branch jolty\/abc/)
  assert.match(text, /last answer: All green\./)
  assert.match(text, /Still running: 1 \(Docs\)/)
  assert.match(text, /end your turn/)
  assert.doesNotMatch(text, /[\u2013\u2014]/)
  assert.match(wakePrompt([{ id: 'k1', title: 'A', answer: '', problem: 'limit' }], []), /ENDED WITH A PROBLEM: limit[\s\S]*None of your sessions is running/)
})

test('the chat shows a short Romanian line', () => {
  assert.equal(wakeDisplay(['Tests'], 0), 'Sesiunea „Tests” a terminat.')
  assert.equal(wakeDisplay(['A', 'B'], 1), '2 sesiuni au terminat. Mai lucrează una.')
  assert.equal(wakeDisplay(['A'], 3), 'Sesiunea „A” a terminat. Mai lucrează 3.')
  assert.equal(awaitingText(1), 'Așteaptă o sesiune')
  assert.equal(awaitingText(4), 'Așteaptă 4 sesiuni')
})

test('a session is news once for each job, and a follow-up only when it says something else', () => {
  const w = new LeadWake()
  assert.equal(w.news('k1', { job: 'm1', said: 'done' }), 'new')
  w.heard('k1', { job: 'm1', said: 'done' })
  assert.equal(w.news('k1', { job: 'm1', said: 'done' }), undefined)
  assert.equal(w.news('k1', { job: 'm1', said: 'done, tests passed' }), 'more')
  assert.equal(w.news('k1', { job: 'm2', said: 'done' }), 'new')
  w.forget('k1')
  assert.equal(w.news('k1', { job: 'm1', said: 'done' }), 'new')
})

test('a follow-up asks for one line and does not repeat that nothing runs', () => {
  const text = wakePrompt([{ id: 'k1', title: 'Tests', answer: 'Also the slow one passed.', again: true }], [])
  assert.match(text, /already heard from has added/)
  assert.match(text, /answer in one line/)
  assert.doesNotMatch(text, /None of your sessions|[\u2013\u2014]/)
})

test('a restart of Jolty forgets nothing: who still has to hear of what, and what they were told', () => {
  const w = new LeadWake()
  w.turnEnded('k1', 'lead', busyOf('lead'))
  const again = new LeadWake()
  again.load(JSON.parse(JSON.stringify(w.dump())))
  assert.deepEqual(again.leads(), ['lead'])
  assert.deepEqual(again.take('lead', busyOf()), ['k1'])
  assert.deepEqual(again.leads(), [])
})
