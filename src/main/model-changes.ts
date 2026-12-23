// What models change in Jolty and in the engines' files: who may do it without a click, the record in settings-changes.json, and undo.
// Every way in goes through change(): a safety change is asked here, whatever the permission mode of the chat and whatever the engine
// approved, and is refused in a session nobody watches. Text a model read somewhere can make it call a tool, never click a card.
import { randomUUID } from 'crypto'
import path from 'path'
import { accessOn, type AccessGroup, type ChangeAsk, type ModelChange } from '@shared/model-access'
import type { ScheduledTask, TaskInput } from '@shared/schedule'
import { isSettingKey, needsYes, SETTINGS, showValue, type SettingKey } from '@shared/settings-registry'
import type { AppSettings, SessionMeta } from '@shared/types'
import { tr } from '@shared/i18n'
import { saveFile } from './disk'
import { canonical, isObj, showPath } from './engine-config-text'
import { configFile, current, writeConfig, type ConfigFile } from './engine-config'
import { dataDir, loadProfiles, loadSettings, readJson } from './store'

export interface ChangeHost {
  meta(sessionId: string): SessionMeta | undefined
  /** the same way in as the Settings page: cleaned, saved, and put to work at once (main/index.ts) */
  applySettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** a card in the chat; true only when the user clicks yes */
  approve(sessionId: string, ask: ChangeAsk): Promise<boolean>
  /** the line in the chat that says what changed, with its undo */
  card(sessionId: string, change: ModelChange, text: string): void
  /** the list of changes is not what it was */
  changed(): void
  rename(id: string, title: string): void
  flags(id: string, flags: { pinned?: boolean; archived?: boolean }): void
  restore(id: string): void
  updateTask(id: string, patch: Partial<TaskInput>): ScheduledTask
}

let host: ChangeHost | undefined
export function bindChanges(h: ChangeHost): void {
  host = h
}
const need = (): ChangeHost => {
  if (!host) throw new Error('Jolty is still starting.')
  return host
}

const FILE = 'settings-changes.json'
const KEEP = 300

export function loadChanges(): ModelChange[] {
  const v = readJson<unknown>(FILE, [])
  return Array.isArray(v) ? v.filter((c): c is ModelChange => isObj(c) && typeof c.id === 'string' && typeof c.key === 'string' && typeof c.at === 'number') : []
}
function saveChanges(list: ModelChange[]): void {
  saveFile(path.join(dataDir(), FILE), JSON.stringify(list.slice(0, KEEP), null, 1))
  host?.changed()
}

export const NOT_WATCHED = 'Refused: this is a safety change, it needs the click of the user, and nobody is watching this session. Leave it as it is and say in your answer what you would change and why.'
export const SAID_NO = 'The user said no. It stays as it was: do not ask for it again and do not look for another way to do it.'
const SIDE = 'A side chat only reads: ask in a normal conversation.'

export const unattended = (m: Pick<SessionMeta, 'parentId' | 'scheduled'> | undefined): boolean => Boolean(!m || m.parentId || m.scheduled)

/** What the user refused, per chat: the same thing asked again is answered no without another card, until the user writes there again. */
const refused = new Map<string, Set<string>>()
export const userWrote = (sessionId: string): void => void refused.delete(sessionId)

/** One line, short, and nothing that could pass for the card's own text. */
export const cleanReason = (v: unknown): string | undefined =>
  (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240) : '') || undefined

export interface Step {
  sid: string
  group: AccessGroup
  /** a safety change: always the user's click */
  safety: boolean
  ask: ChangeAsk
  /** does it, and returns the record (without id, time and chat) */
  run(): Promise<Omit<ModelChange, 'id' | 'at' | 'sessionId' | 'chat' | 'reason' | 'approved'>>
  /** the line in the chat */
  line: string
}

/** The only way a model changes anything. Throws the reason when it may not. */
export async function change(step: Step): Promise<ModelChange> {
  const h = need()
  const meta = h.meta(step.sid)
  if (!meta) throw new Error('This conversation is not known to Jolty.')
  if (meta.sideOf) throw new Error(SIDE)
  // in Manual and Plan the user wants to see every change before it happens
  const manual = meta.permissionMode === 'ask' || meta.permissionMode === 'plan'
  const asks = step.safety || manual
  if (asks) {
    if (unattended(meta)) throw new Error(NOT_WATCHED)
    const what = `${step.ask.kind}|${step.ask.engine ?? ''}|${step.ask.file ?? ''}|${step.ask.key}|${step.ask.name ?? ''}|${canonical(step.ask.to)}`
    if (refused.get(step.sid)?.has(what)) throw new Error(SAID_NO)
    if (!(await h.approve(step.sid, step.ask))) {
      refused.set(step.sid, (refused.get(step.sid) ?? new Set()).add(what))
      throw new Error(SAID_NO)
    }
    // the card may have waited for hours: the switch in Settings has the last word
    if (!accessOn(loadSettings(), step.group)) throw new Error('The user switched this off in Settings, Model access.')
  }
  const done = await step.run()
  const entry: ModelChange = { ...done, id: randomUUID(), at: Date.now(), sessionId: step.sid, chat: meta.temporary ? '' : meta.title.slice(0, 80), reason: step.ask.reason, ...(asks ? { approved: true as const } : {}) }
  saveChanges([entry, ...loadChanges()])
  h.card(step.sid, entry, step.line)
  return entry
}

