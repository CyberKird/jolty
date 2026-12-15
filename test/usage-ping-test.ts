// The anonymous daily count: what a ping holds, that it matches what the site accepts, and when one is due.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPing, pingDue, utcDay } from '../src/shared/usage-ping'

const ID = '0b9f3c1e-7a2d-4c5b-9e8f-1a2b3c4d5e6f'
const NOON = Date.parse('2026-12-15T12:00:00Z')

// the same shapes joltarise-v2 src/lib/jolty-ping.ts parsePing() checks
const SITE = {
  id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  v: /^\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  os: /^(win32|darwin|linux)$/,
  lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/,
  day: /^\d{4}-\d{2}-\d{2}$/
}

test('a ping holds exactly the five fields, in the shapes the site accepts', () => {
  const p = buildPing(ID, '0.41.0', 'win32', 'pt-BR', NOON)
  assert.deepEqual(p, { id: ID, v: '0.41.0', os: 'win32', lang: 'pt-br', day: '2026-12-15' })
  assert.deepEqual(Object.keys(p!).sort(), ['day', 'id', 'lang', 'os', 'v'])
  for (const [k, re] of Object.entries(SITE)) assert.match(String(p![k as keyof typeof p]), re, k)
})

test('prerelease and build tags are cut to x.y.z, other versions and systems send nothing', () => {
  assert.equal(buildPing(ID, '0.42.0-beta.1', 'darwin', 'en', NOON)?.v, '0.42.0')
  assert.equal(buildPing(ID, 'dev', 'win32', 'en', NOON), null)
  assert.equal(buildPing(ID, '1.2.3', 'freebsd', 'en', NOON), null)
})

test('an odd or missing language falls back to en, underscores become hyphens', () => {
  assert.equal(buildPing(ID, '1.0.0', 'linux', undefined, NOON)?.lang, 'en')
  assert.equal(buildPing(ID, '1.0.0', 'linux', 'not a language', NOON)?.lang, 'en')
  assert.equal(buildPing(ID, '1.0.0', 'linux', 'ro_RO', NOON)?.lang, 'ro-ro')
})

test('the day is the UTC day, also late in the evening east of Greenwich', () => {
  assert.equal(utcDay(Date.parse('2026-12-15T23:30:00+02:00')), '2026-12-15')
  assert.equal(utcDay(Date.parse('2026-12-16T00:30:00+02:00')), '2026-12-15')
})

test('due only after a yes, and once per UTC day', () => {
  assert.equal(pingDue({}, NOON), false)
  assert.equal(pingDue({ usagePing: false }, NOON), false)
  assert.equal(pingDue({ usagePing: null }, NOON), false)
  assert.equal(pingDue({ usagePing: true }, NOON), true)
  assert.equal(pingDue({ usagePing: true, lastPing: '2026-12-15' }, NOON), false)
  assert.equal(pingDue({ usagePing: true, lastPing: '2026-12-14' }, NOON), true)
})
