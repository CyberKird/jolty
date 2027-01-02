import { execFile, spawn } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { shell } from 'electron'
import type {
  CanUseTool,
  EffortLevel,
  Options,
  PermissionMode as SdkPermissionMode,
  PermissionResult,
  PermissionUpdate,
  Query,
  SDKMessage,
  SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AccountStatus,
  Attachment,
  ChatItem,
  ExternalSession,
  LimitWindow,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  Profile,
  RateLimitSnapshot,
  SessionMeta
} from '@shared/types'
import { engineDir } from '@shared/types'
import { claudeEnv, claudeExecutable, prepareProfileDir } from '../runtime'
import { activeBrowserExe, BROWSER_ACT_TOOLS, BROWSER_BLOCKED_TOOLS, browserPrompt, BROWSER_READ_TOOLS, BROWSER_SERVER, pageHost } from '../browser'
import { claudeBrowserServer, claudeComputerServer, claudeJoltyServer, claudeSharedServers } from '../browser-mcp'
import { COMPUTER_SERVER, computerPrompt } from '../computer/names'
import { JOLTY_READ_TOOLS, JOLTY_SELF_TOOLS, JOLTY_SERVER, joltyToolsPrompt } from '../jolty-tools'
import { modelInfo } from '../local'
import { relayUrl } from '../thinking-proxy'
import { givesWay, lowSpawner } from './priority'
import { endpointEfforts, endpointThinking } from './thinking'
import { nanoCatalog } from '../nanogpt-catalog'
import { prettyModelName } from '@shared/model-names'
import { isNanoGptProfile, nanoEfforts, nanoName, nanoSummary } from '@shared/nanogpt'
import { editDiff, partialJsonString } from './partial-json'
import { TaskBoard } from '@shared/tasks'
import { ClaudeAgents, type TaskMessage } from './claude-agents'
import { cacheTtl, contextOf } from '@shared/resume-cost'
import { dataDir, getSecret, loadSettings, profileDir } from '../store'
import { emailIn } from '../signin-watch-core'
import { claudeToolDiffs, claudeToolTitle, toolResultImages, toolResultText, truncate } from './format'
import { learnNowRule } from '../learning'
import { COPY_RULE, IMAGE_RULE, LANGUAGE_RULE, PLAN_RULES, STEER_RULE, WRITING_RULES } from './prompt'
import { userInstructions } from './user-instructions'
import type { ConnectorInfo } from '@shared/connectors'
import { claudeConnectors, fromStatus, type RawStatus } from '../connectors'
import { alwaysFor, offFor } from '../connector-off'
import { editsOwnFile, OWN_FILE_NO, ownFileRules, SECRET_FILE_RULES, touchesSecretFile } from './secret-files'
import { ProfileProcesses } from './profile-processes'
import type { EngineDriver, EngineHost, EngineSession, OneShotOpts } from './types'
import { tr } from '@shared/i18n'
import { extraWindows, withIdleSession } from '@shared/limits'
import type { LimitHint } from '@shared/limit-stop'
import { defaultModels } from './account-default'
import { ACCOUNT_RETRY_MS, MODEL_LIST_HOLD_MS, mergeAccountModels, modelListStep, newestDefaultId, parseAccountModels, type AccountModel } from '@shared/claude-models'
import { SIDE_READ_ONLY } from '../side-chat'
import { askRule, DISMISSED, NOBODY_WATCHING, parseQuestions } from '../ask-user'
import { startsOwnTurn } from './auto-turn'
import { cutPoint } from '@shared/branch'
import { dropMarks, isSummary, loadMarks, mergeMarks, saveMarks, type Mark } from './claude-marks'
import { hooksTellAutoFromManual } from './compact-hooks'
import { EngineTimers, type EngineTimer } from './claude-timers'
import { autoCompactFor, claudeAutoCompact } from '@shared/autocompact'

type SdkModule = typeof import('@anthropic-ai/claude-agent-sdk')

/** One of the user's own prompts in Claude Code's history (tool results, commands and reminders left out). */
function isPrompt(m: { type: string; message: unknown; parent_tool_use_id: string | null }): boolean {
  if (m.type !== 'user' || m.parent_tool_use_id) return false
  const c = (m.message as { content?: unknown })?.content
  const blocks = Array.isArray(c) ? (c as { type?: string; text?: string }[]) : [{ type: 'text', text: String(c ?? '') }]
  if (blocks.some((b) => b.type === 'tool_result')) return false
  const text = blocks.find((b) => b.type === 'text')?.text?.trim() || ''
  return Boolean(text || blocks.some((b) => b.type === 'image')) && !text.startsWith('<') && !text.startsWith('/')
}
let sdkModule: Promise<SdkModule> | undefined
const loadSdk = (): Promise<SdkModule> => (sdkModule ??= import('@anthropic-ai/claude-agent-sdk'))

/** Even with every question switched off, these never run: they cannot be undone by a checkpoint. */
const NEVER_RUN = ['Bash(format:*)', 'Bash(diskpart:*)', 'Bash(reg delete:*)', 'Bash(git push --force:*)', 'Bash(git push -f:*)', 'Bash(rm -rf /:*)', 'Bash(rm -rf ~:*)', 'Bash(rm -rf C:*)', 'Bash(rm -rf $HOME:*)']

/** how long a chat may sit idle before its Claude Code process is stopped to free memory */
const IDLE_CLOSE_MS = 20 * 60_000

const MODE_MAP: Record<PermissionMode, SdkPermissionMode> = {
  auto: 'auto',
  ask: 'default',
  autoEdit: 'acceptEdits',
  plan: 'plan',
  project: 'acceptEdits',
  full: 'bypassPermissions'
}

/** limits of one model family: the account's other models go on */
const LIMIT_SCOPES: Record<string, string> = { seven_day_opus: 'Opus', seven_day_sonnet: 'Sonnet' }

const LIMIT_LABELS: Record<string, string> = {
  five_hour: '5 ore',
  seven_day: '7 zile',
  seven_day_opus: '7 zile (Opus)',
  seven_day_sonnet: '7 zile (Sonnet)',
  seven_day_oauth_apps: '7 zile (aplicații)',
  seven_day_overage_included: '7 zile (cu extra)',
  overage: 'Extra'
}

const APPEND_PROMPT = `You are running inside Jolty, a desktop app. ${LANGUAGE_RULE} ${WRITING_RULES} ${PLAN_RULES} ${STEER_RULE} ${COPY_RULE} ${IMAGE_RULE}`

function percent(u: number | null | undefined): number | undefined {
  if (u == null || !Number.isFinite(u) || u < 0) return undefined
  return u <= 1 ? u * 100 : u
}

function usagePercent(u: number | null | undefined): number | undefined {
  if (u == null || !Number.isFinite(u) || u < 0 || u > 100) return undefined
  return u
}

function toMs(t: number | string | null | undefined): number | undefined {
  if (t == null) return undefined
  if (typeof t === 'string') {
    const n = Date.parse(t)
    return Number.isNaN(n) ? undefined : n
  }
  return t < 1e12 ? t * 1000 : t
}

function userMessage(text: string, images: Attachment[], uuid?: string): SDKUserMessage {
  // the uuid ties Jolty's chat item to Claude Code's file checkpoint for that message
  const id = uuid ? { uuid: uuid as SDKUserMessage['uuid'] } : {}
  if (!images.length) return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, ...id }
  const content = [
    // a PDF is a document block (ask_model sends them; chat messages keep PDFs as files on disk)
    ...images.map((img) =>
      img.mime === 'application/pdf'
        ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: img.data! } }
        : { type: 'image' as const, source: { type: 'base64' as const, media_type: img.mime as 'image/png', data: img.data! } }
    ),
    { type: 'text' as const, text }
  ]
  return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...id }
}

const AGENT_TOOLS = new Set(['Agent', 'Task', 'Workflow'])
const DRAFT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

export const DESCRIBE_PROMPT =
  'Another AI model that cannot see images will work from your description instead of the image. ' +
  'Describe the image completely and precisely: transcribe ALL visible text exactly (code, error messages, numbers, labels), ' +
  'describe the layout and UI elements, colors, charts or diagrams and how the parts relate. Do not guess beyond what is visible. ' +
  'Answer with the description only.'

/** Async iterable fed by the UI: every pushed message becomes a new user turn. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiters: ((r: IteratorResult<SDKUserMessage>) => void)[] = []
  private closed = false

  push(text: string, images: Attachment[] = [], uuid?: string): void {
    const msg = userMessage(text, images, uuid)
    const w = this.waiters.shift()
    if (w) w({ value: msg, done: false })
    else this.items.push(msg)
  }

  close(): void {
    this.closed = true
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

function baseOptions(profile: Profile, cwd: string, model?: string): Options {
  const exe = claudeExecutable()
  const env = claudeEnv(profile, model)
  // Claude Code tells the server who is calling. Left unset, the SDK calls itself `sdk-ts`: a subscription says Jolty.
  if (profile.auth === 'subscription') env.CLAUDE_CODE_ENTRYPOINT = 'jolty'
  return {
    cwd,
    env,
    ...(exe ? { pathToClaudeCodeExecutable: exe } : {})
  }
}

/** Runs a short-lived Claude Code process to ask it something (models, usage) without a prompt. */
async function withProbe<T>(profile: Profile, fn: (q: Query) => Promise<T>, timeoutMs = 45000): Promise<T> {
  const sdk = await loadSdk()
  prepareProfileDir(profile)
  const input = new InputQueue()
  const q = sdk.query({ prompt: input, options: { ...baseOptions(profile, os.homedir()), settingSources: [] } })
  // drain messages so the process never blocks on a full pipe
  void (async () => {
    try {
      for await (const _ of q) void _
    } catch {
      // probe errors surface through fn()
    }
  })()
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      fn(q),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(tr("Claude Code nu a răspuns la timp"))), timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
    input.close()
    q.close()
  }
}

