// Types shared by the main process, the preload bridge and the renderer.
import type { ThemeId } from './themes'
import type { SkydiveAct, SkydiveState } from './skydive'
import type { AutoCompactState } from './autocompact'
import type { CompactEvent } from './compaction'
import type { UpdateHold, UpdateWait } from './update-wait'
import type { TurnOutcome } from './inbox'
import type { LimitStop, LimitTarget } from './limit-stop'
import type { DeliveryState } from './outbox'
import type { ScheduledTask, TaskInput } from './schedule'
import type { PicData, PicInfo } from './image-paths'
import type { ModelScore } from './scores'
import type { PrivacySummary } from './nanogpt'
import type { ClaudeResets, ClaudeWebInfo } from './claude-resets'
import type { Council, CouncilDraft, CouncilPick } from './council'
import type { LineTest, PushState, RemoteProblem, RemoteStatus, WakeConfig, WakeStatus, WakeTest } from './remote'

import type { ChatConnectors } from './connectors'
import type { ChangeAsk, ModelAccess, ModelChange } from './model-access'

export type EngineKind = 'claude' | 'codex' | 'hermes' | 'opencode' | 'gemini'

/**
 * Hermes and OpenCode are external agents Jolty drives over ACP, Gemini is the user's own gemini.google.com driven in the
 * Jolty browser: all keep their own model, key and login, and none takes a key or an endpoint from Jolty.
 */
export const isAcp = (engine?: EngineKind): boolean => engine === 'hermes' || engine === 'opencode' || engine === 'gemini'

/** Whether the thinking level can be set from Jolty: Hermes keeps it in its own configuration. */
export const hasEffort = (engine?: EngineKind): boolean => engine !== 'hermes'

/** Whether the Jolty browser can be attached: every engine but Hermes (browser tools of its own) and Gemini (it lives in the browser itself). */
export const hasJoltyBrowser = (engine?: EngineKind): boolean => engine !== 'hermes'
/** Whether the model can be given the PC (screen, mouse, keyboard): the same engines as the browser. */
export const hasJoltyComputer = hasJoltyBrowser
/** Whether Jolty's own tools are attached: conversation search, schedules, ask_model and parallel sessions. */
export const hasJoltyTools = (engine?: EngineKind): boolean => engine !== undefined

/**
 * subscription: the official CLI login (claude.ai or ChatGPT) stored in the profile's config dir.
 * apiKey:       the provider's own API key (Anthropic for Claude, OpenAI for Codex).
 * endpoint:     Claude engine only - any Anthropic-compatible endpoint (DeepSeek, OpenRouter, LiteLLM...).
 */
export type AuthKind = 'subscription' | 'apiKey' | 'endpoint' | 'existing'

export interface Profile {
  id: string
  name: string
  engine: EngineKind
  auth: AuthKind
  /** true for the profile that uses the default ~/.claude or ~/.codex folder */
  isDefaultDir: boolean
  /** endpoint profiles: base URL of the Anthropic-compatible API */
  baseUrl?: string
  /** endpoint profiles: model ids offered in the picker (first one is the default) */
  models?: string[]
  hasSecret?: boolean
  /** endpoint profiles with a cookie-only balance (Xiaomi MiMo): a console Cookie header is stored */
  hasCookie?: boolean
  /** endpoint profiles: whether the model can read images itself */
  vision?: boolean
  /** created from the local-models page (Ollama) */
  local?: boolean
  /** endpoint profiles: the provider's prices in $ per 1M tokens, for a real cost instead of Anthropic's */
  price?: TokenPrice
  color: string
}

/** One line of a provider's published model list: the id Jolty sends and the name people read. */
export interface ProviderModel {
  id: string
  label: string
}

export interface TokenPrice {
  input: number
  output: number
  /** cache hits; the input price when not set */
  cacheRead?: number
}

/** What is left on a pay-as-you-go provider account (DeepSeek, Kimi, OpenRouter key limit). */
export interface ProviderBalance {
  profileId: string
  amount?: number
  currency?: string
  note?: string
  updatedAt: number
}

export interface ProfileInput {
  name: string
  engine: EngineKind
  auth: AuthKind
  baseUrl?: string
  models?: string[]
  secret?: string
  cookie?: string
  vision?: boolean
  local?: boolean
  price?: TokenPrice | null
}

export interface AccountStatus {
  profileId: string
  loggedIn: boolean
  email?: string
  plan?: string
  detail?: string
  error?: string
  /** a status kept from the last look (Gemini: looking opens a tab, so only the user's click does it): when that was; 0: never looked */
  checkedAt?: number
}

/** Jolty's permission modes, mapped onto each engine's own settings. */
/** auto: the engine decides which actions need approval (Claude's classifier, Codex on-request) */
/** `project` is Codex only: no questions, but the sandbox keeps it inside the project folder. `full` is the whole disk. */
export type PermissionMode = 'auto' | 'ask' | 'autoEdit' | 'plan' | 'project' | 'full'

/** The modes that mean "do not ask me": nothing in Jolty may show a permission card in them (the safety policy refuses instead). */
export const noQuestions = (mode?: PermissionMode): boolean => mode === 'project' || mode === 'full'

/** The pace of computer use: what the user chose in Settings, fast for who never chose. */
export const computerPace = (s: Pick<AppSettings, 'computerHuman'>): NonNullable<AppSettings['computerHuman']> => s.computerHuman ?? 'fast'

export interface ModelOption {
  id: string
  label: string
  description?: string
  /** more about the model, shown only when the row is hovered (the row itself carries the name) */
  tip?: string
  isDefault?: boolean
  /** the id this row replaced ("fable" before it became claude-fable-5-2): chats started on it still show this row */
  alias?: string
  /** false when the model cannot read images (Jolty then describes them with the vision profile) */
  vision?: boolean
  /** true when the model takes sound, as its engine lists it */
  hears?: boolean
  /** effort levels the model accepts, in the engine's own names (low, medium, high, xhigh, max) */
  efforts?: string[]
  defaultEffort?: string
  /** set by the model watch: first seen in the last 7 days, or the same name now points to a newer model */
  badge?: 'new' | 'updated'
  /** intelligence and speed, attached by the main process so the table fetched from the repo reaches the picker */
  score?: ModelScore
}

export interface Attachment {
  id: string
  name: string
  mime: string
  /** base64 without the data: prefix, used for images and clipboard files */
  data?: string
  /** Local path of a file chosen or dropped by the user. */
  path?: string
  size?: number
}

/** How big a conversation was after its last call to the model, and how long the provider keeps it cached (shared/resume-cost.ts). */
export interface ChatContext {
  used: number
  window?: number
  /** when that call ended (ms) */
  at: number
  /** how long the prompt cache lives (ms), as the engine reports it; missing where it says nothing */
  ttl?: number
}

