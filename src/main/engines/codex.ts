import os from 'os'
import { shell } from 'electron'
import type {
  AccountStatus,
  Attachment,
  ChatItem,
  ExternalSession,
  LimitWindow,
  ModelOption,
  Profile,
  RateLimitSnapshot,
  SessionMeta
} from '@shared/types'
import { CODEX_PRIVATE_ARGS, codexEnv, codexExecutable, prepareProfileDir } from '../runtime'
import { getSecret } from '../store'
import { JsonRpcProcess, type RpcNotification, type RpcRequest } from './jsonrpc'
import type { EngineDriver, EngineHost, EngineSession, OneShotOpts } from './types'
import { codexItem, mediaInput } from './codex-items'
import { codexConnectors, codexOwnServers, CodexSession, type ThreadListener } from './codex-session'
import type { ConnectorInfo } from '@shared/connectors'
import { seenConnectors } from '../connectors'
import { tr } from '@shared/i18n'
import { cutPoint } from '@shared/branch'
import { givesWay } from './priority'

export { codexItem } from './codex-items'

// Loose views of the app-server payloads (the full types come from `codex app-server generate-ts`).
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

function windowLabel(mins: number | null | undefined, fallback: string): string {
  if (!mins) return fallback
  if (mins % 1440 === 0) return mins === 1440 ? '24 ore' : `${mins / 1440} zile`
  if (mins % 60 === 0) return `${mins / 60} ore`
  return `${mins} min`
}

function toMs(t: number | null | undefined): number | undefined {
  if (!t) return undefined
  return t < 1e12 ? t * 1000 : t
}

export function codexLimitSnapshot(profileId: string, snap: Any): RateLimitSnapshot {
  const windows: LimitWindow[] = []
  if (snap?.primary) windows.push({ label: windowLabel(snap.primary.windowDurationMins, tr("Principală")), usedPercent: snap.primary.usedPercent, resetsAt: toMs(snap.primary.resetsAt) })
  if (snap?.secondary) windows.push({ label: windowLabel(snap.secondary.windowDurationMins, tr("Secundară")), usedPercent: snap.secondary.usedPercent, resetsAt: toMs(snap.secondary.resetsAt) })
  const notes: string[] = []
  if (snap?.planType) notes.push(`Plan: ${snap.planType}`)
  if (snap?.credits?.balance != null) notes.push(`Credite: ${snap.credits.balance}`)
  if (snap?.rateLimitReachedType) notes.push(tr("Limita a fost atinsă"))
  return { profileId, windows, note: notes.join(' · ') || undefined, updatedAt: Date.now() }
}

const TOOL_ITEMS = new Set(['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall', 'webSearch', 'imageView', 'imageGeneration'])

