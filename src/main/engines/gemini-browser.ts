// The Jolty browser as Gemini's page: a tab in the window Jolty keeps for its browser work, driven through the extension.
import { tr } from '@shared/i18n'
import { nativeBrowser } from '../jbrowser/native'
import type { Tab } from '../jbrowser/tab'
import fs from 'fs'
import path from 'path'
import { writeAtomic } from '../disk'
import { dataDir } from '../store'
import { COMPOSER_SCRIPT } from './gemini-page'
import { sleep, type Catalog, type GeminiBrowser, type SeenAccount } from './gemini-web'

const catalogFile = (): string => path.join(dataDir(), 'gemini-models.json')
const accountFile = (): string => path.join(dataDir(), 'gemini-account.json')

/** The real thing: a tab in the window Jolty keeps for its browser work, through the extension. */
export const realBrowser: GeminiBrowser = {
  catalog: {
    read() {
      try {
        return JSON.parse(fs.readFileSync(catalogFile(), 'utf8')) as Catalog
      } catch {
        return undefined
      }
    },
    write(c) {
      try {
        writeAtomic(catalogFile(), JSON.stringify(c))
      } catch {
        // a list that cannot be kept is just read again next time
      }
    }
  },
  account: {
    read() {
      try {
        return JSON.parse(fs.readFileSync(accountFile(), 'utf8')) as SeenAccount
      } catch {
        return undefined
      }
    },
    write(a) {
      try {
        writeAtomic(accountFile(), JSON.stringify(a))
      } catch {
        // not kept: the accounts page offers the check again
      }
    }
  },
  // a new tab in Firefox brings its window to the front, in the middle of what the user is writing
  quiet: () => nativeBrowser.service.hub.connected && !/Firefox\//.test(nativeBrowser.service.hub.extension?.agent ?? 'Firefox/'),
  async open(key, url) {
    const svc = nativeBrowser.service
    await nativeBrowser.start()
    if (!svc.hub.connected) await svc.opts.ensureBrowser?.()
    if (!svc.hub.connected) throw new Error(svc.opts.notConnected())
    const tab: Tab = await svc.openTab(key, url)
    // the new page can be used before it has loaded everything; the old one is waited for to the end
    let waiting = true
    const usable = async (): Promise<void> => {
      while (waiting && !(await tab.eval<boolean>(COMPOSER_SCRIPT).catch(() => false))) await sleep(60)
    }
    await Promise.race([tab.waitLoad(25000), usable()])
    waiting = false
    return {
      alive: () => !tab.dead,
      eval: <T,>(script: string) => tab.eval<T>(script),
      async upload(trigger, files) {
        const chooser = (): Tab['chooser'] => tab.chooser
        tab.chooser = undefined
        if (!(await tab.eval<boolean>(trigger))) throw new Error('no upload button')
        for (let i = 0; i < 160 && !chooser(); i++) await sleep(25)
        const open = chooser()
        if (!open) throw new Error('no file chooser')
        await tab.send('DOM.setFileInputFiles', { files, backendNodeId: open.backendNodeId })
        tab.chooser = undefined
      },
      async dispose() {
        await svc.closeTab(key, tab).catch(() => undefined)
        await svc.release(key).catch(() => undefined)
      }
    }
  }
}