export interface SessionMeta {
  id: string
  profileId: string
  engine: EngineKind
  /** the project folder: what the chat shows, is grouped under and works on */
  cwd: string
  /** a chat started without a project: the general Jolty folder its engine runs in (main/projects.ts). `cwd` is the same folder until the model picks the project */
  engineCwd?: string
  title: string
  /** the title was named (by the user or by the auto-namer): the first words of a message no longer replace it */
  titled?: boolean
  model?: string
  effort?: string
  permissionMode: PermissionMode
  /** Jolty in Chrome: the model may drive the user's Chrome through the Playwright extension */
  browser?: boolean
  /** Computer use: the model may see the screen and operate the user's PC (mouse, keyboard, windows) */
  computer?: boolean
  /** MCP servers (connectors) switched off for this chat, by name; unset: the default from the settings (AppSettings.mcpOffDefault) applies */
  mcpOff?: string[]
  /** connectors switched off in Claude Code itself for this folder that the user switched on here: lifted there when the engine starts */
  mcpEnable?: string[]
  /** connectors whose tools are in the context from the first message (all others: when the model needs them); unset: the default (AppSettings.mcpAlwaysDefault) */
  mcpAlways?: string[]
  /** connectors the model has used in this chat: the first use of each is told in the chat */
  mcpUsed?: string[]
  /** temporary chat: lives only in memory, never listed or written to disk, and its engine files are wiped when it ends */
  temporary?: boolean
  /** side chat of this main session: temporary, read-only, never listed in the sidebar */
  sideOf?: string
  /** Claude session id or Codex thread id, once the engine has one */
  engineSessionId?: string
  createdAt: number
  updatedAt: number
  /** its own autocompact threshold ('auto': the recommended one); unset: the general one, or the one of started sessions (shared/autocompact.ts) */
  autoCompactWindow?: number | 'auto'
  /** which of the user's instructions for every conversation this one has been told (engines/user-instructions.ts) */
  instructions?: string
  /** set when this session was started as a handoff from another one */
  handoffFrom?: string
  /** moved here but not sent yet: the history goes out with the user's first message */
  handoffPending?: boolean
  /** a new chat that points at this earlier one (which stays as it is): its first message carries a brief of it, built on this PC */
  refFrom?: string
  /** seconds of sound its model has been given (main/hearing.ts): a conversation holds only so much */
  heard?: number
  /** the last known size of the conversation and when it was read; kept so a chat opened days later still knows it */
  ctx?: ChatContext
  /** what the person answered when asked about resuming this big old chat: never ask here again, or go on (and when) */
  resumeAsk?: { muted?: boolean; continuedAt?: number }
  /** `computer` was taken over from the lead session: its questions follow the lead's permission mode when that one is stricter */
  computerFromLead?: boolean
  /** the user switched the Computer button of this started session off: its lead cannot give it back */
  computerRefused?: boolean
  /** started from the Skydive bar: its computer use works on that level whatever Settings says */
  skydive?: boolean
  /** the lead session that started this one with start_session */
  parentId?: string
  /** its lead put it away (close_session): out of the lead's lists and wake-ups, everything else as it was */
  leadClosed?: boolean
  /** other chats the user let control this started session (one click each, for good): send_to_session and take_over_session */
  allowed?: string[]
  /** what this chat's model has to hear before it goes on: sessions of its own that another chat took over */
  leadNews?: string[]
  /** a git worktree of the project made for this session: `root` is the repository, `base` the commit it was cut from */
  worktree?: { path: string; branch: string; base: string; root: string }
  /** pinned: listed in a section at the top of the sidebar */
  pinned?: boolean
  /** archived: hidden from the main list, shown under "Arhivate" */
  archived?: boolean
  /** a run of a scheduled task (started by Jolty, nobody typed in it) */
  scheduled?: boolean
  /** first line of the last answer as plain text, kept when a turn ends: the second line of the sidebar row (older sessions have none) */
  lastSnippet?: string
  /** its last turn stopped at the account's usage limit, and nothing was sent since (shared/limit-stop.ts) */
  limit?: LimitStop
  /** engine conversations this chat had on other accounts: part of it, so never imported as chats of their own */
  pastEngineIds?: string[]
}

/** A conversation the user removed this run: Jolty keeps it until it closes so it can be reopened. */
export interface ClosedSession {
  id: string
  title: string
  cwd: string
  deletedAt: number
}

export interface ExternalSession {
  engine: EngineKind
  profileId: string
  engineSessionId: string
  title: string
  /** The first thing said in it, when the engine reports it separately from the title. */
  firstPrompt?: string
  cwd?: string
  updatedAt: number
}

export interface FileDiff {
  path: string
  kind: 'add' | 'delete' | 'update'
  /** unified diff text, or synthesized -/+ lines */
  diff: string
}

export interface GithubCheck {
  name: string
  state: 'pass' | 'fail' | 'pending' | 'skipped'
}
export interface GithubPr {
  number: number
  title: string
  url: string
  draft: boolean
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  checks: GithubCheck[]
  /** GitHub will merge it once the checks pass */
  autoMerge: boolean
}
export interface GithubIssue {
  number: number
  title: string
  labels: string[]
  author: string
}
/** What the folder of a chat has on GitHub, read with the user's own gh; off says why there is nothing to show. */
export type GithubOverview =
  | { kind: 'ok'; repo: string; pr?: GithubPr; issues: GithubIssue[] }
  | { kind: 'off'; reason: 'no-gh' | 'no-repo' | 'no-auth' }

export type ChatItem =
  | { kind: 'user'; id: string; text: string; images?: { name: string; dataUrl: string }[]; files?: { name: string; mime: string }[]; /** written by Jolty, not the user (a lead woken by its sessions) */ auto?: boolean; /** when it was sent (ms); older messages have none */ at?: number }
  | { kind: 'assistant'; id: string; text: string; /** how long the turn that ended with this answer took, and the output tokens its engine reported (absent in older chats); `end` when it did not simply finish: the user stopped it, or it failed */ turn?: { ms: number; out?: number; end?: 'stopped' | 'error' }; /** what other models answered to the same question (shared/council.ts); the chat's own model does not see it */ council?: Council }
  | { kind: 'reasoning'; id: string; text: string }
  | {
      kind: 'tool'
      id: string
      name: string
      title: string
      status: 'running' | 'done' | 'error'
      exitCode?: number
      command?: string
      input?: unknown
      output?: string
      /** data: URLs of images the tool returned, e.g. a Read of a screenshot */
      images?: string[]
      diffs?: FileDiff[]
      /** on a phone only: long texts of this call came shortened, and `sessions.item` gives it whole (main/remote-media.ts) */
      short?: boolean
      /** the call started an agent (shared/agent-cards.ts): what is known about it, written while it works */
      agent?: import('./agent-cards').AgentNote
    }
  | { kind: 'notice'; id: string; text: string; level: 'info' | 'warn' | 'error'; /** drawn as a card: the way to open Jolty on a phone. The code is made by the card itself and is never in here */ card?: 'phone' | 'change' | 'asked'; /** card 'change': the entry in the list of what models changed (shared/model-access.ts) */ change?: string; /** card 'asked': a question the user answered, with the answers as the model got them */ asked?: { questions: AskQuestion[]; answers: Record<string, string> } }

export interface PermissionRequest {
  id: string
  /** a subagent asks, not the chat's own model: the engine's id of it (AgentNote.key) */
  agent?: string
  toolName: string
  title: string
  detail?: string
  diffs?: FileDiff[]
  /** markdown shown for plan approvals */
  plan?: string
  canAllowForSession: boolean
  /** replaces "Mereu în sesiune" when the approval covers less than the whole tool (a site) */
  sessionLabel?: string
  /** a change of Jolty or of an engine's file a model asks for: shown as what it was and what it will be */
  change?: ChangeAsk
  /** a question with choices instead of an approval: answered with respond(..., answers) */
  questions?: AskQuestion[]
}

export interface AskOption {
  label: string
  description?: string
  /** what choosing it looks like, to read: Markdown, a sketch, a piece of code */
  preview?: string
  /** a picture of it: an absolute path on this PC or an https address */
  image?: string
  /** a few words each */
  pros?: string[]
  cons?: string[]
  /** what it costs in money, time or effort, in one short line */
  cost?: string
  /** the recommended one: why */
  why?: string
}

export interface AskQuestion {
  question: string
  /** short tag shown above the question */
  header?: string
  options: AskOption[]
  multiSelect?: boolean
}

/** A new chat opens without a folder, on the automatic project, whatever folder was chosen last. */
export const opensAuto = (s: Pick<AppSettings, 'autoProject' | 'newChatFolder'>): boolean => s.autoProject !== false && s.newChatFolder !== 'last'

/** The folder the chat's engine runs in and files its history under. */
export const engineDir = (m: Pick<SessionMeta, 'cwd' | 'engineCwd'>): string => m.engineCwd ?? m.cwd
/** The chat has no project yet: the model still has to pick one. */
export const awaitsProject = (m: Pick<SessionMeta, 'cwd' | 'engineCwd'>): boolean => Boolean(m.engineCwd) && m.engineCwd === m.cwd

export type PermissionDecision = 'allow' | 'allowSession' | 'deny'

