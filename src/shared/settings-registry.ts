// Every key of AppSettings, once: what it is, which values it takes and how freely a model may change it (the jolty_settings tool).
// A new key does not compile without a line here, and test/model-access-test.ts checks the list against types.ts.
import { DEFAULT_THEME, THEME_IDS } from './themes'
import { AUTOCOMPACT_MAX, AUTOCOMPACT_MIN } from './autocompact'
import { parseHotkey } from './background'
import { GEMINI_BROWSER } from './gemini'
import { LANGUAGES, tr } from './i18n'
import { ACCESS_GROUPS, ACCESS_LABEL, type AccessGroup, type ModelAccess } from './model-access'
import { COSTLY_TOKENS } from './resume-cost'
import { INSTRUCTIONS_MAX } from './global-instructions'
import type { AppSettings } from './types'

/** 0: never by a model; 1: applied at once, with undo; 2: only after the user clicks yes. */
export type Risk = 0 | 1 | 2

export type SettingType =
  | 'bool'
  | { of: readonly (string | number)[] }
  | { min: number; max: number; or?: string }
  /** a short line of text */
  | 'text'
  /** several lines of text */
  | 'prose'
  /** a profile id, or a list of them */
  | 'profile'
  | 'profiles'
  /** absolute paths on this PC */
  | 'file'
  | 'folder'
  | 'names'
  | 'hotkey'
  /** an object: only the keys given change */
  | { map: (key: string, value: unknown, ctx: CheckContext) => boolean; hint: string }

export interface CheckContext {
  profiles: string[]
}

export interface SettingDef {
  group: 'look' | 'chats' | 'models' | 'notify' | 'browser' | 'computer' | 'connectors' | 'privacy' | 'system' | 'engines'
  risk: Risk
  type: SettingType
  /** what it is while unset */
  def?: unknown
  /** as the Settings page calls it */
  label: () => string
  /** for the model, when the key does not say it all */
  what?: string
  /** Jolty's own bookkeeping: not shown to the model at all */
  internal?: true
  /** a yes for it counts only at the PC */
  pcOnly?: true
  /** a safety key: a change that only closes doors needs no click */
  tightens?: (from: unknown, to: unknown) => boolean
}

const MODES = ['auto', 'ask', 'autoEdit', 'plan', 'project', 'full'] as const
const EFFORT = /^[a-z]{0,20}$/
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const own = (label: string): SettingDef => ({ group: 'system', risk: 0, type: 'text', label: () => label, internal: true })
const path = (label: string): SettingDef => ({ group: 'engines', risk: 2, type: 'file', label: () => label, what: 'program to run instead of the included or found one' })

