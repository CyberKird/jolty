// Every server of Jolty tells the engines how long its calls may take: an engine left to its own limit gives up in the middle of a wait.
// Run with: npm run test:mcp-timeouts
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { nativeBrowser } from '../src/main/jbrowser/native'
import { CALL_SECONDS, claudeComputerServer, claudeJoltyServer, claudeSharedServers, codexComputerServer, codexJoltyServer, codexSharedServers } from '../src/main/browser-mcp'

const at = { url: 'http://127.0.0.1:1/x', headers: { a: 'b' } }
Object.assign(nativeBrowser, { toolsMcp: () => at, computerMcp: () => at, sharedMcp: () => ({ mine: at }), mcp: () => at })

test('both engines get the same limit for each server', () => {
  const claude = { ...claudeJoltyServer('s'), ...claudeComputerServer('s'), ...claudeSharedServers() }
  const codex = { ...codexJoltyServer('s', false), ...codexComputerServer('s', false), ...codexSharedServers() }
  assert.equal(Object.keys(claude).length, 3)
  for (const [name, c] of Object.entries(claude)) {
    assert.ok(c.timeout >= 600_000, `${name}: ${c.timeout}`)
    assert.equal(codex[name].tool_timeout_sec, c.timeout / 1000, name)
  }
})

test('the limits are longer than the longest call of each server', () => {
  const longest = (file: string, name: string): number => {
    const m = new RegExp(`${name} = ([\\d_ *]+)`).exec(fs.readFileSync(path.resolve('src/main', file), 'utf8'))
    assert.ok(m, `${name} in ${file}`)
    return m[1].split('*').reduce((n, x) => n * Number(x.replace(/_/g, '')), 1)
  }
  assert.ok(CALL_SECONDS.shared * 1000 >= longest('mcp-share.ts', 'CALL_TIMEOUT'))
  assert.ok(CALL_SECONDS.jolty * 1000 > longest('jolty.ts', 'ASK_MS'))
  assert.ok(CALL_SECONDS.browser >= 630)
})