export interface TurnUsage {
  profileId: string
  engine: EngineKind
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  /** Claude only: cost as priced by Claude Code (an API-price estimate on subscriptions) */
  costUsd?: number
  /** Codex since 0.5.1: inputTokens excludes the cached part; older Codex lines counted it twice */
  netInput?: boolean
  ts: number
  /** the conversation it belongs to (absent in older lines and for temporary chats) */
  sessionId?: string
  /** a question Jolty or a model asked another model on the side (a title, ask_model): no answer in a chat */
  helper?: boolean
}

export interface LimitWindow {
  label: string
  usedPercent: number
  resetsAt?: number
  /** a weekly bucket of one model family ("Fable"), counted apart from the plan's main limit */
  scope?: string
  /** a bucket beyond the 5 h / 7 d limits (model included in the plan, promotion): only shown while the account reports it */
  extra?: boolean
  /** the share of the weekly limit that bucket may use (50 = up to half) */
  allowance?: number
}

export interface RateLimitSnapshot {
  profileId: string
  windows: LimitWindow[]
  /** the account was asked for everything: extra buckets it no longer lists are gone */
  complete?: boolean
  note?: string
  updatedAt: number
}

/** what the PC does (modelled on ShutdownTimer's actions) */
export type PowerAction = 'shutdown' | 'restart' | 'sleep' | 'hibernate' | 'logoff' | 'lock'
/** when: once the work is done, after some minutes, or at a time of day ("HH:mm", today or tomorrow) */
export type PowerWhen = { kind: 'done' } | { kind: 'in'; minutes: number } | { kind: 'at'; time: string }
export interface PowerPlan {
  action: PowerAction
  when: PowerWhen
  /** close programs that would hold a shutdown, restart or log off back */
  force: boolean
}
export interface PowerState {
  armed: boolean
  plan: PowerPlan
  /** when a timed plan fires (ms since the epoch) */
  due?: number
  /** the warning countdown, once it started */
  seconds?: number
  reason?: 'done' | 'usage' | 'error' | 'timer'
}

export type ChatEvent =
  | { type: 'status'; sessionId: string; status: 'idle' | 'running' | 'error'; error?: string; /** a phone that connects mid-turn is told how long the turn has been running (ms), so its clock matches the PC's */ ageMs?: number }
  /** the PC power plan: armed, and the countdown once it started */
  | ({ type: 'power' } & PowerState)
  | { type: 'meta'; sessionId: string; meta: SessionMeta }
  /** late: an answer that is already in the chat, read again after its turn ended; dropped when it is not there any more */
  | { type: 'item'; sessionId: string; item: ChatItem; late?: true }
  /** the whole conversation changed at once (an undo went back to an earlier message): it replaces what the window holds */
  | { type: 'transcript'; sessionId: string; items: ChatItem[] }
  | { type: 'delta'; sessionId: string; itemId: string; kind: 'assistant' | 'reasoning'; delta: string }
  | { type: 'permission'; sessionId: string; request: PermissionRequest }
  | { type: 'permissionResolved'; sessionId: string; requestId: string }
  | { type: 'usage'; usage: TurnUsage }
  /** output tokens the running turn has produced so far, as the engine reports them (Claude: at the end of each model message; Codex: with its token updates) */
  | { type: 'turnOut'; sessionId: string; out: number }
  /** how full the model's context window is after the last request */
  | { type: 'context'; sessionId: string; used: number; window?: number; /** when the call behind it ended (now, when missing) */ at?: number; /** the cache's lifetime, when the engine says it */ ttl?: number }
  /** a conversation is being compacted (active) or just was (before and after are context tokens when the engine says) */
  | ({ type: 'compacting'; sessionId: string } & CompactEvent)
  /** where a message of the user is: Jolty has it, it waits for the running turn to take it, or the model has it */
  | { type: 'delivery'; sessionId: string; itemId: string; state: DeliveryState }
  | { type: 'update'; status: UpdateStatus }
  /** the user closes Jolty while an update waits and something still works: the page asks what to do */
  | { type: 'updateAsk' }
  /** the limit resets and promotions a Claude profile holds, read with its claude.ai sign-in */
  | { type: 'resets'; resets: ClaudeResets }
  | { type: 'claudeWeb'; info: ClaudeWebInfo }
  | { type: 'limits'; snapshot: RateLimitSnapshot }
  /** the agent's own step-by-step plan (Claude's todo list, Codex's plan) */
  | { type: 'plan'; sessionId: string; steps: PlanStep[] }
  /** a file being written right now: content grows as the model generates it */
  | { type: 'draft'; sessionId: string; toolId: string; name: string; path?: string; content: string; done: boolean }
  | { type: 'pull'; tag: string; status: string; completed?: number; total?: number; done?: boolean; error?: string }
  /** the Jolty browser page as the agent sees it (a JPEG frame), or why there is no picture */
  | { type: 'browserLive'; frame?: string; url?: string; title?: string; note?: string }
  /** the scheduled tasks changed (added, edited, run): the page reads them again */
  | { type: 'schedules' }
  /** the tray or the quick entry asks the main window to open a chat (none: a new conversation) */
  | { type: 'focus'; open?: string }
  /** Jolty asks the window to show a page (a notification about an account that signed out opens Accounts) */
  | { type: 'openPage'; page: 'accounts' | 'settings' }
  /** a model shows a page or a conversation, asked in chat `sessionId`: only the device that has that chat open follows */
  | { type: 'show'; sessionId: string; page: ModelPage; tab?: string; chat?: string }
  /** the list of what models changed is not what it was */
  | { type: 'modelChanges' }
  /** paired phones cannot reach this PC and Jolty cannot repair it (only the PC's window is told); no `problem`: they can again */
  | { type: 'phoneTrouble'; problem?: RemoteProblem; port: number; first: boolean }
  /** the list of conversations changed in a way no `meta` event tells (removed, archived, pinned, restored): read it again */
  | { type: 'sessionsChanged' }
  /** a device looked at a finished conversation: it leaves the Live list on every device */
  | { type: 'seen'; sessionId: string }
  /** how conversations nobody has looked at ended (null: looked at, or gone): the "Waiting for you" page */
  | { type: 'outcomes'; set: Record<string, TurnOutcome | null> }
  /** a preference was saved: every window and phone reads the settings again */
  | { type: 'settingsChanged' }
  /** Jolty's files cannot be saved (once per outage): the disk is full, or the data folder cannot be written */
  | { type: 'diskProblem'; full: boolean }
  /** Jolty is about to restart to install an update: the phones say so and reconnect */
  | { type: 'restarting' }

export interface BranchPreview {
  /** messages (the user's and the model's) that go, the chosen one included */
  messages: number
  /** files the dropped part edited, as the transcript shows them */
  edited: string[]
  /** files that would go back to their earlier state; undefined when no copy exists for that message */
  restorable?: number
  /** the engine's own conversation can be cut there; false: it starts over with a brief of what stays */
  exact: boolean
}

export interface BranchResult {
  /** the text of the message gone back to */
  text: string
  /** files put back */
  files: number
  exact: boolean
}

export interface PlanStep {
  text: string
  status: 'pending' | 'active' | 'done'
}

export interface UsageSummary {
  profileId: string
  last24h: { tokens: number; costUsd: number; turns: number }
  last7d: { tokens: number; costUsd: number; turns: number }
  last30d: { tokens: number; costUsd: number; turns: number }
  limits?: RateLimitSnapshot
}

export interface ChildModel {
  profileId: string
  model: string
}

export interface FileInfo {
  path: string
  size: number
  /** false for a missing path, a folder or a link: only regular files get a size */
  exists: boolean
}

/** the pages of the app */
export type ModelPage = 'chat' | 'library' | 'import' | 'accounts' | 'local' | 'usage' | 'schedules' | 'skills' | 'system' | 'settings'

