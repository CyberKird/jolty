import { createRoot } from 'react-dom/client'
import './styles.css'
import './organize.css'
import './chat-tools.css'
import './transitions.css'
import './themes.css'
import './fonts.css'
import './theme-new.css'
import './theme-volt.css'
import './theme-glass.css'
import './lowpower.css'
import './windowed.css'
import './phone.css'
import './phone-fit.css'
import './phone-tablet.css'
import './phone-motion.css'
import { setLowPowerMode } from './lowpower'
import { applySavedTheme } from './theme'
import { addLocales, getLang } from '@shared/i18n'

// the saved choice arrives with the settings (App); until then the machine decides, so a weak PC never paints the full look first
setLowPowerMode('auto')
// the last theme is remembered here too, so the window opens in it and does not flash the default first
applySavedTheme()

// only the chosen language's dictionary is parsed; App comes after it because some modules build their texts on load
const dicts = import.meta.glob<Record<string, string>>('../../shared/locales/*.json', { import: 'default' })
const lang = getLang()
const load = dicts[`../../shared/locales/${lang}.json`]
if (load) addLocales({ [lang]: await load() })
// English as well, for the texts the chosen language has no translation for yet (see tr)
const english = dicts['../../shared/locales/en.json']
if (lang !== 'en' && lang !== 'ro' && english) addLocales({ en: await english() })
// a browser on a paired phone has no preload: the API comes over the connection to the PC (remote/boot.ts); the dictionary is in first, so its screens speak the user's language
if (!(window as unknown as { jolty?: unknown }).jolty) {
  await (await import('./remote/boot')).connectRemote()
  ;(await import('./remote/phone')).setupPhone()
  ;(await import('./remote/motion')).setupMotion()
} else if (!location.hash) {
  // the files of unsent messages come back before the first box is drawn: it reads them only when it is made
  const [{ followDrafts }, { keepAtts, readAtts }] = await Promise.all([import('./drafts'), import('./draft-store')])
  followDrafts(await readAtts(), keepAtts)
}

// a throw while rendering unmounts the whole tree, which is a black window: reload instead, at most twice a minute
const recover = (e: unknown): void => {
  console.error('[jolty] renderer crashed', e)
  const now = Date.now()
  const recent = JSON.parse(sessionStorage.getItem('jolty-reloads') || '[]').filter((t: number) => now - t < 60_000)
  // gave up: on a phone the boot guard (public/boot-guard.js) says so instead of leaving a black screen
  if (recent.length >= 2) return void window.dispatchEvent(new CustomEvent('jolty:crashed', { detail: e instanceof Error ? e.message : String(e) }))
  sessionStorage.setItem('jolty-reloads', JSON.stringify([...recent, now]))
  location.reload()
}
const opts = { onUncaughtError: recover }
// the same page is the quick entry box (main/quick.ts loads it with #quick)
try {
  // the hover explanations of a window, in a root of their own: they need nothing from the page
  if (location.hash !== '#skydive') {
    const { TooltipHost } = await import('./components/Tooltip')
    createRoot(document.createElement('div')).render(<TooltipHost />)
  }
  if (location.hash === '#quick') {
    const { QuickEntry } = await import('./components/QuickEntry')
    createRoot(document.getElementById('root')!, opts).render(<QuickEntry />)
  } else if (location.hash === '#skydive') {
    // the bar over the screen while Skydive works (main/computer/skydive-bar.ts)
    const { SkydiveBar } = await import('./components/SkydiveBar')
    createRoot(document.getElementById('root')!, opts).render(<SkydiveBar />)
  } else {
    const { App } = await import('./App')
    createRoot(document.getElementById('root')!, opts).render(<App />)
  }
} catch (e) {
  recover(e)
}