export const SETTINGS: Record<keyof AppSettings, SettingDef> = {
  theme: { group: 'look', risk: 1, type: { of: THEME_IDS }, def: DEFAULT_THEME, label: () => tr("Temă"), what: 'volt: black and lime; volt-light: paper and ink; volt-oled: pure black; glass: dark see-through; frost: light see-through; legacy: the old volt' },
  glassClear: { group: 'look', risk: 1, type: { min: 0, max: 100 }, def: 0, label: () => tr("Fereastră transparentă"), what: 'percent, glass and frost only' },
  language: { group: 'look', risk: 1, type: { of: LANGUAGES.map((l) => l.code) }, label: () => tr("Limba aplicației") },
  uiScale: { group: 'look', risk: 1, type: { min: 80, max: 125, or: 'auto' }, def: 'auto', label: () => tr("Mărimea interfeței"), what: 'percent' },
  reduceMotion: { group: 'look', risk: 1, type: 'bool', label: () => tr("Reduce mișcarea"), what: 'unset follows Windows' },
  lowPower: { group: 'look', risk: 1, type: { of: ['auto', 'on', 'off'] }, def: 'auto', label: () => tr("Mod economic") },
  sessionSubtitles: { group: 'look', risk: 1, type: 'bool', def: true, label: () => tr("Rânduri cu detalii în listă") },
  showMachine: { group: 'look', risk: 1, type: 'bool', def: false, label: () => tr("Arată numele calculatorului în antetul conversației") },
  machineLabel: { group: 'look', risk: 1, type: 'text', label: () => tr("Numele calculatorului") },
  mascot: { group: 'look', risk: 1, type: 'bool', def: true, label: () => tr("Mascota Jolty") },
  mascotSounds: { group: 'look', risk: 1, type: 'bool', def: true, label: () => tr("Sunetele lui Jolty") },
  mascotSize: { group: 'look', risk: 1, type: { of: ['small', 'normal', 'big'] }, def: 'big', label: () => tr("Mărimea lui Jolty") },

  imagePreview: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Previzualizează imaginile din căi") },
  imageFolders: { group: 'chats', risk: 0, type: 'names', label: () => tr("Foldere din care se arată imagini"), what: 'the user adds them in the folder dialog' },
  pushToTalk: { group: 'chats', risk: 1, type: { of: ['alt', 'off'] }, def: 'alt', label: () => tr("Dictare cu tasta apăsată") },
  liveDictation: { group: 'chats', risk: 1, type: { of: ['on', 'off'] }, def: 'on', label: () => tr("Cuvintele apar în timp ce vorbești") },
  autoProject: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Proiect automat") },
  newChatFolder: { group: 'chats', risk: 1, type: { of: ['auto', 'last'] }, def: 'auto', label: () => tr("O conversație nouă pornește pe") },
  // a folder brings its own instructions and hooks to the engine that opens it
  lastCwd: { group: 'chats', risk: 2, type: 'folder', label: () => tr("Ultimul folder ales"), what: 'new chats open on it when newChatFolder is last' },
  projectsDir: { group: 'chats', risk: 0, type: 'folder', label: () => tr("Folderul proiectelor noi"), what: 'the user changes it in the folder dialog' },
  lastComposer: {
    group: 'chats', risk: 2, label: () => tr("Cum pornesc conversațiile noi"), what: 'permission mode, Browser and Computer switches of new chats',
    type: { map: (k, v) => (k === 'mode' ? MODES.includes(v as never) : (k === 'browser' || k === 'computer') && typeof v === 'boolean'), hint: `{"mode": ${MODES.join('|')}, "browser": bool, "computer": bool}` }
  },
  quickKey: { group: 'chats', risk: 1, type: 'hotkey', def: 'Ctrl+Alt+Space', label: () => tr("Scurtătura intrării rapide"), what: 'like Ctrl+Alt+J; "off" turns it off' },
  quickOpens: { group: 'chats', risk: 1, type: { of: ['window', 'background'] }, def: 'window', label: () => tr("Enter în intrarea rapidă") },
  costlyChats: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Întreabă înainte de mesajele scumpe") },
  costlyChatTokens: { group: 'chats', risk: 1, type: { min: 20_000, max: 10_000_000 }, def: COSTLY_TOKENS, label: () => tr("De la câți tokeni"), what: 'for costlyChats' },
  compactAhead: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Compactează din timp conversațiile pline") },
  autoCompact: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Compactare automată"), what: 'Claude Code only; Codex always compacts by itself' },
  autoCompactWindow: { group: 'chats', risk: 1, type: { min: AUTOCOMPACT_MIN, max: AUTOCOMPACT_MAX }, label: () => tr("Pragul de compactare automată"), what: 'tokens in the context, Claude Code and Codex; unset is the engine\'s own value for the model, the recommended one' },
  // what every conversation is told, on every engine: words from a page must never end up here without the user reading them
  globalInstructions: { group: 'chats', risk: 2, type: 'prose', label: () => tr("Instrucțiuni pentru toate conversațiile"), what: 'given to every engine in every conversation; the whole text' },
  learningLoop: { group: 'chats', risk: 1, type: 'bool', def: true, label: () => tr("Învață din conversații") },

  askEffort: { group: 'models', risk: 1, type: 'bool', def: true, label: () => tr("Întreabă nivelul de gândire") },
  modelEfforts: {
    group: 'models', risk: 1, label: () => tr("Nivelul de gândire ales pentru fiecare model"),
    type: { map: (k, v) => /^[\w./:@[\]-]{1,120}$/.test(k) && typeof v === 'string' && EFFORT.test(v), hint: '{"<engine>:<model>": "high"}' }
  },
  modelAdvice: { group: 'models', risk: 1, type: 'bool', def: false, label: () => tr("Sugerează modelul potrivit") },
  localModels: { group: 'models', risk: 1, type: 'bool', def: false, label: () => tr("Arată Modele locale (Ollama)") },
  // images go to the account chosen here
  visionProfileId: { group: 'models', risk: 2, type: 'profile', label: () => tr("Imagini pentru modelele care nu văd"), what: `profile that describes images; or ${GEMINI_BROWSER}` },
  childMode: { group: 'models', risk: 2, type: { of: MODES }, def: 'full', label: () => tr("Permisiunile sesiunilor pornite de un chat"), what: 'permission mode of started sessions' },
  childBrowser: { group: 'models', risk: 2, type: 'bool', def: true, label: () => tr("Sesiunile pornite primesc browserul Jolty") },
  childComputer: { group: 'models', risk: 2, type: 'bool', def: false, label: () => tr("Sesiunile pornite primesc controlul PC-ului"), what: 'also when the chat that starts them has its Computer button off' },
  childModels: {
    group: 'models', risk: 2, label: () => tr("Modelul sesiunilor pornite, după sarcină"),
    type: {
      map: (k, v, ctx) => {
        const m = v as { profileId?: unknown; model?: unknown } | null
        return (k === 'simple' || k === 'hard') && (m === null || (typeof m === 'object' && Object.keys(m).length === 2 && ctx.profiles.includes(m.profileId as string) && typeof m.model === 'string' && m.model.length <= 120))
      },
      hint: '{"simple"|"hard": {"profileId", "model"} or null}'
    }
  },
  childAutoModel: { group: 'models', risk: 1, type: 'bool', def: false, label: () => tr("Alege modelul automat, după ce are Jolty") },
  childOpus: { group: 'models', risk: 1, type: 'bool', def: false, label: () => tr("Sarcinile grele merg la cel mai nou Opus") },
  childOpusEffort: { group: 'models', risk: 1, type: { of: ['low', 'medium', 'high', 'xhigh', 'max'] }, label: () => tr("Gândire pentru Opus") },
  childLowPriority: { group: 'models', risk: 1, type: 'bool', def: true, label: () => tr("Sesiunile pornite au prioritate mică"), what: 'the engines of started sessions, and the programs they start, give way to the other programs of the PC; from the next start of the engine' },
  childAutoCompactWindow: { group: 'models', risk: 1, type: { min: AUTOCOMPACT_MIN, max: AUTOCOMPACT_MAX, or: 'auto' }, label: () => tr("Pragul de compactare al sesiunilor pornite"), what: 'tokens in the context; auto is the engine\'s own value; unset is as every other chat' },
  // spends other accounts while nobody looks
  limitAuto: { group: 'models', risk: 2, type: 'bool', def: false, label: () => tr("Continuă singur la limita de consum") },
  limitAutoProfiles: { group: 'models', risk: 2, type: 'profiles', label: () => tr("Poate trece și la alt furnizor, pe conturile bifate") },
  // internal: the second is the user's consent to send a question to a company, which no model may give for them
  councilPicks: own('Ask another model: the models last picked'),
  councilTold: own('Ask another model: the companies the user agreed to'),

  notifyDone: { group: 'notify', risk: 1, type: 'bool', def: true, label: () => tr("Notificare la sfârșitul unei sarcini") },
  notifyAttention: { group: 'notify', risk: 1, type: 'bool', def: true, label: () => tr("Notificare când ai de făcut ceva") },
  notifySound: { group: 'notify', risk: 1, type: 'bool', def: true, label: () => tr("Sunet la notificări") },

  siteTrust: { group: 'browser', risk: 2, type: { of: ['ask', 'site', 'free'] }, def: 'site', label: () => tr("Cât de liber lucrează modelul în browser"), what: 'asks for each action, once per site, or never' },
  browserMode: { group: 'browser', risk: 2, type: { of: ['jolty', 'auto', 'pick', 'own'] }, label: () => tr("Cum se conectează la browser") },
  browserApp: { group: 'browser', risk: 2, type: { of: ['chrome', 'vivaldi', 'edge', 'brave', 'opera', 'firefox'] }, label: () => tr("Browser") },
  browserProfileDir: { group: 'browser', risk: 2, type: 'text', label: () => tr("Profil din browser (opțional)") },
  // it is how the user sees that a model is at work on a page
  browserOverlay: { group: 'browser', risk: 2, type: 'bool', def: true, label: () => tr("Arată ce face modelul în pagină") },
  browserAutoClose: { group: 'browser', risk: 1, type: 'bool', def: true, label: () => tr("Închide taburile deschise de model") },

  saveFolders: { group: 'browser', risk: 0, type: 'names', label: () => tr("Fișiere salvate din browser"), what: 'more folders browser_download and browser_save may write to; the user adds them in the folder dialog' },
  saveExecutables: { group: 'browser', risk: 2, type: 'bool', def: false, pcOnly: true, label: () => tr("Permite salvarea programelor și a scripturilor"), tightens: (_from, to) => to !== true },

  computerHuman: { group: 'computer', risk: 1, type: { of: ['max', 'normal', 'fast', 'skydive'] }, def: 'fast', label: () => tr("Cât de uman"), what: 'skydive is called Jolt in the app: as fast as possible, a Stop bar and marks on screen, a countdown before sending or deleting' },
  skydiveKey: { group: 'computer', risk: 1, type: 'hotkey', label: () => tr("Scurtătura Jolt"), what: 'starts and stops Jolt, the quickest level of computer control; like Ctrl+Alt+Shift+J; "off" turns it off' },
  computerPaste: { group: 'computer', risk: 2, type: 'bool', def: false, label: () => tr("Textele lungi pot fi lipite") },
  computerTrusted: { group: 'computer', risk: 2, type: 'names', label: () => tr("Programe aprobate pentru totdeauna"), what: 'exe names; the whole list' },

  mcpOffDefault: {
    group: 'connectors', risk: 2, type: 'names', label: () => tr("Conectori opriți în conversațiile noi"), what: 'the whole list; adding a name needs no click',
    tightens: (from, to) => names(from).every((n) => names(to).includes(n))
  },
  mcpAlwaysDefault: { group: 'connectors', risk: 1, type: 'names', label: () => tr("Conectori mereu în context"), what: 'the whole list' },
  shareMcp: { group: 'connectors', risk: 1, type: 'bool', def: true, label: () => tr("Conectorii rulează o singură dată pentru toate conversațiile") },

  protectSecretFiles: { group: 'privacy', risk: 2, type: 'bool', def: true, label: () => tr("Întreabă înainte să atingă fișiere cu secrete") },
  remoteScreen: { group: 'privacy', risk: 2, type: 'bool', def: false, pcOnly: true, label: () => tr("Permite ecranul PC-ului pe telefon") },
  modelAccess: {
    group: 'privacy', risk: 2, label: () => tr("Acces pentru model"), what: 'what models may do in Jolty, all on unless false',
    type: { map: (k, v) => (ACCESS_GROUPS as readonly string[]).includes(k) && typeof v === 'boolean', hint: `{"${ACCESS_GROUPS.join('"|"')}": bool}` },
    tightens: (from, to) => ACCESS_GROUPS.every((g) => (to as ModelAccess | undefined)?.[g] === false || (from as ModelAccess | undefined)?.[g] !== false)
  },

  keepInBackground: { group: 'system', risk: 1, type: 'bool', label: () => tr("Rămâne pornit în fundal când închizi fereastra") },
  startWithWindows: { group: 'system', risk: 2, type: 'bool', def: false, label: () => tr("Pornește odată cu Windows") },
  autoUpdate: { group: 'system', risk: 2, type: 'bool', def: true, label: () => tr("Actualizări automate") },
  diskCare: { group: 'system', risk: 2, type: 'bool', def: true, label: () => tr("Curățenie automată"), what: "removes Jolty's own finished leftovers daily" },
  obsidianVault: { group: 'system', risk: 2, type: 'folder', label: () => tr("Seiful Obsidian ținut pornit de Jolty") },
  obsidianBackupDir: { group: 'system', risk: 2, type: 'folder', label: () => tr("Folderul copiilor seifului Obsidian") },
  dataDir: { group: 'system', risk: 0, type: 'folder', label: () => tr("Datele Jolty") },

  claudePath: path('Claude Code (claude.exe)'),
  codexPath: path('Codex (codex.exe)'),
  hermesPath: path('Hermes ACP (hermes-acp.exe)'),
  opencodePath: path('OpenCode (opencode.exe)'),

  seenModels: own('seenModels'),
  lastProfileId: own('lastProfileId'),
  ownKeyHintDismissed: own('ownKeyHintDismissed'),
  lastModels: own('lastModels'),
  seenVersion: own('seenVersion'),
  systemLang: own('systemLang'),
  transcriptsSlim: own('transcriptsSlim'),
  backgroundNoticeShown: own('backgroundNoticeShown')
}

