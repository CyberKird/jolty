// Local relay in front of a third-party Anthropic-compatible endpoint (NanoGPT, DeepSeek, ...).
// 1. Tool search: Claude Code defers MCP tools with `defer_loading` and `tool_reference` blocks, which
//    gateways reject (NanoGPT: `tool_search_api_not_supported`). Claude Code then resends every tool at
//    once, which is over NanoGPT's 1 MiB tool limit with many MCP servers. The relay removes the
//    deferral markers, so the chat keeps lazy tool loading like on Claude (see shimToolSearch).
// 2. Thinking "off": some providers (DeepSeek) think unless told otherwise, so the relay adds
//    `thinking: disabled` and drops `output_config`.
// Bound to 127.0.0.1 and used only for endpoint profiles.
import http from 'http'
import https from 'https'

const relays = new Map<string, Promise<string>>()

/** A local URL that forwards to `upstream`; with `noThinking`, thinking is turned off in every messages request. */
export function relayUrl(upstream: string, noThinking: boolean): Promise<string> {
  const key = `${noThinking ? 'off' : 'on'} ${upstream}`
  let url = relays.get(key)
  if (!url) {
    url = start(upstream, noThinking)
    relays.set(key, url)
  }
  return url
}

type Json = Record<string, unknown>

/** Rewrites a messages request so a gateway without Anthropic tool search still accepts it. Returns whether it changed. */
export function shimToolSearch(body: Json): boolean {
  let changed = false
  if (Array.isArray(body.tools)) {
    const kept: Json[] = []
    for (const t of body.tools as Json[]) {
      // Claude Code's stand-in entry that only announces deferral to the API
      if (t.name === 'DeferredToolPlaceholder') {
        changed = true
        continue
      }
      if ('defer_loading' in t) {
        delete t.defer_loading
        changed = true
      }
      kept.push(t)
    }
    body.tools = kept
  }
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const o = v as Json
      if (o.type === 'tool_reference' && typeof o.tool_name === 'string') {
        changed = true
        return { type: 'text', text: `Tool loaded: ${o.tool_name}` }
      }
      for (const k of Object.keys(o)) o[k] = walk(o[k])
    }
    return v
  }
  if (Array.isArray(body.messages)) body.messages = walk(body.messages)
  return changed
}

function start(upstream: string, noThinking: boolean): Promise<string> {
  const target = new URL(upstream)
  const lib = target.protocol === 'https:' ? https : http
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      let body = Buffer.concat(chunks)
      const headers: Record<string, unknown> = { ...req.headers, host: target.host }
      if (req.method === 'POST' && /\/v1\/messages(\?|$)/.test(req.url || '')) {
        try {
          const json = JSON.parse(body.toString('utf8')) as Json
          shimToolSearch(json)
          if (noThinking) {
            json.thinking = { type: 'disabled' }
            delete json.output_config
          }
          body = Buffer.from(JSON.stringify(json))
          const beta = headers['anthropic-beta']
          if (typeof beta === 'string') headers['anthropic-beta'] = beta.split(',').filter((b) => !b.trim().startsWith('advanced-tool-use')).join(',')
        } catch {
          // not JSON: forwarded untouched
        }
      }
      headers['content-length'] = String(body.length)
      const out = lib.request(
        { protocol: target.protocol, hostname: target.hostname, port: target.port, method: req.method, path: target.pathname.replace(/\/$/, '') + (req.url || ''), headers: headers as http.OutgoingHttpHeaders },
        (up) => {
          res.writeHead(up.statusCode || 502, up.headers)
          up.pipe(res)
        }
      )
      out.on('error', () => {
        if (!res.headersSent) res.writeHead(502)
        res.end()
      })
      res.on('close', () => out.destroy())
      out.end(body)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.unref()
      resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
    })
  })
}
