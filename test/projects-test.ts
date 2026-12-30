import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-projects-'))
process.env.JOLTY_DATA_DIR = data
import { ensureProjectsRoot, folderName, listProjects, pickProject, projectInstruction, projectOfEdits, projectReply, projectsRoot, refuseRoot } from '../src/main/projects'
import { saveSettings } from '../src/main/store'
import { remoteArgs } from '../src/main/remote-policy'
import { asksEffort, chosenEffort, effortKey, effortStops } from '../src/shared/effort-choice'
import { awaitsProject, engineDir, type ModelOption } from '../src/shared/types'

after(() => fs.rmSync(data, { recursive: true, force: true }))
const root = path.join(data, 'general')
fs.mkdirSync(root)

test('the general folder: a test run stays out of Documents, a chosen one is used, nothing is made before it is needed', () => {
  assert.equal(projectsRoot(), path.join(data, 'projects'))
  assert.equal(fs.existsSync(projectsRoot()), false)
  saveSettings({ projectsDir: path.join(data, 'deep', 'mine') })
  assert.equal(ensureProjectsRoot(), path.join(data, 'deep', 'mine'))
  assert.equal(fs.existsSync(path.join(data, 'deep', 'mine')), true)
  fs.writeFileSync(path.join(data, 'file'), '')
  saveSettings({ projectsDir: path.join(data, 'file') })
  assert.throws(() => ensureProjectsRoot(), /file/)
  saveSettings({ projectsDir: 'relative' })
  assert.equal(projectsRoot(), path.join(data, 'projects'))
  saveSettings({ projectsDir: undefined })
})

test('a whole drive, the home folder, what holds them and what holds the data of Jolty are refused', () => {
  for (const d of [path.parse(os.homedir()).root, os.homedir(), path.dirname(os.homedir()), path.dirname(data)]) assert.ok(refuseRoot(d), d)
  assert.equal(refuseRoot(path.join(os.homedir(), 'Documents', 'Work')), undefined)
})

test('names: one folder, no path, nothing Windows refuses', () => {
  assert.equal(folderName('  recipe-website '), 'recipe-website')
  assert.equal(folderName('Site: rețete?'), 'Site rețete')
  assert.equal(folderName('trailing. . '), 'trailing')
  for (const bad of ['', '..', '...', 'con', 'NUL.txt', 'lpt1', '???', undefined]) assert.equal(folderName(bad), undefined, String(bad))
  assert.equal(folderName('x'.repeat(200))?.length, 60)
  for (const p of ['../out', '..\\out', 'C:\\Windows', '/etc', 'a/b', '..']) {
    assert.ok('error' in pickProject(root, p, true), p)
    assert.ok('error' in pickProject(root, p, false), p)
  }
  assert.deepEqual(fs.readdirSync(root), [])
})

test('an existing folder is found whatever its case; a taken name is never reused or overwritten', () => {
  const made = pickProject(root, 'Shop', true)
  assert.deepEqual(made, { dir: path.join(root, 'Shop'), created: true })
  fs.writeFileSync(path.join(root, 'Shop', 'README.md'), 'hi')
  assert.deepEqual(pickProject(root, 'shop', false), { dir: path.join(root, 'Shop'), created: false })
  const again = pickProject(root, 'SHOP', true)
  assert.ok('error' in again && /exists already/.test(again.error))
  assert.equal(fs.readFileSync(path.join(root, 'Shop', 'README.md'), 'utf8'), 'hi')
  const none = pickProject(root, 'blog', false)
  assert.ok('error' in none && /"Shop"/.test(none.error) && /create: true/.test(none.error))
  assert.match(projectReply(path.join(root, 'Shop'), false), /README\.md/)
  // a file with that name: refused, still there
  fs.writeFileSync(path.join(root, 'notes'), 'x')
  assert.ok('error' in pickProject(root, 'notes', true))
  assert.equal(fs.readFileSync(path.join(root, 'notes'), 'utf8'), 'x')
})

