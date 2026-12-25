/**
 * Models whose refusals were removed or never added (abliterated, heretic, "uncensored" and de-aligned builds), told apart by
 * the name the provider gives them. Only a hint (the eye patch on a model's logo, the pickers), never a safety decision.
 */
export const isUncensored = (id: string | undefined): boolean => Boolean(id && /abliterat|heretic|uncensor|unfiltered|unrestricted|unshackled|derestrict|dealign|decensor|jailbroken|no-?refusal/i.test(id))