/** The usage endpoint is rate limited (429 + retry-after), so remember when we may ask again. */
const usageCooldown = new Map<string, number>()
/** 429s in a row per profile: the server's retry-after is often 0 (no information), so each refusal doubles the wait */
const usageRefusals = new Map<string, number>()
/** the last good answer per profile: the meter asks every 25-60 s while you work, but the server tolerates about one read a minute for long */
const usageCache = new Map<string, { at: number; limits: Record<string, unknown>; plan?: string }>()
const USAGE_MIN_GAP = 120e3
const USAGE_MAX_WAIT = 30 * 60e3
/** when Claude Code was last asked for the usage instead (a process start each time) */
const lastSdkProbe = new Map<string, number>()
const SDK_PROBE_GAP = 10 * 60e3
/**
 * Reads plan limits with this profile's OAuth token. The SDK usage probe can report no
 * limits even while this endpoint has data, and probing first may consume its rate limit.
 */
/** The subscription token Claude Code keeps for the profile; undefined while it is missing or expired (Claude Code refreshes it on its next run). */
function oauthCreds(profile: Profile): { accessToken: string; subscriptionType?: string } | undefined {
  try {
    const dir = profileDir(profile) ?? path.join(os.homedir(), '.claude')
    const creds = JSON.parse(fs.readFileSync(path.join(dir, '.credentials.json'), 'utf8')).claudeAiOauth as
      | { accessToken?: string; expiresAt?: number; subscriptionType?: string }
      | undefined
    if (!creds?.accessToken || (creds.expiresAt && Date.now() > creds.expiresAt - 60000)) return undefined
    return { accessToken: creds.accessToken, subscriptionType: creds.subscriptionType }
  } catch {
    return undefined
  }
}

