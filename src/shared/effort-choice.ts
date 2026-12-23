// The thinking level is the user's own decision: the first message to a model asks for it once and it is remembered for that model
// (settings.modelEfforts). '' is a choice too: the model's own level ("auto"). Only the message box asks; what nobody watches
// (started sessions, scheduled tasks, the quick entry) uses what was chosen and never waits.
import type { AppSettings, EngineKind, ModelOption } from './types'

/** The same model on two accounts is one choice; two engines may use one id for different things. */
export const effortKey = (engine: EngineKind, modelId: string): string => `${engine}:${modelId}`

/** What the user can pick: the model's levels, with '' (auto) first when the model does not say which one is its default. */
export function effortStops(m: Pick<ModelOption, 'efforts' | 'defaultEffort'>): string[] {
  const levels = m.efforts ?? []
  return levels.length && !m.defaultEffort ? ['', ...levels] : levels
}

/** The level chosen for this model; undefined when it was never chosen, or the model no longer has it. */
export function chosenEffort(all: AppSettings['modelEfforts'], engine: EngineKind | undefined, m: ModelOption | undefined): string | undefined {
  if (!all || !engine || !m) return undefined
  // a model that took the place of another ("fable" became claude-fable-5-2) keeps the choice made under the old name
  const e = all[effortKey(engine, m.id)] ?? (m.alias ? all[effortKey(engine, m.alias)] : undefined)
  return e === undefined || e === '' || m.efforts?.includes(e) ? e : undefined
}

/** Whether the first message to this model should ask: the setting is on, there is something to choose, and nothing was chosen yet. */
export function asksEffort(s: Pick<AppSettings, 'askEffort' | 'modelEfforts'> | undefined, engine: EngineKind | undefined, m: ModelOption | undefined): boolean {
  return Boolean(s && s.askEffort !== false && engine && m && effortStops(m).length > 1 && chosenEffort(s.modelEfforts, engine, m) === undefined)
}
