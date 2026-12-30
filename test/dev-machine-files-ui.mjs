// The dev build line, the machine name in the chat header and the file chips with size, in the real window. Local data only.
// Runs the unpackaged build (so DEV shows), in volt and glass, with the machine name off and on. SHOTS=<folder> keeps screenshots.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-dev-machine-ui-'))
const shots = process.env.SHOTS || data
fs.mkdirSync(shots, { recursive: true })
const big = path.join(data, 'wade-play.html')
fs.closeSync(fs.openSync(big, 'w'))
fs.truncateSync(big, 21495808)
const small = path.join(data, 'notes.md')
fs.writeFileSync(small, 'x'.repeat(2048))
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Local', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', local: true, models: ['m'], color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 'a', profileId: 'p1', engine: 'claude', cwd: path.join(data, 'proj'), title: 'Build the game page', permissionMode: 'ask', createdAt: 1, updatedAt: 5000 }]))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(
  path.join(data, 'transcripts', 'a.json'),
  JSON.stringify([
    { kind: 'user', id: 'u1', text: 'make the page' },
    { kind: 'tool', id: 't1', name: 'Write', title: 'Write', status: 'done', input: { file_path: big, content: '<html></html>' } },
    { kind: 'tool', id: 't2', name: 'Write', title: 'Write', status: 'done', input: { file_path: path.join(data, 'missing.txt'), content: 'x' } },
    { kind: 'assistant', id: 'a1', text: 'Done. The page is in `' + big + '` and the notes in `' + small + '`.' }
  ])
)

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data, HOME: data, APPDATA: path.join(data, 'appdata') }
delete env.ELECTRON_RUN_AS_NODE
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

async function session(settings, run) {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', newChatFolder: 'last', lastCwd: data, ...settings }))
  const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
  try {
    const win = await app.firstWindow()
    win.setDefaultTimeout(30000)
    await win.setViewportSize({ width: 1100, height: 820 }).catch(() => undefined)
    await win.waitForSelector('.session-item', { timeout: 60000 })
    await win.keyboard.press('Escape')
    await win.locator('.session-item').first().click()
    await win.waitForSelector('.chat-header')
    await run(win)
  } finally {
    const proc = app.process()
    await Promise.race([app.close().catch(() => undefined), pause(10000)])
    if (proc.exitCode === null) proc.kill()
  }
}

for (const theme of ['volt', 'glass']) {
  await session({ theme }, async (win) => {
    // off: the header has no machine chip; the dev build line is there (the app is not packaged)
    assert.equal(await win.locator('.machine-chip').count(), 0, 'no machine chip while off')
    await win.waitForSelector('.dev-build')
    const dev = (await win.locator('.dev-build').innerText()).trim()
    assert.match(dev, /^DEV/, dev)
    const fit = await win.evaluate(() => ({ h: innerHeight, dev: document.querySelector('.dev-build').getBoundingClientRect().bottom, side: document.querySelector('.sidebar').getBoundingClientRect().bottom, acc: document.querySelector('.account-row').getBoundingClientRect().bottom, devTop: document.querySelector('.dev-build').getBoundingClientRect().top, list: document.querySelector('.session-list').getBoundingClientRect().height, meter: document.querySelector('.sidebar .meter')?.getBoundingClientRect().height }))
    console.log(theme, JSON.stringify(fit), dev)
    assert.ok(fit.dev <= fit.side + 1, 'the DEV line is inside the sidebar')
    // file chips: the existing file has one with its size, the missing one has none
    await win.waitForSelector('.file-chip', { timeout: 8000 }).catch(async (e) => {
      await win.screenshot({ path: path.join(shots, 'debug.png') })
      throw e
    })
    assert.equal(await win.locator('.file-chip').count(), 1)
    const chip = (await win.locator('.file-chip').innerText()).replace(/\s+/g, ' ')
    assert.match(chip, /wade-play\.html 20\.5 MB/, chip)
    // a mentioned path gets its size next to the copy chip, and Copy still takes only the path
    await win.waitForFunction(() => document.querySelectorAll('.cv-size').length === 2)
    const sizes = await win.locator('.cv-size').allInnerTexts()
    assert.deepEqual(sizes, ['20.5 MB', '2 KB'])
    assert.ok(!(await win.locator('code.cv').first().innerText()).includes('MB'))
    await win.screenshot({ path: path.join(shots, `${theme}-off.png`) })
  })
  await session({ theme, showMachine: true, machineLabel: 'Studio PC' }, async (win) => {
    await win.waitForSelector('.machine-chip')
    assert.equal((await win.locator('.machine-chip').innerText()).trim(), 'Studio PC')
    const chip = await win.locator('.machine-chip').boundingBox()
    const folder = await win.locator('.chat-header .meta-chip').first().boundingBox()
    assert.ok(chip.x < folder.x, 'the machine comes before the folder')
    await win.screenshot({ path: path.join(shots, `${theme}-machine.png`) })
  })
}
console.log('dev-machine-files ui ok, screenshots in', shots)