export type SettingKey = keyof AppSettings
export const isSettingKey = (k: unknown): k is SettingKey => typeof k === 'string' && Object.hasOwn(SETTINGS, k)

/** The values a key takes, in a few words. */
export function typeHint(def: SettingDef): string {
  const t = def.type
  if (t === 'bool') return 'true|false'
  if (typeof t === 'string') return { text: 'text', prose: `text, several lines, at most ${INSTRUCTIONS_MAX} characters`, profile: 'profile id', profiles: '[profile ids]', file: 'path of a program', folder: 'path of a folder', names: '[names]', hotkey: 'key combination' }[t]
  if ('of' in t) return t.of.join('|')
  if ('map' in t) return t.hint
  return `${t.min}..${t.max}${t.or ? `|${t.or}` : ''}`
}

/** What a tool call gives as text: "true", "110" and JSON become what they say. */
function read(def: SettingDef, raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  const v = raw.trim()
  const t = def.type
  if (t === 'bool') return /^(true|on|yes)$/i.test(v) ? true : /^(false|off|no)$/i.test(v) ? false : raw
  if (t === 'names' || t === 'profiles' || (typeof t === 'object' && 'map' in t)) {
    try {
      return JSON.parse(v)
    } catch {
      return raw
    }
  }
  if (typeof t === 'object' && 'min' in t) return v === t.or ? v : v !== '' && Number.isFinite(Number(v)) ? Number(v) : raw
  if (v.startsWith('"') && v.endsWith('"') && v.length > 1) {
    try {
      return JSON.parse(v)
    } catch {
      return raw
    }
  }
  return v
}

