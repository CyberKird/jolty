// The agents panel in the real window: a fake Workflow run (done, running and failed agents in two phases) and two Agent tool
// subagents, written as Claude Code writes them into the test profile's own folder. Checks the panel, opens an agent, watches
// it grow live, goes back. Needs no model and touches nothing of the user's: every file is synthetic, in a temp folder.
//   THEME=volt|glass|frost WIDTH=1200 LANG_UI=en|ro|de SHOTS_DIR=<folder> node test/agents-ui.mjs
// Opens ONE window on the second screen (the first one when there is no second), without focus, closed by its PID at the end.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-agents-ui-'))
const shots = process.env.SHOTS_DIR || path.join(data, 'shots')
fs.mkdirSync(shots, { recursive: true })
const theme = process.env.THEME || 'volt'
const width = Number(process.env.WIDTH || 1280)
const height = Number(process.env.HEIGHT || 860)
const lang = process.env.LANG_UI || 'en'
const baseline = Boolean(process.env.BASELINE)
const now = Date.now()
const iso = (msAgo) => new Date(now - msAgo).toISOString()

// ---- the chat
const SID = '0f0f0f0f-1111-2222-3333-444444444444'
const cwd = path.join(data, 'project')
fs.mkdirSync(cwd)
fs.writeFileSync(path.join(data, 'profiles.json'), JSON.stringify([{ id: 'p1', name: 'Claude', engine: 'claude', auth: 'subscription', color: '#d97757' }]))
fs.writeFileSync(path.join(data, 'sessions.json'), JSON.stringify([{ id: 's1', profileId: 'p1', engine: 'claude', engineSessionId: SID, cwd, title: 'Research run', permissionMode: 'ask', createdAt: 2, updatedAt: 2 }, { id: 's2', profileId: 'p1', engine: 'claude', cwd, title: 'Plain chat', permissionMode: 'ask', createdAt: 1, updatedAt: 1 }]))
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: lang, newChatFolder: 'last', lastCwd: cwd, theme, mascot: false }))
fs.mkdirSync(path.join(data, 'transcripts'))
fs.writeFileSync(
  path.join(data, 'transcripts', 's1.json'),
  JSON.stringify([
    { kind: 'user', id: 'u1', text: 'Read the five groups and tell me what people ask for', at: now - 600_000 },
    { kind: 'tool', id: 'w1', name: 'Workflow', title: 'Workflow', status: 'done', input: { description: 'Read groups' }, output: 'Started wf_demo01-abc' },
    { kind: 'assistant', id: 'a1', text: 'The workflow runs: one agent per group. I will sum up when they are done.' }
  ])
)
fs.writeFileSync(path.join(data, 'transcripts', 's2.json'), JSON.stringify([{ kind: 'user', id: 'x1', text: 'hi' }, { kind: 'assistant', id: 'x2', text: 'Hello.' }]))