export interface AppSettings {
  /** what models may do in Jolty, by group; each is on unless false (shared/model-access.ts) */
  modelAccess?: ModelAccess
  /** hold Alt in the composer to dictate; 'alt' unless 'off' */
  pushToTalk?: 'alt' | 'off'
  /** the words of a dictation show up in the message while you speak; on unless 'off' */
  liveDictation?: 'on' | 'off'
  /** where Jolty keeps profiles, conversations and usage (read-only) */
  dataDir: string
  /** shows the computer's name in the chat header, before the folder */
  showMachine?: boolean
  /** the name shown instead of the computer's own */
  machineLabel?: string
  /** profile that describes images for models that cannot see them */
  visionProfileId?: string
  /** permission mode of sessions a chat starts with start_session; "full" (no permissions) while unset, a new install starts on "auto" (main/first-run.ts) */
  childMode?: PermissionMode
  /** a paired phone may see this PC's screen and drive its mouse and keyboard; off unless true, set at the PC only */
  remoteScreen?: boolean
  /** sessions a chat starts get the Jolty browser; on unless false */
  childBrowser?: boolean
  /** sessions a chat starts get computer control also when the chat itself does not have it; off unless true */
  childComputer?: boolean
  /** a model of its own for started sessions by how hard the job is; unset means the model of the chat that starts them */
  childModels?: { simple?: ChildModel; hard?: ChildModel }
  /** a job's model is chosen from the models Jolty has (by score), where Settings gives none; off unless true */
  childAutoModel?: boolean
  /** hard jobs go to the newest Opus at the thinking level below (the lead's own account first); off unless true */
  childOpus?: boolean
  childOpusEffort?: string
  /** how full the context of a started session gets before it is compacted ('auto': the recommended value); unset: as every other chat */
  childAutoCompactWindow?: number | 'auto'
  /** the engines of started sessions, and what they start, run below normal priority; on unless false */
  childLowPriority?: boolean
  claudePath?: string
  codexPath?: string
  /** no longer used: the model watch keeps what it has seen in model-watch.json */
  seenModels?: string[]
  hermesPath?: string
  opencodePath?: string
  /** the folder chosen by hand last: new chats open on it when newChatFolder is 'last' (or autoProject is off) */
  lastCwd?: string
  /** a chat without a chosen folder starts in the general Jolty folder; off: Jolty asks for a folder first, as before; on unless false */
  autoProject?: boolean
  /** where a new chat opens while autoProject is on: on the automatic project ('auto', unless set) or on the folder chosen last */
  newChatFolder?: 'auto' | 'last'
  /** the general Jolty folder, picked in the PC's folder dialog; Documents\\Jolty when empty */
  projectsDir?: string
  lastProfileId?: string
  /** the "add your own key" suggestion after the first free chat was closed: it does not come back */
  ownKeyHintDismissed?: boolean
  /** the Local models page and the Ollama row of the system check show up for Ollama users; this turns them on for everyone else */
  localModels?: boolean
  /** the model and thinking level each profile used last: a new chat opens on them, not on the default */
  lastModels?: Record<string, { model: string; effort?: string }>
  /** the thinking level the user chose for each model (shared/effort-choice.ts): '' is the model's own; a model that is not here was never asked about */
  modelEfforts?: Record<string, string>
  /** the one or two models "Ask another model" was last used with; Jolty never fills this in by itself */
  councilPicks?: CouncilPick[]
  /** the companies the user agreed to send a question to through "Ask another model" */
  councilTold?: string[]
  /** the first message to a model asks for its thinking level; on unless false */
  askEffort?: boolean
  /** before a message to a big chat whose cache has expired, the box offers a new chat that points at it; on unless false */
  costlyChats?: boolean
  /** from how many tokens; COSTLY_TOKENS when unset */
  costlyChatTokens?: number
  /** the permission mode, Browser and Computer switches as the user left them: a new chat opens on them (set in the bar of a new chat or of an open one) */
  /** the browser tabs Jolty opened for a chat close when the chat is done with them; on unless false */
  browserAutoClose?: boolean
  lastComposer?: { mode?: PermissionMode; browser?: boolean; computer?: boolean }
  /** new versions download in the background and install when Jolty closes; off: Jolty only says one is there and you press Update; on unless false */
  autoUpdate?: boolean
  /** the strip above the composer that suggests another model or effort for the task you type; off unless true */
  modelAdvice?: boolean
  /** colour theme of the interface (shared/themes.ts); volt when unset */
  theme?: ThemeId
  /** Glass theme: how much of the desktop shows through the window, 0 (solid) to 100; needs Windows 11 22H2 */
  glassClear?: number
  /** a second line under each conversation in the sidebar (what it does or its last answer), a waiting and a finished mark and the elapsed time; on unless false */
  sessionSubtitles?: boolean
  /** image files a message mentions by path are shown under it; on unless false */
  imagePreview?: boolean
  /** more folders those images may be read from, each picked by the user in the PC's folder dialog (addImageFolder) */
  imageFolders?: string[]
  /** the user's own instructions for every conversation on every engine (shared/global-instructions.ts) */
  globalInstructions?: string
  /** more folders browser_download and browser_save may write to, each picked by the user in the PC's folder dialog (addSaveFolder) */
  saveFolders?: string[]
  /** those tools may also save programs and scripts; off unless true, set at the PC only */
  saveExecutables?: boolean
  /** calmer UI: no entrance animations or panel slides (independent of the Windows setting) */
  reduceMotion?: boolean
  /** flat look and a lighter mascot for weak PCs; 'auto' (the default) turns on for 4 cores or fewer, or 4 GB of memory or less */
  lowPower?: 'auto' | 'on' | 'off'
  /** interface size in percent (80 to 125); 'auto' or unset: from the screen, a bit smaller on 1080p and laptops (main/ui-scale.ts) */
  uiScale?: number | 'auto'
  /** Jolty the mascot runs around the interface; on unless false */
  mascot?: boolean
  /** Jolty's soft sounds; on unless false */
  mascotSounds?: boolean
  /** how big the mascot is; big unless set */
  mascotSize?: 'small' | 'normal' | 'big'
  /** Windows notification when a task finishes or stops with an error while Jolty is not in front; on unless false */
  notifyDone?: boolean
  /** notification when a model waits for you (permission, plan approval) while Jolty is not in front; on unless false */
  notifyAttention?: boolean
  /** the system's sound with those notifications; on unless false */
  notifySound?: boolean
  /** the version What's new was last shown for: it opens once after each update */
  seenVersion?: string
  /** vault folder: while Jolty runs, Obsidian runs hidden on it and the vault is zipped to a folder; off when empty */
  obsidianVault?: string
  /** where those zips go; ~/.claude/backups/obsidian when empty */
  obsidianBackupDir?: string
  /** interface language code (see shared/i18n.ts); unset follows the system */
  language?: string
  /** set at the first start of an install that began with languages: with none chosen it follows the system (shared/i18n.ts, startLang) */
  systemLang?: boolean
  /** Chrome profile folder for Jolty in Chrome ("Default", "Profile 1"); the last used one when empty */
  browserProfileDir?: string
  /** which Chromium browser Jolty in Chrome drives; the Windows default when empty */
  browserApp?: BrowserApp
  /** glow, cursor and tab marker while a model drives the browser; on unless false */
  browserOverlay?: boolean
  /** the user's own MCP servers run once for all chats and engines instead of once per chat; on unless false */
  shareMcp?: boolean
  /** connectors (MCP servers) off in every chat that has no list of its own */
  mcpOffDefault?: string[]
  /** connectors always in the context, in every chat that has no list of its own */
  mcpAlwaysDefault?: string[]
  /** auto: the extension opens a tab of its own; pick: the user chooses one of their open tabs; own: a separate Jolty window with its own profile (no extension) */
  browserMode?: BrowserMode
  /** page actions of a model in the browser: ask every time, once per site (default), or never */
  siteTrust?: SiteTrust
  /** how human the mouse and keyboard of computer use look: max, normal, fast, or skydive (no human pace at all, with its own bar and marks on screen); unset: the default (computerPace) */
  computerHuman?: 'max' | 'normal' | 'fast' | 'skydive'
  /** long text may go in through the clipboard instead of being typed key by key; off unless true */
  computerPaste?: boolean
  /** programs the user allowed for good (exe names, lower case) */
  computerTrusted?: string[]
  /** ask before a model reads or edits .env files, keys and similar; on unless false */
  protectSecretFiles?: boolean
  /** every few messages the model saves what it learned to memory and skills (main/learning.ts); on unless false */
  learningLoop?: boolean
  /** a chat stopped by a usage limit goes on by itself on another account of the same company, or at the reset; off unless true */
  limitAuto?: boolean
  /** accounts of other companies it may also go on with (profile ids the user ticked); never one paid per use */
  limitAutoProfiles?: string[]
  /** a full chat is compacted while the user reads or writes, not after the next message is sent (Claude Code); on unless false */
  compactAhead?: boolean
  /** the engines may summarize a full chat by themselves (Claude Code; Codex cannot be told not to); unset: the engine's own default, which is on */
  autoCompact?: boolean
  /** how full the context gets before that, in tokens; unset: the engine's own value for the model, the recommended one (shared/autocompact.ts) */
  autoCompactWindow?: number
  /** closing the window hides Jolty to the tray and chats, tasks and sessions keep running; unset: on in the installed app, off in dev and test runs */
  keepInBackground?: boolean
  /** once a day Jolty removes its own finished leftovers from the disk (main/housekeeping-core.ts says which); on unless false */
  diskCare?: boolean
  /** the transcripts of versions that saved tool results whole were made smaller (store.ts, shrinkTranscripts): done once */
  transcriptsSlim?: boolean
  /** the "Jolty still runs in the tray" notice was shown once */
  backgroundNoticeShown?: boolean
  /** Jolty starts hidden in the tray when Windows starts; off unless true */
  startWithWindows?: boolean
  /** global shortcut of the quick entry window (Electron accelerator); '' turns it off, unset is Ctrl+Alt+Space */
  quickKey?: string
  /** global shortcut that starts and stops Skydive; '' turns it off, unset is Ctrl+Alt+Shift+Space while the level is Skydive and off otherwise */
  skydiveKey?: string
  /** what Enter in the quick entry does: open the new chat in the main window (default) or start it in the background with a notification */
  quickOpens?: 'window' | 'background'
}

