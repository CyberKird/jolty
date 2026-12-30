// Connectors (MCP servers) of one chat sit on a button of their own, not in the Tools menu: the button counts how many are on, every
// server the chat loads is a row (the user's, the folder's) that switches it off for this chat only, one button switches all, the list
// can become the default and the chat can go back to it, and the choice survives a restart. The Settings card has the same default.
// Needs no model: the profile is local, nothing is sent.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-connectors-'))
const claudeJson = path.join(data, 'claude.json')
fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: { alpha: { command: 'node', args: ['-e', '0'] }, beta: { type: 'http', url: 'http://127.0.0.1:9/mcp' } } }))
const folder = path.join(data, 'work')
fs.mkdirSync(folder)
fs.writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { gamma: { command: 'node', args: ['-e', '0'] } } }))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'limits.json'), JSON.stringify({ 'opencode-main': { profileId: 'opencode-main', windows: [{ label: 'test', usedPercent: 100 }] } }))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', cwd: folder, title: 'Connectors', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: folder }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(path.join(data, 'transcripts', 's1.json'), JSON.stringify([{ kind: 'user', id: 'u1', text: 'hello' }, { kind: 'assistant', id: 'a1', text: 'Hi.' }]))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, JOLTY_CLAUDE_JSON: claudeJson }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const settings = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'))
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).find((s) => s.id === 's1').mcpOff
const launch = () => electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })

async function close(app) {
  const proc = app.process()
  await Promise.race([app.close().catch(() => undefined), pause(10000)])
  if (proc.exitCode === null) proc.kill()
}

async function open(app) {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item').first().click()
  return win
}

let app = await launch()
try {
  const win = await open(app)
  const button = win.locator('.composer-bar button:has(svg.lucide-plug)')
  await button.waitFor()
  assert.equal((await button.innerText()).trim(), '3/3', 'the button counts the connectors that are on')

  // the Tools menu keeps its own options and none of the connectors
  await win.locator('.composer-bar button:has(svg.lucide-sliders-horizontal)').click()
  const tools = await win.locator('.picker-pop').innerText()
  assert.ok(!/alpha|beta|gamma/.test(tools), 'connectors are not mixed into the Tools menu')
  await win.keyboard.press('Escape')

  await button.click()
  const alpha = win.locator('[role=menuitemcheckbox]', { hasText: 'alpha' })
  const beta = win.locator('[role=menuitemcheckbox]', { hasText: 'beta' })
  await alpha.waitFor()
  assert.equal(await alpha.getAttribute('aria-checked'), 'true', 'a connector is on by default')
  assert.equal(await beta.getAttribute('aria-checked'), 'true', 'remote servers are listed too')
  assert.equal(await win.locator('[role=menuitemcheckbox]', { hasText: 'gamma' }).getAttribute('aria-checked'), 'true', "and the folder's own (.mcp.json)")
  assert.equal(await win.locator('.connectors-pop .picker-group').count(), 2, 'grouped by where they come from')
  assert.equal(await win.locator('.connectors-default, .connectors-follow').count(), 0, 'a chat that follows the default offers nothing to undo or save')

  await alpha.click()
  await pause(600)
  assert.equal(await alpha.getAttribute('aria-checked'), 'false', 'clicking switches it off')
  assert.equal(await beta.getAttribute('aria-checked'), 'true', 'the others stay on')
  assert.equal((await button.innerText()).trim(), '2/3', 'the count follows')
  assert.deepEqual(saved(), ['alpha'], 'the choice is saved with the chat')

  await win.locator('.connectors-all').click() // some are on: this turns everything off
  await pause(600)
  assert.equal((await button.innerText()).trim(), '0/3')
  assert.deepEqual(saved().sort(), ['alpha', 'beta', 'gamma'])
  await win.locator('.connectors-all').click() // now it turns everything on
  await pause(600)
  assert.equal((await button.innerText()).trim(), '3/3')
  assert.deepEqual(saved(), [], 'all on is a choice of this chat too')

  await beta.click()
  await pause(600)
  assert.deepEqual(saved(), ['beta'])
  // the pin: only where Jolty hands the server over itself (alpha), and only while it is on
  const pin = win.locator('.conn-pin')
  assert.equal(await pin.count(), 1, 'only a server Jolty gives to Claude itself can stay in the context')
  await pin.click()
  await pause(600)
  assert.equal(await pin.getAttribute('aria-pressed'), 'true')
  assert.match(await alpha.innerText(), /always/)
  await win.screenshot({ path: path.join(data, 'connectors.png') })
  const box = await win.locator('.connectors-pop').boundingBox()
  const size = await win.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.w && box.y + box.height <= size.h, 'the list is inside the window')
  assert.equal(await win.evaluate(() => [...document.querySelectorAll('.connectors-pop button')].every((b) => b.title)), true, 'every button says what it does')

  // the list becomes the default, the chat follows it again
  await win.locator('.connectors-default').click()
  await pause(800)
  assert.deepEqual([settings().mcpOffDefault, settings().mcpAlwaysDefault], [['beta'], ['alpha']])
  assert.equal(saved(), undefined, 'the chat follows the default now')
  assert.equal((await button.innerText()).trim(), '2/3')
  await beta.click()
  await pause(600)
  assert.deepEqual(saved(), [], 'a chat of its own again')
  await win.locator('.connectors-follow').click()
  await pause(600)
  assert.equal((await button.innerText()).trim(), '2/3', 'back to the default')

  // the same default in Settings
  await win.keyboard.press('Escape')
  await win.locator('.nav-item', { hasText: 'Settings' }).click()
  await win.waitForSelector('.settings-pane')
  await win.locator('button', { hasText: 'Browser and computer' }).first().click()
  const known = win.locator('.conn-known [role=switch]')
  await known.first().waitFor()
  const row = (name) => win.locator('.conn-known [role=switch]', { hasText: name })
  assert.deepEqual(await Promise.all(['alpha', 'beta', 'gamma'].map((n) => row(n).getAttribute('aria-checked'))), ['true', 'false', 'true'])
  await row('beta').scrollIntoViewIfNeeded()
  await win.screenshot({ path: path.join(data, 'connectors-settings.png') })
  await row('gamma').click()
  await pause(600)
  assert.deepEqual(settings().mcpOffDefault.sort(), ['beta', 'gamma'])
  await win.getByRole('button', { name: 'Save', exact: true }).last().click()
  await pause(600)
  assert.deepEqual(settings().mcpOffDefault.sort(), ['beta', 'gamma'], 'the Save button of the page keeps it')
  await row('gamma').click()
  await pause(600)
  assert.deepEqual(settings().mcpOffDefault, ['beta'])
} finally {
  await close(app)
}

// a restart keeps it
app = await launch()
try {
  const win = await open(app)
  const button = win.locator('.composer-bar button:has(svg.lucide-plug)')
  await button.waitFor()
  assert.equal((await button.innerText()).trim(), '2/3', 'still one off after a restart')
  await button.click()
  assert.equal(await win.locator('[role=menuitemcheckbox]', { hasText: 'beta' }).getAttribute('aria-checked'), 'false')
  console.log('connectors ok, screenshot: ' + path.join(data, 'connectors.png'))
} finally {
  await close(app)
}
