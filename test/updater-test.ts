import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { autoUpdater, shown } from './updater-stubs'
import { current, init, install, onLeave, setAuto, waitFor, notOnThisQuit } from '../src/main/updater'
import { installedInstaller } from '../src/main/update-cache'

test('the restart installs the version shown; a newer one is found by a check, shown, and then installed', async () => {
  init(() => undefined, () => undefined)
  autoUpdater.emit('update-available', { version: '0.5.4' })
  assert.equal(current().state, 'downloading')
  autoUpdater.emit('update-downloaded', { version: '0.5.4' })
  assert.equal(current().state, 'ready')
  assert.equal(shown.length, 1)

  // the hourly check finds the same version in the download cache: the restart button stays, no second notification
  autoUpdater.emit('checking-for-update')
  autoUpdater.emit('update-available', { version: '0.5.4' })
  autoUpdater.emit('update-downloaded', { version: '0.5.4' })
  assert.deepEqual([current().state, current().version, shown.length], ['ready', '0.5.4', 1])

  // a failed check never hides the downloaded update
  autoUpdater.emit('error', new Error('offline'))
  assert.equal(current().state, 'ready')

  // 0.5.5 came out meanwhile: the restart does not go looking for it, it installs what the card shows
  autoUpdater.next = () => Promise.reject(new Error('the restart must not check again'))
  await install()
  assert.deepEqual([autoUpdater.installs, current().version], [1, '0.5.4'])

  // a check (the search button, the hourly one) finds 0.5.5: the card shows it, and the next restart installs that one
  autoUpdater.emit('update-available', { version: '0.5.5' })
  assert.deepEqual([current().state, current().version], ['downloading', '0.5.5'])
  autoUpdater.emit('update-downloaded', { version: '0.5.5' })
  assert.deepEqual([current().state, current().version], ['ready', '0.5.5'])
  await install()
  assert.equal(autoUpdater.installs, 2)
})

test('with automatic updates off, a found version waits for Update, then downloads and installs once', async () => {
  const installs = autoUpdater.installs
  init(() => undefined, () => undefined, false)
  assert.equal(autoUpdater.autoDownload, false)
  assert.equal(autoUpdater.autoInstallOnAppQuit, false)
  autoUpdater.emit('update-available', { version: '0.6.0' })
  assert.deepEqual([current().state, current().version, autoUpdater.downloads], ['available', '0.6.0', 0])

  autoUpdater.pending = '0.6.0'
  await install()
  assert.deepEqual([autoUpdater.downloads, autoUpdater.installs, current().state], [1, installs + 1, 'ready'])

  // switching it back on downloads by itself again
  setAuto(true)
  assert.equal(autoUpdater.autoDownload, true)
  assert.equal(autoUpdater.autoInstallOnAppQuit, true)
  notOnThisQuit()
  assert.equal(autoUpdater.autoInstallOnAppQuit, false, 'a quit over work, or with Windows, installs nothing')
  setAuto(true)
})

test('"when it is done" on a version that was only announced brings it down and says nothing; the installer starts after everything is closed, once', async () => {
  init(() => undefined, () => undefined, false)
  autoUpdater.emit('update-available', { version: '0.7.0' })
  autoUpdater.pending = '0.7.0'
  const [installs, said, downloads] = [autoUpdater.installs, shown.length, autoUpdater.downloads]
  await waitFor(true)
  assert.deepEqual([current().state, autoUpdater.downloads, autoUpdater.installs, shown.length], ['ready', downloads + 1, installs, said])

  let closed = (): void => undefined
  onLeave(() => new Promise<void>((r) => (closed = r)))
  const going = install()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(autoUpdater.installs, installs, 'the installer ends what still runs, so it waits for the engines to be closed and saved')
  void install()
  closed()
  await going
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(autoUpdater.installs, installs + 1)
})

test('the installer of the version that runs is finished; one that waits, or is the only copy, is not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-upd-'))
  const exe = path.join(dir, 'pending', 'Jolty-Setup-0.42.0.exe')
  const at = (v: string): number | undefined => installedInstaller(dir, v)?.bytes
  fs.mkdirSync(path.join(dir, 'pending'))
  fs.writeFileSync(exe, 'x'.repeat(100))
  fs.writeFileSync(path.join(dir, 'pending', 'update-info.json'), JSON.stringify({ fileName: 'Jolty-Setup-0.42.0.exe', sha512: 'a' }))
  assert.equal(at('0.42.0'), undefined, 'no installer.exe beside it')
  fs.writeFileSync(path.join(dir, 'installer.exe'), 'x')
  assert.equal(at('0.41.9'), undefined, 'still to be installed')
  assert.equal(at('0.9.0'), undefined, 'numbers, not letters')
  assert.deepEqual([at('0.42.0'), at('0.42.1'), at('1.0.0')], [100, 100, 100])
  fs.writeFileSync(path.join(dir, 'pending', 'update-info.json'), JSON.stringify({ fileName: '../installer.exe' }))
  assert.equal(at('0.42.0'), undefined)
  assert.equal(installedInstaller(path.join(dir, 'none'), '0.42.0'), undefined)
  fs.rmSync(dir, { recursive: true, force: true })
})
