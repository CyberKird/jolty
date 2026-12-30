import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { modelScore } from '../src/shared/scores'
import { defaultModels } from '../src/main/engines/account-default'
import { ACCOUNT_RETRY_MS, MODEL_LIST_HOLD_MS, mergeAccountModels, modelListStep, modelRow, newestDefaultId, newestOpus, parseAccountModels } from '../src/shared/claude-models'

const eff = { low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: true }, max: { supported: true } }
const account = parseAccountModels({
  data: [
    { id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2', created_at: '2026-11-09T18:30:00Z', line: 'fable', capabilities: { effort: eff } },
    { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-10-07T18:00:00Z', line: 'haiku', capabilities: { effort: eff } },
    { id: 'claude-opus-4-1-20250805', display_name: 'Claude Opus 4.1', created_at: '2025-08-05T00:00:00Z', line: 'opus' },
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-09-01T00:00:00Z', line: 'opus', capabilities: { effort: eff } }
  ]
})
// what a Claude Code of an older release lists
const sdk = () => [
  { id: 'opus', label: 'Opus 5.5', description: 'Opus 5.5 - everyday', isDefault: true, efforts: ['low', 'high'] },
  { id: 'fable', label: 'Fable 5.1', description: 'Fable 5.1 - hardest tasks', efforts: ['low'] },
  { id: 'haiku', label: 'Haiku 5.5', description: 'Haiku 5.5 - fast' }
]
const NOW = Date.parse('2026-11-10T12:00:00Z')

test('a newer model of a line the account has replaces the old row, keeping its place and its description under the new name', () => {
  const out = mergeAccountModels(sdk(), account, NOW)
  assert.deepEqual(out.map((m) => m.label), ['Opus 5.5', 'Fable 5.2', 'Haiku 5.5'])
  const fable = out[1]
  assert.equal(fable.id, 'claude-fable-5-2')
  // a chat started on the old alias still finds its row
  assert.equal(fable.alias, 'fable')
  assert.equal(fable.description, 'Fable 5.2 - hardest tasks', 'the text no longer speaks of the old version')
  assert.deepEqual(fable.efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
})

test('rows that are already the newest stay as they are, aliases included', () => {
  const out = mergeAccountModels(sdk(), account, NOW)
  assert.equal(out[0].id, 'opus')
  assert.equal(out[0].isDefault, true)
  assert.deepEqual(out[0].efforts, ['low', 'high'])
  assert.equal(out[2].id, 'haiku')
})

test('an account that lists nothing, or an older model than Claude Code knows, changes nothing', () => {
  assert.deepEqual(mergeAccountModels(sdk(), [], NOW), sdk())
  const older = parseAccountModels({ data: [{ id: 'claude-fable-5-0', display_name: 'Claude Fable 5.0', line: 'fable' }] })
  assert.deepEqual(mergeAccountModels(sdk(), older, NOW), sdk())
})

test('a line Claude Code does not know is added while it is new, never when it is old', () => {
  const nova = parseAccountModels({
    data: [{ id: 'claude-nova-1', display_name: 'Claude Nova 1', created_at: '2026-11-08T00:00:00Z', line: 'nova', capabilities: { effort: { low: {}, high: {} } } }]
  })
  const out = mergeAccountModels(sdk(), nova, NOW)
  assert.equal(out.at(-1)?.label, 'Nova 1')
  assert.deepEqual(out.at(-1)?.efforts, ['low', 'high'])
  const old = parseAccountModels({ data: [{ id: 'claude-nova-1', display_name: 'Claude Nova 1', created_at: '2026-01-01T00:00:00Z', line: 'nova' }] })
  assert.equal(mergeAccountModels(sdk(), old, NOW).length, 3)
})

test('garbage in the account answer is ignored', () => {
  assert.deepEqual(parseAccountModels(null), [])
  assert.deepEqual(parseAccountModels({ data: [null, { nope: 1 }] }), [])
})

test('every line is renamed the same way when it gets an update, with no model named in the code', () => {
  const list = [
    { id: 'opus', label: 'Opus 5.5', description: 'Opus 5.5 \u00b7 Best for everyday tasks, opus 5.5 reads a lot' },
    { id: 'sonnet', label: 'Sonnet 5.5', description: 'Sonnet 5.5 \u00b7 Efficient' }
  ]
  const acct = [
    { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-11-09T00:00:00Z', line: 'opus' },
    { id: 'claude-sonnet-6', display_name: 'Claude Sonnet 6', created_at: '2026-11-09T00:00:00Z', line: 'sonnet' }
  ]
  const out = mergeAccountModels(list, acct, NOW)
  assert.deepEqual(out.map((m) => m.label), ['Opus 5.6', 'Sonnet 6'])
  assert.equal(out[0].description, 'Opus 5.6 \u00b7 Best for everyday tasks, Opus 5.6 reads a lot')
  assert.equal(out[1].description, 'Sonnet 6 \u00b7 Efficient')
  assert.equal(mergeAccountModels(out, acct, NOW)[0].description, out[0].description, 'running it again changes nothing')
})

const profile = { id: 'p', name: 'x', engine: 'claude', auth: 'subscription', color: '#000' } as never

test('a score of an older version is shown as an estimate, never as the new model\'s own', () => {
  const same = modelScore(profile, { id: 'fable', label: 'Fable 5.1' })
  assert.ok(same && same.measured === undefined, 'the version that was measured')
  const next = modelScore(profile, { id: 'claude-fable-5-2', label: 'Fable 5.2' })
  assert.equal(next?.measured, '5.1', 'Fable 5.2 carries the 5.1 measurement as an estimate')
  assert.equal(next?.iq, same?.iq)
  const later = modelScore(profile, { id: 'claude-fable-6', label: 'Fable 6' })
  assert.equal(later?.measured, '5.1')
  const noNumber = modelScore(profile, { id: 'fable', label: 'Fable' })
  assert.equal(noNumber?.measured, undefined, 'no version to compare: nothing is claimed')
})

test('hard jobs follow the newest Opus, the lead account first, with no version written in the rule', () => {
  const m = (profileId: string, model: string, label: string) => ({ profileId, model, label })
  const list = [m('a', 'claude-opus-4-1-20250805', 'Opus 4.1'), m('a', 'claude-opus-9-10', 'Opus 9.10'), m('a', 'claude-opus-9-9', 'Opus 9.9'), m('b', 'claude-opus-12', 'Opus 12'), m('b', 'claude-sonnet-20', 'Sonnet 20')]
  assert.equal(newestOpus(list, 'a')?.label, 'Opus 9.10')
  assert.equal(newestOpus(list, 'none')?.label, 'Opus 12')
  assert.equal(newestOpus(list)?.label, 'Opus 12')
  assert.equal(newestOpus([m('a', 'opus', 'Opus'), m('a', 'claude-opus-5-6', 'claude-opus-5-6')], 'a')?.model, 'claude-opus-5-6')
  assert.equal(newestOpus([m('a', 'claude-sonnet-20', 'Sonnet 20')], 'a'), undefined)
})

test('a newer Opus on the account takes over the default row, so a chat with nothing picked runs on it', () => {
  const withNew = parseAccountModels({
    data: [...account, { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-12-21T00:00:00Z', line: 'opus', capabilities: { effort: eff } }]
  })
  const out = mergeAccountModels(sdk(), withNew, Date.parse('2026-12-24T00:00:00Z'))
  assert.equal(out[0].label, 'Opus 5.6')
  assert.equal(out[0].id, 'claude-opus-5-6')
  assert.equal(out[0].isDefault, true)
  assert.equal(out[0].alias, 'opus')
  assert.equal(newestDefaultId(out), 'claude-opus-5-6')
  // Claude Code's own default is already the newest: nothing to override
  assert.equal(newestDefaultId(mergeAccountModels(sdk(), account, NOW)), undefined)
  assert.equal(newestDefaultId(sdk()), undefined)
})

test('a failed account read is asked again soon, without starting Claude Code again for its own list', () => {
  const t = 1e9
  assert.equal(modelListStep(undefined, t), 'probe')
  const live = { at: t, keep: MODEL_LIST_HOLD_MS, probedAt: t }
  assert.equal(modelListStep(live, t + MODEL_LIST_HOLD_MS - 1), 'cached')
  assert.equal(modelListStep(live, t + MODEL_LIST_HOLD_MS), 'probe')
  const failed = { at: t, keep: ACCOUNT_RETRY_MS, probedAt: t }
  assert.equal(modelListStep(failed, t + ACCOUNT_RETRY_MS - 1), 'cached')
  assert.equal(modelListStep(failed, t + ACCOUNT_RETRY_MS), 'account', 'only the account is asked again')
  // still failing 9 minutes on: still only the account; Claude Code's list is read again after 10 minutes, as before
  assert.equal(modelListStep({ at: t + 9 * 60e3, keep: ACCOUNT_RETRY_MS, probedAt: t }, t + 9 * 60e3 + ACCOUNT_RETRY_MS), 'account')
  assert.equal(modelListStep({ at: t + 9.9 * 60e3, keep: ACCOUNT_RETRY_MS, probedAt: t }, t + 9.9 * 60e3 + ACCOUNT_RETRY_MS), 'probe')
})

test('the newest default is kept on disk, so a chat that starts before the list is read again does not run on the older model', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-default-model-'))
  const file = path.join(dir, 'account-default.json')
  const first = defaultModels(() => file)
  assert.equal(first.get('p1'), undefined, 'nothing known yet: Claude Code picks')
  first.set('p1', 'claude-opus-5-6')
  first.set('p2', 'claude-sonnet-5-6')
  // a new run of the app, before it has read any model list
  const next = defaultModels(() => file)
  assert.equal(next.get('p1'), 'claude-opus-5-6')
  assert.equal(next.get('p2'), 'claude-sonnet-5-6')
  // Claude Code caught up: nothing to override any more, also for the run after
  next.set('p1', undefined)
  assert.equal(next.get('p1'), undefined)
  assert.equal(defaultModels(() => file).get('p1'), undefined)
  assert.equal(defaultModels(() => file).get('p2'), 'claude-sonnet-5-6')
  // a broken or foreign file never names a model
  fs.writeFileSync(file, JSON.stringify({ p1: 'rm -rf /', p2: 5 }))
  assert.equal(defaultModels(() => file).get('p1'), undefined)
  assert.equal(defaultModels(() => file).get('p2'), undefined)
  fs.writeFileSync(file, '{oops')
  assert.equal(defaultModels(() => file).get('p1'), undefined)
  // a folder it cannot write to only loses the early start
  const ro = defaultModels(() => path.join(dir, 'missing', 'x.json'))
  ro.set('p1', 'claude-opus-5-6')
  assert.equal(ro.get('p1'), 'claude-opus-5-6')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a chat with nothing picked shows the default row, not the first row without an alias', () => {
  const opus = parseAccountModels({ data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-12-21T00:00:00Z', line: 'opus', capabilities: { effort: eff } }] })
  const out = mergeAccountModels(sdk(), opus, NOW)
  assert.equal(out.find((m) => !m.alias)?.id, 'fable')
  assert.equal(modelRow(out, undefined)?.label, 'Opus 5.6')
  assert.equal(modelRow(out, '')?.label, 'Opus 5.6')
  assert.equal(modelRow(out, 'opus')?.label, 'Opus 5.6')
  assert.equal(modelRow(out, 'fable')?.id, 'fable')
  assert.equal(modelRow(out, 'gone')?.label, 'Opus 5.6')
  const plain = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]
  assert.equal(modelRow(plain, undefined)?.id, 'a')
  assert.equal(modelRow(plain, 'gone'), undefined)
  assert.equal(modelRow(undefined, 'opus'), undefined)
})
