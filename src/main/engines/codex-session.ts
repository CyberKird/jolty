import { randomUUID } from 'crypto'
import { engineDir, noQuestions, type Attachment, type FileDiff, type PermissionDecision, type PermissionMode, type Profile, type SessionMeta } from '@shared/types'
import { BROWSER_ACT_TOOLS, BROWSER_BLOCKED_TOOLS, browserPrompt, BROWSER_READ_TOOLS, BROWSER_SERVER } from '../browser'
import { codexBrowserServer, codexComputerServer, codexJoltyServer, codexSharedServers } from '../browser-mcp'
import { computerPrompt } from '../computer/names'
import { joltyToolsPrompt } from '../jolty-tools'
import { askRule, NOBODY_WATCHING } from '../ask-user'
import { learnNowRule } from '../learning'
import { loadSettings } from '../store'
import { autoCompactFor, codexAutoCompact } from '@shared/autocompact'
import { CodexAgents } from './codex-agents'
import { codexItem, planItemSteps, saveImages } from './codex-items'
import { JsonRpcProcess, type RpcRequest } from './jsonrpc'
import { COPY_RULE, IMAGE_RULE, LANGUAGE_RULE, PLAN_RULES, STEER_RULE, WRITING_RULES } from './prompt'
import { userInstructions } from './user-instructions'
import type { EngineHost, EngineSession } from './types'
import { statusOf, type ConnectorInfo } from '@shared/connectors'
import { offFor } from '../connector-off'
import { sharedNames } from '../connectors'
import { isLimitError } from '@shared/limit-stop'
import { tr } from '@shared/i18n'

type Any = any

const MODES: Record<PermissionMode, { approvalPolicy: string; sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' }> = {
  auto: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  autoEdit: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  plan: { approvalPolicy: 'on-request', sandbox: 'read-only' },
  project: { approvalPolicy: 'never', sandbox: 'workspace-write' },
  full: { approvalPolicy: 'never', sandbox: 'danger-full-access' }
}

function sandboxPolicy(mode: PermissionMode, cwd: string): Any {
  const sandbox = MODES[mode].sandbox
  if (sandbox === 'read-only') return { type: 'readOnly', networkAccess: false }
  if (sandbox === 'danger-full-access') return { type: 'dangerFullAccess' }
  return { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: mode === 'project', excludeTmpdirEnvVar: false, excludeSlashTmp: false }
}

interface Usage {
  totalTokens: number
  inputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
  outputTokens: number
}

/** The MCP servers of Codex's own configuration (config.toml of the profile and of the project), by name; empty when it cannot be read. */
export async function codexOwnServers(rpc: JsonRpcProcess, cwd: string): Promise<Map<string, { enabled: boolean }>> {
  try {
    const r = await rpc.request<Any>('config/read', { cwd, includeLayers: false }, 10000)
    return new Map(Object.entries((r?.config?.mcp_servers || {}) as Record<string, Any>).map(([n, s]) => [n, { enabled: s?.enabled !== false }]))
  } catch {
    return new Map()
  }
}

/** What a Codex thread's configuration can name: its keys are dotted, so a name with a dot or a space would be read as a path. */
const KEY = /^[A-Za-z0-9_-]+$/

/** The connectors of Codex: its own, and the user's shared ones it does not already have. */
export function codexConnectors(own: Map<string, { enabled: boolean }>): ConnectorInfo[] {
  return [
    ...[...own].filter(([, s]) => s.enabled).map(([name]): ConnectorInfo => ({ name, source: 'engine', status: 'unknown', ...(KEY.test(name) ? {} : { locked: true }) })),
    ...sharedNames().filter((n) => !n.includes('.') && !own.has(n)).map((name): ConnectorInfo => ({ name, source: 'user', status: 'unknown' }))
  ]
}

/**
 * The thread's connector settings. A shared server Codex has under the same name in its own configuration stays Codex's: the two would be
 * merged into one entry with a command and an address, which Codex refuses ("url is not supported for stdio") together with the whole chat.
 * Off: an entry of its own configuration gets `enabled = false`; a plugin's server is replaced by a disabled entry of the same name.
 */
export function codexConnectorConfig(own: Map<string, unknown>, off: string[]): Record<string, unknown> {
  return {
    ...Object.fromEntries(Object.entries(codexSharedServers((n) => own.has(n) || off.includes(n))).map(([n, s]) => [`mcp_servers.${n}`, s])),
    ...Object.fromEntries(off.filter((n) => KEY.test(n)).map((n) => (own.has(n) ? [`mcp_servers.${n}.enabled`, false] : [`mcp_servers.${n}`, { url: 'http://127.0.0.1:9/', enabled: false }])))
  }
}

