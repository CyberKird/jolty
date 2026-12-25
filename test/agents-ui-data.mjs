// The chats and files of agents-ui.mjs: agents in every state, as Jolty saves them, and Claude Code's own files for the ones it reads there.
// Everything is synthetic and goes into `data`, a temp folder.
import fs from 'node:fs'
import path from 'node:path'

const SID = '0f0f0f0f-1111-2222-3333-444444444444'
const KID_A = '7b1d9e02-aaaa-bbbb-cccc-ddddeeeeffff'
const KID_B = '0f3a2c44-1111-2222-3333-444455556666'

export const tool = (id, name, title, input, output, status = 'done', more = {}) => ({ kind: 'tool', id, name, title, status, input, output, ...more })
export const agent = (id, description, subagent_type, note, output, status = 'done') =>
  tool(id, 'Agent', `Subagent: ${description}`, { description, subagent_type, prompt: `${description}. Read the code in src/checkout, change nothing, and answer with a short list of what you found.` }, output, status, note ? { agent: note } : {})
const jolty = (id, name, input, output, more = {}) => tool(id, `mcp__jolty__${name}`, `jolty / ${name}`, input, output, 'done', more)

export function seed(data, { theme, lang }) {
  const now = Date.now()
  const min = 60_000
  const iso = (ago) => new Date(now - ago).toISOString()
  const cwd = path.join(data, 'harbor-web')
  fs.mkdirSync(cwd)
  fs.mkdirSync(path.join(data, 'transcripts'))
  const write = (file, v) => fs.writeFileSync(path.join(data, file), JSON.stringify(v))
  write('profiles.json', [
    { id: 'p1', name: 'Claude', engine: 'claude', auth: 'apiKey', color: '#d97757', models: ['claude-opus-5-5'] },
    { id: 'p2', name: 'Codex', engine: 'codex', auth: 'apiKey', color: '#10a37f' },
    { id: 'p3', name: 'OpenCode', engine: 'opencode', auth: 'existing', color: '#e8a13c' },
    { id: 'p4', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', baseUrl: 'http://127.0.0.1:9', models: ['deepseek-v4.1'], color: '#5b8def' }
  ])
  const chat = (id, title, more = {}) => ({ id, profileId: 'p1', engine: 'claude', model: 'claude-opus-5-5', cwd, title, permissionMode: 'ask', createdAt: now - 3_600_000, updatedAt: now - 60_000, ...more })
  write('sessions.json', [
    chat('live', 'Check the checkout from three sides', { updatedAt: now }),
    chat('old', 'Where the group list lives', { engineSessionId: SID }),
    chat('ends', 'How the last checks ended'),
    chat('lead', 'Ship the new login'),
    chat('flow', 'Read the groups', { engineSessionId: SID }),
    chat('codex', 'Codex with helpers', { profileId: 'p2', engine: 'codex', model: 'gpt-6.2-sol' }),
    chat('oc', 'OpenCode with a helper', { profileId: 'p3', engine: 'opencode', model: 'moonshotai/kimi-k3' }),
    chat(KID_A, 'Write the login tests', { parentId: 'lead', lastSnippet: 'All 14 tests pass, two were flaky', ctx: { used: 48_200, at: now } }),
    chat(KID_B, 'Move the session cookie', { parentId: 'lead', profileId: 'p2', engine: 'codex', model: 'gpt-6.2-sol', ctx: { used: 21_700, at: now } })
  ])
  write('settings.json', { language: lang, newChatFolder: 'last', lastCwd: cwd, theme, mascot: false, lowPower: 'off', uiScale: 100, askEffort: false, lastProfileId: 'p1', usagePing: false })

  const user = (id, text) => ({ kind: 'user', id, text, at: now - 600_000 })
  const say = (id, text) => ({ kind: 'assistant', id, text })
  write('transcripts/live.json', [
    user('u1', 'Look at the checkout from three sides at once: the code, the tests and the payment page.'),
    tool('r1', 'Read', 'Read src/checkout/index.ts', { file_path: 'src/checkout/index.ts' }, 'ok'),
    tool('r2', 'Grep', 'Search "createOrder"', { pattern: 'createOrder' }, 'ok'),
    say('a1', "I am starting an agent for each side. They only read, so they cannot get in each other's way.")
  ])
  write('transcripts/ends.json', [
    user('u1', 'Check the links, the translations and the build.'),
    agent('e1', 'Check every link in the docs', 'Explore', { key: 'k1', state: 'done', model: 'claude-haiku-5-5', startedAt: now - 9 * min, endedAt: now - 7 * min, tools: 23, tokens: 41_300 }, "**212 links checked, 3 are dead.** All three are in `docs/old-api.md`.\n\n1. `/guide/start` moved to `/start`\n2. `/api/v1` is gone\n3. the forum closed in May\nagentId: k1 (use SendMessage with to: 'k1' to continue this agent)\n<usage>subagent_tokens: 41300\ntool_uses: 23\nduration_ms: 120000</usage>"),
    say('a1', 'Three dead links, all in one page.'),
    agent('e2', 'Build the desktop app', 'general-purpose', { key: 'k2', state: 'failed', model: 'claude-opus-5-5', startedAt: now - 6 * min, endedAt: now - 5 * min, tools: 4, tokens: 18_900 }, 'The build stopped: electron-builder could not find the signing certificate.', 'error'),
    agent('e3', 'Compare the translations with the source', 'general-purpose', { key: 'k3', state: 'stopped', model: 'claude-sonnet-5-5', startedAt: now - 6 * min, endedAt: now - 4 * min, tools: 9, tokens: 22_000 }, '', 'error'),
    say('a2', 'The build needs the certificate from you. You stopped the translations check.')
  ])
  write('transcripts/old.json', [
    user('u1', 'Find where the group list is saved'),
    // saved by a Jolty that kept no notes: everything about it comes from Claude Code's files
    agent('toolu_old1', 'Find the group list', 'Explore', undefined, 'It is in data/groups.json.'),
    say('a1', 'It is in data/groups.json.')
  ])
  write('transcripts/flow.json', [
    user('u1', 'Read the five groups and tell me what people ask for'),
    tool('w1', 'Workflow', 'Workflow', { script: "export const meta = { name: 'read-groups', description: 'Read each group' }" }, 'Started wf_demo01-abc'),
    say('a1', 'One agent per group. I will sum up when they are done.')
  ])
  write('transcripts/lead.json', [
    user('u1', 'Split the login work over two sessions and ask DeepSeek what it thinks of the plan.'),
    jolty('s1', 'start_session', { title: 'Write the login tests', brief: 'Write the tests of the new login page. Cover the wrong password, the locked account and the expired link.' }, `Started "Write the login tests" (id: ${KID_A}). It is working now.`, { agent: { state: 'done', startedAt: now - 8 * min, endedAt: now - 3 * min, tools: 37 } }),
    jolty('s2', 'start_session', { title: 'Move the session cookie', brief: 'Move the session cookie to the new domain.', profile: 'p2' }, `Started "Move the session cookie" (id: ${KID_B}). It is working now.`),
    jolty('q1', 'ask_model', { profile: 'p4', model: 'deepseek-v4.1', question: 'Is it safe to move a session cookie to a parent domain while old sessions are still valid?' }, 'Answer from DeepSeek:\n\nYes, if you **set both cookies for one release**. Read the new one first and fall back to the old one.', { agent: { state: 'done', startedAt: now - 8 * min, endedAt: now - 8 * min + 11_000 } }),
    say('a1', 'Both sessions work. DeepSeek agrees with setting both cookies for one release.')
  ])
  write('transcripts/codex.json', [
    user('u1', 'Use two agents: one for the report, one for the slides.'),
    tool('c1', 'Agent', 'Subagent: Check the report', { description: 'Check the report', prompt: 'Check the report for numbers that do not add up.' }, undefined, 'done', { agent: { key: 'th-1', background: true, model: 'gpt-6.2-sol', state: 'done', startedAt: now - 5 * min, endedAt: now - 4 * min, tools: 6, tokens: 15_400, answer: 'Two totals on page 4 do not match the table above them.' } }),
    tool('c2', 'Agent', 'Subagent: Check the slides', { description: 'Check the slides', prompt: 'Check the slides for typos.' }, undefined, 'done', { agent: { key: 'th-2', background: true, model: 'gpt-6-luna', state: 'done', startedAt: now - 5 * min, endedAt: now - 3 * min, tools: 11, tokens: 9_800, answer: 'Nothing wrong with the slides.' } }),
    say('a1', 'The report has two wrong totals, the slides are fine.')
  ])
  write('transcripts/oc.json', [
    user('u1', 'Find the plugin registry.'),
    tool('o1', 'think', 'Find the plugin registry', { agent: 'explore', description: 'Find the plugin registry', prompt: 'Find the file that lists every plugin.' }, '<task id="ses_1" state="completed">\n<task_result>\nsrc/plugins/index.ts lists them all.\n</task_result>\n</task>'),
    say('a1', 'It is src/plugins/index.ts.')
  ])
  write(`transcripts/${KID_A}.json`, [user('u1', 'Write the tests'), say('a1', 'All 14 tests pass, two were flaky')])
  write(`transcripts/${KID_B}.json`, [user('u1', 'Move the cookie')])

  // the agents, where Claude Code writes them for profile p1 (its own config folder inside the data folder)
  const sub = path.join(data, 'profiles', 'p1', 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), SID, 'subagents')
  const wf = path.join(sub, 'workflows', 'wf_demo01-abc')
  fs.mkdirSync(wf, { recursive: true })
  const L = (o) => JSON.stringify(o) + '\n'
  const asked = (uuid, text, ago) => L({ type: 'user', uuid, timestamp: iso(ago), message: { role: 'user', content: text } })
  const said = (uuid, content, ago, stop = null) => L({ type: 'assistant', uuid, timestamp: iso(ago), message: { role: 'assistant', stop_reason: stop, content } })
  const res = (uuid, id, text, ago, err = false) => L({ type: 'user', uuid, timestamp: iso(ago), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: err }] } })
  const convo = (id, group, { end, fail }) =>
    asked(`${id}-u`, `You read one group: ${group}. Read the last 40 posts and classify each.`, 300_000) +
    said(`${id}-t1`, [{ type: 'thinking', thinking: `I open ${group} first, then read the feed from the top.` }], 290_000) +
    said(`${id}-c2`, [{ type: 'tool_use', id: `${id}-tu2`, name: 'Bash', input: { command: 'node scripts/classify.mjs posts.json' } }], 270_000, 'tool_use') +
    res(`${id}-r2`, `${id}-tu2`, fail ? 'Error: the page asked for a login' : 'post 1: looking for a flat\npost 2: selling a bike', 260_000, fail) +
    (end ? said(`${id}-end`, [{ type: 'text', text: `${group}: 40 posts read. Most ask for flats and jobs.` }], 250_000, 'end_turn') : '')
  let journal = ''
  ;['Berlin', 'Munich', 'Hamburg', 'Cologne', 'Frankfurt'].forEach((g, i) => {
    const id = `aread${i}`
    const state = i < 2 ? 'done' : i === 2 ? 'failed' : 'running'
    const phase = i < 2 ? 'First pass' : 'Second pass'
    journal += L({ type: 'started', key: `k${i}`, agentId: id, label: `Read ${g}`, phase })
    if (state !== 'running') journal += L({ type: state === 'done' ? 'result' : 'failed', key: `k${i}`, agentId: id, result: {} })
    fs.writeFileSync(path.join(wf, `agent-${id}.jsonl`), convo(id, g, { end: state === 'done', fail: state === 'failed' }))
    fs.writeFileSync(path.join(wf, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: `Read ${g}`, workflowPhase: phase, model: 'claude-haiku-5-5' }))
  })
  fs.writeFileSync(path.join(wf, 'journal.jsonl'), journal)
  // a long one: 100 notes and a huge tool result, so the view opens on the latest part and the rest comes on request
  let long = asked('p-u', 'Find where the group list is saved', 500_000)
  for (let i = 0; i < 100; i++) long += said(`p-n${i}`, [{ type: 'text', text: `Note ${i + 1}: checked folder ${i + 1}.` }], 499_000 - i * 100)
  long += said('p-big', [{ type: 'tool_use', id: 'p-bigt', name: 'Bash', input: { command: 'cat data/groups.json' } }], 485_000, 'tool_use')
  long += res('p-bigr', 'p-bigt', Array.from({ length: 4000 }, (_, i) => `{"group": ${i}, "name": "group number ${i}"}`).join('\n'), 484_000)
  fs.writeFileSync(path.join(sub, 'agent-aplain1.jsonl'), long + said('p-e', [{ type: 'text', text: 'It is in data/groups.json.' }], 480_000, 'end_turn'))
  fs.writeFileSync(path.join(sub, 'agent-aplain1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Find the group list', model: 'claude-sonnet-5-5', toolUseId: 'toolu_old1', finished: true }))
  return { finishFlow: () => fs.appendFileSync(path.join(wf, 'journal.jsonl'), L({ type: 'result', key: 'k4', agentId: 'aread4', result: {} })) }
}
