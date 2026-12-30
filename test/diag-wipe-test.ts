import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-diag-'))
process.env.JOLTY_DATA_DIR = data
const diag = await import('../src/main/diag')
const wipe = await import('../src/main/wipe')

test('the log never keeps keys, tokens, e-mails or the user name in paths', () => {
  const home = os.homedir()
  const line = diag.clean(`failed with sk-ant-api03-abcdefghijklmnop for a@b.com in ${home}\proj, Authorization: Bearer abcdefghijkl123, api_key=supersecret1, token: "zzzzzzzz"`)
  for (const leak of ['sk-ant-api03', 'a@b.com', home, 'abcdefghijkl123', 'supersecret1', 'zzzzzzzz']) assert.ok(!line.includes(leak), `${leak} must not be in: ${line}`)
  assert.ok(line.includes('~\proj') && line.includes('[key]') && line.includes('[email]'))
})

test('lines are written together, and the file rolls over at 1 MB keeping the one before', () => {
  diag.log('test', 'first line')
  diag.flushNow()
  const file = path.join(data, 'logs', 'jolty.log')
  assert.match(fs.readFileSync(file, 'utf8'), /\[test\] first line/)
  fs.writeFileSync(file, 'x'.repeat(999_990) + '\n')
  diag.log('test', 'after the limit')
  diag.flushNow()
  assert.ok(fs.existsSync(path.join(data, 'logs', 'jolty.1.log')))
  assert.match(fs.readFileSync(file, 'utf8'), /after the limit/)
})

test('the wipe needs the start argument AND the mark written after a yes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-wipe-'))
  fs.writeFileSync(path.join(dir, 'sessions.json'), '[]')
  assert.equal(wipe.wipeIfRequested([wipe.WIPE_ARG], dir).wiped, false, 'argument alone deletes nothing')
  assert.ok(fs.existsSync(path.join(dir, 'sessions.json')))
  wipe.requestWipe(dir)
  assert.equal(wipe.wipeIfRequested([], dir).wiped, false, 'mark alone deletes nothing')
  assert.ok(fs.existsSync(path.join(dir, 'sessions.json')))
})

test('the wipe empties the folder, keeps the lock file, and never follows a junction out of it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-wipe-'))
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-outside-'))
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep me')
  fs.mkdirSync(path.join(dir, 'transcripts', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'transcripts', 'deep', 'a.json'), '[]')
  fs.writeFileSync(path.join(dir, 'secrets.json'), '{}')
  fs.writeFileSync(path.join(dir, 'lockfile'), '')
  fs.symlinkSync(outside, path.join(dir, 'link-out'), 'junction')
  fs.symlinkSync(outside, path.join(dir, 'transcripts', 'nested-link'), 'junction')
  wipe.requestWipe(dir)
  const r = wipe.wipeIfRequested([wipe.WIPE_ARG], dir)
  assert.equal(r.wiped, true)
  assert.deepEqual(r.left, [])
  assert.deepEqual(fs.readdirSync(dir), ['lockfile'])
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep me', 'nothing outside the folder is touched')
})