/** What a sealed question switches off, on top of the read-only sandbox: the shell, the web, apps, hooks and helpers (the user's MCP servers are named one by one). */
const SEALED = {
  ...Object.fromEntries(
    ['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'view_image', 'browser_use', 'computer_use', 'goals', 'image_generation', 'multi_agent', 'tool_suggest', 'skill_mcp_dependency_install', 'code_mode_host', 'in_app_browser'].map((f) => [`features.${f}`, false])
  ),
  web_search: 'disabled'
}

/** Collects the answer of a one-off, tool-less thread (used to describe images). */
class OneShot implements ThreadListener {
  text = ''
  done: Promise<string>
  private resolve!: (t: string) => void
  private reject!: (e: Error) => void
  private spent = { input: 0, cached: 0, written: 0, output: 0 }

  constructor(private opts: OneShotOpts = {}) {
    this.done = new Promise((res, rej) => {
      this.resolve = res
      this.reject = rej
    })
  }

  onNotification(method: string, p: Any): void {
    // a sealed question has no tools to call; should a Codex to come bring one anyway, the answer is given up, not the promise
    if (this.opts.sealed && method === 'item/started' && TOOL_ITEMS.has(p.item?.type)) return this.fail(new Error(tr("Modelul a încercat să folosească o unealtă, deci l-am oprit: aici doar răspunde.")))
    if (method === 'thread/tokenUsage/updated') {
      const last = p.tokenUsage?.last
      this.spent.input += last?.inputTokens ?? 0
      this.spent.cached += last?.cachedInputTokens ?? 0
      this.spent.written += last?.cacheWriteInputTokens ?? 0
      this.spent.output += last?.outputTokens ?? 0
    }
    if (method === 'item/completed' && p.item?.type === 'agentMessage') this.text += (this.text ? '\n' : '') + (p.item.text || '')
    if (method === 'turn/completed') {
      this.tell()
      if (p.turn?.status === 'failed') this.reject(new Error(p.turn.error?.message || tr("descrierea a eșuat")))
      else this.resolve(this.text.trim())
    }
  }

  /** ends the wait; what was used until then still counts */
  fail(e: Error): void {
    this.tell()
    this.reject(e)
  }

  private tell(): void {
    const s = this.spent
    if (s.input || s.output) this.opts.usage?.({ inputTokens: Math.max(0, s.input - s.cached - s.written), outputTokens: s.output, cacheReadTokens: s.cached, cacheWriteTokens: s.written, netInput: true })
    this.spent = { input: 0, cached: 0, written: 0, output: 0 }
  }

  onRequest(): boolean {
    return false
  }

  onServerExit(reason: string): void {
    this.reject(new Error(reason))
  }
}

// ---------------------------------------------------------------------------
// One app-server process per profile (its own CODEX_HOME, so its own login), and one more while sessions run that give way to other
// programs: a priority belongs to a process, and the commands of a conversation are started by its server
// ---------------------------------------------------------------------------
const LOW_REST_MS = 2 * 60_000

class CodexServer {
  rpc?: JsonRpcProcess
  private starting?: Promise<JsonRpcProcess>
  private spawningRpc?: JsonRpcProcess
  readonly sessions = new Map<string, ThreadListener>()
  private rest?: NodeJS.Timeout
  private loginWaiters: ((ok: boolean, error?: string) => void)[] = []
  private importWaiters = new Map<string, () => void>()

  constructor(
    public profile: Profile,
    private onLimits: (s: RateLimitSnapshot) => void,
    private low = false
  ) {}

  /** The second server has nothing to do once its last session is closed; the next one starts it again. */
  private restWhenEmpty(): void {
    clearInterval(this.rest)
    this.rest = setInterval(() => {
      if (this.sessions.size || this.starting || this.rpc?.quiet === false) return
      clearInterval(this.rest)
      this.rpc?.kill()
    }, LOW_REST_MS)
    this.rest.unref?.()
  }

  async get(): Promise<JsonRpcProcess> {
    if (this.rpc && !this.rpc.exited) return this.rpc
    if (!this.starting) this.starting = this.spawn().finally(() => (this.starting = undefined))
    return this.starting
  }

  private async spawn(): Promise<JsonRpcProcess> {
    const exe = codexExecutable()
    if (!exe) throw new Error(tr("Nu găsesc Codex (binarul inclus lipsește)"))
    prepareProfileDir(this.profile)
    const rpc = new JsonRpcProcess(exe, ['app-server', ...CODEX_PRIVATE_ARGS], codexEnv(this.profile, exe))
    if (this.low) rpc.low()
    this.spawningRpc = rpc
    rpc.on('notification', (n: RpcNotification) => this.onNotification(n))
    rpc.on('request', (r: RpcRequest) => this.onRequest(rpc, r))
    rpc.on('exit', (reason: string) => {
      if (this.rpc === rpc) this.rpc = undefined
      for (const s of this.sessions.values()) s.onServerExit(reason)
      this.sessions.clear()
    })
    await rpc.request('initialize', {
      clientInfo: { name: 'jolty', title: 'Jolty', version: '0.1.0' },
      capabilities: { experimentalApi: true, requestAttestation: false }
    })
    rpc.notify('initialized')
    this.rpc = rpc
    this.spawningRpc = undefined
    if (this.low) this.restWhenEmpty()
    if (this.profile.auth === 'apiKey') {
      const acct = await rpc.request<Any>('account/read', {})
      const key = getSecret(this.profile.id)
      if (!acct?.account && key) await rpc.request('account/login/start', { type: 'apiKey', apiKey: key })
    }
    return rpc
  }

  private onNotification({ method, params }: RpcNotification): void {
    const p = params as Any
    if (method === 'account/login/completed') {
      for (const w of this.loginWaiters.splice(0)) w(Boolean(p?.success), p?.error ?? undefined)
      return
    }
    if (method === 'account/rateLimits/updated') {
      this.onLimits(codexLimitSnapshot(this.profile.id, p?.rateLimits))
      return
    }
    if (method === 'externalAgentConfig/import/completed') {
      this.importWaiters.get(p?.importId)?.()
      return
    }
    const threadId = p?.threadId
    if (threadId) this.sessions.get(threadId)?.onNotification(method, p)
  }

  private onRequest(rpc: JsonRpcProcess, r: RpcRequest): void {
    const threadId = (r.params as Any)?.threadId
    const s = threadId ? this.sessions.get(threadId) : undefined
    if (s && s.onRequest(r)) return
    if (r.method === 'item/tool/requestUserInput') rpc.respond(r.id, { answers: {} })
    else if (r.method === 'execCommandApproval' || r.method === 'applyPatchApproval') rpc.respond(r.id, { decision: { denied: { rejection: tr("Neacceptat de Jolty") } } })
    else rpc.respondError(r.id, tr("Jolty nu suportă această cerere"))
  }

  waitForLogin(timeoutMs: number): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, error: tr("Autentificarea a expirat") }), timeoutMs)
      this.loginWaiters.push((ok, error) => {
        clearTimeout(timer)
        resolve({ ok, error })
      })
    })
  }

  waitForImport(importId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.importWaiters.delete(importId)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      this.importWaiters.set(importId, done)
    })
  }

  kill(): void {
    clearInterval(this.rest)
    this.rpc?.kill()
  }

  async stop(): Promise<void> {
    clearInterval(this.rest)
    await (this.rpc || this.spawningRpc)?.stop()
    await this.starting?.catch(() => undefined)
  }
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------
const lowKey = (profileId: string): string => `${profileId} low`

