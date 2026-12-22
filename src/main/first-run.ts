import fs from 'fs'
import path from 'path'
import type { AppSettings, EngineKind, PermissionMode, Profile } from '@shared/types'
import { isAcp } from '@shared/types'
import { dataDir, freeColor, saveSettings } from './store'

/**
 * What a new install starts with where that differs from "unset". It is written once, to a data folder nobody has used yet:
 * an install that already exists keeps the behaviour it had, since unset still means the old value there.
 * Everything else that should be on (mascot, sounds, site and secret file questions, learning) is on while unset, and what
 * needs a yes (phone screen, start with Windows, the anonymous count, Computer) is off while unset.
 */
export const FRESH_SETTINGS: Partial<AppSettings> = {
  childMode: 'auto',
  childOpusEffort: 'medium',
  mascotSize: 'normal'
}

const USED = ['settings.json', 'profiles.json', 'sessions.json']

/** Runs before anything else writes to the data folder. True when this is a new install and the settings were written. */
export function seedFreshSettings(dir = dataDir()): boolean {
  if (USED.some((name) => fs.existsSync(path.join(dir, name)) || fs.existsSync(path.join(dir, `${name}.bak`)))) return false
  saveSettings(FRESH_SETTINGS)
  return true
}

/** The mode a started session gets on its engine: Hermes, OpenCode and Gemini have no "auto", they ask instead. */
export const childModeFor = (mode: PermissionMode | undefined, engine: EngineKind): PermissionMode => (mode === 'auto' && isAcp(engine) ? 'ask' : mode ?? 'full')

/**
 * The profiles at start-up: the ones saved, plus Hermes and OpenCode when they are installed (they bring their
 * own model and key). Claude and Codex are never added here: a new user picks a way to connect on the welcome
 * screen, and the profiles of an existing user are returned as they are.
 */
export function withDetectedAgents(profiles: Profile[], found: { hermes: boolean; opencode: boolean }): Profile[] {
  const out = [...profiles]
  if (found.hermes && !out.some((p) => p.engine === 'hermes')) out.push({ id: 'hermes-main', name: 'Hermes', engine: 'hermes', auth: 'existing', isDefaultDir: true, color: freeColor(out) })
  if (found.opencode && !out.some((p) => p.engine === 'opencode')) out.push({ id: 'opencode-main', name: 'OpenCode', engine: 'opencode', auth: 'existing', isDefaultDir: true, color: freeColor(out) })
  return out
}