const LINE = /^[^\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+$/
/** what the user could not see on the card that asks */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]|\udb40[\udc00-\udfff]/
const LOCAL = /^[a-z]:[\\/][^<>"|?*\u0000-\u001f]*$/i
const isList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 60 && v.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= 120 && LINE.test(x))

/** The value a model gave, checked: the same kinds of values the Settings page can save, nothing else. Throws the reason. */
export function checkSetting(key: SettingKey, raw: unknown, current: unknown, ctx: CheckContext): unknown {
  const def = SETTINGS[key]
  const v = read(def, raw)
  const no = (): never => {
    throw new Error(`${key} takes ${typeHint(def)}.`)
  }
  const t = def.type
  if (t === 'bool') return typeof v === 'boolean' ? v : no()
  if (t === 'text') return typeof v === 'string' && v.length <= 80 && LINE.test(v) ? v : no()
  if (t === 'prose') return typeof v === 'string' && v.length <= INSTRUCTIONS_MAX && !HIDDEN.test(v) ? v.trim() : no()
  if (t === 'file' || t === 'folder') return typeof v === 'string' && v.length <= 260 && LINE.test(v) && LOCAL.test(v) && !v.split(/[\\/]/).includes('..') ? v : no()
  if (t === 'profile') return typeof v === 'string' && (ctx.profiles.includes(v) || v === GEMINI_BROWSER) ? v : no()
  if (t === 'profiles') return isList(v) && v.every((x) => ctx.profiles.includes(x)) ? [...new Set(v)] : no()
  if (t === 'names') {
    if (!isList(v)) return no()
    const list = [...new Set(v.map((x) => x.trim()))]
    return key === 'computerTrusted' ? (list.every((x) => /^[^\\/:]+\.exe$/i.test(x)) ? list.map((x) => x.toLowerCase()) : no()) : list
  }
  if (t === 'hotkey') {
    if (typeof v !== 'string') return no()
    if (v === '' || /^off$/i.test(v)) return ''
    const k = parseHotkey(v)
    return 'key' in k ? k.key : no()
  }
  if ('of' in t) return t.of.includes(v as never) ? v : no()
  if ('map' in t) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return no()
    const given = Object.entries(v)
    if (!given.length || given.length > 40 || !given.every(([k, x]) => k !== '__proto__' && t.map(k, x, ctx))) return no()
    const next = { ...((current ?? {}) as Record<string, unknown>), ...Object.fromEntries(given) }
    for (const [k, x] of given) if (x === null) delete next[k]
    return next
  }
  return typeof v === 'number' && Number.isFinite(v) && v >= t.min && v <= t.max ? Math.round(v) : v === t.or && t.or ? v : no()
}

