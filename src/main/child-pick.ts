// Which model a session started with start_session runs on, when the lead names one. The lead reads list_models and
// passes a profile and/or a model (and an effort); this checks the names against what can answer right now and
// says why when it cannot. Texts here are for a model, so they stay in English whatever the interface language.
import { hasEffort, type EngineKind, type ModelOption, type Profile } from '@shared/types'

export interface ChildPickInput {
  profile?: string
  model?: string
  effort?: string
}

export interface ChildPick {
  profileId: string
  model?: string
  effort?: string
  /** "Profile name (model label) effort" for the note the lead reads */
  label: string
}

type Usable = { profile: Pick<Profile, 'id' | 'name' | 'engine'>; models: Pick<ModelOption, 'id' | 'label' | 'isDefault' | 'efforts' | 'defaultEffort'>[] }

const text = (v: unknown, what: string): string | undefined => {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') throw new Error(`${what} must be a text from list_models`)
  return v.trim() || undefined
}

/** The profile, model and effort arguments of start_session; all optional, none given means "like this chat". */
export function parseChildPick(a: Record<string, unknown>): ChildPickInput {
  return { profile: text(a.profile, 'profile'), model: text(a.model, 'model'), effort: text(a.effort, 'effort') }
}

export const wantsOwnModel = (p: ChildPickInput): boolean => Boolean(p.profile || p.model || p.effort)

/**
 * Refuses an effort the model does not take, naming the ones it takes. A list that is empty means the model has none; a model that
 * says nothing about it (no list) gets the effort as it was asked, and its engine decides.
 */
export function checkEffort(profile: Pick<Profile, 'name' | 'engine'>, row: Pick<ModelOption, 'id' | 'efforts'> | undefined, effort: string): void {
  if (!hasEffort(profile.engine)) throw new Error(`${profile.name} (${profile.engine}) has no effort levels: leave effort out.`)
  if (row?.efforts && !row.efforts.length) throw new Error(`${row.id} has no effort levels: leave effort out.`)
  if (row?.efforts && !row.efforts.includes(effort)) throw new Error(`${row.id} accepts the efforts ${row.efforts.join(', ')}, not "${effort}".`)
}

const findModel = (models: Usable['models'], wanted: string): Usable['models'][number] | undefined => {
  const w = wanted.toLowerCase()
  return models.find((m) => m.id === wanted) ?? models.find((m) => m.id.toLowerCase() === w || m.label.toLowerCase() === w)
}

/**
 * Resolves the lead's choice against the profiles that can answer now (signed in, key set, below their limit).
 * Throws with the reason, and with what could be used instead, so the lead can correct itself. `lead` is the lead's own
 * profile and model: a model named without a profile is looked for on the lead's account first, and naming only an
 * effort keeps the lead's model.
 */
export function resolveChildPick(usable: Usable[], input: ChildPickInput, lead: { profileId: string; model?: string; effort?: string; engine?: EngineKind }): ChildPick {
  const options = (): string => (usable.length ? usable.map((u) => `${u.profile.name} (id ${u.profile.id}): ${u.models.map((m) => m.id).join(', ') || 'no model list'}`).join('; ') : 'none is signed in or below its limit')
  let chosen: Usable | undefined
  if (input.profile) {
    const byId = usable.filter((u) => u.profile.id === input.profile)
    const hits = byId.length ? byId : usable.filter((u) => u.profile.name.toLowerCase() === input.profile!.toLowerCase())
    if (hits.length > 1) throw new Error(`Several profiles are called "${input.profile}": use the profile id from list_models.`)
    if (!hits.length) throw new Error(`No profile "${input.profile}" can run a session now. Usable: ${options()}.`)
    chosen = hits[0]
  } else if (input.model) {
    const hits = usable.filter((u) => findModel(u.models, input.model!))
    chosen = hits.find((u) => u.profile.id === lead.profileId) ?? (hits.length === 1 ? hits[0] : undefined)
    if (!chosen) {
      throw new Error(
        hits.length
          ? `Several profiles have a model "${input.model}" (${hits.map((u) => `${u.profile.name}, id ${u.profile.id}`).join('; ')}): name the profile too.`
          : `No usable profile has a model "${input.model}". Usable: ${options()}.`
      )
    }
  } else {
    // only an effort: the lead's own profile and model
    chosen = usable.find((u) => u.profile.id === lead.profileId)
    if (!chosen) throw new Error(`This chat's profile cannot start a session now, so name a profile and model from list_models. Usable: ${options()}.`)
  }
  const { profile, models } = chosen
  let model: ModelOption['id'] | undefined
  let row: Usable['models'][number] | undefined
  if (input.model) {
    row = findModel(models, input.model)
    // a profile with no model list yet (Gemini in a closed browser) takes the name as it is
    if (!row && models.length) throw new Error(`${profile.name} has no model "${input.model}". Its models: ${models.map((m) => m.id).join(', ')}.`)
    model = row?.id ?? input.model
  } else if (!input.profile) {
    model = lead.model
    row = model ? findModel(models, model) : undefined
  } else {
    row = models.find((m) => m.isDefault) ?? models[0]
    model = row?.id
  }
  if (input.profile && !model && profile.engine !== 'gemini' && models.length) throw new Error(`${profile.name} has no default model: name one of ${models.map((m) => m.id).join(', ')}.`)
  let effort: string | undefined
  if (input.effort) {
    checkEffort(profile, row, input.effort)
    effort = input.effort
  } else if (hasEffort(profile.engine)) {
    // the lead's effort carries over only to the same profile and model; another model starts on its own default
    effort = profile.id === lead.profileId && model === lead.model ? lead.effort : row?.defaultEffort
  }
  return { profileId: profile.id, model, effort, label: `${profile.name}${row ? ` (${row.label})` : model ? ` (${model})` : ''}${effort ? ` ${effort}` : ''}` }
}
