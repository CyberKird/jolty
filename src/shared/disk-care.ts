// What Settings shows about the space Jolty takes, and what the automatic cleanup did (main/housekeeping.ts).

/** Everything the cleanup may remove. A new kind is a decision: it must be made by Jolty, and finished or able to be made again. */
export type CareKind = 'temp' | 'installer' | 'unfinished'

export interface CareItem {
  kind: CareKind
  path: string
  bytes: number
}

export interface CareRun {
  at: number
  /** the user pressed the button; false for an automatic run */
  asked: boolean
  freed: number
  items: CareItem[]
  /** old conversations stored smaller by Windows, with the same content */
  squeezed?: { files: number; saved: number }
}

export type SpaceId = 'chats' | 'undo' | 'models' | 'profiles' | 'skillBackups' | 'worktrees' | 'updates' | 'temp' | 'rest' | 'claude' | 'codex' | 'opencode'

export interface SpaceRow {
  id: SpaceId
  path: string
  bytes: number
}

export interface DiskReport {
  /** Jolty's own, biggest first */
  own: SpaceRow[]
  /** folders of the engines, shown only: Jolty never cleans there */
  others: SpaceRow[]
  /** free space on the disk of Jolty's data */
  free: number
}

export interface CareLog {
  /** newest first */
  runs: CareRun[]
  freedTotal: number
}