export type SiteTrust = 'ask' | 'site' | 'free'
/** jolty = Jolty's own extension (default); auto/pick = Playwright's extension; own = a separate Jolty browser window */
export type BrowserMode = 'jolty' | 'auto' | 'pick' | 'own'

export interface NativeBrowserStatus {
  /** the extension files are in Jolty's folder (the browser still has to load them once) */
  installed: boolean
  connected: boolean
  /** version of the connected extension */
  version?: string
  bundledVersion: string
  dir: string
  port: number
  /** Firefox loads the extension differently (as a temporary add-on, from manifest.json) */
  firefox?: boolean
  /** Firefox installs the extension signed by Mozilla, which stays installed (no temporary add-on) */
  signed?: boolean
}

export interface UpdateStatus {
  /** dev: a development build, nothing to compare; latest: checked, nothing newer; available: found but not downloaded (automatic updates are off) */
  state: 'idle' | 'dev' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  version?: string
  percent?: number
  error?: string
  checkedAt?: number
  /** installed for all users (Program Files): Windows asks for permission at every update */
  machineWide?: boolean
  /** the user chose "when it is done": what it still waits for (main/update-wait.ts) */
  waiting?: UpdateWait
}

export interface SlashItem {
  name: string
  description: string
  kind: 'skill' | 'command'
  scope: 'proiect' | 'global'
}

export type BrowserApp = 'chrome' | 'vivaldi' | 'edge' | 'brave' | 'opera' | 'firefox'

export type EditAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'

export interface BrowserInfo {
  /** how Jolty connects to the browser right now (the saved choice, or the default) */
  mode: BrowserMode
  installed: { id: BrowserApp; name: string }[]
  /** the browser Jolty will open */
  active?: BrowserApp
  /** the Windows default, when it is a supported Chromium browser */
  defaultApp?: BrowserApp
  /** the Playwright extension is installed in the active browser */
  extension: boolean
}

export interface StartSessionInput {
  profileId: string
  cwd: string
  /** no folder was chosen: `cwd` is ignored, the chat starts in the general Jolty folder */
  autoProject?: boolean
  model?: string
  effort?: string
  permissionMode: PermissionMode
  browser?: boolean
  /** computer use from the first message (see SessionMeta.computer) */
  computer?: boolean
  /** see SessionMeta.skydive; switches the computer on for this chat only, new chats do not take it over */
  skydive?: boolean
  temporary?: boolean
  /** see SessionMeta.sideOf */
  sideOf?: string
  /** resume an existing Claude session / Codex thread */
  resumeEngineSessionId?: string
  title?: string
}

export interface GpuInfo {
  name: string
  vramGb: number
}

export interface HardwareInfo {
  ramGb: number
  cpu: string
  cores: number
  gpus: GpuInfo[]
  /** memory available for a model on the GPU (0 = CPU only) */
  bestVramGb: number
}

export interface LocalModel {
  tag: string
  sizeGb: number
  vision: boolean
  tools: boolean
  thinking: boolean
}

export interface OllamaStatus {
  installed: boolean
  running: boolean
  version?: string
  models: LocalModel[]
  contextLength?: number
}

export type Fit = 'gpu' | 'cpu' | 'no'

export interface CatalogModel {
  tag: string
  title: string
  vramGb: number
  vision: boolean
  /** how it compares with the Claude models the user knows (an estimate, not a benchmark) */
  equivalent: string
  tier: 1 | 2 | 3 | 4
  notes: string
  /** refusals removed (abliterated); for creative or adult work other models would block */
  unrestricted?: boolean
  fit: Fit
  installed: boolean
}

export interface SystemCheck {
  id: string
  label: string
  ok: boolean
  detail: string
  fixLabel?: string
  optional?: boolean
}

import type { ExportRequest, ExportResult, ImportDecision, ImportPreview, ImportResult, PackItem, SkillInfo, SkillSource } from './skills'
import type { BackupEntry, BackupResult, BackupStatus, ProviderId, RemoteBackup, RestoreInfo, RestoreProgress, RestoreReport, UseStats } from './backup'
import type { MergeAction, MergeCheck, MergeStatus } from './merge'