/** The models this account can use, as the account itself lists them; empty when it cannot be read. */
async function readAccountModels(profile: Profile): Promise<AccountModel[]> {
  const creds = oauthCreds(profile)
  if (!creds) return []
  try {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      headers: { authorization: `Bearer ${creds.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20', 'anthropic-version': '2023-06-01' },
      signal: AbortSignal.timeout(15000)
    })
    return res.ok ? parseAccountModels(await res.json()) : []
  } catch {
    return []
  }
}

/** last list each account gave, kept on disk: an expiring token, a 429 or a dropped connection must not bring back the older models Claude Code knows */
const ACCOUNT_MODELS_FILE = 'account-models.json'
function rememberedAccountModels(): Record<string, AccountModel[]> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir(), ACCOUNT_MODELS_FILE), 'utf8')) as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).map(([id, list]) => [id, parseAccountModels({ data: list })]))
  } catch {
    return {}
  }
}

/** The account's list, or the last one it gave when it cannot be read now; `live` says which. */
async function accountModels(profile: Profile): Promise<{ models: AccountModel[]; live: boolean }> {
  const read = await readAccountModels(profile)
  const all = rememberedAccountModels()
  if (!read.length) return { models: all[profile.id] ?? [], live: false }
  try {
    all[profile.id] = read.map(({ id, display_name, created_at, line, capabilities }) => ({ id, display_name, created_at, line, capabilities }))
    fs.writeFileSync(path.join(dataDir(), ACCOUNT_MODELS_FILE), JSON.stringify(all))
  } catch {
    // a read-only data folder only loses the fallback
  }
  return { models: read, live: true }
}

/** per profile: the model a chat with nothing picked runs on, when the account has a newer one of the default line than Claude Code's own default.
 * Kept on disk too: a chat or a scheduled task that starts before this run has read the model list must not fall back to the older default. */
const defaults = defaultModels(() => path.join(dataDir(), 'account-default.json'))

/** Who the profile's login is: its account and organisation, as Claude Code's own profile call reports them. */
export async function claudeAccount(profile: Profile): Promise<{ accountUuid?: string; email?: string; orgUuid?: string } | undefined> {
  const creds = oauthCreds(profile)
  if (!creds) return undefined
  try {
    const res = await fetch('https://api.anthropic.com/api/oauth/profile', {
      headers: { authorization: `Bearer ${creds.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) return undefined
    const j = (await res.json()) as { account?: { uuid?: string; email?: string }; organization?: { uuid?: string } }
    return { accountUuid: j.account?.uuid, email: j.account?.email, orgUuid: j.organization?.uuid }
  } catch {
    return undefined
  }
}

async function oauthUsage(profile: Profile): Promise<{ limits?: Record<string, unknown>; plan?: string; cooldownMs?: number }> {
  const until = usageCooldown.get(profile.id)
  if (until && Date.now() < until) return { cooldownMs: until - Date.now() }
  const cached = usageCache.get(profile.id)
  if (cached && Date.now() - cached.at < USAGE_MIN_GAP) return { limits: cached.limits, plan: cached.plan }
  try {
    const creds = oauthCreds(profile)
    if (!creds) return {}
    const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { authorization: `Bearer ${creds.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(15000)
    })
    if (res.status === 429) {
      const refusals = (usageRefusals.get(profile.id) || 0) + 1
      usageRefusals.set(profile.id, refusals)
      const after = Math.min(USAGE_MAX_WAIT, Math.max((Number(res.headers.get('retry-after')) || 0) * 1000, 300e3 * 2 ** (refusals - 1)))
      usageCooldown.set(profile.id, Date.now() + after)
      return { cooldownMs: after }
    }
    if (!res.ok) return {}
    usageCooldown.delete(profile.id)
    usageRefusals.delete(profile.id)
    const limits = await res.json()
    if (!limits || typeof limits !== 'object' || Array.isArray(limits)) return {}
    usageCache.set(profile.id, { at: Date.now(), limits: limits as Record<string, unknown>, plan: creds.subscriptionType })
    return { limits: limits as Record<string, unknown>, plan: creds.subscriptionType }
  } catch {
    return {}
  }
}

// ---------------------------------------------------------------------------
// Mapping Claude Code messages to Jolty chat items
// ---------------------------------------------------------------------------
type Block = { type: string; [k: string]: unknown }

function contentBlocks(message: unknown): Block[] {
  const content = (message as { content?: unknown })?.content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return Array.isArray(content) ? (content as Block[]) : []
}

function toolItem(block: Block, status: 'running' | 'done' | 'error'): ChatItem {
  const name = String(block.name)
  const input = (block.input ?? {}) as Record<string, unknown>
  return {
    kind: 'tool',
    id: String(block.id),
    name,
    title: claudeToolTitle(name, input),
    status,
    command: name === 'Bash' ? String(input.command ?? '') : undefined,
    input,
    diffs: claudeToolDiffs(name, input)
  }
}

/** Converts a stored Claude Code transcript into chat items. */
export function claudeHistoryItems(messages: { type: string; uuid: string; message: unknown; parent_tool_use_id?: string | null }[]): ChatItem[] {
  const items: ChatItem[] = []
  const tools = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()
  for (const m of messages) {
    if (m.parent_tool_use_id) continue
    const blocks = contentBlocks(m.message)
    blocks.forEach((b, i) => {
      if (m.type === 'user') {
        if (b.type === 'text' && String(b.text ?? '').trim()) items.push({ kind: 'user', id: `${m.uuid}:${i}`, text: String(b.text) })
        if (b.type === 'tool_result') {
          const t = tools.get(String(b.tool_use_id))
          if (t) {
            t.status = b.is_error ? 'error' : 'done'
            t.output = truncate(toolResultText(b.content))
            t.images = toolResultImages(b.content)
          }
        }
      } else if (m.type === 'assistant') {
        if (b.type === 'text' && String(b.text ?? '').trim()) items.push({ kind: 'assistant', id: `${m.uuid}:${i}`, text: String(b.text) })
        if (b.type === 'tool_use') {
          const t = toolItem(b, 'done') as Extract<ChatItem, { kind: 'tool' }>
          tools.set(t.id, t)
          items.push(t)
        }
      }
    })
  }
  return items
}

// ---------------------------------------------------------------------------
// Live session
// ---------------------------------------------------------------------------
interface Pending {
  resolve: (r: PermissionResult) => void
  input: Record<string, unknown>
  suggestions?: PermissionUpdate[]
  /** set for page actions: "always" then means this site, not the whole tool */
  site?: string
}

type McpServers = NonNullable<Options['mcpServers']>

class ClaudeSession implements EngineSession {
  private q?: Query
  private starting?: Promise<void>
  private input = new InputQueue()
  private pending = new Map<string, Pending>()
  /** the site the browser tab is on, and the sites where the user already allowed page actions in this chat */
  private browserSite?: string
  private trustedSites = new Set<string>()
  private currentMsgId = ''
  private blockN = 0
  private streamed = new Map<number, string>()
  private drafts = new Map<number, { id: string; name: string; json: string; last: number }>()
  private tools = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()
  private board = new TaskBoard()
  /** the agents this chat started, followed on the call of each */
  private writing = new Map<number, { item: Extract<ChatItem, { kind: 'tool' }>; json: string }>()
  private agents = new ClaudeAgents((item) => this.host.emit({ type: 'item', sessionId: this.meta.id, item }))

  restorePlan(items: ChatItem[]): void {
    this.board.replay(items)
  }
  private contextWindow?: number
  private contextUsed = 0
  /** when the last call to the model ended, and how long the provider said it keeps the conversation cached */
  private calledAt = 0
  private cacheTtl?: number
  /** output tokens of the turn: finished model messages, and the one that just reported its count */
  private turnOut = 0
  private msgOut = 0
  private lastCost = 0
  /** a turn is under way: a message sent now lands mid-turn */
  private turn = false
  // task id -> running in the background; the result of a turn arrives while a background command still runs
  private tasks = new Map<string, boolean>()
  private timers = new EngineTimers()
  private idleTimer?: NodeJS.Timeout
  /** a chat nobody uses still holds a Claude Code process and its tool servers in memory: after a while with nothing running it is stopped, and the next message starts it again on the same conversation (resume) */
  private closeTimer?: NodeJS.Timeout
  /** the model set a timer or a monitor inside this process: stopping the process would drop it, so it stays */
  private keepAlive = false
  /** a compaction started ahead of the next message (compactAhead); `joined`: the user wrote since, so the chat shows as working */
  private early?: { done: Promise<void>; end: () => void; joined: boolean }
  /** once per answer: one that failed is left for the engine to do at the next message */
  private earlyTried = false
  /** Stop was pressed since the last message: a send still starting the process must not push its text */
  private stopRequested = false
  /** messages of the user Claude Code has not taken yet (their ids); it says so itself (command_lifecycle) */
  private waiting = new Set<string>()
  /** this Claude Code tells what it does with each message; an older one, chosen by the user, does not */
  private tellsWhenRead = false
  private limitWindows = new Map<string, LimitWindow>()
  /** the connectors denied when the process started: a denied one can come back only in a new process */
  private denied: string[] = []
  /** the connector list changed in a way the running process cannot follow: it is closed as soon as nothing runs in it */
  private mcpRestart = false
  /** the user's instructions the process started with: after a change it starts again, like for the connectors */
  private instructions = ''
  /** the autocompact size the process started with: Claude Code reads it only then */
  private compactWindow?: number
  /** closed only to start again for the message being sent */
  private replaced?: Query
  private lastStatus?: ConnectorInfo[]
  /** the MCP servers Jolty gave the process: all of them, and the ones named in a setMcpServers call (only those can be taken away again) */
  private given: McpServers = {}
  private named: McpServers = {}
  private serversTurn: Promise<unknown> = Promise.resolve()
  /** the last answer of the turn was "out of usage", and what the server said about the limit */
  private limited = false
  private rejected?: LimitHint

  constructor(
    readonly meta: SessionMeta,
    private profile: Profile,
    private host: EngineHost,
    /** notes the ids of the history before a compaction hides them (claude-marks.ts) */
    private note: () => Promise<void> = async () => undefined
  ) {}

  private async ensureStarted(): Promise<void> {
    if (this.q) return
    if (this.starting) return this.starting
    this.starting = this.startQuery()
    try {
      await this.starting
    } finally {
      this.starting = undefined
    }
  }

  private async startQuery(): Promise<void> {
    const sdk = await loadSdk()
    prepareProfileDir(this.profile)
    const canUseTool: CanUseTool = (toolName, input, opts) => this.ask(toolName, input, opts)
    this.denied = offFor(this.meta)
    this.mcpRestart = false
    this.instructions = userInstructions()
    this.compactWindow = this.compacting().autoCompactWindow
    this.given = this.mcpServers()
    this.named = {}
    const options: Options = {
      ...baseOptions(this.profile, engineDir(this.meta), this.meta.model),
      // nothing picked: the newest model of the default line, not the older one this Claude Code release defaults to
      model: this.meta.model || (this.profile.auth === 'subscription' ? defaults.get(this.profile.id) : undefined) || undefined,
      // third-party endpoints only get what their provider documents (see thinking.ts)
      ...(this.profile.auth === 'endpoint' ? endpointThinking(this.meta.effort, this.profile) : this.meta.effort ? { effort: this.meta.effort as EffortLevel } : {}),
      // newer models omit thinking text by default; a summary lets the reasoning row open onto something
      // Claude Code drops the thinking text of every provider unless it is asked for a summary (checked on NanoGPT 2026-12-18), so every engine profile gets it
      extraArgs: { 'thinking-display': 'summarized' },
      permissionMode: this.sdkMode(this.meta.permissionMode),
      // Claude Code refuses this flag when run as root, so only pass it when it is actually needed.
      allowDangerouslySkipPermissions: this.meta.permissionMode === 'full',
      resume: this.meta.engineSessionId,
      includePartialMessages: true,
      // the words of the agents it starts, for their cards (without it only their tool calls come)
      forwardSubagentText: true,
      // a backup before every edit, so any message can be undone with rewind()
      enableFileCheckpointing: true,
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code', append: [APPEND_PROMPT, this.unattended ? NOBODY_WATCHING : askRule('AskUserQuestion'), joltyToolsPrompt(), this.meta.temporary || loadSettings().learningLoop === false ? '' : learnNowRule('claude'), this.meta.browser ? browserPrompt() : '', this.meta.computer ? computerPrompt() : '', this.instructions].filter(Boolean).join(' ') },
      mcpServers: this.given,
      // a scheduled run or a job of a lead session has nobody to answer: it decides on its own
      disallowedTools: [...(this.unattended ? ['AskUserQuestion'] : []), ...BROWSER_BLOCKED_TOOLS.map((t) => `mcp__${BROWSER_SERVER}__${t}`)],
      settings: {
        // a denied server of any scope (user, project, plugin, account) is never started: no process, no tools
        ...(this.denied.length ? { deniedMcpServers: this.denied.map((serverName) => ({ serverName })) } : {}),
        ...this.compacting(),
        permissions: {
          ask: [...(loadSettings().protectSecretFiles !== false ? SECRET_FILE_RULES : []), ...ownFileRules(dataDir())],
          ...(this.meta.permissionMode === 'full' ? { deny: NEVER_RUN } : {})
        }
      },
      canUseTool,
      stderr: (d) => {
        if (process.env.JOLTY_DEBUG) console.error('[claude]', d)
      }
    }
    // an endpoint goes through the local relay: it keeps tool search working on gateways that reject
    // Claude Code's deferred tools, and turns thinking off (a field Claude Code does not send) when asked
    if (this.profile.auth === 'endpoint' && this.profile.baseUrl) {
      options.env = { ...options.env, ANTHROPIC_BASE_URL: await relayUrl(this.profile.baseUrl, this.meta.effort === 'off') }
    }
    const low = givesWay(this.meta) ? lowSpawner(options.stderr) : undefined
    if (low) options.spawnClaudeCodeProcess = low.spawn
    this.input = new InputQueue()
    this.keepAlive = false
    this.q = sdk.query({ prompt: this.input, options })
    void this.pump(this.q, low?.errors)
    void this.liftDisabled()
  }

  private async pump(q: Query, errors?: () => string): Promise<void> {
    try {
      for await (const m of q) this.onMessage(m)
      if (!this.gone(q)) this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'idle' })
    } catch (err) {
      if (this.gone(q)) return
      const said = errors?.()
      const message = (err instanceof Error ? err.message : String(err)) + (said ? `. stderr: ${said}` : '')
      this.notice(message, 'error')
      this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'error', error: message })
    } finally {
      if (this.gone(q)) return
      if (this.q === q) this.q = undefined
      this.turn = false
      this.tasks.clear()
      this.timers.clear()
      this.agents.end()
      this.waiting.clear()
      // closed under a compaction started ahead (another effort on an endpoint, the chat removed): nothing else would take its card away
      if (this.early && !this.early.joined) this.host.emit({ type: 'compacting', sessionId: this.meta.id, active: false, stopped: true })
      this.endEarly()
      clearTimeout(this.idleTimer)
    }
  }

  /** Another process has taken this one's place: its end says nothing about the turn that runs now. */
  private gone(q: Query): boolean {
    return this.replaced === q || (this.q !== undefined && this.q !== q)
  }

  private armClose(): void {
    if (this.restartForConnectors()) return
    clearTimeout(this.closeTimer)
    this.closeTimer = setTimeout(() => {
      if (this.q && !this.turn && !this.backgroundRunning() && !this.pending.size && !this.keepAlive) void this.close()
    }, IDLE_CLOSE_MS)
  }

  private backgroundRunning(): boolean {
    return [...this.tasks.values()].some(Boolean)
  }

  beside(now: number): { turn: boolean; background: boolean; timers: EngineTimer[] } {
    return { turn: this.turn, background: this.backgroundRunning(), timers: this.q ? this.timers.list(now) : [] }
  }

  private taskEnded(id: string): void {
    this.tasks.delete(id)
    if (this.turn || this.backgroundRunning()) return
    // the end of a background command normally starts a turn that reports it; if none starts, stop showing live
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (!this.turn && !this.backgroundRunning()) this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'idle' })
      this.armClose()
    }, 15000)
  }

  private notice(text: string, level: 'info' | 'warn' | 'error'): void {
    this.host.emit({ type: 'item', sessionId: this.meta.id, item: { kind: 'notice', id: randomUUID(), text, level } })
  }

  /**
   * A turn Claude Code starts on its own (the report after a background command or agent ends) never goes
   * through send(): mark it running when its first output arrives, so the chat stays in Live while it works.
   */
  private autoTurn(m: SDKMessage): void {
    if (!startsOwnTurn(m, { turn: this.turn, stopping: this.stopRequested })) return
    this.turn = true
    clearTimeout(this.idleTimer)
    clearTimeout(this.closeTimer)
    this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'running' })
  }

  /** The model has these messages. */
  private taken(ids: string[]): void {
    for (const id of ids) if (this.waiting.delete(id)) this.host.emit({ type: 'delivery', sessionId: this.meta.id, itemId: id, state: 'read' })
  }

  /** What Claude Code does with one message: queued, started (it goes to the model), completed or cancelled. */
  private lifecycle(m: { command_uuid?: string; state?: string }): void {
    this.tellsWhenRead = true
    const id = String(m.command_uuid ?? '')
    if (m.state === 'started' && this.waiting.has(id)) {
      clearTimeout(this.idleTimer)
      this.taken([id])
    } else if (m.state === 'completed' || m.state === 'cancelled') this.waiting.delete(id)
  }

  private onMessage(m: SDKMessage): void {
    const sid = this.meta.id
    // not in the SDK's types yet
    if ((m as { type: string }).type === 'command_lifecycle') return this.lifecycle(m as { command_uuid?: string; state?: string })
    this.autoTurn(m)
    switch (m.type) {
      case 'system': {
        if (m.subtype === 'init') {
          this.meta.engineSessionId = m.session_id
          // keep the id the picker offered (an alias like "sonnet"); the resolved name matches no picker row and shows as the first model
          this.meta.model = this.meta.model || m.model
          this.host.emit({ type: 'meta', sessionId: sid, meta: this.meta })
        } else if (m.subtype === 'task_progress') {
          this.agents.task(m as unknown as TaskMessage)
        } else if (m.subtype === 'task_started') {
          this.agents.task(m as unknown as TaskMessage)
          if (!m.ambient && !m.skip_transcript) this.tasks.set(m.task_id, Boolean(m.is_backgrounded))
        } else if (m.subtype === 'task_updated') {
          this.agents.task(m as unknown as TaskMessage)
          if (m.patch.is_backgrounded !== undefined && this.tasks.has(m.task_id)) this.tasks.set(m.task_id, m.patch.is_backgrounded)
          if (m.patch.status && ['completed', 'failed', 'killed'].includes(m.patch.status)) this.taskEnded(m.task_id)
        } else if (m.subtype === 'task_notification') {
          this.agents.task(m as unknown as TaskMessage)
          this.taskEnded(m.task_id)
        } else if (m.subtype === 'api_retry') {
          this.notice(tr("Serverul nu răspunde, reîncerc..."), 'warn')
        } else if (m.subtype === 'status') {
          // a compaction it starts by itself says every half a minute how much of the summary is written (not in the SDK's types yet)
          const chars = (m as { compact_output_chars?: unknown }).compact_output_chars
          if (m.status === 'compacting' && !(typeof chars === 'number' && chars > 0)) void this.note()
          if (m.status === 'compacting') this.host.emit({ type: 'compacting', sessionId: sid, active: true, ...(typeof chars === 'number' && chars > 0 ? { chars } : {}) })
          else if (m.compact_result) this.host.emit({ type: 'compacting', sessionId: sid, active: false, ...(m.compact_result === 'failed' ? (this.stopRequested ? { stopped: true } : { failed: true }) : {}) })
        } else if (m.subtype === 'compact_boundary') {
          const { pre_tokens: before, post_tokens: after } = m.compact_metadata
          this.host.emit({ type: 'compacting', sessionId: sid, active: false, before, after })
          if (after) {
            // a compaction has no assistant message: the meter would keep showing the size from before it
            this.contextUsed = after
            this.host.emit({ type: 'context', sessionId: sid, used: this.contextUsed, window: this.contextWindow })
          }
        }
        return
      }
      case 'stream_event': {
        if (m.parent_tool_use_id) return
        const ev = m.event as { type: string; index?: number; message?: { id: string }; content_block?: Block; delta?: Record<string, unknown>; usage?: { output_tokens?: number } }
        if (ev.type === 'message_delta' && typeof ev.usage?.output_tokens === 'number') {
          this.msgOut = ev.usage.output_tokens
          this.host.emit({ type: 'turnOut', sessionId: sid, out: this.turnOut + this.msgOut })
        } else if (ev.type === 'message_start' && ev.message) {
          this.turnOut += this.msgOut
          this.msgOut = 0
          clearTimeout(this.idleTimer)
          if (!this.tellsWhenRead) this.taken([...this.waiting])
          this.limited = false
          this.currentMsgId = ev.message.id
          this.blockN = 0
          this.streamed.clear()
          this.drafts.clear()
          this.dropWriting()
        } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use' && ev.index !== undefined) {
          const name = String(ev.content_block.name)
          if (DRAFT_TOOLS.has(name)) this.drafts.set(ev.index, { id: String(ev.content_block.id), name, json: '', last: 0 })
          // the call of an agent comes whole only once its prompt is written, which takes a while: its card is there from the first byte
          else if (AGENT_TOOLS.has(name)) this.writeAgent(ev.index, toolItem({ type: 'tool_use', id: ev.content_block.id, name, input: {} }, 'running') as Extract<ChatItem, { kind: 'tool' }>, '')
        } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'input_json_delta' && ev.index !== undefined) {
          const w = this.writing.get(ev.index)
          if (w) return this.writeAgent(ev.index, w.item, w.json + String(ev.delta.partial_json ?? ''))
          const d = this.drafts.get(ev.index)
          if (!d) return
          d.json += String(ev.delta.partial_json ?? '')
          if (Date.now() - d.last > 60) {
            d.last = Date.now()
            this.emitDraft(d, false)
          }
        } else if (ev.type === 'content_block_stop' && ev.index !== undefined && this.drafts.has(ev.index)) {
          this.emitDraft(this.drafts.get(ev.index)!, true)
          this.drafts.delete(ev.index)
        } else if (ev.type === 'content_block_start' && ev.content_block && ev.index !== undefined) {
          const kind = ev.content_block.type === 'text' ? 'assistant' : ev.content_block.type === 'thinking' ? 'reasoning' : undefined
          if (!kind) return
          const id = `${this.currentMsgId}:${ev.index}`
          this.streamed.set(ev.index, id)
          this.host.emit({ type: 'item', sessionId: sid, item: { kind, id, text: '' } })
        } else if (ev.type === 'content_block_delta' && ev.delta && ev.index !== undefined) {
          const id = this.streamed.get(ev.index)
          if (!id) return
          if (ev.delta.type === 'text_delta') this.host.emit({ type: 'delta', sessionId: sid, itemId: id, kind: 'assistant', delta: String(ev.delta.text ?? '') })
          if (ev.delta.type === 'thinking_delta') this.host.emit({ type: 'delta', sessionId: sid, itemId: id, kind: 'reasoning', delta: String(ev.delta.thinking ?? '') })
        }
        return
      }
      case 'assistant': {
        if (m.parent_tool_use_id) return this.agents.message(m.parent_tool_use_id, m.message)
        {
          // each request's input is the whole conversation so far: that is what fills the context
          const u = m.message.usage
          if (u) {
            this.contextUsed = contextOf(u)
            this.calledAt = Date.now()
            this.cacheTtl = cacheTtl(u) ?? this.cacheTtl
          }
        }
        const msgId = this.currentMsgId || (m.message as { id?: string }).id || m.uuid
        // each streamed assistant frame carries one block: its position is a running count, not contentBlocks' local index
        const inStream = Boolean(this.currentMsgId)
        const blocks = contentBlocks(m.message)
        // a request the provider refused comes with the code "unknown": the words of the answer are the error
        const refusal = m.error === 'unknown' ? blocks.filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n').trim() : ''
        blocks.forEach((b, i) => {
          const id = `${msgId}:${inStream ? this.blockN + i : i}`
          if (b.type === 'text' && refusal) return
          if (b.type === 'text') this.host.emit({ type: 'item', sessionId: sid, item: { kind: 'assistant', id, text: String(b.text ?? '') } })
          else if (b.type === 'thinking' && String(b.thinking ?? '').trim()) this.host.emit({ type: 'item', sessionId: sid, item: { kind: 'reasoning', id, text: String(b.thinking) } })
          else if (b.type === 'tool_use') {
            const t = toolItem(b, 'running') as Extract<ChatItem, { kind: 'tool' }>
            for (const [k, w] of this.writing) if (w.item.id === t.id) this.writing.delete(k)
            this.tools.set(t.id, t)
            this.agents.call(t)
            this.host.emit({ type: 'item', sessionId: sid, item: t })
            if (/^(CronCreate|ScheduleWakeup|Monitor)$/.test(t.name)) this.keepAlive = true
            const todos = (b.input as { todos?: unknown[] })?.todos
            if (t.name === 'TodoWrite' && Array.isArray(todos)) {
              this.board.todos(todos)
              this.host.emit({ type: 'plan', sessionId: sid, steps: this.board.steps() })
            } else if (t.name === 'TaskUpdate') {
              this.board.updated(b.input)
              this.host.emit({ type: 'plan', sessionId: sid, steps: this.board.steps() })
            }
          }
        })
        if (inStream) this.blockN += blocks.length
        // a server that is only busy says "rate_limit" too; the account's own limit is another matter
        if (m.error === 'rate_limit' || m.error === 'billing_error') this.limited = !blocks.some((b) => /not your usage limit/i.test(String(b.text ?? '')))
        if (m.error) this.notice(refusal || tr("Eroare Claude: {error}", { error: m.error }), 'error')
        return
      }
      case 'user': {
        if (m.parent_tool_use_id) return
        for (const b of contentBlocks(m.message)) {
          if (b.type !== 'tool_result') continue
          const t = this.tools.get(String(b.tool_use_id))
          if (!t) continue
          t.status = b.is_error ? 'error' : 'done'
          t.output = truncate(toolResultText(b.content))
          t.images = toolResultImages(b.content)
          this.agents.answered(t)
          if (!b.is_error) this.timers.done(t, t.output, Date.now())
          if (t.name.startsWith(`mcp__${BROWSER_SERVER}__`) && /Page URL:/.test(t.output)) this.browserSite = pageHost(t.output)
          this.host.emit({ type: 'item', sessionId: sid, item: t })
          // the new task list tools: ids only exist once TaskCreate has answered
          if (!b.is_error && (t.name === 'TaskCreate' || t.name === 'TaskList')) {
            if (t.name === 'TaskCreate') this.board.created(t.input, m.tool_use_result, toolResultText(b.content))
            else this.board.listed(m.tool_use_result)
            this.host.emit({ type: 'plan', sessionId: sid, steps: this.board.steps() })
          }
          this.tools.delete(t.id)
        }
        return
      }
      case 'result': {
        this.dropWriting()
        this.currentMsgId = ''
        this.blockN = 0
        {
          const windows = Object.values((m as { modelUsage?: Record<string, { contextWindow?: number }> }).modelUsage || {}).map((x) => x.contextWindow || 0)
          if (windows.length) this.contextWindow = Math.max(...windows) || this.contextWindow
          if (this.contextUsed) this.host.emit({ type: 'context', sessionId: sid, used: this.contextUsed, window: this.contextWindow, at: this.calledAt || undefined, ttl: this.cacheTtl })
        }
        const u = m.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
        // total_cost_usd grows over the life of the process; keep only this turn's share.
        const cost = m.total_cost_usd >= this.lastCost ? m.total_cost_usd - this.lastCost : m.total_cost_usd
        this.lastCost = m.total_cost_usd
        this.host.recordUsage({
          profileId: this.profile.id,
          engine: 'claude',
          model: this.meta.model || 'necunoscut',
          inputTokens: u?.input_tokens ?? 0,
          outputTokens: u?.output_tokens ?? 0,
          cacheReadTokens: u?.cache_read_input_tokens ?? 0,
          cacheWriteTokens: u?.cache_creation_input_tokens ?? 0,
          costUsd: cost,
          ts: Date.now(),
          sessionId: sid
        })
        if (m.subtype !== 'success' && !this.stopRequested) this.notice(`Claude s-a oprit: ${m.subtype}`, 'warn')
        this.turnOut = this.msgOut = 0
        const early = this.early
        this.endEarly()
        if (this.limited && !this.stopRequested && !(early && !early.joined)) this.host.limitHit?.(sid, this.rejected ?? {})
        this.limited = false
        // a message written meanwhile (during a compaction, or while the last words came) starts the next turn at once: the chat goes
        // on, it does not say "done" for a moment in between
        if (this.waiting.size && this.tellsWhenRead && !this.stopRequested) {
          clearTimeout(this.idleTimer)
          this.idleTimer = setTimeout(() => {
            this.turn = false
            this.host.emit({ type: 'status', sessionId: sid, status: 'idle' })
            this.armClose()
          }, 15000)
          return
        }
        this.turn = false
        // it ran while the chat was idle, and still is: nothing ended that anyone should be told about
        if (early && !early.joined) return this.armClose()
        // a command left running in the background keeps the chat live until it ends
        if (!this.backgroundRunning()) this.host.emit({ type: 'status', sessionId: sid, status: 'idle' })
        this.armClose()
        return
      }
      case 'rate_limit_event': {
        const info = m.rate_limit_info
        const key = info.rateLimitType || 'five_hour'
        const used = percent(info.utilization)
        if (used !== undefined) this.limitWindows.set(key, { label: LIMIT_LABELS[key] || key, usedPercent: used, resetsAt: toMs(info.resetsAt) })
        // this chat remembers the windows it saw; one that has ended is not sent again with its old percentage
        for (const [k, w] of this.limitWindows) if (w.resetsAt && w.resetsAt <= Date.now()) this.limitWindows.delete(k)
        this.host.recordLimits({
          profileId: this.profile.id,
          windows: [...this.limitWindows.values()],
          note: info.status === 'rejected' ? tr("Limita abonamentului a fost atinsă") : undefined,
          updatedAt: Date.now()
        })
        this.rejected = info.status === 'rejected' ? { resetsAt: toMs(info.resetsAt), window: LIMIT_LABELS[key], ...(LIMIT_SCOPES[key] ? { scope: LIMIT_SCOPES[key] } : {}) } : undefined
        if (info.status === 'rejected') this.notice(tr("Ai atins limita abonamentului Claude pentru acest profil."), 'error')
        return
      }
      default:
        return
    }
  }

  /** The call of an agent as it is being written: its name shows as soon as it is known. */
  private writeAgent(index: number, item: Extract<ChatItem, { kind: 'tool' }>, json: string): void {
    const description = partialJsonString(json, 'description')
    const was = (item.input as { description?: string }).description
    const next = description && description !== was ? { ...item, title: claudeToolTitle(item.name, { description }), input: { description } } : item
    this.writing.set(index, { item: next, json })
    if (next !== item || !json) this.host.emit({ type: 'item', sessionId: this.meta.id, item: { ...next, agent: { now: tr("Îi scrie sarcina…") } } })
  }

  /** A call that was begun and never finished (the answer was cut and asked for again): it started nobody. */
  private dropWriting(): void {
    for (const { item } of this.writing.values()) this.host.emit({ type: 'item', sessionId: this.meta.id, item: { ...item, status: 'error', agent: { state: 'stopped', now: undefined } } })
    this.writing.clear()
  }

  private emitDraft(d: { id: string; name: string; json: string }, done: boolean): void {
    const path = partialJsonString(d.json, 'file_path') || partialJsonString(d.json, 'notebook_path')
    const content =
      d.name === 'Write' ? partialJsonString(d.json, 'content') : d.name === 'NotebookEdit' ? partialJsonString(d.json, 'new_source') : editDiff(d.json)
    this.host.emit({ type: 'draft', sessionId: this.meta.id, toolId: d.id, name: d.name, path, content: content ?? '', done })
  }

  private get unattended(): boolean {
    return Boolean(this.meta.parentId || this.meta.scheduled)
  }

  /** AskUserQuestion: the card in the chat, its answers go back as the tool's `answers` */
  private async question(input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    const questions = parseQuestions(input)
    if (this.unattended || !this.host.askUser) return { behavior: 'deny', message: NOBODY_WATCHING }
    if (!questions) return { behavior: 'deny', message: 'Each question needs a question text and at least 2 options with a label.' }
    const answers = await this.host.askUser(this.meta.id, questions, signal)
    if (this.stopRequested) return { behavior: 'deny', message: tr("Cererea a fost anulată.") }
    if (!answers) return { behavior: 'deny', message: DISMISSED }
    return { behavior: 'allow', updatedInput: { ...input, answers } }
  }

  private ask(toolName: string, input: Record<string, unknown>, opts: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    // a tool that Claude Code still asks about while Stop is winding the turn down does not run
    if (this.stopRequested) return Promise.resolve({ behavior: 'deny', message: tr("Cererea a fost anulată.") })
    if (toolName === 'AskUserQuestion') return this.question(input, opts.signal)
    // the settings a model may only change with the user's click are not changed by writing their file either
    if (editsOwnFile(toolName, input, dataDir())) return Promise.resolve({ behavior: 'deny', message: OWN_FILE_NO })
    // "Ask before touching secret files" is off: a session started while it was on still has the rules, so they are answered here.
    // In "No questions" nothing else can ask (bypassPermissions only stops for the rules), so a turned-off setting means no card.
    if (loadSettings().protectSecretFiles === false && (this.meta.permissionMode === 'full' || touchesSecretFile(input))) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    // reading pages is not an action on the user's behalf: only Manual mode asks for it
    const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(toolName) || []
    // these ask the user themselves, with a card that says exactly what changes (model-changes.ts): never two questions for one change
    if (server === JOLTY_SERVER && JOLTY_SELF_TOOLS.includes(tool)) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    // computer use: outside Manual mode the server itself asks the user, per application, the same for every engine
    if (server === COMPUTER_SERVER && this.meta.permissionMode !== 'ask') return Promise.resolve({ behavior: 'allow', updatedInput: input })
    const reads = (server === BROWSER_SERVER && BROWSER_READ_TOOLS.includes(tool)) || (server === JOLTY_SERVER && JOLTY_READ_TOOLS.includes(tool))
    if (reads && this.meta.permissionMode !== 'ask') {
      return Promise.resolve({ behavior: 'allow', updatedInput: input })
    }
    // plan mode already lets reads through without asking: whatever still asks would change something
    if (this.meta.sideOf) return Promise.resolve({ behavior: 'deny', message: SIDE_READ_ONLY })
    const acts = server === BROWSER_SERVER && BROWSER_ACT_TOOLS.includes(tool) && this.meta.permissionMode !== 'ask'
    const trust = loadSettings().siteTrust || 'site'
    if (acts && trust === 'free') return Promise.resolve({ behavior: 'allow', updatedInput: input })
    const site = acts && trust === 'site' ? this.browserSite : undefined
    if (site && this.trustedSites.has(site)) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    const id = randomUUID()
    const detail = toolName === 'Bash' ? String(input.command ?? '') : toolName === 'ExitPlanMode' ? undefined : truncate(JSON.stringify(input, null, 2), 4000)
    this.host.emit({
      type: 'permission',
      sessionId: this.meta.id,
      request: {
        id,
        ...(opts.agentID ? { agent: opts.agentID } : {}),
        toolName,
        title: opts.title || claudeToolTitle(toolName, input),
        detail,
        diffs: claudeToolDiffs(toolName, input),
        plan: toolName === 'ExitPlanMode' ? String(input.plan ?? '') : undefined,
        canAllowForSession: Boolean(site || opts.suggestions?.length),
        sessionLabel: site ? tr("Mereu pe {site}", { site }) : undefined
      }
    })
    return new Promise((resolve) => {
      this.pending.set(id, { resolve, input, suggestions: opts.suggestions, site })
      opts.signal.addEventListener('abort', () => {
        if (!this.pending.delete(id)) return
        this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId: id })
        resolve({ behavior: 'deny', message: tr("Cererea a fost anulată.") })
      })
    })
  }

  respond(requestId: string, decision: PermissionDecision): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId })
    if (decision === 'deny') p.resolve({ behavior: 'deny', message: tr("Utilizatorul a refuzat această acțiune.") })
    else if (decision === 'allowSession' && p.site) {
      this.trustedSites.add(p.site)
      p.resolve({ behavior: 'allow', updatedInput: p.input })
    } else if (decision === 'allowSession') p.resolve({ behavior: 'allow', updatedInput: p.input, updatedPermissions: p.suggestions })
    else p.resolve({ behavior: 'allow', updatedInput: p.input })
  }

  async send(text: string, images: Attachment[] = [], clientId?: string): Promise<void> {
    this.stopRequested = false
    if (this.restartForConnectors()) {
      this.replaced = this.q
      await this.close()
    }
    clearTimeout(this.closeTimer)
    await this.ensureStarted()
    if (this.stopRequested) {
      this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'idle' })
      return
    }
    // a compaction under way ahead of this message is not a turn: the message goes right after it, as it would have after the engine's own
    if (this.early) this.early.joined = true
    this.earlyTried = false
    const mid = this.turn && !this.early
    if (!mid) this.turnOut = this.msgOut = 0
    this.turn = true
    this.host.emit({ type: 'status', sessionId: this.meta.id, status: 'running' })
    if (clientId) this.waiting.add(clientId)
    this.input.push(text, images, clientId)
    // sent during a turn: a long command would hold the message until it ends, so it moves to the
    // background (Ctrl+B in Claude Code) and keeps running while the model reads the message
    if (mid && (await this.q?.backgroundTasks().catch(() => false))) {
      this.notice(tr("Comanda care rula continuă în fundal; mesajul tău intră acum."), 'info')
    }
  }

  /** `cliId`: Claude Code's own id for the message (it does not keep the one Jolty sends) */
  async rewind(cliId: string, dryRun = false): Promise<{ files: string[]; insertions: number; deletions: number }> {
    await this.ensureStarted()
    // only a dry run reports what changes, so the real rewind returns the preview's numbers
    const preview = await this.q!.rewindFiles(cliId, { dryRun: true })
    if (!preview.canRewind) throw new Error(preview.error || tr("Nu există o copie a fișierelor pentru acest mesaj (de exemplu, a fost trimis înainte de actualizarea Jolty)."))
    if (!dryRun) {
      const r = await this.q!.rewindFiles(cliId)
      if (!r.canRewind) throw new Error(r.error || tr("Claude Code nu a putut readuce fișierele."))
    }
    return { files: preview.filesChanged || [], insertions: preview.insertions || 0, deletions: preview.deletions || 0 }
  }

  async interrupt(): Promise<void> {
    this.stopRequested = true
    this.waiting.clear()
    // answered now: the abort signal of a pending request only reaches us once Claude Code gets to it
    for (const id of [...this.pending.keys()]) this.respond(id, 'deny')
    await this.q?.interrupt()
  }

  async compact(): Promise<void> {
    if (this.early) return
    await this.note()
    await this.send('/compact')
  }

  /**
   * The compaction Claude Code would do at the start of the next message, now. Asked of the engine itself: it says how full the context is
   * and where its limit is. The request for the summary is the very same one (checked byte by byte: model, effort, prompt, messages), so
   * only the waiting moves. An SDK session does not do this by itself, whatever `precomputeCompactionEnabled` says (checked on 2.1.353).
   */
  async compactAhead(): Promise<boolean> {
    const free = (): boolean => Boolean(this.q) && !this.starting && !this.turn && !this.early && !this.pending.size && !this.backgroundRunning()
    if (!free() || this.earlyTried || this.stopRequested) return false
    const u = await this.q!.getContextUsage({ detail: 'summary' }).catch(() => undefined)
    if (!u?.isAutoCompactEnabled || !u.autoCompactThreshold || u.totalTokens < u.autoCompactThreshold) return false
    // the user's own hooks may tell an automatic compaction from one that was asked for: theirs must run as they do today
    if (hooksTellAutoFromManual(profileDir(this.profile), engineDir(this.meta))) return false
    await this.note()
    if (!free() || this.stopRequested) return false
    this.earlyTried = true
    let end!: () => void
    const done = new Promise<void>((r) => (end = r))
    this.early = { done, end, joined: false }
    this.turn = true
    clearTimeout(this.closeTimer)
    this.host.emit({ type: 'compacting', sessionId: this.meta.id, active: true, before: u.totalTokens })
    this.input.push('/compact')
    return true
  }

  /**
   * On and off reach a running process at once, also in the middle of a turn (null gives the key back to the user's own files). The size
   * does not (checked on 2.1.353: accepted and ignored), so a process with another one starts again as soon as nothing runs in it.
   */
  async autoCompactChanged(): Promise<void> {
    // one that is only starting read the settings already, maybe the old ones
    await this.starting
    await this.q?.applyFlagSettings({ autoCompactEnabled: this.compacting().autoCompactEnabled ?? null })
    this.restartForConnectors()
  }

  /** The autocompact settings as they count for this chat. */
  private compacting(): ReturnType<typeof claudeAutoCompact> {
    return claudeAutoCompact(autoCompactFor(loadSettings(), this.meta))
  }

  async autoCompactState(): Promise<{ enabled: boolean; at?: number } | undefined> {
    if (!this.q || this.starting) return undefined
    const u = await this.q.getContextUsage({ detail: 'summary' }).catch(() => undefined)
    return u && {
      enabled: u.isAutoCompactEnabled,
      // a size chosen since is not this process's yet
      at: u.isAutoCompactEnabled && this.compactWindow === this.compacting().autoCompactWindow ? u.autoCompactThreshold : undefined
    }
  }

  ahead(): Promise<void> | undefined {
    return this.early?.done
  }

  async cancelAhead(): Promise<void> {
    const early = this.early
    if (!early || early.joined) return
    await this.interrupt()
    await Promise.race([early.done, new Promise((r) => setTimeout(r, 5000))])
    this.stopRequested = false
  }

  private endEarly(): void {
    this.early?.end()
    this.early = undefined
  }

  async setModel(model: string): Promise<void> {
    this.meta.model = model
    if (this.profile.auth === 'endpoint') {
      // the endpoint's model mapping lives in environment variables: restart on next message
      await this.close()
      return
    }
    await this.q?.setModel(model)
  }

  async setEffort(effort: string): Promise<void> {
    this.meta.effort = effort || undefined
    // null clears the override and goes back to the model's own default ("Auto")
    // an endpoint's level is a start option: the process restarts on the next message
    if (this.profile.auth === 'endpoint') await this.close()
    else await this.q?.applyFlagSettings({ effortLevel: (effort || null) as EffortLevel | null })
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    const needsRestart = mode === 'full' && this.meta.permissionMode !== 'full'
    this.meta.permissionMode = mode
    // bypassPermissions must be allowed when the process starts: restart it on the next message
    if (needsRestart) await this.close()
    else await this.q?.setPermissionMode(this.sdkMode(mode))
  }

  async setBrowser(on: boolean): Promise<void> {
    if (Boolean(this.meta.browser) === on) return
    this.meta.browser = on
    // the running process swaps its dynamic MCP servers; the prompt addition comes with the next start
    await this.applyServers()
  }

  async setComputer(on: boolean): Promise<void> {
    if (Boolean(this.meta.computer) === on) return
    this.meta.computer = on
    await this.applyServers()
  }

  /**
   * Gives the running process the servers the chat has now. Claude Code leaves a server that came with the start options running when a
   * later call omits it, "unless an earlier call named that server" (SDK docs, checked on 2.1.353): so what goes is named first, then
   * left out. Servers that stay are not named again: that would reconnect them, under a tool call that may be running.
   */
  private applyServers(): Promise<void> {
    const run = this.serversTurn.then(async () => {
      const q = this.q
      if (!q) return
      const next = this.mcpServers()
      const same = (n: string): boolean => JSON.stringify(this.given[n]) === JSON.stringify(next[n])
      const gone = Object.keys(this.given).filter((n) => !(n in next))
      const fresh = Object.keys(next).filter((n) => !same(n))
      if (!gone.length && !fresh.length) return
      if (gone.some((n) => !(n in this.named))) await q.setMcpServers({ ...this.named, ...Object.fromEntries(gone.map((n) => [n, this.given[n]])) })
      const named = { ...Object.fromEntries(Object.entries(this.named).filter(([n]) => n in next)), ...Object.fromEntries(fresh.map((n) => [n, next[n]])) }
      await q.setMcpServers(named)
      if (this.q !== q) return
      this.named = named
      this.given = next
    })
    this.serversTurn = run.catch(() => undefined)
    return run
  }

  /**
   * Connectors on or off. The ones Jolty hands over itself go at once, even while the model works. For all others the list is read only
   * when Claude Code starts (deniedMcpServers), so the process is closed as soon as nothing runs in it and the next message resumes the
   * same conversation. Never toggleMcpServer(name, false): it writes the choice into .claude.json for the whole folder, so one chat used to
   * switch a connector off in every other chat there, and in the terminal.
   */
  async connectorsChanged(): Promise<void> {
    if (!this.q) return
    const off = offFor(this.meta)
    const live = Object.keys(this.given)
    this.mcpRestart = this.denied.some((n) => !off.includes(n)) || off.some((n) => !this.denied.includes(n) && !live.includes(n) && this.hasServer(n))
    await this.applyServers().catch(() => {
      this.mcpRestart = true
    })
    await this.liftDisabled()
    this.restartForConnectors()
  }

  /** Whether the process may have this server; one from another folder's default list is no reason to restart. */
  private hasServer(name: string): boolean {
    return !this.lastStatus || this.lastStatus.some((c) => c.name === name) || claudeConnectors(this.profile, engineDir(this.meta)).some((c) => c.name === name)
  }

  /** Switches connectors back on in Claude Code's own list of the folder: only the ones the user switched on by hand (meta.mcpEnable). */
  private async liftDisabled(): Promise<void> {
    const q = this.q
    const names = this.meta.mcpEnable
    if (!q || !names?.length) return
    this.meta.mcpEnable = undefined
    this.host.emit({ type: 'meta', sessionId: this.meta.id, meta: this.meta })
    await Promise.all(names.map((n) => q.toggleMcpServer(n, true).catch(() => undefined)))
  }

  /** Closes the process for a changed connector list when nothing runs in it; true when it will. */
  private restartForConnectors(): boolean {
    const free = (): boolean => (this.mcpRestart || this.instructions !== userInstructions() || this.compactWindow !== this.compacting().autoCompactWindow) && Boolean(this.q) && !this.turn && !this.starting && !this.early && !this.waiting.size && !this.backgroundRunning() && !this.pending.size && !this.keepAlive
    if (!free()) return false
    // a moment for the process to finish writing the conversation; a message sent meanwhile restarts it itself (send)
    clearTimeout(this.closeTimer)
    this.closeTimer = setTimeout(() => {
      if (free()) void this.close()
    }, 1500)
    return true
  }

  /** The connectors the process has and how each is doing; the last answer when none runs. */
  async connectorStatus(): Promise<ConnectorInfo[] | undefined> {
    const q = this.q
    if (!q || this.starting) return this.lastStatus
    let timer: NodeJS.Timeout | undefined
    try {
      const list = await Promise.race([q.mcpServerStatus(), new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), 4000)))])
      if (list) this.lastStatus = fromStatus(list as RawStatus[])
    } catch {
      // a process that is closing: the last answer stands
    } finally {
      clearTimeout(timer)
    }
    return this.lastStatus
  }

  /** Jolty's own tools always, the browser and the computer when they are on. */
  private mcpServers(): McpServers {
    const off = offFor(this.meta)
    return {
      ...Object.fromEntries(Object.entries(claudeSharedServers(alwaysFor(this.meta))).filter(([n]) => !off.includes(n))),
      ...claudeJoltyServer(this.meta.id),
      ...(this.meta.browser ? { [BROWSER_SERVER]: claudeBrowserServer(this.meta.id) } : {}),
      ...(this.meta.computer ? claudeComputerServer(this.meta.id) : {})
    }
  }

  private sdkMode(mode: PermissionMode): SdkPermissionMode {
    // the auto classifier runs on Anthropic models; other endpoints get "accept edits" instead
    return mode === 'auto' && this.profile.auth === 'endpoint' ? 'acceptEdits' : MODE_MAP[mode]
  }

  async close(): Promise<void> {
    for (const [id, p] of this.pending) {
      p.resolve({ behavior: 'deny', message: tr("Sesiunea a fost închisă.") })
      this.pending.delete(id)
    }
    clearTimeout(this.closeTimer)
    this.input.close()
    this.q?.close()
    this.q = undefined
  }
}

// ---------------------------------------------------------------------------
// Driver: accounts, models, sessions on disk
// ---------------------------------------------------------------------------
const profileProcesses = new ProfileProcesses()

function runCli(profile: Profile, args: string[], timeoutMs = 30000): Promise<{ code: number; stdout: string; stderr: string }> {
  const exe = claudeExecutable()
  if (!exe) return Promise.reject(new Error(tr("Nu găsesc Claude Code (binarul inclus lipsește)")))
  prepareProfileDir(profile)
  return new Promise((resolve) => {
    profileProcesses.track(profile.id, execFile(exe, args, { env: claudeEnv(profile), timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const code = err && typeof (err as { code?: unknown }).code === 'number' ? Number((err as { code: number }).code) : err ? 1 : 0
      resolve({ code, stdout: String(stdout), stderr: String(stderr) })
    }))
  })
}

/** Opens a console window running an official login command, so the user signs in with Anthropic directly. */
function openLoginWindow(profileId: string, exe: string, args: string[], env: Record<string, string>): void {
  if (process.platform === 'win32') {
    profileProcesses.track(profileId, spawn(exe, args, { env, detached: true, stdio: 'ignore', windowsHide: false })).unref()
    return
  }
  if (process.platform === 'darwin') {
    const script = path.join(os.tmpdir(), `jolty-login-${Date.now()}.command`)
    const exports = Object.entries(env)
      .filter(([k]) => k.startsWith('CLAUDE_') || k === 'PATH' || k === 'HOME')
      .map(([k, v]) => `export ${k}='${v.replace(/'/g, `'\\''`)}'`)
      .join('\n')
    fs.writeFileSync(script, `#!/bin/sh\n${exports}\n'${exe}' ${args.join(' ')}\n`, { mode: 0o755 })
    void shell.openPath(script)
    return
  }
  // Linux: no reliable terminal; run it and open the sign-in URL it prints.
  const child = profileProcesses.track(profileId, spawn(exe, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }))
  const onData = (buf: Buffer): void => {
    const url = buf.toString().match(/https:\/\/\S+/)?.[0]
    if (url) void shell.openExternal(url)
  }
  child.stdout?.on('data', onData)
  child.stderr?.on('data', onData)
  child.unref()
}

