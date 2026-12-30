// Steps that write to other sessions name the chat (never the model's id) and show what was sent, folded and open, on every theme.
// No model needed: a saved conversation is opened. SHOTS: folder for the pictures. Opens one window at a time.
import './tmp-root.mjs'
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed++
}
const A = '0f3a2c44-1111-2222-3333-444455556666'
const B = '7b1d9e02-aaaa-bbbb-cccc-ddddeeeeffff'
const gone = '99999999-0000-0000-0000-000000000000'
const prompt = 'Run the whole test suite and fix what fails.\nThen write me which files you changed.'
const now = Date.now()
const session = (id, title, more = {}) => ({ id, profileId: 'mock', engine: 'claude', cwd: os.tmpdir(), title, permissionMode: 'full', createdAt: now, updatedAt: now, ...more })
const tool = (id, name, input, output) => ({ kind: 'tool', id, name: `mcp__jolty__${name}`, title: `jolty / ${name}`, status: 'done', input, output })

for (const theme of ['volt', 'glass', 'frost']) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-sess-'))
  fs.mkdirSync(path.join(data, 'transcripts'))
  const write = (file, v) => fs.writeFileSync(path.join(data, file), JSON.stringify(v))
  write('profiles.json', [{ id: 'mock', name: 'Mock', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:1', models: ['m'], color: '#e0a23b' }])
  write('settings.json', { language: 'en', theme, mascot: false, lowPower: 'off', autoUpdate: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true })
  write('sessions.json', [session('lead', 'The lead', { updatedAt: now + 1000 }), session(A, 'Fix the login page', { parentId: 'lead' }), session(B, 'Write the docs', { parentId: 'lead' })])
  write('transcripts/lead.json', [
    { kind: 'user', id: 'u1', text: 'Split the work', at: now },
    tool('t1', 'start_session', { title: 'Write the docs', brief: 'Write the docs of the new page.' }, `Started "Write the docs" (id: ${B}). It is working now.`),
    tool('t2', 'send_to_session', { id: A, message: prompt }, 'Sent.'),
    tool('t3', 'wait_for_sessions', { ids: [A, B] }, 'done'),
    { kind: 'assistant', id: 'a1', text: 'Both work.' },
    tool('t4', 'send_to_session', { id: A, message: 'One more thing: keep the old URLs.' }, 'Sent.'),
    { kind: 'assistant', id: 'a2', text: 'Sent.' },
    tool('t5', 'send_to_session', { id: gone, message: 'Are you there?' }, 'Sent.'),
    { kind: 'assistant', id: 'a3', text: 'Done.' },
    tool('t6', 'close_session', { id: B }, 'Closed "Write the docs".'),
    { kind: 'assistant', id: 'a4', text: 'Put away.' }
  ])
  const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--user-data-dir=' + path.join(data, 'electron')], env })
  try {
    const win = await app.firstWindow()
    win.setDefaultTimeout(20000)
    await win.setViewportSize({ width: 1300, height: 900 })
    await win.locator('.session-item', { hasText: 'The lead' }).first().click()
    await win.waitForSelector('.steps')
    const shot = async (name) => process.env.SHOTS && win.screenshot({ path: path.join(process.env.SHOTS, `${name}-${theme}.png`) })
    const cards = win.locator('.steps')
    const chips = await cards.nth(0).locator('.file-chip-name').allTextContents()
    check(chips.join() === 'Write the docs,Fix the login page', `${theme}: a folded card of several steps names the chats it wrote to (${chips.join(', ')})`)
    check((await cards.nth(0).locator('.file-chip').nth(1).getAttribute('title'))?.includes('Run the whole test suite'), `${theme}: the chip says what was sent on hover`)
    const one = await cards.nth(1).locator('.steps-count').innerText()
    check(/^Message to Fix the login page · One more thing/.test(one), `${theme}: a single step says to whom and what (${one})`)
    check(/a deleted conversation · Are you there/.test(await cards.nth(2).locator('.steps-count').innerText()), `${theme}: a chat that is gone is said so, not shown as an id`)
    const put = await cards.nth(3).locator('.steps-count').innerText()
    check(/^Close session Write the docs/.test(put), `${theme}: closing one says which (${put})`)
    await shot('sessions-folded')
    await cards.nth(0).locator('.steps-head').click()
    await cards.nth(1).locator('.steps-head').click()
    const open = await cards.nth(0).locator('.steps-body').innerText()
    check(open.includes('Then write me which files you changed.') && open.includes('Write the docs of the new page.'), `${theme}: opened, the whole prompts are there without another click`)
    check(open.includes('Fix the login page, Write the docs'), `${theme}: waiting names the chats too`)
    check(!(await win.locator('.messages').innerText()).includes(A.slice(0, 8)), `${theme}: no session id in sight`)
    await win.waitForTimeout(400)
    await shot('sessions-open')
    await cards.nth(0).locator('.steps-head').click()
    await cards.nth(0).locator('.file-chip').nth(1).click()
    await win.waitForFunction(() => document.querySelector('.chat-title')?.textContent === 'Fix the login page')
    check(true, `${theme}: a click on the name opens that chat`)
  } catch (e) {
    check(false, `${theme}: ${e.message}`)
  } finally {
    await app.close()
  }
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