test('a junction or link in the general folder is not a project: it could lead anywhere on the disk', () => {
  const out = path.join(data, 'elsewhere')
  fs.mkdirSync(out)
  fs.symlinkSync(out, path.join(root, 'link'), 'junction')
  assert.ok(!listProjects(root).some((p) => p.name === 'link'))
  assert.ok('error' in pickProject(root, 'link', false))
  assert.ok('error' in pickProject(root, 'link', true))
})

test('the note for the model names the projects, and the project once there is one', () => {
  const s = projectInstruction(root, listProjects(root), root)
  assert.match(s, /"Shop"/)
  assert.match(s, /project_folder/)
  const later = projectInstruction(root, [], path.join(root, 'Shop'))
  assert.ok(later.includes(path.join(root, 'Shop')) && !later.includes('project_folder'))
  const many = projectInstruction(root, Array.from({ length: 50 }, (_, i) => ({ name: `p${i}`, at: 0 })), root)
  assert.match(many, /and 10 older ones/)
})

test('edits in one project name it; edits in two, beside them or outside do not', () => {
  fs.mkdirSync(path.join(root, 'blog'))
  assert.equal(projectOfEdits(root, [path.join(root, 'shop', 'a.ts'), 'Shop/b.ts']), path.join(root, 'Shop'))
  assert.equal(projectOfEdits(root, [path.join(root, 'Shop', 'a.ts'), path.join(root, 'blog', 'b.ts')]), undefined)
  assert.equal(projectOfEdits(root, [path.join(root, 'loose.txt'), path.join(data, 'x', 'y')]), undefined)
  assert.equal(projectOfEdits(root, []), undefined)
})

test('where the engine runs and whether the project is still open', () => {
  assert.equal(engineDir({ cwd: 'a' }), 'a')
  assert.equal(engineDir({ cwd: 'a/b', engineCwd: 'a' }), 'a')
  assert.equal(awaitsProject({ cwd: 'a' }), false)
  assert.equal(awaitsProject({ cwd: 'a', engineCwd: 'a' }), true)
  assert.equal(awaitsProject({ cwd: 'a/b', engineCwd: 'a' }), false)
})

test('a phone cannot move the general folder', () => {
  assert.deepEqual(remoteArgs('app:saveSettings', [{ projectsDir: 'C:\\', askEffort: false }]), [{ askEffort: false }])
  assert.throws(() => remoteArgs('app:setProjectsFolder', ['pick']))
  assert.deepEqual(remoteArgs('app:projectsFolder', []), [])
})

const model = (m: Partial<ModelOption>): ModelOption => ({ id: 'm', label: 'M', ...m })
test('the level is asked once per model, and only when there is something to choose', () => {
  const five = model({ efforts: ['low', 'high'] })
  assert.deepEqual(effortStops(five), ['', 'low', 'high'])
  assert.deepEqual(effortStops(model({ efforts: ['low', 'high'], defaultEffort: 'low' })), ['low', 'high'])
  assert.equal(asksEffort({}, 'claude', five), true)
  assert.equal(asksEffort(undefined, 'claude', five), false, 'settings not read yet')
  assert.equal(asksEffort({ askEffort: false }, 'claude', five), false)
  assert.equal(asksEffort({}, 'hermes', model({})), false)
  assert.equal(asksEffort({}, 'claude', model({ efforts: ['on'], defaultEffort: 'on' })), false)
  assert.equal(asksEffort({ modelEfforts: { [effortKey('claude', 'm')]: '' } }, 'claude', five), false, 'auto is a choice')
  assert.equal(asksEffort({ modelEfforts: { [effortKey('codex', 'm')]: 'low' } }, 'claude', five), true, 'another engine')
  assert.equal(chosenEffort({ 'claude:old': 'high' }, 'claude', model({ alias: 'old', efforts: ['high'] })), 'high')
  assert.equal(chosenEffort({ 'claude:m': 'max' }, 'claude', five), undefined, 'a level the model no longer has')
})