export class ClaudeDriver implements EngineDriver {
  private modelCache = new Map<string, { at: number; models: ModelOption[]; keep: number; named: ModelOption[]; probedAt: number }>()

  async connectors(profile: Profile, cwd: string): Promise<ConnectorInfo[]> {
    return claudeConnectors(profile, cwd)
  }

  createSession(profile: Profile, meta: SessionMeta, host: EngineHost): EngineSession {
    return new ClaudeSession(meta, profile, host, async () => {
      if (!meta.engineSessionId || meta.temporary) return
      const id = meta.engineSessionId
      await this.marks(profile, id, engineDir(meta)).then((m) => saveMarks(id, m)).catch((err) => console.warn('[branch] could not note the history before a compaction:', err instanceof Error ? err.message : err))
    })
  }

  /** The whole history of a conversation, in order, also what came before its compactions. */
  private async marks(profile: Profile, engineSessionId: string, cwd: string): Promise<Mark[]> {
    const sdk = await loadSdk()
    const messages = (await this.withConfigDir(profile, () => sdk.getSessionMessages(engineSessionId, { dir: cwd }))).filter((m) => !m.parent_tool_use_id)
    const noted = loadMarks(engineSessionId)
    return mergeMarks(noted, messages.map((m) => ({ id: m.uuid, prompts: isPrompt(m) && !(noted.length && isSummary(m.message)) ? 1 : 0 })))
  }

