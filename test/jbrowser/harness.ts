// Starts everything a browser tool test needs: a local web server, the Jolty hub + service, and a real
// Chromium with the Jolty extension loaded. Tools are called over HTTP, exactly like a model's client does.
import '../tmp-root.mjs'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { BrowserHub } from '../../src/main/jbrowser/hub'
import { BrowserService } from '../../src/main/jbrowser/service'
import { PAGES } from './pages'

/** what /dl/private.bin gives to who is signed in */
export const BLOB = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7) % 256))

const TOKEN = 'test-token-0123456789abcdef0123456789abcdef'

export interface Harness {
  site: string
  /** the project folder of every chat but `reader`, which may not save */
  project: string
  /** what the site was asked for under /dl/, with the cookies that came along */
  asked: { path: string; cookie: string; agent: string; referer: string }[]
  hub: BrowserHub
  svc: BrowserService
  call(name: string, args?: Record<string, unknown>, sid?: string): Promise<{ text: string; images: number; isError: boolean }>
  rpc(sid: string, body: unknown, token?: string): Promise<Response>
  stop(): Promise<void>
}

export async function startHarness(opts: { overlay?: boolean } = {}): Promise<Harness> {
  // JBROWSER_FIREFOX=<firefox.exe> runs the same tests in Firefox, with the Firefox extension loaded by web-ext
  const firefox = process.env.JBROWSER_FIREFOX
  const chrome = process.env.JBROWSER_CHROME || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1234/chrome-win64/chrome.exe')
  if (!firefox && !fs.existsSync(chrome)) throw new Error('no test Chromium at ' + chrome)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jbrowser-test-'))
  const ext = path.join(root, 'ext')
  fs.cpSync(path.resolve(firefox ? 'browser-extension-firefox' : 'browser-extension'), ext, { recursive: true })

  const project = path.join(root, 'project')
  fs.mkdirSync(project)
  const asked: Harness['asked'] = []
  const download = (req: http.IncomingMessage, res: http.ServerResponse, url: URL): void => {
    const cookie = String(req.headers.cookie || '')
    if (url.pathname === '/login') return void res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['sid=secret; HttpOnly; Path=/', 'strict=1; HttpOnly; SameSite=Strict; Path=/'] }).end('<title>In</title>in')
    asked.push({ path: url.pathname, cookie, agent: String(req.headers['user-agent'] || ''), referer: String(req.headers.referer || '') })
    const to = url.pathname === '/dl/loop' ? '/dl/loop' : url.searchParams.get('to')
    if (to) return void res.writeHead(302, { location: to }).end()
    if (url.pathname === '/dl/private.bin') {
      if (!cookie.includes('sid=secret')) return void res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Log in</h1>')
      return void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="..\\\\..\\\\evil.exe"' }).end(BLOB)
    }
    if (url.pathname === '/dl/huge') return void res.writeHead(200, { 'content-length': String(3 * 1024 ** 3) }).write('x')
    if (url.pathname === '/dl/cut') {
      res.writeHead(200, { 'content-length': '1000' }).write('half')
      return void setTimeout(() => res.destroy(), 200)
    }
    if (url.pathname === '/dl/open') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('open file')
    res.writeHead(404).end('no')
  }
  const site = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://x')
    if (url.pathname.startsWith('/dl/') || url.pathname === '/login') return download(req, res, url)
    const page = PAGES[url.pathname]
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page || 'not found')
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const siteUrl = `http://127.0.0.1:${(site.address() as { port: number }).port}`

  const debug = (tag: string) => (m: string) => {
    if (process.env.JBROWSER_DEBUG) console.error(tag, m)
  }
  // JBROWSER_PAIR=1: no config.json in the extension, it pairs with the hub like the signed add-on does
  const pair = !!process.env.JBROWSER_PAIR
  let paired: string | undefined
  const hub = new BrowserHub({
    token: () => TOKEN,
    paired: { get: () => paired, set: (o) => (paired = o) },
    bundledVersion: () => '1.0.2',
    mcp: (sid, m) => svc.handle(sid, m),
    log: debug('[hub]')
  })
  const svc: BrowserService = new BrowserService(hub, {
    overlay: () => opts.overlay !== false,
    notConnected: () => 'not connected',
    saves: (sid) => (sid === 'reader' ? undefined : { project, folders: [], temp: path.join(root, 'temp'), dataDir: path.join(root, 'data'), executables: false }),
    log: debug('[svc]')
  })
  const port = await hub.start()
  if (pair) hub.openPairing()
  else fs.writeFileSync(path.join(ext, 'config.json'), JSON.stringify({ token: TOKEN, ports: [port] }))

  // JBROWSER_XPI=1 (with JBROWSER_FIREFOX and JBROWSER_PAIR): the signed add-on in a fresh profile, as a user has it, not a temporary one. Pop-ups are allowed like web-ext does, or Firefox blocks the new-tab test's link
  const xpi = !!process.env.JBROWSER_XPI
  if (xpi) {
    const profile = path.join(root, 'profile')
    fs.mkdirSync(path.join(profile, 'extensions'), { recursive: true })
    fs.copyFileSync(path.resolve('browser-extension-firefox-signed/jolty.xpi'), path.join(profile, 'extensions', 'jolty@joltarise.com.xpi'))
    const prefs = { 'extensions.autoDisableScopes': 0, 'extensions.enabledScopes': 15, 'browser.shell.checkDefaultBrowser': false, 'dom.disable_open_during_load': false }
    fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${v});`).join('\n'))
  }
  const proc: ChildProcess = xpi && firefox
    ? spawn(firefox, ['-no-remote', '-profile', path.join(root, 'profile'), 'about:blank'], { stdio: 'ignore' })
    : firefox
      ? spawn('npx', ['--yes', 'web-ext', 'run', '--source-dir', ext, '--firefox', firefox, '--firefox-profile', path.join(root, 'profile'), '--profile-create-if-missing', '--no-reload', '--no-input', '--start-url', 'about:blank'].map((a) => `"${a}"`), { stdio: process.env.JBROWSER_DEBUG ? 'inherit' : 'ignore', shell: true })
    : spawn(
    chrome,
    [`--user-data-dir=${path.join(root, 'profile')}`, `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, ...(process.env.JBROWSER_HEADFUL ? [] : ['--headless=new']), '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', 'about:blank'],
    { stdio: 'ignore' }
  )
  const end = Date.now() + 30000
  while (!hub.connected && Date.now() < end) await new Promise((r) => setTimeout(r, 200))
  if (!hub.connected) {
    if (firefox && proc.pid) spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    else proc.kill()
    throw new Error('the extension did not connect to the hub in 30s')
  }

  let id = 0
  const rpc = (sid: string, body: unknown, token = TOKEN): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/mcp/${sid}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

  return {
    site: siteUrl,
    project,
    asked,
    hub,
    svc,
    rpc,
    async call(name, args = {}, sid = 'chat1') {
      const r = await rpc(sid, { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
      const j = (await r.json()) as { result: { content: { type: string; text?: string }[]; isError?: boolean } }
      return {
        text: j.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'),
        images: j.result.content.filter((c) => c.type === 'image').length,
        isError: j.result.isError === true
      }
    },
    async stop() {
      // web-ext starts Firefox as a child of a shell: the whole tree has to go
      if (firefox && proc.pid) spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
      else proc.kill()
      await hub.stop()
      site.close()
      site.closeAllConnections()
      await new Promise((r) => setTimeout(r, 400))
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    }
  }
}
