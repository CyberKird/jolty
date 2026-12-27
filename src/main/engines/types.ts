import type {
  AccountStatus,
  AskQuestion,
  Attachment,
  ChatEvent,
  ChatItem,
  ExternalSession,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  Profile,
  RateLimitSnapshot,
  SessionMeta,
  TurnUsage
} from '@shared/types'
import type { LimitHint } from '@shared/limit-stop'

import type { ConnectorInfo } from '@shared/connectors'
import type { EngineTimer } from './claude-timers'

/** What an engine session needs from the rest of the app. */
export interface EngineHost {
  emit(e: ChatEvent): void
  recordUsage(u: TurnUsage): void
  recordLimits(s: RateLimitSnapshot): void
  /** the running turn cannot go on: the account is out of usage. Said before the turn's last status */
  limitHit?(sessionId: string, hint: LimitHint): void
  /** questions with choices for the user; undefined when dismissed or stopped */
  askUser?(sessionId: string, questions: AskQuestion[], signal?: AbortSignal): Promise<Record<string, string> | undefined>
}

export interface EngineSession {
  readonly meta: SessionMeta
  /**
   * A message of the user, at any moment. While a turn runs it is taken into that turn (steer), or, where the engine cannot
   * take one mid-turn, it goes out by itself at the first step or turn end: never refused because the engine is busy, and the
   * chat stays "running" in between. After a Stop what had not gone out yet goes along with the next message.
   */
  send(text: string, images?: Attachment[], clientId?: string): Promise<void>
  /** puts the project's files back as they were before the user message `clientId` */
  rewind(clientId: string, dryRun?: boolean): Promise<{ files: string[]; insertions: number; deletions: number }>
  /** the saved conversation of a chat that is resumed: engines that keep a task list pick it up again */
  restorePlan?(items: ChatItem[]): void
  interrupt(): Promise<void>
  /** the user took the last message back to change it: it is dropped if the turn has not taken it yet */
  takeBack?(): void
  compact(): Promise<void>
  /** the compaction the engine would do at the next message, while nothing runs; false when it would not do one. Tells no status: the chat stays idle */
  compactAhead?(): Promise<boolean>
  /** the user chose another autocompact setting: the running engine takes it, now or with the next message */
  autoCompactChanged?(): Promise<void>
  /** what the running engine says about its own compaction; undefined when it does not run or does not tell */
  autoCompactState?(): Promise<{ enabled: boolean; at?: number } | undefined>
  /** opens what the first message would wait for (Gemini: its page) while the user still writes it; false when there is nothing to do ahead */
  prepare?(): Promise<boolean>
  /** a compaction started by compactAhead is under way: settles when it is over */
  ahead?(): Promise<void> | undefined
  /** ends it with the conversation as it was */
  cancelAhead?(): Promise<void>
  setModel(model: string): Promise<void>
  setEffort(effort: string): Promise<void>
  setPermissionMode(mode: PermissionMode): Promise<void>
  setBrowser(on: boolean): Promise<void>
  /** computer use: the screen, mouse and keyboard of the PC as MCP tools */
  setComputer(on: boolean): Promise<void>
  /** the chat's list of connectors that are off (meta.mcpOff, or the default from the settings) changed: apply it, now or as soon as nothing runs */
  connectorsChanged?(): Promise<void>
  /** the connectors the running engine has now, with their status; undefined when it does not run */
  connectorStatus?(): Promise<ConnectorInfo[] | undefined>
  respond(requestId: string, decision: PermissionDecision): void
  /** what an agent of the turn under way has done so far (AgentNote.key), where the engine's session holds it */
  agentItems?(key: string): ChatItem[] | undefined
  /** what goes on in the engine's process between and beside turns, and ends with it; engines without such a thing leave it out */
  beside?(now: number): { turn: boolean; background: boolean; timers: EngineTimer[] }
  close(): Promise<void>
}

/** How a single question is asked when the caller wants more than the text. */
export interface OneShotOpts {
  /** the question must reach no tool at all: no shell, no files, no MCP server, nothing saved as a conversation of the engine */
  sealed?: boolean
  /** the thinking level, already checked against the model; its own default unless given */
  effort?: string
  signal?: AbortSignal
  /** 3 minutes unless given */
  timeoutMs?: number
  /** the tokens the engine reports for it; not called when it reports none */
  usage?(u: Pick<TurnUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'costUsd' | 'netInput'>): void
}

/** Everything Jolty does with one engine for one profile. */
export interface EngineDriver {
  createSession(profile: Profile, meta: SessionMeta, host: EngineHost): EngineSession
  /** asked by pages and background checks on their own: must not open a tab or a window */
  status(profile: Profile): Promise<AccountStatus>
  /** the same, on the user's click, when a real look has to open something */
  check?(profile: Profile): Promise<AccountStatus>
  login(profile: Profile): Promise<AccountStatus>
  logout(profile: Profile): Promise<AccountStatus>
  models(profile: Profile): Promise<ModelOption[]>
  externalSessions(profile: Profile, cwd?: string): Promise<ExternalSession[]>
  /** one question, one answer, no tools: image descriptions, reviews. `model` overrides the engine's light default */
  describe(profile: Profile, images: Attachment[], prompt: string, model?: string, opts?: OneShotOpts): Promise<string>
  history(profile: Profile, engineSessionId: string, cwd: string): Promise<ChatItem[]>
  /**
   * A copy of the engine's conversation that ends right before Jolty's user message number `keep` (0-based) of `total` (see
   * cutPoint in shared/branch.ts): the new id, '' when nothing comes before it, undefined when the history does not split there.
   * Engines without it (ACP, Gemini web) start over with a brief instead.
   */
  forkBefore?(profile: Profile, engineSessionId: string, cwd: string, keep: number, total: number): Promise<string | undefined>
  /** puts away an engine conversation an undo replaced (archived, so it can still be found) */
  retire?(profile: Profile, engineSessionId: string, cwd: string): Promise<void>
  limits(profile: Profile): Promise<RateLimitSnapshot | undefined>
  /** the connectors a chat in `cwd` gets, from the configuration; engines that load none leave it out */
  connectors?(profile: Profile, cwd: string): Promise<ConnectorInfo[]>
  shutdown(): Promise<void>
}
