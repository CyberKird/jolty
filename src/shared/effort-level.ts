// One scale for the effort of a model, shared by everything that shows it: the effort slider in the model picker and the loader
// beside the clock of a running turn. A model has its own list of levels (3 to 6, "low" up to "max"), so the look of a level is
// defined by where it stands on that list, from 0 (lightest) to 1 (heaviest), not by its name.

/** Where `effort` sits on the model's levels, 0 to 1. An empty effort means the model's own default; an unknown one, or a model
 *  with a single level, is the middle (0.5) so nothing looks extreme by accident. */
export function effortPosition(effort: string | undefined, efforts: readonly string[], defaultEffort?: string): number {
  if (efforts.length < 2) return 0.5
  const level = effort || defaultEffort || ''
  const at = efforts.indexOf(level)
  if (at < 0) return 0.5
  return at / (efforts.length - 1)
}

/** Five steps of intensity for styles that cannot take a number: 0 calm, 1 steady, 2 lively, 3 strong, 4 maximum. */
export function effortTier(position: number): 0 | 1 | 2 | 3 | 4 {
  const p = Math.min(1, Math.max(0, position))
  return Math.min(4, Math.floor(p * 5)) as 0 | 1 | 2 | 3 | 4
}
