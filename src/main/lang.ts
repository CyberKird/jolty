// Imported first by index.ts, so the language is set before any other module builds its texts. Which one: startLang in shared/i18n.ts.
import fs from 'fs'
import path from 'path'
import { addLocales, setLang, startLang } from '@shared/i18n'
import { LOCALES } from '@shared/locales'
import { dataDir, loadSettings, saveSettings } from './store'

addLocales(LOCALES)
const s = loadSettings()
const { lang, mark } = startLang(s, Intl.DateTimeFormat().resolvedOptions().locale)
setLang(lang)
// settings that are there but came back empty could not be read just now: nothing is written over them
if (mark && (Object.keys(s).length > 1 || !fs.existsSync(path.join(dataDir(), 'settings.json')))) saveSettings({ systemLang: true })