// ---- the agents, where Claude Code writes them for profile p1 (its own config folder inside the data folder)
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-')
const sub = path.join(data, 'profiles', 'p1', 'claude', 'projects', slug, SID, 'subagents')
const wf = path.join(sub, 'workflows', 'wf_demo01-abc')
fs.mkdirSync(wf, { recursive: true })
const L = (o) => JSON.stringify(o) + '\n'
const user = (uuid, text, ago) => L({ type: 'user', uuid, timestamp: iso(ago), message: { role: 'user', content: text } })
const said = (uuid, content, ago, stop = null) => L({ type: 'assistant', uuid, timestamp: iso(ago), message: { role: 'assistant', stop_reason: stop, content } })
const res = (uuid, toolId, text, ago, err = false) => L({ type: 'user', uuid, timestamp: iso(ago), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: [{ type: 'text', text }], is_error: err }] } })
const longOut = Array.from({ length: 60 }, (_, i) => `post ${i + 1}: looking for a flat near the station, two rooms, from March`).join('\n')
const convo = (id, group, { end, fail } = {}) => {
  let s = user(`${id}-u`, `You read one Facebook group: ${group}. Open it, scroll the last 40 posts and classify each (job, sale, service, help, news, other). Return JSON.`, 300_000)
  s += said(`${id}-t1`, [{ type: 'thinking', thinking: `I open ${group} first, then read the feed from the top.` }], 290_000)
  s += said(`${id}-c1`, [{ type: 'tool_use', id: `${id}-tu1`, name: 'mcp__jolty-browser__browser_navigate', input: { url: 'https://example.com/groups/demo' } }], 285_000, 'tool_use')
  s += res(`${id}-r1`, `${id}-tu1`, 'Opened the group page.', 280_000)
  s += said(`${id}-c2`, [{ type: 'tool_use', id: `${id}-tu2`, name: 'Bash', input: { command: 'node scripts/classify.mjs posts.json' } }], 270_000, 'tool_use')
  s += res(`${id}-r2`, `${id}-tu2`, fail ? 'Error: the page asked for a login' : longOut, 260_000, Boolean(fail))
  if (end) s += said(`${id}-end`, [{ type: 'text', text: `${group}: 40 posts read. Most ask for flats and jobs.` }], 250_000, 'end_turn')
  return s
}
const groups = ['Romanians in Berlin', 'Munich jobs', 'Hamburg housing', 'Cologne market', 'Frankfurt help', 'Stuttgart cars']
const journal = [{ type: 'launched' }, { type: 'started', key: 'k0', agentId: 'adisc0', label: 'discover-and-join', phase: 'Discover' }, { type: 'result', key: 'k0', agentId: 'adisc0', result: { groups: 6 } }]
fs.writeFileSync(path.join(wf, 'agent-adisc0.jsonl'), convo('adisc0', 'search', { end: true }))
fs.writeFileSync(path.join(wf, 'agent-adisc0.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', description: 'discover-and-join', workflowPhase: 'Discover', model: 'sonnet', inWorkflowRun: true }))
groups.forEach((g, i) => {
  const id = `aread${i}`
  const state = i < 3 ? 'done' : i === 3 ? 'failed' : 'running'
  journal.push({ type: 'started', key: `k${i + 1}`, agentId: id, label: `read:${g}`, phase: 'Read groups' })
  if (state === 'done') journal.push({ type: 'result', key: `k${i + 1}`, agentId: id, result: { posts: 40 } })
  if (state === 'failed') journal.push({ type: 'failed', key: `k${i + 1}`, agentId: id })
  fs.writeFileSync(path.join(wf, `agent-${id}.jsonl`), convo(id, g, { end: state === 'done', fail: state === 'failed' }))
  fs.writeFileSync(path.join(wf, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: `read:${g}`, workflowPhase: 'Read groups', model: 'haiku', inWorkflowRun: true }))
})
fs.writeFileSync(path.join(wf, 'journal.jsonl'), journal.map((o) => JSON.stringify(o)).join('\n') + '\n')
// two Agent tool subagents: one done, one still working
// a long one: 100 notes and a huge tool result, so the view opens on the latest part and the rest comes on request
let long = user('p-u', 'Find where the group list is saved', 500_000)
for (let i = 0; i < 100; i++) long += said(`p-n${i}`, [{ type: 'text', text: `Note ${i + 1}: checked folder ${i + 1}.` }], 499_000 - i * 100)
long += said('p-big', [{ type: 'tool_use', id: 'p-bigt', name: 'Bash', input: { command: 'cat data/groups.json' } }], 485_000, 'tool_use')
long += res('p-bigr', 'p-bigt', Array.from({ length: 4000 }, (_, i) => `{"group": ${i}, "name": "group number ${i}"}`).join('\n'), 484_000)
fs.writeFileSync(path.join(sub, 'agent-aplain1.jsonl'), long + said('p-e', [{ type: 'text', text: 'It is in data/groups.json.' }], 480_000, 'end_turn'))
fs.writeFileSync(path.join(sub, 'agent-aplain1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Find the group list', model: 'claude-sonnet-5-5', finished: true }))
fs.writeFileSync(path.join(sub, 'agent-aplain2.jsonl'), convo('aplain2', 'summary draft'))
fs.writeFileSync(path.join(sub, 'agent-aplain2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Draft the summary', model: 'claude-opus-5-5' }))

