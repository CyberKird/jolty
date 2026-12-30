// The notes of a project: short for whoever starts, nothing lost, and the files written by earlier versions read as they are.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ledger-'))
process.env.JOLTY_DATA_DIR = data
after(() => fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }))
// imported after the env var is set
const l = await import('../src/main/ledger')

let n = 0
const project = (): string => path.join(data, `project${++n}`)
/** a ledger as an earlier version left it */
const put = (p: string, text: string): void => {
  fs.mkdirSync(path.dirname(l.ledgerFile(p)), { recursive: true })
  fs.writeFileSync(l.ledgerFile(p), text)
}
const note = (i: number, size = 1000): string => `## 2026-11-${String(i).padStart(2, '0')} 10:00 · worker ${i}\nfact${i}. ${'x'.repeat(size)}`

test('shared by the lead and its worktree sessions, appends and replaces', () => {
  const lead = { cwd: project() }
  const child = { cwd: path.join(data, 'worktrees', 'a'), worktree: { path: path.join(data, 'worktrees', 'a'), branch: 'b', base: 'c', root: lead.cwd } }
  const p = l.projectOf(lead)
  assert.equal(p, l.projectOf(child))
  assert.equal(l.showLedger(p), '')
  l.writeLedger(p, 'decided A', 'append', 'lead')
  l.writeLedger(l.projectOf(child), 'did B', 'append', 'child')
  assert.match(l.readLedger(p), /^## [\d-]+ [\d:]+ · lead\ndecided A\n\n## [\d-]+ [\d:]+ · child\ndid B\n$/)
  assert.equal(l.showLedger(p), l.readLedger(p).trim())
  assert.equal(l.readLedger(project()), '')
})

test('notes of an earlier version are read as they are, and nothing is moved before there is a need', () => {
  const p = project()
  const text = `# State\n\nthe build works\n\n${note(1)}\n\n## A heading of the writer\nmore\n\n${note(2)}\n`
  put(p, text)
  assert.equal(l.showLedger(p), text.trim())
  assert.equal(l.writeLedger(p, 'new', 'append', 'me').archived, 0)
  assert.ok(l.readLedger(p).startsWith(text.trim()))
  assert.ok(!fs.existsSync(l.archiveFile(p)))
})

test('over the limit the oldest notes move out, the state on top and the newest stay', () => {
  const p = project()
  put(p, `# State\n\nthe build works\n\n${Array.from({ length: 28 }, (_, i) => note(i + 1)).join('\n\n')}`)
  const { archived } = l.writeLedger(p, `last ${'y'.repeat(1500)}`, 'append', 'me')
  const now = l.readLedger(p)
  assert.ok(archived >= 9 && now.length <= 20000 && now.length > 17000, `${archived} moved, ${now.length} left`)
  assert.ok(now.startsWith('# State\n\nthe build works\n\n## 2026-11-') && /fact28\./.test(now) && /last y/.test(now))
  const old = fs.readFileSync(l.archiveFile(p), 'utf8')
  // each one is in exactly one of the two
  for (let i = 1; i <= 28; i++) assert.equal((now.includes(`fact${i}.`) ? 1 : 0) + (old.includes(`fact${i}.`) ? 1 : 0), 1, `fact${i}`)
  assert.match(l.showLedger(p), new RegExp(`\\[Older notes are in the archive \\(${archived}, 2026-11-01 to 2026-11-${String(archived).padStart(2, '0')}\\)`))
  // the next note fits again
  assert.equal(l.writeLedger(p, 'short', 'append', 'me').archived, 0)
})

test('a rewrite keeps what it drops in the archive, and not what it repeats', () => {
  const p = project()
  put(p, `the build works\n\nport 5000 is taken\n\n${note(1)}\n\n${note(2)}`)
  assert.equal(l.writeLedger(p, `the build works\n\n${note(2)}\n\nand more`, 'replace', 'me').archived, 2)
  const old = fs.readFileSync(l.archiveFile(p), 'utf8')
  assert.match(old, /^## [\d-]+ [\d:]+ · replaced by me\nport 5000 is taken\n\n## 2026-11-01 10:00 · worker 1\nfact1/)
  assert.ok(!old.includes('the build works') && !old.includes('fact2.'))
  assert.equal(l.writeLedger(p, l.readLedger(p), 'replace', 'me').archived, 0)
})

test('what cannot fit is refused and changes nothing', () => {
  const p = project()
  put(p, 'x'.repeat(29500))
  const before = l.readLedger(p)
  assert.throws(() => l.writeLedger(p, 'y'.repeat(600), 'append', 'me'), /Nothing was written.*limit.*mode "replace"/)
  assert.throws(() => l.writeLedger(p, 'y'.repeat(l.LEDGER_MAX), 'append', 'me'), /Your note is too long/)
  assert.throws(() => l.writeLedger(p, 'y'.repeat(l.LEDGER_MAX + 1), 'replace', 'me'), /Write it shorter/)
  assert.equal(l.readLedger(p), before)
  assert.ok(!fs.existsSync(l.archiveFile(p)))
})

test('the archive is read newest first, in pages, and searched together with the ledger', () => {
  const p = project()
  assert.match(l.readArchive(p, {}), /archive of this project is empty/)
  put(p, `Decizia: folosim Redis\n\n${Array.from({ length: 28 }, (_, i) => note(i + 1)).join('\n\n')}`)
  l.writeLedger(p, `lung ${'z'.repeat(26000 - 12000)}`, 'append', 'me')
  l.writeLedger(p, 'Decizia: folosim Postgres', 'replace', 'me')
  const seen: string[] = []
  for (let page = 1; ; page++) {
    const text = l.readArchive(p, { page })
    assert.ok(text.length < l.LEDGER_PAGE + 300)
    seen.push(text)
    if (!/goes on/.test(text)) break
  }
  assert.ok(seen.length > 2)
  const all = seen.join('\n')
  for (let i = 1; i <= 28; i++) assert.ok(all.includes(`fact${i}.`), `fact${i}`)
  assert.ok(all.indexOf('fact20.') < all.indexOf('fact2.'))
  assert.match(l.readArchive(p, { page: 99 }), /no page 99: there are \d+ pages/)
  const found = l.readArchive(p, { query: 'DECIZIA folosim' })
  assert.match(found, /^\[2 notes with: decizia folosim\. Page 1 of 1\./)
  assert.ok(found.indexOf('Postgres') < found.indexOf('Redis'))
  assert.match(l.readArchive(p, { query: 'nothing like this' }), /No note of this project/)
})
