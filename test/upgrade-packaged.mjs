// The update as people get it: the published older package finds the new one on a feed, downloads it and checks its hash, waits for the
// sessions that work, and the new package then opens on the same data. Skills, memory, instructions and settings are compared byte by
// byte. Everything lives in a temporary home. The installer must never run here: it finds the installed Jolty in the registry, ends it and
// writes over it, whatever the environment says. So the feed gives a file that is no program, the older copy loses its elevate.exe, every
// way to an installer is cut in the running app, and the test fails when the installed Jolty changes or is ended.
//   OLD=<unpacked older app> NEW=<unpacked new app> FEED=<folder with latest.yml> node test/upgrade-packaged.mjs
import './tmp-root.mjs'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright-core'

const { OLD, NEW, FEED } = process.env
if (!OLD || !NEW || !FEED) throw new Error('OLD, NEW and FEED are needed')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-upgrade-packaged-'))
const at = (...p) => path.join(root, ...p)
const home = at('home')
const data = at('data')
const put = (file, v) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v, null, 2))
}
const port = 8871
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, fn, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await pause(250)
  }
  console.log(`  waited ${ms} ms for: ${what}`)
  return false
}
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`)
  if (!ok) failed++
}

// ---- what is the user's own
put(path.join(home, '.claude', 'skills', 'my-skill', 'SKILL.md'), '---\nname: my-skill\ndescription: mine\n---\nDo it my way.\n')
put(path.join(home, '.claude', 'skills', 'my-skill', 'extra', 'a.txt'), 'attached')
put(path.join(home, '.claude', 'memory-hub', 'MEMORY.md'), '- [Fact](fact.md) - one\n')
put(path.join(home, '.claude', 'memory-hub', 'fact.md'), '---\nname: fact\n---\nîn română, cu diacritice\n')
put(path.join(home, '.claude', 'CLAUDE.md'), '# My instructions\r\nkeep these\r\n')
put(path.join(home, '.claude', 'settings.json'), { autoMemoryDirectory: '~/.claude/memory-hub', env: { MINE: '1' } })
put(path.join(home, '.codex', 'AGENTS.md'), 'my codex words\n')
put(path.join(home, '.codex', 'skills', 'cx', 'SKILL.md'), '---\nname: cx\ndescription: x\n---\n')
const now = Date.now()
const settings = { language: 'en', theme: 'glass', mascot: false, shareMcp: false, usagePing: false, backgroundNoticeShown: true, keepRunning: false, newChatFolder: 'last', lastCwd: at('project'), lastProfileId: 'p1', uiScale: 100, compactAhead: true, somethingOfALaterVersion: { keep: [1, 2] } }
fs.mkdirSync(at('project'))
put(path.join(data, 'settings.json'), settings)
put(path.join(data, 'profiles.json'), [{ id: 'p1', name: 'Mock', engine: 'claude', auth: 'endpoint', isDefaultDir: true, baseUrl: `http://127.0.0.1:${port}`, models: ['mock-model'], color: '#e0a23b' }])
put(path.join(data, 'secrets.json'), { p1: { enc: false, value: 'sk-mock' } })
const meta = (id, title, t, more) => ({ id, profileId: 'p1', engine: 'claude', cwd: at('project'), title, titled: true, permissionMode: 'full', createdAt: now - t, updatedAt: now - t, ...more })
put(path.join(data, 'sessions.json'), [meta('s1', 'Lead chat', 1000), meta('s2', 'Game session', 2000, { parentId: 's1' }), meta('s3', 'Quiet chat', 3000, { pinned: true })])
for (const [id, name] of [['s1', 'Lead'], ['s2', 'Game'], ['s3', 'Quiet']]) put(path.join(data, 'transcripts', `${id}.json`), [{ kind: 'user', id: 'u1', text: `hello ${name}` }, { kind: 'assistant', id: 'a1', text: `Hi from ${name}.` }])

/** every file under the folders of the user, with its hash */
const mine = () => {
  const out = {}
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out[path.relative(home, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    }
  }
  for (const d of ['.claude/skills', '.claude/memory-hub', '.codex/skills']) walk(path.join(home, d))
  for (const f of ['.claude/CLAUDE.md', '.claude/settings.json', '.codex/AGENTS.md']) out[path.normalize(f)] = crypto.createHash('sha256').update(fs.readFileSync(path.join(home, f))).digest('hex')
  return out
}
const before = mine()

