// Where browser_download and browser_save may write. A web page can make a model ask for any path, so most of this is hostile input.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'saveguard-')))
const at = (...p: string[]): string => path.join(base, ...p)
process.env.JOLTY_DATA_DIR = at('data')
import { SafeFile, saveTarget, type SaveRules } from '../src/main/jbrowser/save-guard'
import { BROWSER_ACT_TOOLS, BROWSER_READ_TOOLS, BROWSER_SAVE_TOOLS } from '../src/main/browser'
import { onOwnNetwork, SAVE_TOOLS } from '../src/main/jbrowser/tools-save'
import { downloadsDir, saveRules } from '../src/main/save-places'

const WIN = process.platform === 'win32'
const win = WIN ? {} : { skip: 'Windows paths' }
const rules = (over: Partial<SaveRules> = {}): SaveRules => ({ project: at('project'), folders: [at('approved')], temp: at('temp'), dataDir: at('data'), executables: false, ...over })
const refused = async (p: unknown, why?: RegExp, over?: Partial<SaveRules>): Promise<void> => {
  const said = await saveTarget(p, rules(over)).then((ok) => assert.fail(`${JSON.stringify(p)} was allowed: ${ok}`), (e: Error) => e)
  if (said instanceof assert.AssertionError) throw said
  if (why) assert.match(said.message, why, JSON.stringify(p))
}

beforeEach(() => {
  for (const d of ['project', 'approved', 'temp', 'data', 'outside']) {
    fs.rmSync(at(d), { recursive: true, force: true })
    fs.mkdirSync(at(d), { recursive: true })
  }
})
after(() => fs.rmSync(base, { recursive: true, force: true }))

/** Every file and folder below the base, to show that a refusal leaves nothing behind. */
const tree = (): string[] => (fs.readdirSync(base, { recursive: true }) as string[]).sort()

test('the project, the approved folders and the download folder, by relative or full path', async () => {
  assert.equal(await saveTarget('report.pdf', rules()), at('project', 'report.pdf'))
  assert.equal(await saveTarget('data/2026/a b.csv', rules()), at('project', 'data', '2026', 'a b.csv'))
  assert.equal(await saveTarget('./data/../b.csv', rules()), at('project', 'b.csv'))
  assert.equal(await saveTarget(at('approved', 'x.zip'), rules()), at('approved', 'x.zip'))
  assert.equal(await saveTarget(at('temp', 'x.zip'), rules()), at('temp', 'x.zip'))
  assert.equal(await saveTarget('x.zip', rules({ project: undefined })), at('temp', 'x.zip'), 'no project: a relative path goes to the download folder')
  assert.equal(await saveTarget('fără titlu 报告.txt', rules()), at('project', 'fără titlu 报告.txt'))
})

test('outside: other folders, traversal, a folder whose name only starts the same', async () => {
  fs.mkdirSync(at('project-evil'))
  const paths = ['../outside/a.txt', 'x/../../outside/a.txt', at('outside', 'a.txt'), at('project', '..', 'outside', 'a.txt'), at('project-evil', 'a.txt'), at('a.txt'), path.join(os.homedir(), 'a.txt'), '../../../../../../../../a.txt', ...(WIN ? ['..\\outside\\a.txt'] : [])]
  for (const p of paths) await refused(p, /outside the folders/)
  fs.rmSync(at('project-evil'), { recursive: true })
})

test('a refusal outside tells nothing about what is there', async () => {
  fs.writeFileSync(at('outside', 'there.txt'), 'x')
  const say = async (p: string): Promise<string> => saveTarget(p, rules()).then(() => 'saved', (e: Error) => e.message)
  assert.equal(await say(at('outside', 'there.txt')), await say(at('outside', 'missing.txt')))
})

test('not a path at all', async () => {
  for (const p of [undefined, null, '', '   ', 5, {}, ['a.txt'], 'a\0.txt', 'a\n.txt', 'a'.repeat(1200), 'sub/', '.', '..', at('project')]) await refused(p)
})