export interface ThreadListener {
  onNotification(method: string, p: Any): void
  onRequest(r: RpcRequest): boolean
  onServerExit(reason: string): void
}

export interface CodexConnection {
  rpc?: JsonRpcProcess
  get(): Promise<JsonRpcProcess>
  sessions: Map<string, ThreadListener>
}

export class CodexSession implements EngineSession, ThreadListener {
  private threadId?: string
  private threadStarting?: Promise<JsonRpcProcess>
  private turnId?: string
  private completedTurns = new Set<string>()
  private startPending = 0
  private operation = 0
  private pendingIdle = false
  private stopRequested = false
  /** how often Stop was pressed: a message still waiting for the stopped turn to wind down does not go out after another Stop */
  private stops = 0
  /** messages the running turn has not taken yet, in order */
  private held: Any[][] = []
  /** which of the user's messages an input is, to say when the model has it */
  private said = new WeakMap<Any[], string>()
  /** a turn/steer request is under way */
  private steering = false
  /** the turn ended while a turn/steer was under way: how, for when the answer to it is in */
  private ended?: { status: 'idle' | 'error'; error?: string }
  private endTimer?: NodeJS.Timeout
  private interruptSent?: string
  private activityVersion = 0
  private status: 'idle' | 'running' | 'error' = 'idle'
  private hasStructuredPlan = false
  private pending = new Map<string, number | string>()
  /** pending requests that are MCP elicitations: they take an action, not a decision */
  private elicitations = new Set<string>()
  private liveOutput = new Map<string, string>()
  private diffs = new Map<string, FileDiff[]>()
  private running = new Map<string, Any>()
  private lastTotal?: Usage
  private turnUsage: Usage = { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 }
  private overrides: Record<string, unknown> = {}
  private effortSent = false
  private flushTimer?: NodeJS.Timeout
  /** the agents this chat started: threads of their own on the same server */
  private agents: CodexAgents
  /** open requests that an agent asked, not the chat's own turn */
  private agentAsks = new Set<string>()

  constructor(
    readonly meta: SessionMeta,
    private profile: Profile,
    private host: EngineHost,
    private server: CodexConnection
  ) {
    this.agents = new CodexAgents({
      sessions: server.sessions,
      emit: (item) => host.emit({ type: 'item', sessionId: meta.id, item }),
      request: (r, agent) => this.onRequest(r, agent),
      resolved: (p) => this.requestResolved(p)
    })
  }

  private notice(text: string, level: 'info' | 'warn' | 'error'): void {
    this.host.emit({ type: 'item', sessionId: this.meta.id, item: { kind: 'notice', id: randomUUID(), text, level } })
  }

  /** Codex names the reason (codexErrorInfo); older ones only say it in words. The reset time comes with the account's limits. */
  private checkLimit(error: Any): void {
    if (error?.codexErrorInfo === 'usageLimitExceeded' || isLimitError(error?.message)) this.host.limitHit?.(this.meta.id, {})
  }

  private setStatus(status: 'idle' | 'running' | 'error', error?: string): void {
    if (this.status === status && !error) return
    this.status = status
    this.host.emit({ type: 'status', sessionId: this.meta.id, status, ...(error ? { error } : {}) })
  }