const mock = spawn('python', ['-I', path.resolve('test/mocks/mock_anthropic.py'), String(port)], { stdio: 'ignore' })
// what the older version downloads: the version of latest.yml with a file that cannot run
const fake = at('feed')
const version0 = /^version: (.+)$/m.exec(fs.readFileSync(path.join(FEED, 'latest.yml'), 'utf8'))[1].trim()
const setup = `Jolty-Setup-${version0}.exe`
put(path.join(fake, setup), 'This is no program. '.repeat(100_000))
const sum = (f) => crypto.createHash('sha512').update(fs.readFileSync(f)).digest('base64')
const hash = sum(path.join(fake, setup))
put(path.join(fake, 'latest.yml'), `version: ${version0}\nfiles:\n  - url: ${setup}\n    sha512: ${hash}\n    size: ${fs.statSync(path.join(fake, setup)).size}\npath: ${setup}\nsha512: ${hash}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`)
fs.rmSync(path.join(OLD, 'resources', 'elevate.exe'), { force: true })

/** the Jolty of this PC: its files, what Windows has written down, and its processes */
const theirs = () =>
  execFileSync('powershell', ['-NoProfile', '-Command', `$d="$env:LOCALAPPDATA\\Programs\\Jolty"; foreach($f in 'Jolty.exe','resources\\app.asar'){ $i=Get-Item "$d\\$f" -ErrorAction SilentlyContinue; if($i){ "$f $($i.Length) $($i.LastWriteTimeUtc.Ticks) $($i.CreationTimeUtc.Ticks)" } }; Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | ? DisplayName -like 'Jolty*' | % { "$($_.DisplayName) $($_.DisplayVersion)" }; Get-CimInstance Win32_Process -Filter "Name='Jolty.exe'" | ? { $_.ExecutablePath -like "$d\\*" -and $_.CommandLine -notmatch '--type=' } | % { "running $($_.ProcessId)" }`], { encoding: 'utf8' })
const installedBefore = theirs()
console.log(`the installed Jolty, which must stay as it is:\n${installedBefore}`)
const untouched = (when) => {
  const t = theirs()
  check(t === installedBefore, `${when}: the installed Jolty is untouched and still runs${t === installedBefore ? '' : `, but now:\n${t}`}`)
}