  async status(profile: Profile): Promise<AccountStatus> {
    if (profile.auth !== 'subscription') {
      const has = Boolean(getSecret(profile.id))
      return { profileId: profile.id, loggedIn: has, detail: profile.auth === 'endpoint' ? profile.baseUrl : tr("Cheie API Anthropic"), error: has ? undefined : tr("Lipsește cheia") }
    }
    try {
      const r = await runCli(profile, ['auth', 'status', '--json'])
      const s = JSON.parse(r.stdout || '{}') as Record<string, unknown>
      return {
        profileId: profile.id,
        loggedIn: Boolean(s.loggedIn),
        email: (s.email as string) || (s.emailAddress as string) || undefined,
        plan: (s.subscriptionType as string) || undefined,
        detail: (s.orgName as string) || (s.organization as string) || undefined
      }
    } catch (err) {
      return { profileId: profile.id, loggedIn: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async login(profile: Profile): Promise<AccountStatus> {
    if (profile.auth !== 'subscription') return this.status(profile)
    const exe = claudeExecutable()
    if (!exe) throw new Error(tr("Nu găsesc Claude Code (binarul inclus lipsește)"))
    prepareProfileDir(profile)
    await profileProcesses.stop(profile.id)
    // the sign-in page opens in the browser Jolty uses (where the user is signed in), not in whatever Windows calls the default,
    // and with this profile's own email preselected, so a second account is not signed into the first one's profile
    const env = claudeEnv(profile)
    const browser = activeBrowserExe()
    if (browser) env.BROWSER = browser
    const email = emailIn(profileDir(profile))
    openLoginWindow(profile.id, exe, ['auth', 'login', '--claudeai', ...(email ? ['--email', email] : [])], env)
    return this.status(profile)
  }

  async logout(profile: Profile): Promise<AccountStatus> {
    if (profile.auth === 'subscription') await runCli(profile, ['auth', 'logout'])
    return this.status(profile)
  }

  async releaseProfile(profileId: string): Promise<void> {
    await profileProcesses.stop(profileId)
    this.modelCache.delete(profileId)
  }

  /** Wipes what Claude Code wrote for one conversation: its transcript, the edit backups and the env snapshot. */
  async wipeSession(profile: Profile, engineSessionId: string, cwd: string): Promise<void> {
    const sdk = await loadSdk()
    await this.withConfigDir(profile, () => sdk.deleteSession(engineSessionId, { dir: cwd })).catch(() => undefined)
    dropMarks(engineSessionId)
    const root = profileDir(profile) ?? path.join(os.homedir(), '.claude')
    for (const sub of ['file-history', 'session-env']) {
      try {
        fs.rmSync(path.join(root, sub, engineSessionId), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // still held by the dying process; the start-up sweep tries again
      }
    }
  }

  /** A NanoGPT profile's models by the catalog's own names, with what each can do; ids the catalog lacks keep a readable name. */
  private async nanoModels(profile: Profile): Promise<ModelOption[]> {
    const catalog = await nanoCatalog(profile)
    return (profile.models || []).map((id, i) => {
      const m = catalog.get(id)
      const efforts = m ? nanoEfforts(m.efforts, m.reasoning) : undefined
      const base = endpointEfforts(profile)
      return {
        id,
        label: m?.name || nanoName(id),
        description: m ? nanoSummary(m) : undefined,
        tip: id,
        isDefault: i === 0,
        vision: m?.vision,
        ...base,
        ...(efforts ? { efforts } : {})
      }
    })
  }

  async models(profile: Profile): Promise<ModelOption[]> {
    if (profile.auth === 'endpoint' && isNanoGptProfile(profile)) return this.nanoModels(profile)
    if (profile.auth === 'endpoint') {
      return Promise.all(
        (profile.models || []).map(async (id, i) => {
          // a local model has thinking only when Ollama lists the capability
          const thinks = profile.local ? await modelInfo(id).then((m) => m.thinking, () => false) : true
          return { id, label: profile.local ? id : prettyModelName(id), tip: profile.local ? undefined : id, isDefault: i === 0, ...endpointEfforts(profile, thinks) }
        })
      )
    }
    const cached = this.modelCache.get(profile.id)
    const step = modelListStep(cached)
    if (step === 'cached' && cached) return cached.models
    // Claude Code's own list (one process started) holds 10 minutes even when only the account read is asked again sooner
    const probed = step === 'account' ? cached : undefined
    const named = probed?.named ?? (await this.probeModels(profile))
    const account = profile.auth === 'subscription' ? await accountModels(profile) : { models: [], live: true }
    // the account's own list knows models newer than this Claude Code (a failed read leaves the list as Claude Code gave it)
    const models: ModelOption[] = account.models.length ? mergeAccountModels(named, account.models) : named
    defaults.set(profile.id, newestDefaultId(models))
    // a list read live holds for 10 minutes; without it the account is asked again soon
    this.modelCache.set(profile.id, { at: Date.now(), models, keep: account.live ? MODEL_LIST_HOLD_MS : ACCOUNT_RETRY_MS, named, probedAt: probed?.probedAt ?? Date.now() })
    return models
  }

  /** The models this Claude Code release offers, the "Default" row folded into its named twin. */
  private async probeModels(profile: Profile): Promise<ModelOption[]> {
    const list = await withProbe(profile, (q) => q.supportedModels())
    // aliases ("sonnet") come labelled "Sonnet"; the version the alias points to today is in the description
    const versioned = (m: (typeof list)[number]): string | undefined => /^([A-Z][a-z]+ \d+(?:\.\d+)?) ·/.exec(m.description || '')?.[1]
    const mapped = list.map((m) => ({
      id: m.value,
      label: versioned(m) || m.displayName || m.value,
      description: m.description,
      isDefault: m.value === 'default',
      efforts: m.supportsEffort === false ? [] : m.supportedEffortLevels
    }))
    // "Default (recommended)" is only another name for one of the models below: the user picks a named model, never a default row.
    // The named twin keeps isDefault internally, for a chat that starts before anything is picked.
    const alias = mapped.find((m) => m.id === 'default')
    const twin = alias && mapped.find((m) => m.id !== 'default' && m.label === alias.label)
    if (twin) twin.isDefault = true
    return twin ? mapped.filter((m) => m !== alias) : mapped
  }

  private async withConfigDir<T>(profile: Profile, fn: () => Promise<T>): Promise<T> {
    // listSessions/getSessionMessages read files in-process and honor CLAUDE_CONFIG_DIR.
    const dir = profileDir(profile)
    const prev = process.env.CLAUDE_CONFIG_DIR
    if (dir) process.env.CLAUDE_CONFIG_DIR = dir
    else delete process.env.CLAUDE_CONFIG_DIR
    try {
      return await fn()
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prev
    }
  }

  async externalSessions(profile: Profile, cwd?: string): Promise<ExternalSession[]> {
    const sdk = await loadSdk()
    const list = await this.withConfigDir(profile, () => sdk.listSessions(cwd ? { dir: cwd, limit: 40 } : {}))
    return list.map((s) => ({
      engine: 'claude',
      profileId: profile.id,
      engineSessionId: s.sessionId,
      title: s.customTitle || s.summary || s.firstPrompt || s.sessionId,
      firstPrompt: s.firstPrompt,
      cwd: s.cwd || cwd || '',
      updatedAt: s.lastModified
    }))
  }

  /** Claude Code's ids of the user's own prompts, in order (tool results, commands and reminders left out). */
  async promptIds(profile: Profile, engineSessionId: string, cwd: string): Promise<string[]> {
    return (await this.marks(profile, engineSessionId, cwd)).filter((m) => m.prompts).map((m) => m.id)
  }

  async forkBefore(profile: Profile, engineSessionId: string, cwd: string, keep: number, total: number): Promise<string | undefined> {
    const sdk = await loadSdk()
    const at = cutPoint(await this.marks(profile, engineSessionId, cwd), keep, total)
    if (!at) return at
    // a new session file with fresh ids, cut after `at`; Claude Code does not copy the file backups into it
    const r = await this.withConfigDir(profile, () => sdk.forkSession(engineSessionId, { dir: cwd, upToMessageId: at }))
    return r.sessionId
  }

  async retire(profile: Profile, engineSessionId: string, cwd: string): Promise<void> {
    const sdk = await loadSdk()
    await this.withConfigDir(profile, () => sdk.archiveSession(engineSessionId, { dir: cwd }))
  }

  async history(profile: Profile, engineSessionId: string, cwd: string): Promise<ChatItem[]> {
    const sdk = await loadSdk()
    const messages = await this.withConfigDir(profile, () => sdk.getSessionMessages(engineSessionId, { dir: cwd }))
    return claudeHistoryItems(messages)
  }

  async limits(profile: Profile): Promise<RateLimitSnapshot | undefined> {
    if (profile.auth !== 'subscription') return undefined
    const direct = await oauthUsage(profile)
    // while the usage endpoint makes us wait (429), Claude Code's own reading still answers: used then too, so the meter and the refresh
    // button do not sit on an old number for minutes; at most every 90 s, since it starts a Claude Code process
    const probeOk = !direct.cooldownMs || Date.now() - (lastSdkProbe.get(profile.id) || 0) > SDK_PROBE_GAP
    const usage = direct.limits || !probeOk
      ? undefined
      : (lastSdkProbe.set(profile.id, Date.now()),
        await withProbe(profile, (q) => q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })).catch(() => undefined))
    const raw = (direct.limits ?? usage?.rate_limits) as
      | Record<string, { utilization?: number | null; resets_at?: string | null; limit_dollars?: number | null } | null>
      | undefined
    if (!raw) {
      const mins = direct?.cooldownMs ? Math.ceil(direct.cooldownMs / 60000) : 0
      const note = mins
        ? tr("Limitele se pot citi din nou în ~{mins} min (serverul a limitat cererile)", { mins })
        : usage?.rate_limits_available
          ? tr("Limitele nu au putut fi citite acum")
          : tr("Contul nu raportează limite (cheie API sau endpoint propriu)")
      return { profileId: profile.id, windows: [], note, updatedAt: Date.now() }
    }
    const windows: LimitWindow[] = []
    for (const [key, w] of Object.entries(raw)) {
      if (!LIMIT_LABELS[key] || !w || typeof w !== 'object' || Array.isArray(w)) continue
      const used = usagePercent(w.utilization)
      if (used === undefined) continue
      windows.push({ label: LIMIT_LABELS[key], usedPercent: used, resetsAt: toMs(w.resets_at) })
    }
    if (windows.length) {
      // only the account's own answer says "no 5 h window is running" (five_hour: null); Claude Code's probe lists just the windows it
      // has seen itself, so a missing 5 h there means nothing and must not show as 0%
      if (direct.limits) windows.splice(0, windows.length, ...withIdleSession(windows, LIMIT_LABELS.five_hour))
      windows.push(...extraWindows(direct.limits))
      // the SDK's own answer lists the same buckets as model_scoped
      const viaSdk = (usage?.rate_limits as { model_scoped?: { display_name: string; utilization: number | null; resets_at: string | null }[] } | undefined)?.model_scoped
      for (const m of viaSdk || []) {
        const used = usagePercent(m.utilization)
        if (used !== undefined && m.display_name) windows.push({ label: m.display_name, scope: m.display_name, extra: true, usedPercent: used, resetsAt: toMs(m.resets_at) })
      }
    }
    if (!windows.length) {
      return { profileId: profile.id, windows: [], note: tr("Limitele nu au putut fi citite acum"), updatedAt: Date.now() }
    }
    const plan = usage?.subscription_type ?? direct?.plan
    return { profileId: profile.id, windows, complete: true, note: plan ? `Plan: ${plan}` : undefined, updatedAt: Date.now() }
  }

  /** Asks a Claude model to describe images for a model that cannot see them. */
  async describe(profile: Profile, images: Attachment[], prompt = DESCRIBE_PROMPT, pick?: string, opts: OneShotOpts = {}): Promise<string> {
    const sdk = await loadSdk()
    prepareProfileDir(profile)
    const model = pick || (profile.auth === 'endpoint' ? profile.models?.[0] : 'haiku')
    async function* one(): AsyncGenerator<SDKUserMessage> {
      yield userMessage(prompt, images)
    }
    // sealed: also no MCP server the account brings along, and no conversation file left in the user's Claude Code
    const sealed = opts.sealed ? { persistSession: false, extraArgs: { 'strict-mcp-config': null } } : {}
    const base = baseOptions(profile, opts.sealed ? os.tmpdir() : os.homedir(), model)
    const endpoint = profile.auth === 'endpoint'
    const thinking = !opts.effort ? {} : endpoint ? endpointThinking(opts.effort, profile) : { effort: opts.effort as EffortLevel }
    // "off" is a field only the relay can add (see start())
    if (endpoint && profile.baseUrl && opts.effort === 'off') base.env = { ...base.env, ANTHROPIC_BASE_URL: await relayUrl(profile.baseUrl, true) }
    const q = sdk.query({ prompt: one(), options: { ...base, model, ...thinking, settingSources: [], tools: [], maxTurns: 1, ...sealed } })
    const timer = setTimeout(() => q.close(), opts.timeoutMs ?? 180000)
    const stop = (): void => q.close()
    opts.signal?.addEventListener('abort', stop, { once: true })
    try {
      if (opts.signal?.aborted) q.close()
      for await (const m of q) {
        if (m.type === 'result') {
          const u = m.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined
          if (u?.input_tokens || u?.output_tokens) opts.usage?.({ inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0, costUsd: m.total_cost_usd })
          // an API error comes back as if it were the answer: here it would be shown as the model's own words
          if (opts.sealed && m.is_error && m.subtype === 'success') throw new Error(m.result.trim() || tr("descrierea a eșuat ({subtype})", { subtype: 'error' }))
          if (m.subtype === 'success' && m.result.trim()) return m.result.trim()
          throw new Error(tr("descrierea a eșuat ({subtype})", { subtype: m.subtype }))
        }
      }
      throw new Error(tr("descrierea nu a primit răspuns"))
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', stop)
      q.close()
    }
  }

  /**
   * One-shot agent that can only use the Jolty browser (no files, no shell): the caller's `sid` names the
   * browser session, so it can release the tabs afterwards. Returns the agent's final text.
   */
  async browseOnce(profile: Profile, prompt: string, sid: string, maxTurns = 25, timeoutMs = 150000): Promise<string> {
    const sdk = await loadSdk()
    prepareProfileDir(profile)
    const prefix = `mcp__${BROWSER_SERVER}__`
    const canUseTool: CanUseTool = async (name, input) =>
      name.startsWith(prefix) && !BROWSER_BLOCKED_TOOLS.includes(name.slice(prefix.length))
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: 'Only the browser tools are available here.' }
    // permission callbacks need streaming input, so the one prompt goes in as a stream
    async function* one(): AsyncGenerator<SDKUserMessage> {
      yield userMessage(prompt, [])
    }
    const q = sdk.query({
      prompt: one(),
      options: {
        ...baseOptions(profile, os.homedir(), 'haiku'),
        model: 'haiku',
        settingSources: [],
        tools: [],
        maxTurns,
        mcpServers: { [BROWSER_SERVER]: claudeBrowserServer(sid) },
        disallowedTools: BROWSER_BLOCKED_TOOLS.map((t) => `${prefix}${t}`),
        canUseTool
      }
    })
    const timer = setTimeout(() => q.close(), timeoutMs)
    try {
      for await (const m of q) {
        if (m.type === 'result') {
          if (m.subtype === 'success' && m.result.trim()) return m.result.trim()
          throw new Error(tr("navigarea a eșuat ({subtype})", { subtype: m.subtype }))
        }
      }
      throw new Error(tr("navigarea nu a primit răspuns"))
    } finally {
      clearTimeout(timer)
      q.close()
    }
  }

  async shutdown(): Promise<void> {
    // sessions own their processes; nothing global to stop
  }
}
