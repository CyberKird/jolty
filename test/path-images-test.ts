// Image files a chat mentions by path: which words of a text are a path (shared/image-paths.ts), and which files the main process may read
// for a preview (main/path-images.ts): only inside the allowed folders, links followed, no server paths, 30 MB at most.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { asImagePath, findImagePaths, guardImagePaths, hrefImagePath, mentionsImage, pathKey, type PicState } from '../src/shared/image-paths'
import { MAX_FILE } from '../src/main/chat-images'
import { askImages, imageSize, readImage, tempRoot, type Root } from '../src/main/path-images'
import { PhoneMedia } from '../src/main/remote-media'
import { remoteArgs } from '../src/main/remote-policy'
import { GIF, JPG, PNG, WEBP } from './path-images-files.mjs'

const W = String.raw

test('paths in plain text: full, with spaces, relative, several, in order', () => {
  assert.deepEqual(findImagePaths(W`Saved to E:\Proiecte\shots\F1.png and C:\Cursor joltarise website\a b.JPG.`), [W`E:\Proiecte\shots\F1.png`, W`C:\Cursor joltarise website\a b.JPG`])
  assert.deepEqual(findImagePaths('see shots/map.webp, ./out/x.gif and logo.jpeg'), ['shots/map.webp', './out/x.gif', 'logo.jpeg'])
  assert.deepEqual(findImagePaths(W`"D:\poze\sală\fereastră.png":12`), [W`D:\poze\sală\fereastră.png`])
  assert.deepEqual(findImagePaths('E:/a/b.png'), ['E:/a/b.png'])
  assert.deepEqual(findImagePaths(W`(E:\a\b.png) (shots/c.png)`), [W`E:\a\b.png`, 'shots/c.png'])
})

test('what is not a path of this PC is left out', () => {
  assert.deepEqual(findImagePaths('https://example.com/a/b.png and http://x.io/c.jpg?w=1'), [])
  assert.deepEqual(findImagePaths(W`\\server\share\a.png and //server/share/b.png`), [])
  // what Markdown leaves of a server path
  assert.deepEqual(findImagePaths(W`\server\share\a.png`), [])
  assert.deepEqual(findImagePaths('a.png.bak, x.pngx, notes.txt, a .png'), [])
  assert.equal(mentionsImage('nothing here'), false)
})

test('a whole value: code, links, file addresses', () => {
  assert.equal(asImagePath(W`"C:\My shots\a.png"`), W`C:\My shots\a.png`)
  assert.equal(asImagePath('/E:/x/a.png:12'), 'E:/x/a.png')
  assert.equal(asImagePath('file:///E:/x/a.png'), 'E:/x/a.png')
  for (const bad of ['file://server/share/a.png', W`\\server\share\a.png`, '//server/a.png', 'https://a.b/c.png', W`C:\x.png:hidden.png`, 'a.exe', '']) assert.equal(asImagePath(bad), undefined, bad)
  assert.equal(hrefImagePath('/E:/x%20y/a.png'), 'E:/x y/a.png')
  assert.equal(hrefImagePath('https://a.b/c.png'), undefined)
  assert.equal(pathKey(W`E:\A\b.PNG`), pathKey('e:/a/B.png'))
})

test('a path in prose survives the Markdown parser, code keeps its characters', () => {
  assert.equal(guardImagePaths(W`E:\a\.shots\my_map_1.png`), W`E:\\a\\.shots\\my\_map\_1.png`)
  assert.equal(guardImagePaths('`E:\\a\\_x.png`'), '`E:\\a\\_x.png`')
  assert.equal(guardImagePaths('plain _text_'), 'plain _text_')
})

// ---- the files
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pathimg-')))
after(() => fs.rmSync(base, { recursive: true, force: true }))
const project = path.join(base, 'project')
const secret = path.join(base, 'outside')
fs.mkdirSync(path.join(project, 'shots'), { recursive: true })
fs.mkdirSync(secret)
const put = (dir: string, name: string, bytes: Buffer): string => (fs.writeFileSync(path.join(dir, name), bytes), path.join(dir, name))
put(project, 'a.png', PNG)
put(path.join(project, 'shots'), 'b.jpg', JPG)
put(project, 'c.webp', WEBP)
put(project, 'd.gif', GIF)
put(project, 'fake.png', Buffer.from('<svg onload="x()"></svg>'))
put(project, 'notes.txt', Buffer.from('x'))
const out = put(secret, 'private.png', PNG)
fs.truncateSync(put(project, 'huge.png', PNG), MAX_FILE + 1)
fs.symlinkSync(secret, path.join(project, 'junction'), 'junction')
fs.symlinkSync(path.join(project, 'shots'), path.join(project, 'inner'), 'junction')
fs.symlinkSync(project, path.join(base, 'alias'), 'junction')
let symlinks = true
try {
  fs.symlinkSync(out, path.join(project, 'link.png'), 'file')
  fs.symlinkSync(path.join(project, 'a.png'), path.join(project, 'good-link.png'), 'file')
} catch {
  symlinks = false
}
const roots: Root[] = [{ dir: project }]
const state = async (p: string, cwd: string | undefined = project, r = roots): Promise<PicState> => (await askImages([p], cwd, r))[0].state