  private finishTurn(id = this.turnId, terminalStatus = 'failed'): void {
    if (id) {
      this.completedTurns.add(id)
      if (this.completedTurns.size > 32) this.completedTurns.delete(this.completedTurns.values().next().value!)
    }
    this.turnId = undefined
    this.startPending = 0
    this.activityVersion++
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = undefined
    for (const [itemId, raw] of this.running) {
      const item = codexItem({ ...raw, status: terminalStatus, aggregatedOutput: this.liveOutput.get(itemId) || raw.aggregatedOutput })
      if (item) this.host.emit({ type: 'item', sessionId: this.meta.id, item })
    }
    this.running.clear()
    this.liveOutput.clear()
    // an agent that still asks when the chat's turn is over would wait for ever: its card goes away with the turn
    for (const requestId of [...this.agentAsks]) this.respond(requestId, 'deny')
    for (const requestId of this.pending.keys()) this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId })
    this.pending.clear()
    this.elicitations.clear()
  }

  private requestFailed(err: unknown, version: number, submitted: boolean): void {
    const message = err instanceof Error ? err.message : String(err)
    if (submitted && this.pendingIdle) { this.finishTurn(); this.endTurn('idle') }
    // A request timeout says nothing about a turn already observed on the event stream.
    if (this.activityVersion !== version && this.status !== 'error') this.notice(message, 'warn')
    else {
      this.notice(message, 'error')
      this.setStatus('error', message)
    }
  }

  private taken(inputs: Any[][]): void {
    for (const i of inputs) {
      const itemId = this.said.get(i)
      if (itemId) this.host.emit({ type: 'delivery', sessionId: this.meta.id, itemId, state: 'read' })
      this.said.delete(i)
    }
  }

  private get busy(): boolean {
    return Boolean(this.startPending) || this.status === 'running'
  }

  /** A turn is over: what the user wrote meanwhile and the turn did not take starts the next one, otherwise the chat shows how it ended. */
  private endTurn(status: 'idle' | 'error', error?: string): void {
    clearTimeout(this.endTimer)
    this.endTimer = undefined
    if (this.steering) {
      this.ended = { status, error }
      return
    }
    this.ended = undefined
    if (!this.held.length || this.stopRequested) return this.setStatus(status, error)
    void this.startTurn(this.held.splice(0))
  }

  /** Hands the waiting messages to the running turn. Codex refuses while it compacts or reviews: then they start the next turn. */
  private async steer(): Promise<void> {
    if (this.steering || !this.held.length || !this.turnId || !this.threadId || this.stopRequested) return
    const batch = [...this.held]
    this.steering = true
    let taken = false
    try {
      const rpc = await this.server.get()
      await rpc.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input: batch.flat() })
      taken = true
    } catch {
      // not a turn that can be steered, or it ended a moment ago: endTurn sends them
    }
    this.steering = false
    if (taken) {
      this.held = this.held.filter((h) => !batch.includes(h))
      this.taken(batch)
    }
    if (this.ended) this.endTurn(this.ended.status, this.ended.error)
    else if (!this.busy && this.status === 'idle') this.endTurn('idle')
    else if (taken) void this.steer()
  }

  private async ensureThread(): Promise<JsonRpcProcess> {
    if (this.threadStarting) return this.threadStarting
    this.threadStarting = this.startThread()
    try {
      return await this.threadStarting
    } finally {
      this.threadStarting = undefined
    }
  }

  /** whether the thread's computer tools were configured for Manual mode */
  private startedManual = false
  /** the user's instructions the thread was given: after a change the next turn starts it again */
  private instructions = ''
  /** the servers of the thread changed (browser, computer, connectors): it is let go and resumed before the next turn */
  private reload = false
  /** the connectors that were off when the thread was loaded */
  private loadedOff = ''

  /**
   * Codex reads a thread's configuration when it loads the thread; resuming one that is still loaded keeps the old servers (checked on
   * 0.179). So the thread is let go first; the conversation is on disk and the resume brings it back.
   */
  private async letGo(rpc: JsonRpcProcess): Promise<void> {
    this.reload = false
    const threadId = this.threadId
    if (!threadId) return
    this.threadId = undefined
    this.server.sessions.delete(threadId)
    // the resumed thread starts on the model's own level: the chat's goes with the next turn again
    this.effortSent = false
    await rpc.request('thread/unsubscribe', { threadId }, 5000).catch(() => undefined)
  }

  private async startThread(): Promise<JsonRpcProcess> {
    const rpc = await this.server.get()
    // computer tools are approved in the thread's config: crossing the Manual mode line needs the thread started again
    const manual = this.meta.permissionMode === 'ask'
    const instructions = userInstructions()
    if (this.threadId && !this.reload && instructions === this.instructions && !(this.meta.computer && this.startedManual !== manual)) return rpc
    // a temporary thread is nowhere on disk: once let go it could not come back
    if (this.threadId && this.meta.temporary) return rpc
    await this.letGo(rpc)
    this.startedManual = manual
    this.instructions = instructions
    const off = offFor(this.meta)
    this.loadedOff = off.join('\n')
    const own = await codexOwnServers(rpc, engineDir(this.meta))
    const mode = MODES[this.meta.permissionMode]
    const common = {
      cwd: engineDir(this.meta),
      model: this.meta.model || null,
      approvalPolicy: mode.approvalPolicy,
      sandbox: mode.sandbox,
      developerInstructions: [LANGUAGE_RULE, WRITING_RULES, PLAN_RULES, STEER_RULE, COPY_RULE, IMAGE_RULE, this.meta.parentId || this.meta.scheduled ? NOBODY_WATCHING : askRule('ask_user tool of the "jolty" MCP server'), joltyToolsPrompt(), this.learnRule(), this.meta.browser ? browserPrompt() : '', this.meta.computer ? computerPrompt() : '', instructions].filter(Boolean).join(' '),
      // one dotted key per server: the user's own MCP servers from config.toml stay next to them
      config: {
        ...codexConnectorConfig(own, off),
        ...this.compactLimit(),
        ...Object.fromEntries(Object.entries({
          ...codexJoltyServer(this.meta.id, this.meta.permissionMode === 'ask'),
          ...(this.meta.browser ? { [BROWSER_SERVER]: this.browserConfig() } : {}),
          ...(this.meta.computer ? codexComputerServer(this.meta.id, this.meta.permissionMode === 'ask') : {})
        }).map(([name, server]) => [`mcp_servers.${name}`, server]))
      }
    }
    const resp = this.meta.engineSessionId
      ? await rpc.request<Any>('thread/resume', { threadId: this.meta.engineSessionId, ...common })
      : await rpc.request<Any>('thread/start', this.meta.temporary ? { ...common, ephemeral: true } : common)
    this.threadId = resp.thread.id as string
    this.server.sessions.set(this.threadId, this)
    this.meta.engineSessionId = this.threadId
    this.meta.model = resp.model
    this.host.emit({ type: 'meta', sessionId: this.meta.id, meta: this.meta })
    return rpc
  }

  /** The autocompact size the user chose; Codex's own when none is, or when the settings cannot be read. */
  private compactLimit(): ReturnType<typeof codexAutoCompact> {
    try {
      return codexAutoCompact(autoCompactFor(loadSettings(), this.meta))
    } catch {
      return {}
    }
  }

  /** The learning rule for this chat's prompt; none for a temporary chat, when the loop is off, or when the settings cannot be read. */
  private learnRule(): string {
    try {
      return this.meta.temporary || loadSettings().learningLoop === false ? '' : learnNowRule('codex') || ''
    } catch {
      return ''
    }
  }

  async send(text: string, images: Attachment[] = [], clientId?: string): Promise<void> {
    const input = [...saveImages(images).map((p) => ({ type: 'localImage', path: p })), { type: 'text', text, text_elements: [] }]
    if (clientId) this.said.set(input, clientId)
    // Stop shows "idle" at once, the turn ends a moment later: a message sent in between waits for it
    const stops = this.stops
    for (let i = 0; this.stopRequested && this.busy && i < 100; i++) await new Promise((r) => setTimeout(r, 100))
    if (stops !== this.stops) return void this.held.push(input)
    // a turn that never said it ended does not hold the chat for ever: what it still sends is dropped by its id
    if (this.stopRequested && this.busy) {
      this.finishTurn()
      this.setStatus('idle')
    } else if (this.busy) {
      this.held.push(input)
      return this.steer()
    }
    await this.startTurn([...this.held.splice(0), input])
  }

  private async startTurn(inputs: Any[][]): Promise<void> {
    const operation = ++this.operation
    this.startPending = operation
    this.stopRequested = false
    this.pendingIdle = false
    let submitted = false
    const version = this.activityVersion
    this.setStatus('running')
    try {
      const rpc = await this.ensureThread()
      if (this.stopRequested) { this.setStatus('idle'); return }
      if (this.meta.effort && !this.effortSent) {
        this.overrides.effort = this.meta.effort
        this.effortSent = true
      }
      const params = { threadId: this.threadId, input: inputs.flat(), ...this.overrides }
      this.overrides = {}
      this.pendingIdle = false
      submitted = true
      const r = await rpc.request<Any>('turn/start', params)
      this.taken(inputs)
      if (this.operation !== operation) return
      const turn = r?.turn
      if (turn?.id && !this.completedTurns.has(turn.id) && !this.turnId) {
        this.turnId = turn.id
        if (turn.status && turn.status !== 'inProgress') this.onNotification('turn/completed', { turn })
      }
      if (this.pendingIdle) { this.finishTurn(); this.endTurn('idle') }
      if (this.stopRequested) await this.interruptTurn()
      else void this.steer()
    } catch (err) {
      if (this.operation === operation) this.requestFailed(err, version, submitted)
    } finally { if (this.startPending === operation) this.startPending = 0 }
  }

  onNotification(method: string, p: Any): void {
    const sid = this.meta.id
    if (p.turnId && (this.completedTurns.has(p.turnId) || (this.turnId && p.turnId !== this.turnId))) return
    if (p.turnId && /^(item\/|turn\/plan\/)/.test(method)) {
      this.pendingIdle = false
      this.turnId = p.turnId
      this.activityVersion++
      this.setStatus('running')
      if (this.stopRequested) void this.interruptTurn().catch((err) => this.notice(String(err), 'warn'))
    }
    switch (method) {
      case 'thread/status/changed':
        if (p.status?.type === 'active') {
          this.pendingIdle = false
          this.activityVersion++
          this.setStatus('running')
        } else if (p.status?.type === 'idle' || p.status?.type === 'notLoaded') {
          if (this.startPending && !this.turnId) { this.pendingIdle = true; return }
          // with a message waiting, the turn's own end (its usage is in it) comes first; if it never comes, the message goes anyway
          if (this.turnId && this.held.length && !this.stopRequested) {
            const turnId = this.turnId
            clearTimeout(this.endTimer)
            this.endTimer = setTimeout(() => {
              if (this.turnId !== turnId) return
              this.finishTurn()
              this.endTurn('idle')
            }, 1500)
            return
          }
          this.finishTurn()
          this.endTurn('idle')
        } else if (p.status?.type === 'systemError') {
          const fail = (): void => {
            this.finishTurn()
            if (this.held.length) this.notice(tr("Conversația Codex s-a oprit cu o eroare."), 'error')
            this.endTurn('error', tr("Conversația Codex s-a oprit cu o eroare."))
          }
          // the turn's own end says why (a usage limit) and comes a moment later: one stop is told once, with its reason
          const turnId = this.turnId
          if (!turnId || this.stopRequested) return fail()
          clearTimeout(this.endTimer)
          this.endTimer = setTimeout(() => {
            if (this.turnId === turnId) fail()
          }, 1500)
        }
        return
      case 'turn/started':
        if (this.completedTurns.has(p.turn?.id)) return
        this.turnId = p.turn?.id
        this.pendingIdle = false
        this.activityVersion++
        this.interruptSent = undefined
        this.hasStructuredPlan = false
        this.turnUsage = { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 }
        this.setStatus('running')
        if (this.stopRequested) void this.interruptTurn().catch((err) => this.notice(String(err), 'warn'))
        else void this.steer()
        return
      case 'turn/completed': {
        const t = p.turn
        if (this.completedTurns.has(t?.id) && (this.startPending || this.turnId)) return
        if (this.turnId && t?.id !== this.turnId) return
        if (t?.status === 'failed' && t.error) this.notice(t.error.message, 'error')
        if (t?.status === 'failed') this.checkLimit(t.error)
        if (t?.status === 'interrupted') this.notice('Oprit.', 'info')
        if (this.turnUsage.totalTokens > 0) {
          this.host.recordUsage({
            profileId: this.profile.id,
            engine: 'codex',
            model: this.meta.model || 'necunoscut',
            // Codex's input already holds the cached part; Jolty keeps them apart, like Claude reports them
            inputTokens: Math.max(0, this.turnUsage.inputTokens - this.turnUsage.cachedInputTokens - this.turnUsage.cacheWriteInputTokens),
            outputTokens: this.turnUsage.outputTokens,
            cacheReadTokens: this.turnUsage.cachedInputTokens,
            cacheWriteTokens: this.turnUsage.cacheWriteInputTokens,
            netInput: true,
            ts: Date.now(),
            sessionId: this.meta.id
          })
        }
        this.turnUsage = { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 }
        this.finishTurn(t?.id, t?.status === 'completed' ? 'completed' : 'failed')
        this.endTurn(t?.status === 'failed' ? 'error' : 'idle', t?.status === 'failed' ? t.error?.message : undefined)
        return
      }
      case 'item/started':
      case 'item/completed': {
        if (p.item?.type === 'contextCompaction') this.host.emit({ type: 'compacting', sessionId: sid, active: method === 'item/started' })
        const item = p.item?.type === 'contextCompaction' && method === 'item/started'
          ? { kind: 'notice' as const, id: p.item.id, text: tr("Compactez conversația. Răspunsul continuă după compactare."), level: 'info' as const }
          : codexItem(p.item, this.liveOutput.get(p.item?.id))
        if (!item || p.item?.type === 'userMessage') return
        if (item.kind === 'tool' && item.diffs) this.diffs.set(item.id, item.diffs)
        if (method === 'item/completed') {
          this.liveOutput.delete(item.id)
          this.running.delete(item.id)
          if (p.item?.type === 'fileChange') {
            for (const c of p.item.changes || []) {
              this.host.emit({ type: 'draft', sessionId: sid, toolId: `${item.id}:${c.path}`, name: 'Edit', path: c.path, content: c.diff || '', done: true })
            }
          }
        } else if (item.kind === 'tool') {
          this.running.set(item.id, p.item)
        }
        // an empty reasoning summary only clutters the chat
        if (item.kind === 'reasoning' && !item.text && method === 'item/completed') return
        this.host.emit({ type: 'item', sessionId: sid, item: this.agents.item(item) })
        if (method === 'item/completed' && p.item?.type === 'plan' && p.item.text && !this.hasStructuredPlan) {
          this.host.emit({ type: 'plan', sessionId: sid, steps: planItemSteps(String(p.item.text)) })
        }
        return
      }
      case 'turn/plan/updated':
        this.hasStructuredPlan = true
        this.host.emit({
          type: 'plan',
          sessionId: sid,
          steps: (p.plan || []).map((st: Any) => ({ text: st.step, status: st.status === 'completed' ? 'done' : st.status === 'inProgress' ? 'active' : 'pending' }))
        })
        return
      case 'item/fileChange/patchUpdated':
        for (const c of p.changes || []) {
          this.host.emit({ type: 'draft', sessionId: sid, toolId: `${p.itemId}:${c.path}`, name: 'Edit', path: c.path, content: c.diff || '', done: false })
        }
        return
      case 'item/agentMessage/delta':
        this.host.emit({ type: 'delta', sessionId: sid, itemId: p.itemId, kind: 'assistant', delta: p.delta })
        return
      case 'item/reasoning/summaryTextDelta':
        this.host.emit({ type: 'delta', sessionId: sid, itemId: p.itemId, kind: 'reasoning', delta: p.delta })
        return
      case 'item/commandExecution/outputDelta': {
        this.liveOutput.set(p.itemId, (this.liveOutput.get(p.itemId) || '') + p.delta)
        if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flushOutput(), 300)
        return
      }
      case 'thread/tokenUsage/updated': {
        const last = p.tokenUsage?.last as Record<string, number> | undefined
        if (last) {
          const used = last.totalTokens || (last.inputTokens || 0) + (last.outputTokens || 0)
          this.host.emit({ type: 'context', sessionId: sid, used, window: p.tokenUsage?.modelContextWindow || undefined })
        }
        const total = p.tokenUsage?.total as Usage | undefined
        if (!total) return
        const prev = this.lastTotal
        for (const k of Object.keys(this.turnUsage) as (keyof Usage)[]) {
          const delta = prev && total[k] >= prev[k] ? total[k] - prev[k] : prev ? total[k] : (p.tokenUsage?.last?.[k] ?? 0)
          this.turnUsage[k] += delta
        }
        this.lastTotal = total
        this.host.emit({ type: 'turnOut', sessionId: sid, out: this.turnUsage.outputTokens })
        return
      }
      case 'serverRequest/resolved':
        return this.requestResolved(p)
      case 'error':
        if (!p.willRetry) this.checkLimit(p.error)
        this.notice(p.willRetry ? tr("Reîncerc: {v0}", { v0: p.error?.message }) : p.error?.message || tr("Eroare Codex"), p.willRetry ? 'warn' : 'error')
        return
      default:
        return
    }
  }

  private requestResolved(p: Any): void {
    for (const [id, rpcId] of this.pending) {
      if (String(rpcId) !== String(p.requestId)) continue
      this.pending.delete(id)
      this.agentAsks.delete(id)
      this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId: id })
    }
  }

  /** Streams running command output to the chat a few times per second. */
  private flushOutput(): void {
    this.flushTimer = undefined
    for (const [id, raw] of this.running) {
      const item = codexItem(raw, this.liveOutput.get(id))
      if (item) this.host.emit({ type: 'item', sessionId: this.meta.id, item })
    }
  }

  /** `agent`: an agent of this chat asks (its thread id), not the chat's own turn */
  onRequest(r: RpcRequest, agent?: string): boolean {
    const p = r.params as Any
    const open = (): string => {
      const id = randomUUID()
      this.pending.set(id, r.id)
      if (agent) this.agentAsks.add(id)
      return id
    }
    const from = agent ? { agent } : {}
    // asked while Stop is winding the turn down: no card, the answer is no
    // a side chat is read-only: commands, edits and tool calls that ask are refused without a card
    if ((this.stopRequested || this.meta.sideOf) && /requestApproval$|elicitation\/request$/.test(r.method)) {
      this.server.rpc?.respond(r.id, r.method.endsWith('elicitation/request') ? { action: 'decline' } : { decision: 'decline' })
      return true
    }
    if (r.method === 'item/commandExecution/requestApproval') {
      const id = open()
      this.host.emit({
        type: 'permission',
        sessionId: this.meta.id,
        request: { id, ...from, toolName: 'Shell', title: `$ ${p.command ?? ''}`, detail: p.reason || undefined, canAllowForSession: true }
      })
      return true
    }
    if (r.method === 'item/fileChange/requestApproval') {
      const id = open()
      this.host.emit({
        type: 'permission',
        sessionId: this.meta.id,
        request: { id, ...from, toolName: 'Edit', title: tr("Modificări de fișiere"), detail: p.reason || undefined, diffs: this.diffs.get(p.itemId), canAllowForSession: true }
      })
      return true
    }
    // Codex asks for an MCP tool call (Jolty's tools, browser actions) as an elicitation with an empty form.
    // A link to open or a form with real fields cannot be answered here: declined, never opened on its own.
    if (r.method === 'mcpServer/elicitation/request') {
      const fields = Object.keys(p.requestedSchema?.properties || {})
      if (p.mode === 'url' || fields.length) {
        this.server.rpc?.respond(r.id, { action: 'decline' })
        this.notice(tr("{server} a cerut ceva ce Jolty nu poate afișa încă; cererea a fost refuzată.", { server: String(p.serverName || 'MCP') }), 'warn')
        return true
      }
      // "No questions": a tool call is not asked about (the sandbox and Jolty's own policy still bound it)
      if (noQuestions(this.meta.permissionMode)) {
        this.server.rpc?.respond(r.id, { action: 'accept', content: {} })
        return true
      }
      const id = open()
      this.elicitations.add(id)
      this.host.emit({
        type: 'permission',
        sessionId: this.meta.id,
        request: { id, ...from, toolName: `mcp__${p.serverName}`, title: String(p.message || p.serverName), canAllowForSession: false }
      })
      return true
    }
    return false
  }

  respond(requestId: string, decision: PermissionDecision): void {
    const rpcId = this.pending.get(requestId)
    if (rpcId === undefined) return
    this.pending.delete(requestId)
    this.agentAsks.delete(requestId)
    if (this.elicitations.delete(requestId)) this.server.rpc?.respond(rpcId, decision === 'deny' ? { action: 'decline' } : { action: 'accept', content: {} })
    else this.server.rpc?.respond(rpcId, { decision: decision === 'allow' ? 'accept' : decision === 'allowSession' ? 'acceptForSession' : 'decline' })
    this.host.emit({ type: 'permissionResolved', sessionId: this.meta.id, requestId })
  }

  async rewind(_id: string, _dryRun?: boolean): Promise<{ files: string[]; insertions: number; deletions: number }> {
    throw new Error(tr("Codex nu păstrează copii ale fișierelor pe mesaj. Folosește git pentru a reveni."))
  }

  /** A thread takes its config when it starts: it is loaded again before the next message. */
  async autoCompactChanged(): Promise<void> {
    this.reload = true
  }

  async compact(): Promise<void> {
    if (this.busy) throw new Error(tr("Conversația lucrează deja."))
    const operation = ++this.operation
    this.startPending = operation
    this.stopRequested = false
    this.pendingIdle = false
    let submitted = false
    const version = this.activityVersion
    this.setStatus('running')
    try {
      const rpc = await this.ensureThread()
      if (this.stopRequested) { this.setStatus('idle'); return }
      this.pendingIdle = false
      submitted = true
      await rpc.request('thread/compact/start', { threadId: this.threadId })
      if (this.operation === operation && this.pendingIdle) { this.finishTurn(); this.endTurn('idle') }
    } catch (err) {
      if (this.operation === operation) this.requestFailed(err, version, submitted)
    } finally { if (this.startPending === operation) this.startPending = 0 }
  }

  takeBack(): void {
    this.held.pop()
  }

  async interrupt(): Promise<void> {
    this.stops++
    await this.interruptTurn()
  }

  private async interruptTurn(): Promise<void> {
    this.stopRequested = true
    // a question waiting for the user would hold the turn: answer it no, now
    for (const id of [...this.pending.keys()]) this.respond(id, 'deny')
    // its agents work for this turn: they stop with it
    const agents = this.agents.turns()
    if (agents.length) void this.server.get().then((rpc) => agents.forEach((a) => void rpc.request('turn/interrupt', a).catch(() => undefined)))
    if (!this.threadId || !this.turnId) return
    const turnId = this.turnId
    if (this.interruptSent === turnId) return
    this.interruptSent = turnId
    const rpc = await this.server.get()
    try {
      await rpc.request('turn/interrupt', { threadId: this.threadId, turnId })
    } catch (err) {
      if (this.completedTurns.has(turnId)) return
      this.interruptSent = undefined
      throw err
    }
  }

  async setModel(model: string): Promise<void> {
    this.meta.model = model
    this.overrides.model = model
  }

  async setEffort(effort: string): Promise<void> {
    this.meta.effort = effort
    this.overrides.effort = effort
    this.effortSent = true
  }

  /** The Playwright server for this thread; reading pages runs on its own outside Manual mode. */
  private browserConfig(): Record<string, unknown> {
    // acting (click, type) is approved up front when the browser menu says "Liber"; a change reaches the thread when it next starts
    const free = loadSettings().siteTrust === 'free'
    const tools = this.meta.permissionMode === 'ask' ? {} : Object.fromEntries((free ? [...BROWSER_READ_TOOLS, ...BROWSER_ACT_TOOLS] : BROWSER_READ_TOOLS).map((t) => [t, { approval_mode: 'approve' }]))
    return { ...codexBrowserServer(this.meta.id), disabled_tools: BROWSER_BLOCKED_TOOLS, tools }
  }

  async setBrowser(on: boolean): Promise<void> {
    if (Boolean(this.meta.browser) === on) return
    this.meta.browser = on
    // thread config is fixed at start: the next message resumes the same thread with the new servers
    this.reload = true
  }

  async setComputer(on: boolean): Promise<void> {
    if (Boolean(this.meta.computer) === on) return
    this.meta.computer = on
    this.reload = true
  }

  /** Connectors on or off: the next turn runs on the thread resumed with the new list. */
  async connectorsChanged(): Promise<void> {
    if (offFor(this.meta).join('\n') !== this.loadedOff) this.reload = true
  }

  /** What the loaded thread has: this also names the servers of Codex's plugins, which are in no configuration file. */
  async connectorStatus(): Promise<ConnectorInfo[] | undefined> {
    const rpc = this.server.rpc
    if (!this.threadId || !rpc || rpc.exited || this.reload) return undefined
    try {
      const own = await codexOwnServers(rpc, engineDir(this.meta))
      const shared = sharedNames()
      const off = offFor(this.meta)
      const r = await rpc.request<Any>('mcpServerStatus/list', { threadId: this.threadId, detail: 'toolsAndAuthOnly' }, 4000)
      return ((r?.data || []) as Any[])
        // the disabled entries Jolty adds for connectors that are off are listed too, also the ones Codex never had
        .filter((s) => typeof s?.name === 'string' && (own.has(s.name) || !off.includes(s.name)))
        .map((s): ConnectorInfo => ({
          name: s.name,
          source: own.has(s.name) ? 'engine' : shared.includes(s.name) ? 'user' : 'plugin',
          status: s.authStatus === 'notLoggedIn' ? 'needs-auth' : statusOf(s.serverCapabilities ? 'connected' : undefined),
          tools: Object.keys(s.tools || {}).length,
          // the apps of the ChatGPT account have no switch per chat
          ...(s.name === 'codex_apps' || !KEY.test(s.name) ? { locked: true } : {})
        }))
    } catch {
      return undefined
    }
  }

  async setPermissionMode(mode: PermissionMode): Promise<void> {
    this.meta.permissionMode = mode
    this.overrides.approvalPolicy = MODES[mode].approvalPolicy
    this.overrides.sandboxPolicy = sandboxPolicy(mode, engineDir(this.meta))
  }

  onServerExit(reason: string): void {
    this.effortSent = false
    this.threadId = undefined
    clearTimeout(this.endTimer)
    this.finishTurn()
    this.notice(reason, 'error')
    this.setStatus('error', reason)
  }

  async close(): Promise<void> {
    this.agents.close()
    if (this.flushTimer) clearTimeout(this.flushTimer)
    clearTimeout(this.endTimer)
    for (const [id, rpcId] of this.pending) {
      this.server.rpc?.respond(rpcId, { decision: 'cancel' })
      this.pending.delete(id)
    }
    if (this.threadId) {
      this.server.sessions.delete(this.threadId)
      try {
        await this.server.rpc?.request('thread/unsubscribe', { threadId: this.threadId }, 5000)
      } catch {
        // the thread stays on disk either way
      }
    }
    this.threadId = undefined
  }
}