export class CodexDriver implements EngineDriver {
  private servers = new Map<string, CodexServer>()
  onLimits: (s: RateLimitSnapshot) => void = () => {}

  private server(profile: Profile, low = false): CodexServer {
    const key = low ? lowKey(profile.id) : profile.id
    let s = this.servers.get(key)
    if (!s) {
      s = new CodexServer(profile, (snap) => this.onLimits(snap), low)
      this.servers.set(key, s)
    }
    s.profile = profile
    return s
  }

  /** The second server read the account when it started: after a sign-in or a sign-out it starts again. */
  private accountChanged(profileId: string): void {
    this.servers.get(lowKey(profileId))?.kill()
  }

  /** Stops the profile's app-server so the next call starts it with fresh settings. */
  reset(profileId: string): void {
    for (const key of [profileId, lowKey(profileId)]) {
      this.servers.get(key)?.kill()
      this.servers.delete(key)
    }
  }

  async releaseProfile(profileId: string): Promise<void> {
    for (const key of [profileId, lowKey(profileId)]) {
      await this.servers.get(key)?.stop()
      this.servers.delete(key)
    }
  }

  async connectors(profile: Profile, cwd: string): Promise<ConnectorInfo[]> {
    const rpc = await this.server(profile).get()
    const list = codexConnectors(await codexOwnServers(rpc, cwd))
    // the servers of plugins are only known from a thread that ran
    return [...list, ...seenConnectors(profile.id).filter((s) => !list.some((c) => c.name === s.name))]
  }

  createSession(profile: Profile, meta: SessionMeta, host: EngineHost): EngineSession {
    return new CodexSession(meta, profile, host, this.server(profile, givesWay(meta)))
  }