test('names that hide what they are', async () => {
  for (const p of ['photo\u202egpj.exe', 'a\u200b.txt', 'a\ufeff.txt', 'x\u2066.txt', 'soft\u00adhyphen.txt']) await refused(p, /invisible/)
})

test('Windows: servers, devices, streams, drive tricks, names Windows changes', win, async () => {
  for (const p of ['\\\\server\\share\\a.txt', '//server/share/a.txt', '\\\\?\\C:\\a.txt', '\\\\.\\C:\\a.txt', '\\\\localhost\\c$\\a.txt', '/\\server\\a.txt']) await refused(p, /network/i)
  for (const p of ['con', 'NUL.txt', 'aux.pdf', 'sub\\com1.txt', 'LPT9', 'com\u00b9.txt', 'prn .txt', 'nul .txt']) await refused(p, /devices/)
  for (const p of ['a.txt:hidden', 'a.txt::$DATA', 'a.exe::$DATA', 'C:a.txt', 'C:..\\a.txt', `${at('project', 'a.txt')}:evil.exe`]) await refused(p, /":"/)
  for (const p of ['\\a.txt', '/a.txt']) await refused(p, /drive letter/)
  for (const p of ['a.exe.', 'a.exe ./b.txt', 'dir./a.txt', 'dir /a.txt', 'a.bat. .']) await refused(p, /dot or a space/)
  for (const p of ['a?.txt', 'a*.txt', 'a|b.txt', '"a".txt', '<a>.txt']) await refused(p, /does not allow/)
  await refused('Panel.{21EC2020-3AEA-1069-A2DD-08002B30309D}', /plain file name/)
  await refused('file:///C:/Windows/a.txt')
})

test('programs and scripts: refused by any spelling, allowed only by the switch', async () => {
  const names = ['a.exe', 'A.EXE', 'invoice.pdf.exe', 'a.bat', 'a.cmd', 'a.ps1', 'a.js', 'a.mjs', 'a.vbs', 'a.lnk', 'a.url', 'a.msi', 'a.scr', 'a.hta', 'a.reg', 'a.jar', 'a.py', 'a.sh', 'a.iso', 'a.xlsm', 'a.docm', 'a.settingcontent-ms', 'a.appinstaller', 'a.dll', 'Makefile', 'package.json', 'a.vsix', 'a.desktop', 'build.gradle.kts', 'Directory.Build.props', 'a.targets', 'a.csproj', 'binding.gyp', 'build.rs', 'sub/compose.override.yaml', 'docker-compose.override.yml']
  for (const n of names) {
    await refused(n, /program or a script/)
    assert.equal(await saveTarget(n, rules({ executables: true })), at('project', n))
  }
  for (const n of ['a.pdf', 'a.zip', 'a.csv', 'a.html', 'a.svg', 'a.json', 'a.xlsx', 'a.png', 'a.mp4', 'exe', 'a.exe.txt', 'noext', 'main.rs', 'compose.txt']) await saveTarget(n, rules())
})

test('what agents and Windows read as instructions, and dot folders: never, also with the switch on', async () => {
  for (const n of ['CLAUDE.md', 'claude.local.md', 'sub/AGENTS.md', 'agents.override.md', 'GEMINI.md', 'SKILL.md', 'opencode.json', 'desktop.ini', 'autorun.inf']) await refused(n, /instructions/, { executables: true })
  for (const n of ['.env', '.git/hooks/pre-commit', '.git/config', 'sub/.vscode/tasks.json', '.claude/settings.json', '.mcp.json', '.cursorrules', '.npmrc']) await refused(n, /starts with a dot/, { executables: true })
  await saveTarget('notes.md', rules())
  // the project itself may be in such a folder
  fs.mkdirSync(at('outside', '.work', 'repo'), { recursive: true })
  await saveTarget('a.txt', rules({ project: at('outside', '.work', 'repo') }))
})