/** Whether the user has to click for this change. */
export const needsYes = (key: SettingKey, from: unknown, to: unknown): boolean => SETTINGS[key].risk === 2 && !SETTINGS[key].tightens?.(from, to)

const VALUES: Record<string, () => string> = {
  'childMode:auto': () => tr("Auto"),
  'childMode:ask': () => tr("Manual"),
  'childMode:autoEdit': () => tr("Acceptă editările"),
  'childMode:plan': () => tr("Plan"),
  'childMode:project': () => tr("Liber în proiect"),
  'childMode:full': () => tr("Fără permisiuni"),
  'siteTrust:ask': () => tr("Întreabă la fiecare acțiune"),
  'siteTrust:site': () => tr("O dată pe site"),
  'siteTrust:free': () => tr("Liber"),
  'browserMode:jolty': () => tr("Extensia Jolty"),
  'browserMode:auto': () => tr("Tab propriu, automat"),
  'browserMode:pick': () => tr("Aleg eu tabul"),
  'browserMode:own': () => tr("Fereastră Jolty, profil separat"),
  'computerHuman:skydive': () => 'Jolt',
  'mascotSize:small': () => tr("Mică"),
  'mascotSize:normal': () => tr("Normală"),
  'mascotSize:big': () => tr("Mare")
}

const plain = (key: string, v: unknown): string => {
  if (typeof v === 'boolean') return v ? tr("Da") : tr("Nu")
  const named = VALUES[`${key === 'mode' ? 'childMode' : key}:${String(v)}`]
  return named ? named() : typeof v === 'string' ? v : JSON.stringify(v)
}

/** A value as people read it. The whole of it: what the user approves is never cut. */
export function showValue(key: string, v: unknown): string {
  const def = isSettingKey(key) ? SETTINGS[key].def : undefined
  if (v === undefined || v === null) return def === undefined ? tr("Implicit") : `${plain(key, def)} (${tr("implicit")})`
  if (Array.isArray(v)) return v.length ? v.map((x) => plain('', x)).join(', ') : tr("niciunul")
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${key === 'modelAccess' && k in ACCESS_LABEL ? ACCESS_LABEL[k as AccessGroup]() : k}: ${plain(k, x)}`).join(', ') || tr("Implicit")
  if (key === 'globalInstructions' && v === '') return tr("Implicit")
  return v === '' ? tr("Oprită") : plain(key, v)
}