export interface JoltyApi {
  access: {
    /** what models changed, newest first */
    changes(): Promise<ModelChange[]>
    undo(id: string): Promise<void>
  }
  files: { path(file: File): string }
  profiles: {
    list(): Promise<Profile[]>
    create(input: ProfileInput): Promise<Profile>
    update(id: string, patch: Partial<ProfileInput>): Promise<Profile>
    remove(id: string): Promise<void>
    /** saves the list order (accounts page, live usage, model picker) */
    reorder(ids: string[]): Promise<void>
    /** safe to ask from any page: it never opens a tab or a window */
    status(id: string): Promise<AccountStatus>
    /** the user asked to look now: for Gemini this opens its page in the Jolty browser */
    check(id: string): Promise<AccountStatus>
    login(id: string): Promise<AccountStatus>
    logout(id: string): Promise<AccountStatus>
    models(id: string): Promise<ModelOption[]>
    /** NanoGPT only: zero data retention and region of each model's routes, keyed by model id */
    privacy(id: string): Promise<Record<string, PrivacySummary>>
  }
  sessions: {
    list(): Promise<SessionMeta[]>
    external(profileId: string, cwd?: string): Promise<ExternalSession[]>
    start(input: StartSessionInput): Promise<SessionMeta>
    history(sessionId: string): Promise<ChatItem[]>
    /** one item of a conversation with all its text (a phone gets long tool texts shortened in the history) */
    item(sessionId: string, itemId: string): Promise<ChatItem | null>
    /** every conversation from every login folder, skipping ones already in Jolty */
    importAll(): Promise<{ imported: number; failed: string[] }>
    /** parallel: the model also gets the instruction to split the job into sessions (shared/parallel.ts) */
    /** `itemId`: the id the message gets in the conversation (the window shows it before it is confirmed); the same id twice is one message */
    send(sessionId: string, text: string, attachments?: Attachment[], parallel?: boolean, itemId?: string): Promise<void>
    /** `takeBack`: the last message goes back into the box, so it is not sent if the turn has not taken it yet */
    interrupt(sessionId: string, takeBack?: boolean): Promise<void>
    setModel(sessionId: string, model: string): Promise<void>
    setEffort(sessionId: string, effort: string): Promise<void>
    setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void>
    setBrowser(sessionId: string, on: boolean): Promise<void>
    setComputer(sessionId: string, on: boolean): Promise<void>
    /** the connectors (MCP servers) off for this chat; null: follow the default from the settings. `enable`: one switched off in Claude Code to switch on there */
    setMcpOff(sessionId: string, names: string[] | null, enable?: string): Promise<void>
    /** the connectors whose tools are in the context from the first message in this chat */
    setMcpAlways(sessionId: string, names: string[]): Promise<void>
    /** every connector the chat has (user, project, plugin, account, the engine's own), its status, and which are off */
    connectors(sessionId: string): Promise<ChatConnectors>
    /** every connector known on this PC, for the default list in Settings */
    knownConnectors(): Promise<ChatConnectors>
    githubOverview(sessionId: string, force?: boolean): Promise<GithubOverview>
    /** the issue as text to put in a message */
    githubIssue(sessionId: string, number: number): Promise<string>
    githubAutoMerge(sessionId: string, on: boolean): Promise<void>
    /** summarize the conversation so far to free context (Claude /compact, Codex thread compaction) */
    compact(sessionId: string): Promise<void>
    /** the compaction the engine would do at the next message, done now while the chat is idle; false when it would not do one */
    compactAhead(sessionId: string): Promise<boolean>
    /** when the engine of this chat compacts by itself, asked of the engine if it runs */
    autoCompact(sessionId: string): Promise<AutoCompactState>
    /** a threshold for this chat alone; null: the general one again */
    setAutoCompactWindow(sessionId: string, window: number | 'auto' | null): Promise<void>
    /** the user started to write: what the first message would wait for is opened now (Gemini: its page); false when there is nothing to do */
    prepare(sessionId: string): Promise<boolean>
    /** compacts and resolves when the engine is done; undefined when the context is too small to be worth it */
    compactAndWait(sessionId: string): Promise<{ before: number; after: number; failed?: boolean } | undefined>
    /** Claude only: the project's files go back to how they were before that user message */
    rewind(sessionId: string, itemId: string, dryRun?: boolean): Promise<{ files: string[]; insertions: number; deletions: number }>
    /** what going back to the user message `itemId` would drop, for the confirm step */
    branchPreview(sessionId: string, itemId: string): Promise<BranchPreview>
    /** the chat goes back to right before that user message (files too when `files`); the message text comes back */
    undoTo(sessionId: string, itemId: string, files: boolean): Promise<BranchResult>
    /** a new chat holding the conversation up to right before that user message */
    forkAt(sessionId: string, itemId: string): Promise<BranchResult & { meta: SessionMeta }>
    /** `answers`: for a question card, the answer to each question, keyed by the question text */
    respond(sessionId: string, requestId: string, decision: PermissionDecision, answers?: Record<string, string>): Promise<void>
    /** where a chat stopped by a usage limit can go on now, best first */
    limitTargets(sessionId: string): Promise<LimitTarget[]>
    /** goes on now: on the target, or on the same account when none is given (its limit has reset) */
    limitContinue(sessionId: string, target?: Pick<LimitTarget, 'profileId' | 'model' | 'keeps'>): Promise<void>
    /** goes on by itself when the limit resets, or no longer does */
    limitResume(sessionId: string, on: boolean): Promise<void>
    limitDismiss(sessionId: string): Promise<void>
    handoff(sessionId: string, targetProfileId: string, model?: string, effort?: string, fresh?: boolean): Promise<SessionMeta>
    /** a new chat, set up like this one, whose first message carries a short brief of it and where to read the rest; no model is asked for anything */
    continueFresh(sessionId: string): Promise<SessionMeta>
    /** the answer to "this chat is expensive to resume": go on here this time, or do not ask here again */
    resumeChoice(sessionId: string, choice: 'continue' | 'mute'): Promise<void>
    /** a read-only review of the current changes by a model from the other family */
    review(sessionId: string): Promise<void>
    /** the composer text rewritten clearer by the cheapest model there is, in the same language; `question` instead of `text` when it cannot tell what the message is about; rejects when it fails */
    improvePrompt(text: string, profileId?: string, model?: string, cwd?: string, sessionId?: string): Promise<{ text?: string; question?: string }>
    remove(sessionId: string): Promise<void>
    rename(sessionId: string, title: string): Promise<void>
    /** the conversation as a Markdown file the model can read (for "reference in conversation") */
    referenceFile(sessionId: string): Promise<{ path: string; title: string }>
    /** pin / archive; neither changes the conversation's last-activity time */
    setFlags(sessionIds: string[], flags: { pinned?: boolean; archived?: boolean }): Promise<void>
    /** removed this run, newest first */
    closed(): Promise<ClosedSession[]>
    /** tells every device that a finished conversation was looked at (it leaves Live everywhere) */
    /** `onScreen`: it finished in the open window, not opened by the user; with nobody at the PC it stays on the "Waiting for you" page */
    seen(id: string | string[], onScreen?: boolean): Promise<void>
    /** how the conversations nobody has looked at yet ended */
    outcomes(): Promise<Record<string, TurnOutcome>>
    /** brings back a removed conversation (the newest when no id) */
    restore(sessionId?: string): Promise<SessionMeta>
    /** a throwaway read-only chat beside this one, primed with a short brief of it (shown to the user as `brief`) */
    side(mainId: string, profileId?: string, model?: string, effort?: string): Promise<{ meta: SessionMeta; brief: string; tokens: number }>
    /** "Ask another model" on an answer: what would go out, before anything does */
    councilDraft(sessionId: string, itemId: string): Promise<CouncilDraft>
    /** asks them; the answers arrive with the message (ChatItem.council). `without`: files left out by name; `agreed`: companies the user has just been told about */
    councilAsk(sessionId: string, itemId: string, input: { picks: CouncilPick[]; without?: string[]; agreed?: string[] }): Promise<void>
    /** stops one answer, or all of them and the comparison */
    councilStop(sessionId: string, itemId: string, answerId?: string): Promise<void>
    /** the comparison once more (it failed) */
    councilCompare(sessionId: string, itemId: string): Promise<void>
    /** the chat goes on from this answer; none: from the original again */
    councilPick(sessionId: string, itemId: string, answerId?: string): Promise<void>
    /** the Workflow runs and Agent tool subagents the chat started (Claude only), read from Claude Code's files */
    agents(sessionId: string): Promise<import('./agents').AgentsSnapshot>
    /** a window of one agent's conversation, only what changed since the caller last looked */
    agentView(req: import('./agents').AgentViewRequest): Promise<import('./agents').AgentViewChunk>
    /** what an agent of a Codex or OpenCode chat did, by its id (AgentNote.key); empty when its engine does not keep it */
    agentItems(sessionId: string, key: string): Promise<ChatItem[]>
    /** the side chat becomes a normal saved conversation */
    promoteSide(sideId: string): Promise<SessionMeta>
    onEvent(cb: (e: ChatEvent) => void): () => void
    /** what runs and waits right now, as events: the window asks for it after a load (a phone gets it on connect) */
    replay(): Promise<ChatEvent[]>
  }
  skills: {
    /** every skill found, with problems and the last known status; fast, no network */
    list(): Promise<SkillInfo[]>
    /** checks sources for newer versions (network); all skills with a source when ids is left out */
    check(ids?: string[]): Promise<SkillInfo[]>
    /** brings a skill up to date from its source; the folder it replaces is kept as a backup */
    update(id: string): Promise<SkillInfo>
    /** tells Jolty where a skill came from, so it can be checked and updated */
    setSource(id: string, source: SkillSource): Promise<SkillInfo>
    reveal(id: string): Promise<void>
  }
  pack: {
    /** what this PC can put in a pack */
    items(): Promise<PackItem[]>
    /** asks for the file with a save dialog; null when the user cancels */
    export(req: ExportRequest): Promise<ExportResult | null>
    /** asks for a pack file (or takes `file`, a path dropped on the window), reads it and compares with what is here; null when cancelled */
    open(file?: string): Promise<ImportPreview | null>
    /** applies the decisions (key to decision; items left out are skipped) */
    apply(previewId: string, decisions: Record<string, ImportDecision>): Promise<ImportResult>
    discard(previewId: string): Promise<void>
    /** puts back what an import replaced */
    undo(importId: string): Promise<void>
  }
  /** backup of the whole personalization to a storage of the user (main/backup/index.ts), one per provider */
  backup: {
    /** every provider with its fields and state */
    list(): Promise<BackupEntry[]>
    /** saves the fields of a provider (a field left out keeps its value; an empty string clears it) */
    setConfig(id: ProviderId, values: Record<string, string>): Promise<BackupStatus>
    /** signs in (the browser opens for OAuth providers) or checks the credentials */
    connect(id: ProviderId): Promise<BackupStatus>
    /** forgets the account on this PC; the backup stays in the storage */
    disconnect(id: ProviderId): Promise<BackupStatus>
    /** looks up the picture of an account connected before pictures were kept; true when one was added */
    pictures(): Promise<boolean>
    setPassword(id: ProviderId, password: string): Promise<BackupStatus>
    run(id: ProviderId): Promise<BackupResult>
    /** null when this account has no backup yet */
    remote(id: ProviderId): Promise<RemoteBackup | null>
    /** opens the backup for review like an imported pack; `password` only when it is not the saved one */
    restore(id: ProviderId, password?: string): Promise<ImportPreview>
    /** the "Update automatically" switch of one storage */
    setAuto(id: ProviderId, on: boolean): Promise<BackupStatus>
    /** the versions in the storage and what the newest holds; `password` when the saved one is missing */
    inspect(id: ProviderId, password?: string): Promise<RestoreInfo>
    /** downloads a version (the newest when none is given); applied when Jolty starts again (relaunch) */
    restoreAll(id: ProviderId, version?: string, password?: string): Promise<void>
    progress(): Promise<RestoreProgress | null>
    /** rewrites packs that are mostly old data; returns the storage used before and after */
    compact(id: ProviderId): Promise<{ before: number; after: number }>
    /** what the last restore did, until dismissed */
    report(): Promise<RestoreReport | null>
    dismissReport(): Promise<void>
    /** restarts Jolty once a restore is downloaded */
    relaunch(): Promise<void>
  }
  usage: {
    /** how long Jolty was used, and a few counts */
    time(): Promise<UseStats>
    summary(): Promise<UsageSummary[]>
    /** the work done through Jolty; `outside`: also what imported conversations did elsewhere */
    work(range: import('./work-stats').WorkRange, outside: boolean): Promise<import('./work-stats').WorkStats>
    refreshLimits(profileId: string): Promise<RateLimitSnapshot | undefined>
    /** undefined when the provider has no documented balance endpoint */
    balance(profileId: string): Promise<ProviderBalance | undefined>
  }
  /** dictation in the composer: whisper.cpp on this PC */
  voice: {
    /** live: this build can show the words while you speak */
    status(): Promise<{ engine: boolean; model: boolean; sizeMB: number; live: boolean }>
    /** fetches the speech model once; progress comes as 'pull' events with tag 'whisper' */
    download(): Promise<void>
    transcribe(wav: Uint8Array, lang?: string): Promise<string>
    /** loads the model ahead of the first words; false when it cannot stay loaded */
    warm(): Promise<boolean>
    /** one quick pass over a stretch of a running dictation (16 kHz mono, 16 bit); undefined when it was dropped or failed */
    live(pcm: Uint8Array, lang: string, prompt: string): Promise<{ text: string; lang: string; ms: number } | undefined>
  }
  local: {
    hardware(): Promise<HardwareInfo>
    status(): Promise<OllamaStatus>
    catalog(): Promise<CatalogModel[]>
    pull(tag: string): Promise<void>
    remove(tag: string): Promise<void>
    createProfile(tag: string): Promise<Profile>
    installOllama(): Promise<void>
  }
  /** the claude.ai sign-in of a Claude profile, for its limit resets and promotions */
  claudeWeb: {
    /** what is saved: where each session stands, and the resets read last */
    list(): Promise<{ infos: ClaudeWebInfo[]; resets: ClaudeResets[] }>
    /** opens the sign-in window; resolves when the person is in or closed it */
    connect(profileId: string): Promise<ClaudeWebInfo>
    disconnect(profileId: string): Promise<void>
    refresh(profileId: string): Promise<ClaudeResets | undefined>
  }
  /** welcome screen: the checks that prove a way of connecting works before it is kept */
  setup: {
    /** one small request with the key; rejects with a sentence that says what is wrong */
    testKey(baseUrl: string, model: string, key: string): Promise<void>
    /** the model ids the provider at this address publishes (typed key, else the profile's saved one); rejects with a sentence */
    providerModels(baseUrl: string, key: string, profileId?: string): Promise<ProviderModel[]>
    /** one real prompt to a free OpenCode model */
    testFree(model: string): Promise<void>
    /** uses the Claude / Codex account already signed in on this PC, else creates a profile to sign in with */
    account(engine: 'claude' | 'codex' | 'gemini'): Promise<{ profile: Profile; loggedIn: boolean }>
    /** turns on routing of started sessions by job size when the models found give a choice; true when it is on */
    presets(): Promise<boolean>
    /** a chat in the no-permissions mode that installs what Jolty needs on this PC (Claude and OpenCode accounts only) */
    helper(profileId: string, model?: string): Promise<SessionMeta>
  }
  system: {
    check(): Promise<SystemCheck[]>
    fix(id: string): Promise<void>
  }
  codexImport: {
    detect(profileId: string, cwd?: string): Promise<{ items: { itemType: string; description: string; cwd: string | null }[] }>
    run(profileId: string, cwd?: string, itemTypes?: string[]): Promise<void>
  }
  updates: {
    status(): Promise<UpdateStatus>
    check(): Promise<UpdateStatus>
    /** what a restart would cut right now */
    holds(): Promise<UpdateHold[]>
    /** installs and starts again as soon as nothing works any more */
    wait(): Promise<void>
    cancelWait(): Promise<void>
    /** quits, installs the downloaded version and starts it again, whatever works */
    install(): Promise<void>
    /** the user closes Jolty: once nothing works any more, or now */
    quit(when: 'done' | 'now'): Promise<void>
    /** Jolty has just opened itself again after an update (true once) */
    resumed(): Promise<boolean>
  }
  composer: {
    slash(cwd?: string): Promise<SlashItem[]>
    files(cwd: string): Promise<string[]>
  }
  power: {
    /** arm (with a plan, or the last one) or disarm the power plan */
    arm(on: boolean, plan?: PowerPlan): Promise<void>
    /** stop a running countdown and disarm */
    cancel(): Promise<void>
    state(): Promise<PowerState>
  }
  browser: {
    /** whether an extension token is saved (the value never leaves the main process) */
    hasToken(): Promise<boolean>
    info(): Promise<BrowserInfo>
    setToken(token: string): Promise<void>
    openExtensionPage(): Promise<void>
    /** Jolty's own browser extension: whether it is installed and connected */
    native(): Promise<NativeBrowserStatus>
    /** puts the extension files in place, opens the browser's extensions page and the folder */
    installNative(): Promise<NativeBrowserStatus>
    /** start or stop streaming the Jolty browser page to the Live panel */
    live(on: boolean): Promise<void>
  }
  preview: {
    /** serves the project folder on 127.0.0.1 and returns its origin ('' if it cannot) */
    open(cwd: string): Promise<string>
    /** which of these ports have a dev server listening */
    probe(ports: number[]): Promise<number[]>
    /** the unfinished content of a page being written, served until the real file lands */
    draft(rel: string, html: string | null): Promise<void>
  }
  schedules: {
    list(): Promise<ScheduledTask[]>
    add(input: TaskInput): Promise<ScheduledTask>
    update(id: string, patch: Partial<TaskInput>): Promise<ScheduledTask>
    remove(id: string): Promise<void>
    /** starts a run now and returns its conversation id */
    run(id: string): Promise<string>
  }
  app: {
    settings(): Promise<AppSettings>
    saveSettings(patch: Partial<AppSettings>): Promise<AppSettings>
    pickFolder(): Promise<string | undefined>
    /** the general Jolty folder as it is set now */
    projectsFolder(): Promise<string>
    /** changes it: the PC's folder dialog, or back to the default one; answers with the folder in use */
    setProjectsFolder(how: 'pick' | 'default'): Promise<string>
    openExternal(url: string): Promise<void>
    /** mails a bug report to Jolty through its site; rejects when it could not be delivered */
    sendBugReport(message: string, facts: string): Promise<void>
    /** Windows has toast notifications off for everyone or for Jolty, so none can show outside the window */
    notificationsBlocked(): Promise<boolean>
    /** Jolty files found damaged since the last call; `restored` = the previous good copy was put back */
    damagedFiles(): Promise<Array<{ name: string; restored: boolean }>>
    /** Jolty's files cannot be saved right now; undefined when all is well */
    diskProblem(): Promise<{ full: boolean } | undefined>
    /** versions, this PC's basics and the end of the local log (cleaned of keys, e-mails and the user's name), for a bug report */
    diagnostics(extra?: Record<string, string>): Promise<string>
    /** opens the folder with Jolty's local log */
    openLogs(): Promise<void>
    /** asks at the PC, then deletes all of Jolty's data and restarts clean; false when the person said no */
    wipeData(): Promise<boolean>
    /** opens Windows' own notification settings */
    openNotificationSettings(): Promise<void>
    /** whether the see-through window can work here: 'os' is older than Windows 11 22H2, 'effects-off' is Windows' own switch */
    glassSupport(): Promise<'ok' | 'os' | 'effects-off'>
    /** opens Windows' colour settings, where Transparency effects live */
    openColorSettings(): Promise<void>
    openPath(path: string): Promise<void>
    revealPath(path: string): Promise<void>
    /** right-click menu actions: the menu itself is drawn by the renderer in Jolty's theme */
    edit(action: EditAction): Promise<void>
    copyText(text: string): Promise<void>
    /** a data: URL image from the chat */
    image(kind: 'copy' | 'save' | 'open', image: string, name: string): Promise<void>
    /** a file or folder like a double click, except programs and scripts, which are only shown in Explorer */
    openLocal(path: string): Promise<void>
    /** an http(s) link in the browser Jolty uses for its own browsing */
    openLink(url: string): Promise<void>
    /** an image an answer embeds (https or a local image file) as a data: URL */
    chatImage(src: string): Promise<string>
    /** which image files mentioned in a conversation can be shown: only in its folder, the memory folder, Jolty's temp folders and the approved ones */
    pathImages(sessionId: string, paths: string[]): Promise<PicInfo[]>
    /** one of those images; checked again */
    pathImage(sessionId: string, path: string): Promise<PicData>
    /** the folder dialog at the PC: the folder picked there may be read for image previews from now on */
    addImageFolder(start?: string): Promise<AppSettings>
    removeImageFolder(dir: string): Promise<AppSettings>
    /** the folder dialog at the PC: models may save files from the browser in the folder picked there */
    addSaveFolder(): Promise<AppSettings>
    removeSaveFolder(dir: string): Promise<AppSettings>
    version(): Promise<string>
    /** null in an installed build; in a dev build the branch and short hash of the repo it runs from */
    devBuild(): Promise<{ branch?: string; hash?: string } | null>
    /** the computer's name (os hostname) */
    machineName(): Promise<string>
    /** size of each regular file in the list (stat only; absolute paths, at most 50 per call) */
    fileInfo(paths: string[]): Promise<FileInfo[]>
  }
  /** the merge assistant for a session's worktree branch; every call that changes git state is a user click */
  merge: {
    status(sessionId: string): Promise<MergeStatus>
    check(sessionId: string, action: MergeAction): Promise<MergeCheck>
    run(sessionId: string, action: MergeAction, seen: Pick<MergeCheck, 'tip' | 'baseTip'>): Promise<void>
    /** pushes the branch and opens a PR; returns its address */
    pr(sessionId: string, title: string, body: string): Promise<string>
    remove(sessionId: string, tip: string, lose: boolean): Promise<void>
  }
  /** the tray, the background mode and the quick entry window (main/background.ts, main/quick.ts) */
  background: {
    state(): Promise<BackgroundState>
    /** saves and registers a new quick entry shortcut ('' turns it off); rejects with the reason when it cannot be used */
    setQuickKey(key: string): Promise<BackgroundState>
    /** the quick entry window only: starts a new chat with this text */
    quickSubmit(input: { text: string; profileId: string; cwd: string; skydive?: boolean }): Promise<void>
    quickClose(): Promise<void>
    /** the quick entry window was shown again: clear and focus the box */
    onQuickShown(cb: (mode: 'chat' | 'skydive') => void): () => void
    /** like setQuickKey, for the shortcut that starts and stops Skydive */
    setSkydiveKey(key: string): Promise<BackgroundState>
    /** the Skydive bar's own window only */
    skydiveState(): Promise<SkydiveState | undefined>
    skydiveAct(act: SkydiveAct): Promise<void>
    skydiveSize(width: number, height: number): Promise<void>
    onSkydive(cb: (s: SkydiveState) => void): () => void
  }
  /** pictures, files and links of every conversation, for the Library page */
  /** what takes space and the cleanup of what has no reason to stay (main/housekeeping.ts); at the PC only */
  disk: {
    report(): Promise<import('./disk-care').DiskReport>
    /** the dry run: exactly what a cleanup would remove now */
    plan(): Promise<import('./disk-care').CareItem[]>
    log(): Promise<import('./disk-care').CareLog>
    /** removes those of `paths` that a new plan still lists */
    clean(paths: string[]): Promise<import('./disk-care').CareRun>
  }
  library: {
    list(): Promise<import('./library').Library>
    /** one picture of a conversation; `small` is a thumbnail for the grid. Null when it is no longer there. */
    image(sessionId: string, itemId: string, index: number, small?: boolean): Promise<string | null>
  }
  /** use Jolty from a paired phone (main/remote.ts) */
  remote: {
    status(): Promise<RemoteStatus>
    enable(on: boolean): Promise<RemoteStatus>
    /** the user's click on Repair: starts the server again when it stopped and puts the Tailscale address back */
    repair(): Promise<RemoteStatus>
    /** a one-time code and link for pairing a new phone */
    pair(): Promise<{ code: string; link?: string; minutes: number }>
    revoke(id: string): Promise<RemoteStatus>
    rename(id: string, name: string): Promise<RemoteStatus>
    /** stops the notifications of one phone; only its owner starts them, on the phone */
    quiet(id: string): Promise<RemoteStatus>
    /** the way a connected phone reaches this PC, and how fast */
    testLine(id: string): Promise<LineTest>
    /** drops every connected phone now; they stay paired */
    disconnect(): Promise<void>
    /** every phone loses the screen at once */
    stopScreen(): Promise<void>
    /** waking the PC from a phone while it is off: the agent's address and secret, and this PC's network cards */
    wakeStatus(): Promise<WakeStatus>
    wakeSet(url: string): Promise<WakeStatus>
    wakeTest(): Promise<WakeTest>
    /** what a paired phone keeps to wake the PC when it cannot reach it */
    wakeConfig(): Promise<WakeConfig | null>
    onChange(cb: () => void): () => void
    /** asked by a phone, about itself only */
    me(): Promise<{ id: string; name: string }>
    setMyName(name: string): Promise<{ id: string; name: string }>
    pushState(): Promise<PushState>
    pushSet(sub: { endpoint: string; p256dh: string; auth: string; origin: string }): Promise<PushState>
    pushOff(): Promise<void>
    pushTest(): Promise<void>
    testMine(): Promise<LineTest>
    /** a ticket for this phone's own home screen app, so it does not ask for a code (main/remote-handover.ts) */
    handover(): Promise<{ ticket: string; minutes: number }>
  }
}

export interface BackgroundState {
  keepInBackground: boolean
  startWithWindows: boolean
  /** only the installed app can start with Windows (a dev build would register node_modules' electron.exe) */
  canStartWithWindows: boolean
  quickKey: string
  /** the shortcut could not be registered (another program has it) */
  quickKeyBusy: boolean
  skydiveKey: string
  skydiveKeyBusy: boolean
  quickOpens: 'window' | 'background'
}