/** One setting, as a step. `to` undefined: back to the default. */
export function settingStep(sid: string, key: SettingKey, to: unknown, reason?: string): Step {
  const from = loadSettings()[key] as unknown
  return {
    sid,
    group: 'settings',
    safety: needsYes(key, from, to),
    ask: { kind: 'setting', key, from, to, reason, ...(SETTINGS[key].pcOnly ? { pcOnly: true as const } : {}) },
    line: `${SETTINGS[key].label()}: ${showValue(key, from)} → ${showValue(key, to)}`,
    run: async () => {
      const before = loadSettings()[key] as unknown
      await need().applySettings({ [key]: to })
      return { kind: 'setting', key, from: before, to }
    }
  }
}

export function engineStep(sid: string, f: ConfigFile, p: string[], to: unknown, safety: boolean, risky: boolean, reason?: string): Step {
  const from = current(f, p)
  const name = showPath(p)
  return {
    sid,
    group: 'engineWrite',
    safety,
    ask: { kind: 'engine', key: name, engine: f.engine, file: f.file, from, to, reason, ...(risky ? { risky: true as const } : {}) },
    line: `${path.basename(f.file)}, ${name}: ${showValue('', from)} → ${showValue('', to)}`,
    run: async () => {
      const before = current(f, p)
      writeConfig(f, p, to)
      return { kind: 'engine', key: name, path: p, engine: f.engine, file: f.file, from: before, to }
    }
  }
}

const gone = (): Error => new Error(tr("Schimbarea nu mai poate fi anulată: între timp valoarea s-a schimbat din nou."))

/** Puts back what one change replaced, only while its value is still the one in place. */
async function revert(c: ModelChange): Promise<void> {
  const h = need()
  if (c.kind === 'setting') {
    if (!isSettingKey(c.key) || !SETTINGS[c.key].risk) throw gone()
    if (canonical(loadSettings()[c.key]) !== canonical(c.to)) throw gone()
    await h.applySettings({ [c.key]: c.from })
    return
  }
  if (c.kind === 'engine') {
    // the file is found again from the engine and its accounts: the record says which one, it never says where to write
    const f = c.engine && [undefined, ...loadProfiles().filter((p) => p.engine === c.engine)].map((p) => configFile(c.engine!, p)).find((x) => x.file === c.file)
    if (!f || !c.path) throw gone()
    if (canonical(current(f, c.path)) !== canonical(c.to)) throw gone()
    writeConfig(f, c.path, c.from)
    return
  }
  if (!c.target || c.final) throw new Error(tr("Această schimbare nu se poate anula."))
  if (c.key === 'delete_chat') return h.restore(c.target)
  if (c.key === 'schedule') return void h.updateTask(c.target, c.from as Partial<TaskInput>)
  if (!h.meta(c.target)) throw new Error(tr("Conversația nu mai există."))
  if (c.key === 'rename_chat') return h.rename(c.target, String(c.from ?? ''))
  if (c.key === 'pin_chat') return h.flags(c.target, { pinned: c.from === true })
  if (c.key === 'archive_chat') return h.flags(c.target, { archived: c.from === true })
  throw new Error(tr("Această schimbare nu se poate anula."))
}

const undoing = new Set<string>()

/** The user's click on undo, in the chat or in Settings. */
export async function undoByUser(id: unknown, fromPhone = false): Promise<void> {
  const c = loadChanges().find((x) => x.id === id)
  if (!c || c.undoneAt || undoing.has(c.id)) return
  if (fromPhone && c.kind === 'setting' && isSettingKey(c.key) && SETTINGS[c.key].pcOnly) throw new Error(tr("Această setare se schimbă doar de la PC."))
  undoing.add(c.id)
  try {
    await revert(c)
    saveChanges(loadChanges().map((x) => (x.id === c.id ? { ...x, undoneAt: Date.now() } : x)))
  } finally {
    undoing.delete(c.id)
  }
}

/** A model takes back a change: for a safety setting or an engine's file that is a change like any other, so the user clicks. */
export async function undoByModel(sid: string, id: string, reason?: string): Promise<ModelChange> {
  const c = loadChanges().find((x) => x.id === id)
  if (!c) throw new Error(`No change with id ${id}: see history.`)
  if (c.undoneAt) throw new Error('That change is undone already.')
  const group: AccessGroup = c.kind === 'setting' ? 'settings' : c.kind === 'engine' ? 'engineWrite' : 'app'
  if (!accessOn(loadSettings(), group)) throw new Error('The user switched this off in Settings, Model access.')
  const label = c.kind === 'setting' && isSettingKey(c.key) ? SETTINGS[c.key].label() : c.key
  const entry = await change({
    sid,
    group,
    safety: c.kind === 'setting' ? !isSettingKey(c.key) || needsYes(c.key, c.to, c.from) : c.kind === 'engine' ? c.approved === true : false,
    ask: { kind: c.kind, key: c.key, engine: c.engine, file: c.file, name: c.name, from: c.to, to: c.from, reason, ...(c.kind === 'setting' && isSettingKey(c.key) && SETTINGS[c.key].pcOnly ? { pcOnly: true as const } : {}) },
    line: tr("Anulat: {what}", { what: c.kind === 'app' ? (c.name ?? label) : `${label}: ${showValue(c.key, c.from)}` }),
    run: async () => {
      await revert(c)
      saveChanges(loadChanges().map((x) => (x.id === c.id ? { ...x, undoneAt: Date.now() } : x)))
      const { kind, key, path: at, engine, file, target, name } = c
      return { kind, key, path: at, engine, file, target, name, from: c.to, to: c.from, undoOf: c.id, ...(kind === 'app' ? { final: true as const } : {}) }
    }
  })
  return entry
}