const env = { ...process.env, JOLTY_TEST: '1', JOLTY_DATA_DIR: data }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [path.resolve('out/main/index.js'), '--no-sandbox', '--user-data-dir=' + path.join(data, 'electron')], env, timeout: 60000 })
const pid = app.process().pid
console.log('electron pid', pid)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}
const shot = async (name) => {
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage()).toPNG().toString('base64'))
  const file = path.join(shots, `agents-${name}-${theme}-${lang}-${width}.png`)
  fs.writeFileSync(file, Buffer.from(png, 'base64'))
  console.log('shot', file)
}
try {
  const win = await app.firstWindow()
  win.setDefaultTimeout(30000)
  // the second screen (the user works on the first); position first, then size (one setBounds across DPIs shrinks the window)
  await app.evaluate(({ BrowserWindow, screen }, { w, h }) => {
    const b = BrowserWindow.getAllWindows()[0]
    const all = screen.getAllDisplays()
    const primary = screen.getPrimaryDisplay()
    const d = all.find((x) => x.id !== primary.id) || primary
    b.setPosition(d.workArea.x + 20, d.workArea.y + 20)
    b.setSize(Math.min(w, d.workArea.width - 40), Math.min(h, d.workArea.height - 40))
  }, { w: width, h: height })
  await win.waitForSelector('.brand-name', { timeout: 60000 })
  await win.keyboard.press('Escape')
  await win.locator('.session-item', { hasText: 'Research run' }).first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(1200)
  if (baseline) {
    await shot('baseline')
    throw Object.assign(new Error('baseline only'), { quiet: true })
  }

  // ---- the panel: shown for this chat, with the run, its phases and the subagents
  await win.waitForSelector('.agents-dock', { timeout: 8000 })
  check((await win.locator('.agents-dock').count()) === 1, 'the chat with agents shows the agents dock')
  const summary = (await win.locator('.agents-dock-head').textContent()) || ''
  console.log('  dock head:', summary)
  check(/3/.test(summary), 'the dock head counts the running agents')
  // Romanian is the source; English has the texts; a language without them yet (de) falls back to English, not to Romanian
  const title = (await win.locator('.agents-dock-title').textContent()) || ''
  check(title === (lang === 'ro' ? 'Agenți' : 'Agents'), `the bar title is in the right language (${lang}: ${title})`)
  await shot('dock-closed')
  await win.locator('.agents-dock-head').click()
  await win.waitForSelector('.agents-panel .agent-row')
  await pause(700)
  const rows = await win.locator('.agents-panel .agent-row').count()
  check(rows >= 5, `agent rows are listed (${rows})`)
  check((await win.locator('.agent-row[data-state="running"]').count()) >= 2, 'running agents are there')
  check((await win.locator('.agent-row[data-state="failed"]').count()) === 1, 'the failed agent is there')
  check((await win.locator('.agent-row[data-state="done"]').count()) >= 1, 'done agents are there')
  const progress = (await win.locator('.agents-run .agents-count').first().textContent()) || ''
  check(/\d+\/\d+/.test(progress), `the run shows its progress (${progress})`)
  // the first row of the open phase is a running one
  const firstState = await win.locator('.agents-phase.is-open .agent-row').first().getAttribute('data-state')
  check(firstState === 'running', `running agents come first (${firstState})`)
  const hintless = await win.evaluate(() => [...document.querySelectorAll('.agents-dock button, .agents-panel button')].filter((b) => !b.title && !b.getAttribute('aria-label')).length)
  check(hintless === 0, `every button of the panel has a hover hint (${hintless} without)`)
  await shot('panel')

  // ---- open a running agent: its own conversation, with the chat's own rows
  await win.locator('.agent-row[data-state="running"]', { hasText: 'Frankfurt' }).first().click()
  await win.waitForSelector('.agent-view .msg-user', { timeout: 8000 })
  await pause(800)
  check((await win.locator('.agent-view .msg-user').count()) === 1, 'the agent view shows its prompt')
  check((await win.locator('.agent-view .steps, .agent-view .tool').count()) >= 1, 'the agent view shows its tool calls')
  check((await win.locator('.agent-view .think-head, .agent-view .reasoning, .agent-view details').count()) >= 1, 'the agent view shows its thinking')
  await shot('view-running')
  // it writes more: the view grows without reopening
  fs.appendFileSync(path.join(wf, 'agent-aread4.jsonl'), said('aread4-late', [{ type: 'text', text: 'Frankfurt help: half the posts ask for a tax adviser.' }], 1000))
  await win.waitForSelector('.agent-view .msg-assistant:has-text("tax adviser")', { timeout: 8000 }).then(
    () => check(true, 'new lines of a running agent appear live'),
    () => check(false, 'new lines of a running agent appear live')
  )
  await shot('view-live')
  // back to the list, then another one (the failed one)
  await win.locator('.agent-view-back').click()
  await win.waitForSelector('.agents-panel .agent-row')
  check((await win.locator('.agent-view').count()) === 0, 'Back returns to the panel')
  await win.locator('.agent-row[data-state="failed"]').first().click()
  await win.waitForSelector('.agent-view .msg-user')
  await pause(600)
  check((await win.locator('.agent-view .tool.error, .agent-view .steps').count()) >= 1, 'the failed agent shows its failing call')
  await shot('view-failed')
  // Esc steps back to the list (focus sits on the Back button, not in the message box)
  await win.keyboard.press('Escape')
  await win.waitForSelector('.agents-panel .agent-row')
  check((await win.locator('.agent-view').count()) === 0, 'Esc goes back from an agent to the list')

  // ---- a long agent: the latest part first, the earlier part on request, a huge result cut
  await win.locator('.agent-row[data-agent="aplain1"]').click()
  await win.waitForSelector('.agent-view .agent-older')
  await pause(600)
  const before = await win.locator('.agent-view .msg-assistant').count()
  check(before > 0 && before < 70, `the view opens on the latest items only (${before} answers shown)`)
  const cut = await win.evaluate(() => [...document.querySelectorAll('.agent-view .steps-head')].length)
  check(cut >= 1, 'the big tool call is in a card')
  await shot('view-long')
  // the reader scrolls up with the wheel (a scroll set by a script would be taken back by the follow-the-end logic)
  await win.locator('.agent-view .agent-messages').hover()
  for (let k = 0; k < 12; k++) await win.mouse.wheel(0, -2000)
  await pause(400)
  await win.locator('.agent-view .agent-older').click()
  await win.waitForFunction((n) => document.querySelectorAll('.agent-view .msg-assistant').length > n, before, { timeout: 8000 }).then(
    () => check(true, 'Earlier loads the older items'),
    () => check(false, 'Earlier loads the older items')
  )
  await win.locator('.agent-view .steps-head').last().click()
  await win.locator('.agent-view .steps-body .tool-head').last().click()
  await pause(400)
  const outLen = await win.evaluate(() => [...document.querySelectorAll('.agent-view .tool-body pre')].map((p) => p.textContent.length).reduce((a, b) => Math.max(a, b), 0))
  check(outLen > 0 && outLen < 13_000, `a huge tool result is cut before it reaches the window (${outLen} chars shown)`)
  check((await win.locator('.agent-view .fold-btn').count()) >= 1, 'a long result folds with a Show all button')
  await shot('view-long-open')
  await win.locator('.agent-view-back').click()

  // ---- the journal says one more is done: the row changes without a reload
  fs.appendFileSync(path.join(wf, 'journal.jsonl'), JSON.stringify({ type: 'result', key: 'k5', agentId: 'aread4', result: {} }) + '\n')
  await win.waitForFunction(() => document.querySelector('.agent-row[data-agent="aread4"]')?.getAttribute('data-state') === 'done', null, { timeout: 8000 }).then(
    () => check(true, 'a result in the journal turns the row done live'),
    () => check(false, 'a result in the journal turns the row done live')
  )
  await shot('panel-after')

  // ---- a chat without agents shows no dock at all
  await win.locator('.session-item', { hasText: 'Plain chat' }).first().click()
  await win.waitForSelector('.msg-assistant')
  await pause(1500)
  check((await win.locator('.agents-dock').count()) === 0, 'a chat without agents has no dock')
} catch (err) {
  if (!err.quiet) {
    console.error(err)
    failed++
  }
} finally {
  await app.close().catch(() => undefined)
  try {
    process.kill(pid)
  } catch {
    /* already closed */
  }
  fs.rmSync(path.join(data, 'electron'), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