test('images inside the folder are allowed, by full and by relative path', async () => {
  for (const p of [path.join(project, 'a.png'), 'a.png', './shots/b.jpg', W`shots\..\c.webp`, 'd.gif', project.replace(/\\/g, '/') + '/a.png', path.join(project, 'A.PNG')]) assert.equal(await state(p), 'ok', p)
  const [a, b] = await askImages(['a.png', path.join(project, 'A.png')], project, roots)
  assert.equal(a.real, b.real, 'one file, one real path')
  assert.equal(await state('missing.png'), 'missing')
  assert.equal(await state('huge.png'), 'big')
  assert.equal(await state('notes.txt'), 'bad')
})

test('nothing outside: other folders, .., the folder that only starts like it, servers, streams', async () => {
  fs.mkdirSync(project + '-other')
  put(project + '-other', 'a.png', PNG)
  for (const p of [out, W`..\outside\private.png`, path.join(project + '-other', 'a.png'), path.join(secret, 'not-there.png'), W`\\localhost\c$\a.png`, '//localhost/c$/a.png', W`\\?\C:\a.png`, W`\\.\C:\a.png`]) assert.equal(await state(p), 'outside', p)
  for (const p of ['a.png:x.png', 'C:a.png', W`\a.png`, 'a\0.png']) assert.equal(await state(p), 'bad', p)
  assert.equal(await state(W`x\a.png`, W`\\localhost\share`, [{ dir: W`\\localhost\share` }]), 'outside', 'a project on a server')
  await assert.rejects(readImage(out, project, roots))
})

test('links are followed: out of the folder is refused, inside it is fine', async () => {
  assert.equal(await state(W`junction\private.png`), 'outside')
  await assert.rejects(readImage(W`junction\private.png`, project, roots))
  assert.equal(await state(W`inner\b.jpg`), 'ok')
  assert.equal(await state('a.png', path.join(base, 'alias'), [{ dir: path.join(base, 'alias') }]), 'ok', 'the project folder itself may be a junction')
})

test('a symlink to a file outside is refused', { skip: symlinks ? false : 'Windows lets only developers and administrators make file symlinks' }, async () => {
  assert.equal(await state('link.png'), 'outside')
  await assert.rejects(readImage('link.png', project, roots))
  assert.equal(await state('good-link.png'), 'ok')
})

test('the temp folder: only its jolty- folders', async () => {
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-pathimg-'))
  try {
    const p = put(mine, 'a.png', PNG)
    assert.equal(await state(p, undefined, [tempRoot()]), 'ok')
    assert.equal(await state(path.join(project, 'a.png'), undefined, [tempRoot()]), 'outside')
  } finally {
    fs.rmSync(mine, { recursive: true, force: true })
  }
})

test('what is read: the bytes, the kind and the size of each format; a fake or a huge file is refused', async () => {
  for (const [name, mime, w, h] of [['a.png', 'image/png', 64, 40], ['shots/b.jpg', 'image/jpeg', 64, 40], ['c.webp', 'image/webp', 64, 40], ['d.gif', 'image/gif', 64, 40]] as const) {
    const d = await readImage(name, project, roots)
    assert.deepEqual([d.mime, d.width, d.height], [mime, w, h], name)
    assert.ok(Buffer.from(d.bytes).equals(fs.readFileSync(path.join(project, name))))
  }
  await assert.rejects(readImage('fake.png', project, roots))
  await assert.rejects(readImage('huge.png', project, roots))
  // a picture that would unpack to gigabytes
  const bomb = Buffer.from(PNG)
  bomb.writeUInt32BE(60000, 16)
  bomb.writeUInt32BE(60000, 20)
  put(project, 'bomb.png', bomb)
  assert.deepEqual(imageSize(bomb), { width: 60000, height: 60000 })
  await assert.rejects(readImage('bomb.png', project, roots))
  assert.equal(imageSize(JPG.subarray(0, 30)), undefined)
})

test('a phone gets a link instead of the bytes; the rules are asked again when the link is opened', async () => {
  let allowed = true
  const media = new PhoneMedia((data, _mime, max) => ({ data: data.subarray(0, max ? 10 : 20), mime: 'image/jpeg' }))
  const again = (): Promise<unknown> => (allowed ? readImage('a.png', project, roots) : Promise.reject(new Error('outside')))
  const r = media.result('app:pathImage', await again(), again) as { url: string; bytes?: unknown; width: number }
  assert.match(r.url, /^\/api\/img\/[\w-]{32}$/)
  assert.equal(r.bytes, undefined)
  assert.equal(r.width, 64)
  assert.equal((await media.serveFile(r.url, 'thumb'))?.data.length, 10)
  assert.equal((await media.serveFile(r.url, 'screen'))?.data.length, 20)
  assert.ok((await media.serveFile(r.url, 'full'))?.data.equals(PNG))
  allowed = false
  assert.equal(await media.serveFile(r.url, 'full'), undefined)
  assert.equal(media.serveFile('/api/img/unknown', 'full'), undefined)
})

test('a phone may look, not choose folders', () => {
  assert.deepEqual(remoteArgs('app:pathImage', ['s', 'a.png']), ['s', 'a.png'])
  for (const c of ['app:addImageFolder', 'app:removeImageFolder', 'app:revealPath']) assert.throws(() => remoteArgs(c, ['x']))
  assert.deepEqual(remoteArgs('app:saveSettings', [{ imagePreview: false, imageFolders: ['C:\\'] }]), [{ imagePreview: false }])
})
