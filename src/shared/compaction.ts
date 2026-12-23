// What the interface knows about a conversation being compacted: it shows a pill while `active` and the result for a
// few seconds after. Pure, so the rules (a stuck pill must never stay) are testable.
export interface CompactState {
  active: boolean
  /** when it began, for the clock beside it */
  since: number
  /** tokens in the context before and after, when the engine says */
  before?: number
  after?: number
  /** characters of the summary written so far: only what the engine itself reports, never an estimate */
  chars?: number
  failed?: boolean
  /** the user stopped it */
  stopped?: boolean
  /** how long it took (ms), once it is over */
  took?: number
  /** when it last changed, for the brief result */
  at: number
}

export interface CompactEvent {
  active: boolean
  before?: number
  after?: number
  chars?: number
  failed?: boolean
  stopped?: boolean
  /** how long it has been going on (told to a phone that connects in the middle) */
  ageMs?: number
}

/** How long the result stays after a compaction ends. */
export const RESULT_MS = 7000
/** An engine can tell the end in two parts (that it worked, then the sizes): both belong to the same end. */
const SAME_END_MS = 5000

export function reduceCompaction(prev: CompactState | undefined, e: CompactEvent, now = Date.now()): CompactState {
  if (e.active) {
    const same = prev?.active ? prev : undefined
    return { active: true, since: same?.since ?? now - (e.ageMs ?? 0), before: e.before ?? same?.before, chars: e.chars ?? same?.chars, at: now }
  }
  const running = prev?.active ? prev : undefined
  const known = running ?? (prev && now - prev.at < SAME_END_MS ? prev : undefined)
  return {
    active: false,
    since: known?.since ?? now,
    // the end keeps the size the start reported when it brings none
    before: e.before ?? known?.before,
    after: e.after ?? (running ? undefined : known?.after),
    failed: e.failed,
    stopped: e.stopped,
    took: running ? now - running.since : known?.took,
    at: now
  }
}

/** A turn that is no longer running has no compaction going on: the pill goes, a result already shown stays. */
export function settleCompaction(prev: CompactState | undefined, now = Date.now()): CompactState | undefined {
  return prev?.active ? { active: false, since: prev.since, took: now - prev.since, failed: true, at: now } : prev
}

/** What to draw: the working pill, the brief result, or nothing. */
export function compactView(s: CompactState | undefined, now = Date.now()): 'working' | 'done' | 'failed' | 'stopped' | undefined {
  if (!s) return undefined
  if (s.active) return 'working'
  return now - s.at < RESULT_MS ? (s.stopped ? 'stopped' : s.failed ? 'failed' : 'done') : undefined
}
