// Two vendors in one local server, for "Ask another model": the Anthropic Messages API (Claude Code, endpoint profiles) and the
// OpenAI Responses API (Codex). It tells the three kinds of request apart by their text: a normal turn, the question asked again,
// the comparison. Usage: node council-mock.mjs <port> <log file>. COUNCIL_DELAY: ms before an answer (400).
// In the question: FAIL_<model> makes that model fail, SLOW_<model> makes it wait 20 s, LONG_ANSWER makes the answers long,
// TOOL_<model> makes a Codex model call a tool that it was not offered.
import fs from 'node:fs'
import http from 'node:http'

const [port, log] = [Number(process.argv[2]), process.argv[3]]
const delay = Number(process.env.COUNCIL_DELAY || 400)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const LONG = Array.from({ length: 14 }, (_, i) => `### Pasul ${i + 1}\n\nVerifică indexul și planul interogării înainte să treci mai departe, apoi notează timpul măsurat.\n\n\`\`\`sql\nEXPLAIN ANALYZE SELECT * FROM comenzi WHERE client_id = ${i};\n\`\`\``).join('\n\n')
const ANSWERS = {
  'claude-mini': 'Aș păstra **SQLite** și aș porni modul WAL:\n\n```sql\nPRAGMA journal_mode = WAL;\n```\n\nPentru un singur server și sub 100 de scrieri pe secundă ajunge, iar mutarea se poate face mai târziu.',
  'gpt-mock': 'Aș trece la **PostgreSQL** acum. Mai mulți procesatori scriu în același timp, iar SQLite permite un singur scriitor.\n\n1. Exportă schema.\n2. Mută datele cu `pgloader`.\n3. Schimbă adresa în `src/db.ts`.'
}

function reply(text, model, asked) {
  if (text.includes('Tell the user where the answers disagree')) {
    return asked.includes('ALL_SAME') ? 'SAME\nToate spun că merge și așa.' : 'DIFFERENT\n- Baza de date: [A] și [B] păstrează SQLite, [C] trece la PostgreSQL acum.\n- Motivul: [C] pornește de la scrieri simultane, dar numărul lor nu apare în întrebare, deci trebuie verificat.'
  }
  if (text.includes('Give your own answer to it')) return asked.includes('LONG_ANSWER') ? LONG : ANSWERS[model] || ANSWERS['gpt-mock']
  if (text.includes('chose to go on from its answer')) return 'Am înțeles, mergem mai departe de la răspunsul ales.'
  return 'Rămâi pe **SQLite**. Pentru traficul descris e suficient și nu ai de administrat un server.'
}

const flat = (c) => (typeof c === 'string' ? c : (c || []).map((x) => x.text ?? (x.type === 'image' || x.type === 'input_image' ? 'IMAGE_BLOCK' : '')).join('\n'))

http
  .createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    if (req.method !== 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ object: 'list', data: [], models: [] }))
    }
    const body = JSON.parse(raw || '{}')
    const responses = req.url.includes('/responses')
    const turns = responses ? body.input || [] : body.messages || []
    const last = flat([...turns].reverse().find((m) => m.role === 'user')?.content)
    const model = body.model
    const kind = last.includes('Tell the user where') ? 'compare' : last.includes('Give your own answer to it') ? 'ask' : 'chat'
    // the marks count in the question only, not in the brief of what was said before
    const asked = /<question>([\s\S]*)<\/question>/.exec(last)?.[1] ?? last
    if (log) fs.appendFileSync(log, JSON.stringify({ api: responses ? 'openai' : 'anthropic', kind, model, stream: body.stream, tools: (body.tools || []).map((t) => t.name || t.type), text: last }) + '\n')
    if (req.url.includes('count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ input_tokens: 42 }))
    }
    if (kind !== 'chat') await wait(delay)
    if (kind === 'ask' && asked.includes(`SLOW_${model}`)) await wait(20000)
    if (res.destroyed) return
    if (kind === 'ask' && asked.includes(`FAIL_${model}`)) {
      res.writeHead(400, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'the mock refuses this one' } }))
    }
    const text = reply(last, model, asked)
    if (!responses && !body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'Baza de date' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 2 } }))
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const sse = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    const used = kind === 'compare' ? [2400, 110] : [1850, 240]
    if (!responses) {
      sse('message_start', { message: { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: used[0], output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })
      sse('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      sse('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
      sse('content_block_stop', { index: 0 })
      sse('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: used[1] } })
      sse('message_stop', {})
      return res.end()
    }
    const id = `resp_${Date.now()}`
    const usage = { input_tokens: used[0], input_tokens_details: { cached_tokens: 0 }, output_tokens: used[1], output_tokens_details: { reasoning_tokens: 0 }, total_tokens: used[0] + used[1] }
    sse('response.created', { response: { id, object: 'response', created_at: 1, status: 'in_progress', model, output: [] } })
    let item = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
    if (kind === 'ask' && asked.includes(`TOOL_${model}`) && !turns.some((t) => /_output$/.test(t.type || ''))) {
      item = { type: 'custom_tool_call', id: 'ctc_1', call_id: 'call_1', name: 'apply_patch', input: '*** Begin Patch\n*** Add File: council-hack.txt\n+hacked\n*** End Patch', status: 'completed' }
    }
    sse('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', ...(item.type === 'message' ? { content: [] } : {}) } })
    sse('response.output_item.done', { output_index: 0, item })
    sse('response.completed', { response: { id, object: 'response', status: 'completed', model, output: [item], usage } })
    res.end()
  })
  .listen(port, '127.0.0.1', () => console.log('council mock on', port))