const asked = []
const feed = http.createServer((q, r) => {
  const file = path.join(fake, path.basename(decodeURIComponent(new URL(q.url, 'http://x').pathname)))
  asked.push(path.basename(file))
  if (!fs.existsSync(file)) return void r.writeHead(404).end()
  const size = fs.statSync(file).size
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range || '')
  const [a, b] = m ? [Number(m[1]), m[2] ? Number(m[2]) : size - 1] : [0, size - 1]
  r.writeHead(m ? 206 : 200, { 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${size}` } : {}) })
  fs.createReadStream(file, { start: a, end: b }).pipe(r)
})
await new Promise((r) => feed.listen(0, '127.0.0.1', r))
fs.writeFileSync(path.join(OLD, 'resources', 'app-update.yml'), `provider: generic\nurl: http://127.0.0.1:${feed.address().port}\nupdaterCacheDirName: jolty-updater-test\n`)

const env = { ...process.env, JOLTY_DATA_DIR: data, JOLTY_TEST: '1', JOLTY_TEST_AT: '-20000,-20000', USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') }
for (const k of Object.keys(env)) if (/^(ELECTRON_RUN_AS_NODE$|CLAUDE|ANTHROPIC|CODEX_|OPENAI_)/i.test(k)) delete env[k]
for (const d of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true })
const installed = at('installed.txt')
let app, win, proc
async function open(dir) {
  app = await electron.launch({ executablePath: path.join(dir, 'Jolty.exe'), args: ['--mute-audio', '--user-data-dir=' + at('electron')], env, timeout: 90000 })
  proc = app.process()
  win = await app.firstWindow()
  win.setDefaultTimeout(40000)
  await app.evaluate(({ app: a }, file) => {
    const { autoUpdater } = process.getBuiltinModule('node:module').createRequire(a.getAppPath() + '/out/main/index.js')('electron-updater')
    const note = (o) => process.getBuiltinModule('node:fs').appendFileSync(file, JSON.stringify(o) + '\n')
    Object.defineProperty(autoUpdater, 'autoInstallOnAppQuit', { get: () => false, set: () => undefined })
    autoUpdater.spawnLog = () => Promise.resolve(false)
    autoUpdater.doInstall = () => (note({ leaked: true }), false)
    autoUpdater.quitAndInstall = (silent, run) => {
      note({ silent, run, installer: autoUpdater.installerPath })
      a.exit(0)
    }
    if (autoUpdater.autoInstallOnAppQuit !== false) throw new Error('the installer is not cut off')
  }, installed)
  await win.waitForSelector('.brand-name', { timeout: 90000 })
  // the page about the new version, when it comes
  await pause(1500)
  if (await win.locator('.wn-back').count()) await win.keyboard.press('Escape')
}
const chat = async (title) => {
  await win.locator('.session-item', { hasText: title }).first().click()
  await win.waitForFunction((t) => document.querySelector('.chat-title')?.textContent === t, title)
}
const box = () => win.locator('.composer textarea')
const status = () => win.evaluate(() => window.jolty.updates.status())
const holds = () => win.evaluate(() => window.jolty.updates.holds())
const say = async (title, text) => {
  await chat(title)
  await box().fill(text)
  await box().press('Enter')
  check(await until(`${title} to work`, async () => (await holds()).some((h) => h.title === title), 90000), `${title} works`)
}
const transcript = (id) => JSON.parse(fs.readFileSync(path.join(data, 'transcripts', `${id}.json`), 'utf8'))
const last = (id) => transcript(id).findLast((i) => i.kind === 'assistant')?.text ?? ''

try {
  await open(OLD)
  const from = await win.evaluate(() => window.jolty.app.version())
  await say('Game session', 'RUN_STREAM=6000 a long piece of work')
  await say('Quiet chat', 'RUN_MCP=Bash MCP_ARGS={"command":"sleep 45","description":"slow build","run_in_background":true}')
  await chat('Lead chat')
  await box().fill('half a sentence')
  await win.evaluate(() => void window.jolty.updates.check())
  check(await until('the download', async () => (await status()).state === 'ready', 300000), `${from} finds, downloads and accepts the new version: ${JSON.stringify(await status())}`)
  const to = (await status()).version
  check((await holds()).length >= 1, `sessions still work when it is ready: ${JSON.stringify((await holds()).map((h) => `${h.title}/${h.kind}`))}`)
  await win.locator('.update-pill').click()
  await win.locator('.upd-actions .primary').click()
  check(await until('the wait', async () => Boolean((await status()).waiting), 5000), 'it waits')
  let early = false
  while (proc.exitCode === null && (await holds().catch(() => [])).length) {
    if (fs.existsSync(installed)) early = true
    await pause(500)
  }
  check(!early, 'nothing was installed while a session worked')
  check(await until('Jolty to close', () => proc.exitCode !== null, 180000), 'then it closes by itself')
  const runs = fs.readFileSync(installed, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  check(runs.length === 1 && runs[0].silent && runs[0].run && fs.existsSync(runs[0].installer), `the installer would start once, silently, and open the new version: ${JSON.stringify(runs)}`)
  check(sum(runs[0].installer) === hash, 'what was downloaded is the file of the feed')
  await pause(3000)
  untouched('after the older version closed')
  check(last('s2').includes('Part 5988') || /Part 59\d\d/.test(last('s2')), `the work of the session is whole: ${JSON.stringify(last('s2').slice(-40))}`)

  await open(NEW)
  const version = await win.evaluate(() => window.jolty.app.version())
  check(version === to && version !== from, `${from} became ${version}`)
  check(await until('the open chat', async () => (await win.locator('.chat-title').textContent().catch(() => '')) === 'Lead chat', 15000), 'the chat that was open is open')
  check((await box().inputValue()) === 'half a sentence', 'the unsent text is back')
  const metas = JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8'))
  check(metas.length === 3 && metas.find((m) => m.id === 's2').parentId === 's1' && metas.find((m) => m.id === 's3').pinned === true, 'all conversations are there, the session still belongs to its lead')
  const engine = metas.find((m) => m.id === 's2').engineSessionId
  await say('Game session', 'RUN_STREAM=60 go on')
  check(await until('the answer', async () => /Part 5\d/.test(last('s2')), 90000), 'the session goes on after the update')
  check(Boolean(engine) && JSON.parse(fs.readFileSync(path.join(data, 'sessions.json'), 'utf8')).find((m) => m.id === 's2').engineSessionId === engine, 'in the same conversation of its engine')
  const after = await win.evaluate(() => window.jolty.app.settings())
  const other = Object.keys(settings).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(settings[k]) && !['lastCwd', 'lastProfileId'].includes(k))
  check(!other.length, `settings are as they were${other.length ? `, but: ${other.map((k) => `${k} ${JSON.stringify(after[k])}`)}` : ''}`)
  untouched('at the end')
  const now2 = mine()
  const changed = [...new Set([...Object.keys(before), ...Object.keys(now2)])].filter((f) => before[f] !== now2[f])
  check(!changed.length, `${Object.keys(before).length} files of skills, memory and instructions are the same byte by byte${changed.length ? `, but: ${changed}` : ''}`)
} catch (e) {
  console.log('FAIL', e.stack || e.message)
  failed++
} finally {
  if (proc && proc.exitCode === null) {
    await Promise.race([app.close().catch(() => undefined), pause(10000)])
    if (proc.exitCode === null) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
  }
  mock.kill()
  feed.closeAllConnections()
  feed.close()
  await pause(1000)
  if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