test("Jolty's own data stays closed, apart from the projects in it", async () => {
  await refused(at('data', 'settings.json'), /outside/)
  await refused('settings.json', /outside/, { project: at('data') })
  await refused('data/settings.json', /outside/, { project: base })
  fs.mkdirSync(at('data', 'profiles', 'p'), { recursive: true })
  await refused('a.txt', /outside/, { project: at('data', 'profiles', 'p') })
  for (const d of ['worktrees', 'projects']) {
    fs.mkdirSync(at('data', d, 'repo'), { recursive: true })
    assert.equal(await saveTarget('a.txt', rules({ project: at('data', d, 'repo') })), at('data', d, 'repo', 'a.txt'))
  }
  if (WIN) await refused(at('project', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'a.txt'), /Startup/)
})

test('a junction or symlink inside the project cannot lead out; one that stays inside is fine', async () => {
  fs.symlinkSync(at('outside'), at('project', 'out'), 'junction')
  await refused('out/a.txt', /outside/)
  await refused('out/deep/er/a.txt', /outside/)
  fs.symlinkSync(at('project', 'out'), at('project', 'twice'), 'junction')
  await refused('twice/a.txt', /outside/)
  fs.symlinkSync(at('nowhere'), at('project', 'dangling'), 'junction')
  await refused('dangling/a.txt', /link/)
  fs.symlinkSync(at('data'), at('approved', 'cfg'), 'junction')
  await refused(at('approved', 'cfg', 'settings.json'), /outside/)
  fs.mkdirSync(at('project', '.git', 'hooks'), { recursive: true })
  fs.symlinkSync(at('project', '.git', 'hooks'), at('project', 'plain'), 'junction')
  await refused('plain/pre-commit', /dot/)
  fs.mkdirSync(at('project', 'real'))
  fs.symlinkSync(at('project', 'real'), at('project', 'alias'), 'junction')
  assert.equal(await saveTarget('alias/a.txt', rules()), at('project', 'real', 'a.txt'))
  // the project opened through a link is still the project
  fs.symlinkSync(at('project'), at('outside', 'proj'), 'junction')
  assert.equal(await saveTarget('b.txt', rules({ project: at('outside', 'proj') })), at('project', 'b.txt'))
  try {
    fs.symlinkSync(at('outside', 'target.txt'), at('project', 'file.txt'), 'file')
  } catch {
    return // Windows without the right to make file symlinks
  }
  await refused('file.txt', /link/)
  assert.equal(fs.existsSync(at('outside', 'target.txt')), false)
})

test('nothing is ever replaced, whatever the letter case, and a folder is not a file', async () => {
  fs.writeFileSync(at('project', 'Keep.txt'), 'mine')
  await refused('Keep.txt', /never replaced/)
  if (WIN) await refused('KEEP.TXT', /never replaced/)
  fs.mkdirSync(at('project', 'dir.d'))
  await refused('dir.d', /never replaced/)
  // it comes up while the download runs
  const f = await SafeFile.create('late.txt', rules(), 1000)
  await f.write(Buffer.from('from the page'))
  fs.writeFileSync(at('project', 'late.txt'), 'mine')
  await assert.rejects(f.finish(), /never replaced/)
  await f.abort()
  assert.equal(fs.readFileSync(at('project', 'late.txt'), 'utf8'), 'mine')
  assert.deepEqual(fs.readdirSync(at('project')).sort(), ['Keep.txt', 'dir.d', 'late.txt'])
})

test('a whole file: its bytes, its sha256, the mark of the web, no leftovers', async () => {
  const f = await SafeFile.create('new/deep/file.bin', rules(), 1_000_000)
  const bytes = crypto.randomBytes(300_000)
  await f.write(bytes.subarray(0, 100_000))
  assert.equal(fs.existsSync(f.file), false, 'not there until it is whole')
  await f.write(bytes.subarray(100_000))
  assert.equal(await f.finish(), crypto.createHash('sha256').update(bytes).digest('hex'))
  assert.equal(f.size, bytes.length)
  assert.ok(fs.readFileSync(f.file).equals(bytes))
  assert.deepEqual(fs.readdirSync(path.dirname(f.file)), ['file.bin'])
  assert.equal(fs.statSync(f.file).nlink, 1)
  if (WIN) assert.match(fs.readFileSync(`${f.file}:Zone.Identifier`, 'utf8'), /ZoneId=3/)
})

