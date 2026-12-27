// What a model may do with the app itself: groups the user can switch off (Settings, "Model access"), and the record of what models changed.
import { tr } from './i18n'
import type { AppSettings } from './types'

/** Each group is on unless the user switched it off (settings.modelAccess). */
export const ACCESS_GROUPS = ['settings', 'engines', 'engineWrite', 'app', 'recall', 'schedule', 'sessions', 'ledger', 'models', 'skills', 'pc'] as const
export type AccessGroup = (typeof ACCESS_GROUPS)[number]
export type ModelAccess = Partial<Record<AccessGroup, boolean>>

export const ACCESS_LABEL: Record<AccessGroup, () => string> = {
  settings: () => tr("Setările Jolty"),
  engines: () => tr("Citește configurarea motoarelor"),
  engineWrite: () => tr("Schimbă configurarea motoarelor"),
  app: () => tr("Acțiuni în aplicație"),
  recall: () => tr("Caută în conversații"),
  schedule: () => tr("Sarcini programate"),
  sessions: () => tr("Sesiuni paralele"),
  ledger: () => tr("Registrul comun al proiectului"),
  models: () => tr("Întreabă alte modele"),
  skills: () => tr("Caută skilluri"),
  pc: () => tr("Starea PC-ului")
}

const TOOL_GROUP: Record<string, AccessGroup> = {
  jolty_settings: 'settings',
  engine_config: 'engines',
  jolty_app: 'app',
  show_phone_link: 'app',
  search_conversations: 'recall',
  read_conversation: 'recall',
  list_scheduled_tasks: 'schedule',
  schedule_task: 'schedule',
  cancel_scheduled_task: 'schedule',
  start_session: 'sessions',
  list_sessions: 'sessions',
  wait_for_sessions: 'sessions',
  send_to_session: 'sessions',
  close_session: 'sessions',
  take_over_session: 'sessions',
  resource_lock: 'sessions',
  ledger_read: 'ledger',
  ledger_write: 'ledger',
  list_models: 'models',
  ask_model: 'models',
  find_skills: 'skills',
  pc_status: 'pc'
}

/** The group of a tool of the jolty server; undefined for the ones that are always there (ask_user, project_folder). */
export const groupOf = (tool: string): AccessGroup | undefined => (Object.hasOwn(TOOL_GROUP, tool) ? TOOL_GROUP[tool] : undefined)

export function accessOn(s: Pick<AppSettings, 'modelAccess'>, group: AccessGroup): boolean {
  // writing the engines' files means nothing without reading them
  if (group === 'engineWrite' && s.modelAccess?.engines === false) return false
  return s.modelAccess?.[group] !== false
}

export type ConfigEngine = 'claude' | 'codex' | 'opencode' | 'hermes'

/** One change a model made, as Settings and the chat show it. Never holds a secret: those are refused before they get here. */
export interface ModelChange {
  id: string
  at: number
  sessionId: string
  /** the title of the chat at that moment */
  chat: string
  kind: 'setting' | 'engine' | 'app'
  /** setting: the key; engine: the path in the file, joined with dots; app: the action */
  key: string
  /** a missing one: it was not set */
  from?: unknown
  to?: unknown
  /** in the model's words */
  reason?: string
  /** the user approved it with a click */
  approved?: true
  /** engine: which one and which file */
  engine?: ConfigEngine
  file?: string
  path?: string[]
  /** app: the conversation or the scheduled task, and its name */
  target?: string
  name?: string
  /** the change it takes back */
  undoOf?: string
  undoneAt?: number
  /** nothing to go back to (cleaned files) */
  final?: true
}

/** A change that waits for the user's click, as the card in the chat shows it. */
export interface ChangeAsk {
  kind: ModelChange['kind']
  key: string
  from?: unknown
  to?: unknown
  reason?: string
  engine?: ConfigEngine
  file?: string
  name?: string
  /** it can run programs or send data somewhere else */
  risky?: true
  /** only a click at the PC counts, not one on a phone */
  pcOnly?: true
}
