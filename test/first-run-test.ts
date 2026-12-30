import './tmp-root.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Profile } from '../src/shared/types'
import { CONNECT_PROVIDERS, explainKeyFailure, keyTestRequest, modelListUrls, wantsOwnKeyHint } from '../src/shared/setup'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { childModeFor, FRESH_SETTINGS, seedFreshSettings, withDetectedAgents } from '../src/main/first-run'
import { loadSettings } from '../src/main/store'

const claude: Profile = { id: 'claude-main', name: 'Claude', engine: 'claude', auth: 'subscription', isDefaultDir: true, color: '#d97757' }
const codex: Profile = { id: 'codex-main', name: 'Codex', engine: 'codex', auth: 'subscription', isDefaultDir: true, color: '#10a37f' }

test('a fresh install gets no Claude or Codex profile, whatever is installed', () => {
  assert.deepEqual(withDetectedAgents([], { hermes: false, opencode: false }), [])
  const both = withDetectedAgents([], { hermes: true, opencode: true })
  assert.deepEqual(both.map((p) => p.engine), ['hermes', 'opencode'])
  assert.notEqual(both[0].color, both[1].color)
})

test('an existing user keeps the profiles as they are, and agents are not added twice', () => {
  const saved = [claude, codex]
  assert.deepEqual(withDetectedAgents(saved, { hermes: false, opencode: false }), saved)
  const once = withDetectedAgents(saved, { hermes: false, opencode: true })
  assert.deepEqual(once.slice(0, 2), saved)
  assert.equal(withDetectedAgents(once, { hermes: false, opencode: true }).length, 3)
  assert.equal(saved.length, 2, 'the saved list is not changed in place')
})

test('the own-key suggestion needs a chat, only free models, and is gone once closed', () => {
  const free = [{ engine: 'opencode' as const }]
  assert.equal(wantsOwnKeyHint(free, 0), false)
  assert.equal(wantsOwnKeyHint(free, 1), true)
  assert.equal(wantsOwnKeyHint(free, 1, true), false)
  assert.equal(wantsOwnKeyHint([...free, { engine: 'claude' as const }], 5), false)
  assert.equal(wantsOwnKeyHint([], 5), false)
})

test('the key test is one small messages request with the key as a bearer token', () => {
  const p = CONNECT_PROVIDERS[0]
  const { url, init } = keyTestRequest(p.baseUrl + '/', p.model, 'sk-test')
  assert.equal(url, 'https://api.deepseek.com/anthropic/v1/messages')
  assert.equal((init.headers as Record<string, string>).authorization, 'Bearer sk-test')
  const body = JSON.parse(String(init.body))
  assert.equal(body.model, p.model)
  assert.ok(body.max_tokens <= 16)
  assert.ok(CONNECT_PROVIDERS.every((x) => x.baseUrl.startsWith('https://') && x.keyUrl.startsWith('https://')))
})

test('NanoGPT is offered and its model list is looked up under /api first, on its own host only', () => {
  const nano = CONNECT_PROVIDERS.find((p) => p.name === 'NanoGPT')
  assert.ok(nano)
  assert.equal(keyTestRequest(nano.baseUrl, nano.model, 'k').url, 'https://api.nano-gpt.com/api/v1/messages')
  const urls = modelListUrls(nano.baseUrl + '/')
  assert.equal(urls[0], 'https://api.nano-gpt.com/api/v1/models')
  assert.ok(urls.every((u) => u.startsWith('https://api.nano-gpt.com/')))
  assert.deepEqual(modelListUrls('not a url'), [])
})

test('a failed key test says what is wrong', () => {
  assert.match(explainKeyFailure(401, '', 'm'), /cheia|key/i)
  assert.match(explainKeyFailure(402, '', 'm'), /sold|balance/i)
  assert.match(explainKeyFailure(404, 'nope', 'my-model'), /my-model/)
  assert.match(explainKeyFailure(500, 'boom', 'm'), /500/)
})

/** Runs `body` on an empty data folder that holds only `files`. */
function withData(files: Record<string, string>, body: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-fresh-'))
  const before = process.env.JOLTY_DATA_DIR
  process.env.JOLTY_DATA_DIR = dir
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text)
    body(dir)
  } finally {
    if (before === undefined) delete process.env.JOLTY_DATA_DIR
    else process.env.JOLTY_DATA_DIR = before
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('a new install starts with its own settings, once, and with nothing risky switched on', () => {
  withData({}, (dir) => {
    assert.equal(seedFreshSettings(), true)
    const s = loadSettings()
    assert.equal(s.childMode, 'auto')
    assert.equal(s.childOpusEffort, 'medium')
    assert.equal(s.mascotSize, 'normal')
    for (const key of ['mascot', 'mascotSounds', 'protectSecretFiles', 'siteTrust', 'remoteScreen', 'startWithWindows', 'usagePing', 'lastComposer'] as const) assert.equal(key in s, false, `${key} stays unset`)
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ childMode: 'full' }))
    assert.equal(seedFreshSettings(), false)
    assert.equal(loadSettings().childMode, 'full')
  })
  assert.notEqual(FRESH_SETTINGS.childMode, 'full')
})

test('an install that was used keeps what it had, also when only a backup copy is left', () => {
  for (const name of ['settings.json', 'profiles.json', 'sessions.json', 'settings.json.bak']) {
    withData({ [name]: name.startsWith('settings') ? '{}' : '[]' }, () => {
      assert.equal(seedFreshSettings(), false, name)
      assert.equal(loadSettings().childMode, undefined)
    })
  }
})

test('started sessions: unset stays as it was, and agents without an auto mode ask', () => {
  assert.equal(childModeFor(undefined, 'claude'), 'full')
  assert.equal(childModeFor('auto', 'claude'), 'auto')
  assert.equal(childModeFor('auto', 'codex'), 'auto')
  assert.equal(childModeFor('auto', 'opencode'), 'ask')
  assert.equal(childModeFor('auto', 'gemini'), 'ask')
  assert.equal(childModeFor('full', 'hermes'), 'full')
})