test('too large, or given up: the file and the folders made for it are gone', async () => {
  const before = tree()
  const f = await SafeFile.create('new/deep/big.bin', rules(), 1000)
  await f.write(Buffer.alloc(900))
  await assert.rejects(f.write(Buffer.alloc(200)), /larger than the limit/)
  await f.abort()
  assert.deepEqual(tree(), before)
})

test('a folder swapped for a link while the file is written: refused, nothing lands outside', async (t) => {
  fs.mkdirSync(at('project', 'sub'))
  const f = await SafeFile.create('sub/a.txt', rules(), 1000)
  await f.write(Buffer.from('x'))
  try {
    fs.renameSync(at('project', 'sub'), at('project', 'moved'))
  } catch {
    await f.abort()
    return t.skip('Windows holds a folder with an open file in it, which is as good')
  }
  fs.symlinkSync(at('outside'), at('project', 'sub'), 'junction')
  await assert.rejects(f.finish())
  await f.abort()
  assert.deepEqual(fs.readdirSync(at('outside')), [])
})

test('both tools are asked about each time: they are in no list of tools that run by themselves', () => {
  assert.deepEqual(SAVE_TOOLS.map((t) => t.name), BROWSER_SAVE_TOOLS)
  for (const t of SAVE_TOOLS) assert.ok(![...BROWSER_READ_TOOLS, ...BROWSER_ACT_TOOLS].includes(t.name) && !t.annotations, t.name)
})

test('the rules of a chat: never a whole drive, the home or what holds it as the project', () => {
  const s = { saveFolders: [at('approved'), os.homedir(), path.parse(base).root, 'relative'], saveExecutables: undefined }
  const r = saveRules({ cwd: at('project'), worktree: { path: at('data', 'worktrees', 'w') } as never }, s)
  assert.deepEqual([r.project, r.folders, r.executables, r.temp], [at('project'), [at('data', 'worktrees', 'w'), at('approved')], false, downloadsDir()])
  for (const cwd of [os.homedir(), path.dirname(os.homedir()), path.parse(base).root, '']) assert.equal(saveRules({ cwd }, {}).project, undefined, cwd)
  assert.equal(saveRules({ cwd: '' }, { saveExecutables: 'yes' as never }).executables, false)
})

test('a download from outside is not sent on to this PC or its network, by address or by name', async () => {
  const named = async (h: string): Promise<{ address: string; family: number }[]> => ({ 'nas.example': [{ address: '192.168.1.5', family: 4 }], 'out.example': [{ address: '93.184.216.34', family: 4 }] })[h] ?? assert.fail(h)
  // as the URL parser writes them: 2130706433 and 0x7f.1 are 127.0.0.1
  for (const u of ['http://127.0.0.1:9222/', 'http://2130706433/', 'http://0x7f.1/', 'http://localhost/', 'http://a.localhost./', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://10.1.2.3/', 'http://172.31.0.1/', 'http://192.168.1.1/backup.cfg', 'http://169.254.169.254/', 'http://0.0.0.0/', 'http://nas.example/'])
    assert.equal(await onOwnNetwork(new URL(u).hostname, named), true, u)
  for (const u of ['http://93.184.216.34/', 'http://172.32.0.1/', 'http://[2606:4700::1111]/', 'http://out.example/']) assert.equal(await onOwnNetwork(new URL(u).hostname, named), false, u)
})

test('browser_download: a public address that redirects to a program on this PC is refused, and nothing is saved', async () => {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = (async (u: URL | string) => {
    asked.push(String(u))
    return String(u).startsWith('https://93.184.216.34/') ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9222/json/list' } }) : new Response('what only this PC may read')
  }) as typeof fetch
  try {
    const svc = { opts: { saves: () => rules() }, currentOf: () => undefined, hub: {} }
    const def = SAVE_TOOLS.find((t) => t.name === 'browser_download')!
    await assert.rejects(def.run(svc as never, 's', { url: 'https://93.184.216.34/report.csv', path: 'report.csv' }), /on this PC or its own network/)
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual(asked, ['https://93.184.216.34/report.csv'], 'the program on this PC was not asked')
  assert.ok(!fs.existsSync(at('project', 'report.csv')))
})