  async status(profile: Profile): Promise<AccountStatus> {
    try {
      const rpc = await this.server(profile).get()
      const r = await rpc.request<Any>('account/read', {})
      const a = r?.account
      if (!a) return { profileId: profile.id, loggedIn: false }
      if (a.type === 'chatgpt') return { profileId: profile.id, loggedIn: true, email: a.email ?? undefined, plan: a.planType ?? undefined, detail: tr("Cont ChatGPT") }
      return { profileId: profile.id, loggedIn: true, detail: a.type === 'apiKey' ? tr("Cheie API OpenAI") : a.type }
    } catch (err) {
      return { profileId: profile.id, loggedIn: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async login(profile: Profile): Promise<AccountStatus> {
    const server = this.server(profile)
    const rpc = await server.get()
    if (profile.auth === 'apiKey') {
      const key = getSecret(profile.id)
      if (!key) throw new Error(tr("Adaugă întâi cheia API OpenAI"))
      await rpc.request('account/login/start', { type: 'apiKey', apiKey: key })
      this.accountChanged(profile.id)
      return this.status(profile)
    }
    const r = await rpc.request<Any>('account/login/start', { type: 'chatgpt' })
    const done = server.waitForLogin(10 * 60 * 1000)
    if (r?.authUrl) await shell.openExternal(r.authUrl)
    const result = await done
    if (result.ok) this.accountChanged(profile.id)
    const status = await this.status(profile)
    return result.ok ? status : { ...status, error: result.error }
  }

  async logout(profile: Profile): Promise<AccountStatus> {
    const rpc = await this.server(profile).get()
    await rpc.request('account/logout', {})
    this.accountChanged(profile.id)
    return this.status(profile)
  }

  async models(profile: Profile): Promise<ModelOption[]> {
    const rpc = await this.server(profile).get()
    const out: ModelOption[] = []
    let cursor: string | null = null
    for (let page = 0; page < 5; page++) {
      const r: Any = await rpc.request('model/list', cursor ? { cursor } : {})
      for (const m of r?.data || []) {
        if (m.hidden) continue
        out.push({
          id: m.model,
          label: m.displayName || m.model,
          description: m.description,
          isDefault: Boolean(m.isDefault),
          vision: Array.isArray(m.inputModalities) ? m.inputModalities.includes('image') : undefined,
          ...(Array.isArray(m.inputModalities) && m.inputModalities.includes('audio') ? { hears: true } : {}),
          efforts: (m.supportedReasoningEfforts || []).map((e: Any) => e.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort || undefined
        })
      }
      cursor = r?.nextCursor ?? null
      if (!cursor) break
    }
    return out
  }

  /** The model the account's config.toml names, for a chat that names none. */
  async configuredModel(profile: Profile): Promise<string | undefined> {
    const rpc = await this.server(profile).get()
    return (await rpc.request<Any>('config/read', { includeLayers: false }))?.config?.model || undefined
  }

  async externalSessions(profile: Profile, cwd?: string): Promise<ExternalSession[]> {
    const rpc = await this.server(profile).get()
    const out: ExternalSession[] = []
    let cursor: string | null = null
    // the whole list for the import (a fixed first page left older conversations out for good); a folder's list stays short
    for (let page = 0; page < 50; page++) {
      const r: Any = await rpc.request('thread/list', { ...(cwd ? { cwd, limit: 40 } : { limit: 200 }), ...(cursor ? { cursor } : {}) })
      for (const t of r?.data || []) {
        out.push({
          engine: 'codex',
          profileId: profile.id,
          engineSessionId: t.id,
          title: t.name || t.preview || t.id,
          cwd: t.cwd,
          updatedAt: (t.updatedAt || t.createdAt || 0) * 1000
        })
      }
      cursor = r?.nextCursor ?? null
      if (!cursor || cwd) break
    }
    return out
  }

  async history(profile: Profile, engineSessionId: string): Promise<ChatItem[]> {
    const rpc = await this.server(profile).get()
    const r = await rpc.request<Any>('thread/read', { threadId: engineSessionId, includeTurns: true })
    const items: ChatItem[] = []
    for (const turn of r?.thread?.turns || []) {
      for (const it of turn.items || []) {
        const item = codexItem(it)
        if (item && !(item.kind === 'reasoning' && !item.text)) items.push(item)
      }
    }
    return items
  }

  async forkBefore(profile: Profile, engineSessionId: string, _cwd: string, keep: number, total: number): Promise<string | undefined> {
    const rpc = await this.server(profile).get()
    const r = await rpc.request<Any>('thread/read', { threadId: engineSessionId, includeTurns: true })
    const turns: Any[] = r?.thread?.turns || []
    const at = cutPoint(turns.map((t) => ({ id: String(t.id), prompts: (t.items || []).filter((i: Any) => i?.type === 'userMessage').length })), keep, total)
    if (!at) return at
    const f = await rpc.request<Any>('thread/fork', { threadId: engineSessionId, lastTurnId: at, excludeTurns: true })
    const id = f?.thread?.id
    if (!id) throw new Error('thread/fork returned no thread')
    return String(id)
  }

  async retire(profile: Profile, engineSessionId: string): Promise<void> {
    const rpc = await this.server(profile).get()
    await rpc.request('thread/archive', { threadId: engineSessionId })
  }

  async limits(profile: Profile): Promise<RateLimitSnapshot | undefined> {
    const rpc = await this.server(profile).get()
    const r = await rpc.request<Any>('account/rateLimits/read', {})
    return r?.rateLimits ? codexLimitSnapshot(profile.id, r.rateLimits) : undefined
  }

  /** Asks a Codex model to describe images for a model that cannot see them. */
  async describe(profile: Profile, images: Attachment[], prompt: string, model?: string, opts: OneShotOpts = {}): Promise<string> {
    const server = this.server(profile)
    const rpc = await server.get()
    let config: Any
    if (opts.sealed) {
      // the user's own MCP servers could act on files and accounts: each is off for this thread (a config that cannot be read ends it here)
      const own = await rpc.request<Any>('config/read', { includeLayers: false })
      config = { ...SEALED, ...Object.fromEntries(Object.keys(own?.config?.mcp_servers || {}).map((s) => [`mcp_servers.${s}.enabled`, false])) }
    }
    const t = await rpc.request<Any>('thread/start', { cwd: os.tmpdir(), model: model || null, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', ...(config ? { config } : {}) })
    const threadId = t.thread.id as string
    const shot = new OneShot(opts)
    server.sessions.set(threadId, shot)
    let turnId: string | undefined
    let timer: NodeJS.Timeout | undefined
    const stop = (): void => shot.fail(new Error(tr("Oprit.")))
    opts.signal?.addEventListener('abort', stop, { once: true })
    // a stop while the turn is still being started: nobody waits on it yet
    shot.done.catch(() => undefined)
    let finished = false
    try {
      if (opts.signal?.aborted) stop()
      const input = [...mediaInput(images), { type: 'text', text: prompt, text_elements: [] }]
      turnId = (await rpc.request<Any>('turn/start', { threadId, input, ...(opts.effort ? { effort: opts.effort } : {}) }))?.turn?.id
      const text = await Promise.race([shot.done, new Promise<string>((_, rej) => (timer = setTimeout(() => rej(new Error(tr("descrierea a expirat"))), opts.timeoutMs ?? 180000)))])
      finished = true
      return text
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', stop)
      server.sessions.delete(threadId)
      // stopped, timed out or refused: the turn must not go on spending
      if (!finished && turnId) void rpc.request('turn/interrupt', { threadId, turnId }).catch(() => undefined)
    }
  }

  /** Codex's own importer for Claude Code settings, skills, MCP servers and sessions. */
  async importDetect(profile: Profile, cwd?: string): Promise<{ items: Any[] }> {
    const rpc = await this.server(profile).get()
    const r = await rpc.request<Any>('externalAgentConfig/detect', { includeHome: true, cwds: cwd ? [cwd] : null })
    return { items: r?.items || [] }
  }

  async importRun(profile: Profile, cwd?: string, itemTypes?: string[]): Promise<void> {
    const server = this.server(profile)
    const rpc = await server.get()
    const { items } = await this.importDetect(profile, cwd)
    const chosen = itemTypes?.length ? items.filter((i) => itemTypes.includes(i.itemType)) : items
    if (!chosen.length) return
    const r = await rpc.request<Any>('externalAgentConfig/import', { migrationItems: chosen })
    if (r?.importId) await server.waitForImport(r.importId, 5 * 60 * 1000)
  }

  async shutdown(): Promise<void> {
    for (const s of this.servers.values()) s.kill()
    this.servers.clear()
  }
}
