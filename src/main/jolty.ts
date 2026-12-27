import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { Notification, powerSaveBlocker, shell } from 'electron'
import type {
  AskQuestion,
  AppSettings,
  AccountStatus,
  Attachment,
  ChatEvent,
  ChatItem,
  ClosedSession,
  EngineKind,
  ExternalSession,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  Profile,
  ProfileInput,
  ProviderBalance,
  LimitWindow,
  RateLimitSnapshot,
  BranchPreview,
  BranchResult,
  ChatContext,
  SessionMeta,
  StartSessionInput,
  TurnUsage,
  UsageSummary
} from '@shared/types'
import { autoCompactControl, cleanOwnWindow, type AutoCompactState } from '@shared/autocompact'
import { awaitsProject, engineDir, hasEffort, hasJoltyBrowser, hasJoltyComputer, hasJoltyTools, isAcp } from '@shared/types'
import { autoProjectOn, ensureProjectsRoot, listProjects, oldHelperDir, pickProject, projectInstruction, projectOfEdits, projectReply } from './projects'
import { activeBrowser, BROWSER_EXTENSION_URL, BROWSER_TOKEN_KEY, browserMode, browsers } from './browser'
import { nativeBrowser } from './jbrowser/native'
import { nativeComputer } from './computer/native'
import { capComputerMode } from './computer/policy'
import { afterStop } from './stop-gate'
import { readResume, Unread, type Resume } from './resume'
import { TaskBoard } from '@shared/tasks'
import { MESSAGE_ID } from '@shared/outbox'
import { drop, rewind as rewindFolder, snapshot } from './checkpoints'
import { cutBefore, dropSummary, type BranchCut } from '@shared/branch'
import { PowerGuard, systemShutdown } from './power'
import { ClaudeDriver } from './engines/claude'
import { CodexDriver } from './engines/codex'
import { AcpDriver } from './engines/acp'
import { GeminiWebDriver } from './engines/gemini-web'
import { carryInstructions } from './engines/user-instructions'
import { realBrowser } from './engines/gemini-browser'
import { realTools } from './engines/gemini-real-tools'
import { AGENTS, HERMES, OPENCODE } from './engines/acp-agent'
import { opencodeExecutable, opencodeOnce } from './engines/opencode-runtime'
import { hermesExecutable } from './engines/hermes-runtime'
import type { EngineDriver, EngineHost, EngineSession, OneShotOpts } from './engines/types'
import { DESCRIBE_PROMPT } from './engines/claude'
import { describeWithGemini } from './gemini-vision'
import { GEMINI_BROWSER } from '@shared/gemini'
import { endpointCost, fetchBalance } from './balance'
import { ClaudeWeb } from './claude-web'
import type { ClaudeResets, ClaudeWebInfo } from '@shared/claude-resets'
import * as local from './local'
import { claudeSettingsOverride } from './runtime'
import { prepareAttachments, filePrompt } from './attachments'
import { handoffPrompt, referencePrompt, roughTokens, sameProvider } from './handoff'
import { lastCallOf } from './chat-context'
import { gitDiff, reviewerFor, reviewPrompt, transcriptDiff } from './review'
import * as store from './store'
import { retryUnsaved } from './disk'
import { isGreeting, readTitle, titlePrompt } from './auto-title'
import { referencePath, writeReference } from './reference'
import { removeProfileFiles } from './profile-files'
import { turnFooterIndex } from '@shared/work-status'
import { LeadWake, wakeDisplay, wakePrompt, type KidReport, type TurnEnd } from '@shared/lead-wake'
import { NOT_YOURS_TO_LEAD, bindJoltyTools, toolOff } from './jolty-tools'
import { checkCwd, NEWS_ANSWER, PendingAsks, tail } from './session-tools'
import { pcStatus } from './pc-status'
import { formatLocks, heldBy, ResourceLocks, type Lock, type LockCall } from './locks'
import type { ChangeAsk } from '@shared/model-access'
import { isSettingKey, SETTINGS } from '@shared/settings-registry'
import { cleanNames, guessSource, mergeConnectors, type ChatConnectors, type ConnectorInfo } from '@shared/connectors'
import { searchOf, spokenName, usesOf } from '@shared/connector-use'
import { acpConnectors, allKnownConnectors, claudeConnectors, rememberSeen, sharedNames } from './connectors'
import { alwaysFor, JOLTY_OWN_SERVERS, offFor } from './connector-off'
import { hermesHome } from './engines/hermes-runtime'
import { cleanAnswers } from './ask-user'
import { isWish } from '@shared/ask'
import { CouncilDesk, type CouncilTarget } from './council'
import { framesFor, ffmpegs } from './video-frames'
import { CHAT_HEAR_SECONDS, hearAll } from './hearing'
import { accepts, browserSignIn, fileKind, fileKindsOf, readAskFiles, type AskInput, type AskProfile } from './ask-model'
import { checkEffort, resolveChildPick, wantsOwnModel, type ChildPickInput } from './child-pick'
import { addWorktree, gitRoot, removeWorktree } from './workers'
import { cutNote, folderState } from './cut-from'
import * as trash from './trash'
import { learnedFiles, learnedSince, learningNudge } from './learning'
import { reviewChat, setHelper } from './gemini-learning'
import { forgetTranscript } from './transcript-query'
import { Scheduler } from './scheduler'
import { LimitContinue } from './limit-continue'
import { autoAllowed, isFull, isLimitError, isPaid, pickModel, rankTargets, staysWithProvider, type LimitTarget } from '@shared/limit-stop'
import { chosenEffort } from '@shared/effort-choice'
import * as modelWatch from './model-watch'
import { modelScore } from '@shared/scores'
import { isNanoGptProfile, summarizePrivacy, UNKNOWN_PRIVACY, type PrivacySummary } from '@shared/nanogpt'
import { nanoCatalog, nanoModelNow } from './nanogpt-catalog'
import { canHelpSetup, setupHelperBrief } from '@shared/setup'
import { candidates, FULL_PERCENT, pickAuto, rankHelpers, worthRouting, type Candidate } from './auto-model'
import { newestOpus } from '../shared/claude-models'
import { nextRun, type ScheduledTask } from '@shared/schedule'
import type { UpdateHold } from '@shared/update-wait'
import { dateLocale, getLang, LANG_ENGLISH_NAME, tr } from '@shared/i18n'
import { newExtras } from '@shared/limits'
import { childModeFor, withDetectedAgents } from './first-run'
import { saveTranscriptAsync, transcriptSize } from './transcript-save'
import { TranscriptCache } from './transcript-cache'
import { lastIndexWhere } from '@shared/last-index'
import { agentCall, stampAgent, stopAgent } from '@shared/agent-cards'
import { lastSnippet as lastSnippetOf } from '@shared/row-subtitle'
import { Outcomes } from './outcomes'
import { withParallelInstruction } from '@shared/parallel'
import { cleanImproved, clipForContext, improvePrompt, improveQuestion } from '@shared/improve-prompt'
import { listed, sideBrief, sideStart, withBrief } from './side-chat'


export const ENGINE_NAMES: Record<EngineKind, string> = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes', opencode: 'OpenCode', gemini: 'Gemini' }

/** below this a compaction costs more than it saves (tokens in the context) */
const COMPACT_MIN = 20000
/** a scheduled task this close starts before a restart would be over */
const TASK_SOON_MS = 2 * 60_000
/** sessions one lead may start in all, and how many of all started sessions work at the same time */
const MAX_CHILDREN = 20
/** The longest one answer of ask_model may take. */
const ASK_MS = 600_000
const MAX_RUNNING_CHILDREN = 8

function gitState(cwd: string): Promise<string> {
  const run = (args: string[]): Promise<string> =>
    new Promise((resolve) => execFile('git', args, { cwd, timeout: 5000, windowsHide: true }, (err, out) => resolve(err ? '' : String(out))))
  return Promise.all([run(['status', '--short']), run(['diff', '--stat']), run(['log', '--oneline', '-5'])]).then(([status, diff, log]) =>
    [status && `git status --short:\n${status}`, diff && `git diff --stat:\n${diff}`, log && `ultimele commit-uri:\n${log}`].filter(Boolean).join('\n')
  )
}

const claudeHome = (p: Profile): string => store.profileDir(p) || path.join(os.homedir(), '.claude')

// Jolty's own one-shot calls (conversation titles, prompt rewrites, picture descriptions) leave sessions in the engine's folder; importAll must not list them as chats.
const HELPER_PROMPT = /^(\[external unsupported block: image\]\s*)?(Name this conversation so the user can find it|Rewrite the message below|Another AI model that cannot see images|You are a prompt engineer)/

// The model-catalog probe opens an empty OpenCode session in the home folder each time it runs; it keeps the engine's default title.
const PROBE_TITLE = /^New session - \d{4}-\d\d-\d\dT[\d:.]+Z$/
const isProbe = (s: { title: string; cwd?: string }): boolean => PROBE_TITLE.test(s.title) && s.cwd === os.homedir()

/** A helper call, by its title or (when the engine gave a summary as title) by what was first said in it. */
const isHelper = (s: { title: string; firstPrompt?: string }): boolean =>
  HELPER_PROMPT.test(s.title.trim()) || (s.firstPrompt !== undefined && HELPER_PROMPT.test(s.firstPrompt.trim()))

/** Copies a Claude Code conversation (transcript, subagents, file checkpoints) into another profile's folder so it resumes there. */
function copyClaudeSession(from: Profile, to: Profile, id: string): boolean {
  const src = claudeHome(from)
  const dst = claudeHome(to)
  if (path.resolve(src).toLowerCase() === path.resolve(dst).toLowerCase()) return true
  const projects = path.join(src, 'projects')
  let found = false
  for (const dir of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    const file = path.join(projects, dir, `${id}.jsonl`)
    if (!fs.existsSync(file)) continue
    found = true
    fs.mkdirSync(path.join(dst, 'projects', dir), { recursive: true })
    fs.copyFileSync(file, path.join(dst, 'projects', dir, `${id}.jsonl`))
    const sub = path.join(projects, dir, id)
    if (fs.existsSync(sub)) fs.cpSync(sub, path.join(dst, 'projects', dir, id), { recursive: true })
  }
  const history = path.join(src, 'file-history', id)
  if (fs.existsSync(history)) fs.cpSync(history, path.join(dst, 'file-history', id), { recursive: true })
  return found
}

/** The brief for a conversation moving to another provider (see handoff.ts). */
function brief(src: SessionMeta, srcProfile: Profile | undefined, items: ChatItem[], git: string, next?: string): string {
  const graph = fs.existsSync(path.join(src.cwd, 'graphify-out', 'GRAPH_REPORT.md'))
  return handoffPrompt({ engine: ENGINE_NAMES[src.engine], profile: srcProfile?.name, cwd: src.cwd }, items, git, { next, graph })
}

/** what a helper model says instead of an answer when it is not logged in, out of usage or out of funds */
const HELPER_ERROR = /not logged in|\/login|authentication|unauthori[sz]ed|invalid api key|insufficient|rate limit|hit your|session limit|usage limit|limit reached|quota|credit balance|resets? (at )?\d|^(failed|error)\b/i

export class Jolty {
  readonly claude = new ClaudeDriver()
  readonly codex = new CodexDriver()
  readonly hermes = new AcpDriver(HERMES.launch, HERMES)
  readonly opencode = new AcpDriver(OPENCODE.launch, OPENCODE)
  readonly gemini = new GeminiWebDriver(realBrowser, realTools)
  private live = new Map<string, EngineSession>()
  /** conversations with a turn under way */
  private busy = new Set<string>()
  /** when the running turn of each chat began and the output tokens its engine reported so far: stamped on the answer when it ends */
  private turnClock = new Map<string, { start: number; out?: number }>()
  /** a chat is working right now (what the use-time counter reads) */
  anyBusy = (): boolean => this.busy.size > 0
  /** conversations the user stopped whose engine has not said "idle" yet: see stop-gate.ts */
  private stopped = new Set<string>()
  // a stop in progress: the turn that ends now was stopped by the user (stampTurn marks its footer)
  private stopping = new Set<string>()
  /** tokens in each conversation's context after its last request, from the engine's context events */
  private ctxUsed = new Map<string, number>()
  /** the same with its time and cache lifetime, saved with the chat when the turn ends (SessionMeta.ctx) */
  private ctxLast = new Map<string, ChatContext>()
  /** chats whose first message took the brief of the earlier chat with it (refFrom), while the engine has not answered */
  private briefed = new Set<string>()
  /** callers waiting for a conversation's turn to end (see waitIdle, compactAndWait) */
  private idleWaiters = new Set<(sessionId: string) => void>()
  private compactFailWaiters = new Set<(sessionId: string) => void>()
  private transcripts = new TranscriptCache((id) => this.busy.has(id) || this.live.has(id) || this.temps.has(id) || this.saveTimers.has(id) || this.saving.has(id))
  private saveTimers = new Map<string, NodeJS.Timeout>()
  private saving = new Set<string>()
  private saveCost = new Map<string, number>()
  private removingProfiles = new Set<string>()
  /** "turn the PC off when the work is done", or at a time, or sleep, restart…: see power.ts */
  readonly power = new PowerGuard({
    emit: (e) => this.send(e),
    busy: () => this.busy.size,
    notify: (title, body) => {
      if (Notification.isSupported() && !process.env.JOLTY_TEST) new Notification({ title, body }).show()
    },
    shutdown: process.env.JOLTY_TEST ? () => () => undefined : systemShutdown,
    keepAwake: (on) => {
      if (on && this.awakeId === undefined) this.awakeId = powerSaveBlocker.start('prevent-app-suspension')
      else if (!on && this.awakeId !== undefined) {
        powerSaveBlocker.stop(this.awakeId)
        this.awakeId = undefined
      }
    }
  })
  private awakeId?: number
  /** the kill key was pressed: until the user writes to a chat again (the ones in here), the setting gives its sessions no computer */
  private wroteSinceKill?: Set<string>
  /** questions of the computer server waiting for the user's yes or no */
  private computerAsks = new Map<string, { sessionId: string; resolve: (d: PermissionDecision) => void; pcOnly?: boolean }>()
  private questionAsks = new Map<string, { sessionId: string; questions: AskQuestion[]; resolve: (a: Record<string, string> | undefined) => void }>()
  /** temporary chats: kept here only, never in sessions.json or transcripts/ */
  private temps = new Map<string, SessionMeta>()
  private trackedTemps = new Set<string>()
  /** ended temporary chats: a late event from the dying engine must not write them back to disk */
  private wiped = new Set<string>()
  /** side chats not sent to yet: their first message carries this brief of the main chat */
  private sideBriefs = new Map<string, string>()
  /** "Ask another model" on an answer (council.ts) */
  readonly council = new CouncilDesk({
    items: (id) => this.transcript(id),
    cwd: (id) => this.meta(id).cwd,
    resolve: (pick) => this.councilTarget(pick),
    ask: (t, prompt, images, opts) => (t.profile.engine === 'opencode' ? opencodeOnce(prompt, t.model!.id, opts) : this.driver(t.profile.engine).describe(t.profile, images, prompt, t.model?.id, opts)),
    record: (u) => this.recordUsage(u),
    put: (sessionId, item) => {
      const t = this.transcript(sessionId)
      const i = lastIndexWhere(t, (x) => x.id === item.id)
      if (i < 0) return
      t[i] = item
      this.scheduleSave(sessionId)
      this.send({ type: 'item', sessionId, item })
    },
    settings: () => store.loadSettings(),
    save: (patch) => {
      store.saveSettings(patch)
      this.send({ type: 'settingsChanged' })
    }
  })
  /** leads that ended their turn while their sessions still work: woken by the next session that ends, never by polling */
  private leadWake = new LeadWake()
  private wakeTimers = new Map<string, NodeJS.Timeout>()
  /** messages the engines have not read yet, for resume.json */
  private unread = new Unread()
  /** Jolty is closing: a turn that ends now was cut, it wakes nobody */
  private leaving = false
  /** Jolty was opened again by an update: the PC's window goes back to the chat that was open */
  resumed = false
  /** how the turns nobody has looked at yet ended: the "Waiting for you" page */
  readonly outcomes = new Outcomes({
    load: () => store.loadOutcomes(),
    save: (f) => store.saveOutcomes(f),
    send: (e) => this.send(e),
    sessions: () => store.loadSessions(),
    temporary: (id) => this.temps.has(id)
  })
  readonly scheduler = new Scheduler({
    run: (t) => this.runTask(t),
    // a run that goes on elsewhere, or at the reset of its account, is not over: the next one waits for it
    busy: (id) => this.busy.has(id) || this.limits.goesOn(id),
    profileExists: (id) => store.loadProfiles().some((p) => p.id === id),
    changed: () => this.send({ type: 'schedules' }),
    dropped: (id) => this.limits.unscheduled(id)
  })

  /** chats stopped by a usage limit: see limit-continue.ts */
  readonly limits: LimitContinue = new LimitContinue({
    meta: (id) => this.live.get(id)?.meta ?? this.findMeta(id),
    save: (meta) => {
      this.saveMeta(meta)
      this.send({ type: 'meta', sessionId: meta.id, meta })
    },
    items: (id) => this.transcript(id),
    profile: (id) => store.loadProfiles().find((p) => p.id === id),
    limits: (id) => store.loadLimits()[id],
    refresh: (id) => this.refreshLimits(id),
    targets: (id) => this.limitTargets(id),
    move: (id, to) => this.moveForLimit(id, to),
    send: (id, prompt, attachments, display) => this.accept(id, prompt, attachments, display, false, true),
    notice: (id, text, level) => this.onEngineEvent({ type: 'item', sessionId: id, item: { kind: 'notice', id: randomUUID(), text, level } }),
    turnEnded: (e) => this.onEngineEvent(e),
    auto: () => store.loadSettings().limitAuto === true,
    working: (id) => this.busy.has(id) || this.announced.has(id) || this.handing.has(id),
    stops: (id) => this.stopCount.get(id) ?? 0,
    schedule: (id, at) => {
      const meta = this.findMeta(id)
      if (meta) this.scheduler.addResume(meta, at)
    },
    unschedule: (id) => this.scheduler.dropResume(id)
  })

  /** the claude.ai sign-ins of the Claude profiles (limit resets and promotions) */
  readonly claudeWeb = new ClaudeWeb(
    (e) => this.send(e),
    () => this.profiles()
  )

  async claudeWebList(): Promise<{ infos: ClaudeWebInfo[]; resets: ClaudeResets[] }> {
    const saved = store.loadClaudeWeb()
    const infos = await Promise.all(this.profiles().filter((p) => saved[p.id]).map((p) => this.claudeWeb.info(p)))
    return { infos, resets: Object.values(store.loadResets()) }
  }

  /** whether Jolty can be opened from a phone now (main/index.ts gives it) */
  phone: () => Promise<{ enabled: boolean; url?: string }> = async () => ({ enabled: false })

  /** what each conversation waits on the user for, and when it last did something */
  private asks = new PendingAsks()
  /** leads in wait_for_sessions: told of every turn that ends and every question to the user */
  private childWaiters = new Set<(e: ChatEvent) => void>()
  private send: (e: ChatEvent) => void

  constructor(send: (e: ChatEvent) => void) {
    this.send = (e) => {
      this.asks.track(e)
      if (this.childWaiters.size && (e.type === 'permission' || (e.type === 'status' && e.status !== 'running'))) for (const w of [...this.childWaiters]) w(e)
      send(e)
    }
    this.codex.onLimits = (s) => this.recordLimits(s)
    this.claudeWeb.start()
    this.transcripts.start()
    setHelper({ ask: (prompt) => this.helperAsk(prompt), enabled: () => store.loadSettings().learningLoop !== false })
    nativeBrowser.chat = (id) => this.chat(id)
    bindJoltyTools({
      sessions: () => store.loadSessions(),
      meta: (id) => this.findMeta(id),
      history: (id) => this.loadHistory(id),
      scheduler: this.scheduler,
      startChild: (lead, input) => this.startChild(lead, input),
      children: (lead) => store.loadSessions().filter((s) => s.parentId === lead),
      busy: (id) => this.atWork(id),
      locks: (id) => this.lockLine(id),
      lock: (sid, call) => this.lock(sid, call),
      waiting: (id) => this.asks.of(id),
      lastActivity: (id) => this.asks.lastActivity(id),
      lastAnswer: (id, max) => this.lastAnswer(id, max),
      problem: (id) => this.lastProblem(id),
      waitIdle: (ids, ms, lead, any) => this.waitIdle(ids, ms, lead, any),
      unread: (lead, ids) => this.leadWake.unread(lead, ids, (id) => this.atWork(id)),
      closeChild: (lead, id, stop) => this.closeChild(lead, id, stop),
      pcStatus: async (sid) => {
        const text = await pcStatus()
        const yours = [...this.busy].filter((id) => this.findMeta(id)?.parentId === sid).length
        return `${text}\nJolty conversations working: ${this.busy.size}${yours ? ` (${yours} started by you)` : ''}`
      },
      takeOver: (lead, id) => this.takeOver(lead, id),
      news: (lead) => this.leadNews(lead),
      seen: (lead, ids) => this.readByLead(lead, ids),
      sendTo: (lead, id, text, computer) => this.sendToChild(lead, id, text, computer),
      askable: () => this.askable(),
      ask: (input) => this.askModel(input),
      project: (sid, name, create) => this.setProject(sid, name, create),
      askUser: (sid, questions, signal) => this.askUser(sid, questions, signal),
      showPhoneLink: async (sid) => {
        // the time in the id tells the window that this card was asked for just now, so it shows its code at once (components/PhoneLinkCard.tsx)
        this.onEngineEvent({ type: 'item', sessionId: sid, item: { kind: 'notice', id: `phone-link-${Date.now()}`, text: tr("Jolty pe telefon"), level: 'info', card: 'phone' } })
        const s = await this.phone()
        return { on: s.enabled, address: Boolean(s.url) }
      }
    })
    // the list is cleaned at start, not only when the user refreshes it
    const all = store.loadSessions()
    const clean = this.withoutProbes(all)
    // a continuation whose entry is gone (Jolty stopped right as it started): the chat offers to go on instead of promising it
    const planned = new Set(this.scheduler.list().filter((t) => t.enabled).map((t) => t.resumes))
    const broken = clean.filter((m) => m.limit?.resumeAt && !planned.has(m.id))
    for (const m of broken) m.limit = { ...m.limit!, resumeAt: undefined }
    if (clean.length !== all.length || broken.length) store.saveSessions(clean)
    // the Computer switch stays as the user left it, across restarts and updates: it only says the model may ask for the PC, each action still goes through the
    // chat's permission mode, and Ctrl+Alt+Esc (or the switch itself) turns it off for good
    nativeComputer.bind({
      mode: (sid) => this.computerCap(sid)?.mode ?? (this.live.get(sid)?.meta ?? this.findMeta(sid))?.permissionMode,
      enabled: (sid) => Boolean((this.live.get(sid)?.meta ?? this.findMeta(sid))?.computer),
      askEach: (sid) => this.computerCap(sid)?.askEach === true,
      skydive: (sid) => (this.live.get(sid)?.meta ?? this.findMeta(sid))?.skydive === true,
      stop: (sid) => void this.interrupt(sid).catch(() => undefined),
      ask: (sid, q, also) => this.askComputer(sid, q, also),
      notice: (sid, text, level) => this.onEngineEvent({ type: 'item', sessionId: sid, item: { kind: 'notice', id: randomUUID(), text, level } }),
      killed: (using) => this.computerKilled(using)
    })
    this.addDetectedAgents()
    store.fixProfileColors()
    this.resume()
  }

  /** Hermes and OpenCode get their profile as soon as they are installed, at startup or right after the install button. */
  addDetectedAgents(): void {
    const before = store.loadProfiles()
    const after = withDetectedAgents(before, { hermes: Boolean(hermesExecutable()), opencode: Boolean(opencodeExecutable()) })
    if (after.length !== before.length) store.saveProfiles(after)
  }

  /**
   * Welcome screen, "I have a subscription": the account already signed in on this PC is used as it is, otherwise
   * a profile with its own login folder is created and the caller opens the sign-in.
   */
  async connectAccount(engine: unknown): Promise<{ profile: Profile; loggedIn: boolean }> {
    if (engine !== 'claude' && engine !== 'codex' && engine !== 'gemini') throw new Error('Motor necunoscut')
    const all = store.loadProfiles()
    if (engine === 'gemini') {
      // the subscription lives in the browser: one profile, and the sign-in happens on Google's page there
      const existing = all.find((p) => p.engine === 'gemini')
      const profile = existing ?? this.createProfile({ name: 'Gemini', engine: 'gemini', auth: 'existing' })
      return { profile, loggedIn: existing ? (await this.gemini.check(existing)).loggedIn : false }
    }
    const id = `${engine}-main`
    if (!all.some((p) => p.id === id)) {
      const main: Profile = {
        id, name: engine === 'claude' ? tr("Claude (contul principal)") : tr("Codex (contul principal)"), engine, auth: 'subscription', isDefaultDir: true, color: store.freeColor(all)
      }
      if ((await this.driver(engine).status(main)).loggedIn) {
        store.saveProfiles([...all, main])
        return { profile: main, loggedIn: true }
      }
    }
    return { profile: this.createProfile({ name: ENGINE_NAMES[engine], engine, auth: 'subscription' }), loggedIn: false }
  }

  private driver(engine: EngineKind): EngineDriver {
    if (engine === 'hermes') return this.hermes
    if (engine === 'opencode') return this.opencode
    if (engine === 'gemini') return this.gemini
    if (engine === 'claude') return this.claude
    if (engine === 'codex') return this.codex
    throw new Error('Motor necunoscut')
  }

  // -------------------------------------------------------------------------
  // Profiles
  // -------------------------------------------------------------------------
  profiles(): Profile[] {
    const all = store.loadProfiles()
    const secrets = new Set(all.filter((p) => store.getSecret(p.id)).map((p) => p.id))
    const cookies = new Set(all.filter((p) => store.getSecret(p.id + ':cookie')).map((p) => p.id))
    return all.map((p) => ({ ...p, hasSecret: secrets.has(p.id), hasCookie: cookies.has(p.id) }))
  }

  profile(id: string): Profile {
    if (this.removingProfiles.has(id)) throw new Error(tr("Profil inexistent"))
    const p = store.loadProfiles().find((x) => x.id === id)
    if (!p) throw new Error(tr("Profil inexistent"))
    return p
  }

  createProfile(input: ProfileInput): Profile {
    const all = store.loadProfiles()
    if (!['claude', 'codex', 'hermes', 'opencode', 'gemini'].includes(input.engine)) throw new Error('Motor necunoscut')
    const agent = ENGINE_NAMES[input.engine]
    if (isAcp(input.engine) !== (input.auth === 'existing')) throw new Error(tr("{agent} folosește configurația existentă.", { agent }))
    if (isAcp(input.engine) && all.some((p) => p.engine === input.engine)) throw new Error(tr("Profilul {agent} există deja.", { agent }))
    if (isAcp(input.engine) && (input.secret || input.baseUrl || input.models?.length)) throw new Error(tr("Configurează modelul și cheia în {agent}.", { agent }))
    if (input.engine === 'codex' && input.auth === 'endpoint') throw new Error(tr("Endpoint-urile compatibile sunt disponibile doar pentru motorul Claude Code"))
    const profile: Profile = {
      id: randomUUID().slice(0, 8),
      name: input.name.trim() || tr("Profil nou"),
      engine: input.engine,
      auth: input.auth,
      // Claude API-key/endpoint profiles reuse ~/.claude (settings, skills, MCP); logins need their own folder.
      isDefaultDir: isAcp(input.engine) || (input.engine === 'claude' && input.auth !== 'subscription'),
      baseUrl: input.baseUrl?.trim() || undefined,
      models: input.models?.map((m) => m.trim()).filter(Boolean),
      vision: input.vision,
      local: input.local,
      price: input.price || undefined,
      color: store.freeColor(all)
    }
    store.saveProfiles([...all, profile])
    if (input.secret) store.setSecret(profile.id, input.secret.trim())
    if (input.cookie) store.setSecret(profile.id + ':cookie', input.cookie.trim())
    return profile
  }

  updateProfile(id: string, patch: Partial<ProfileInput>): Profile {
    const all = store.loadProfiles()
    const p = all.find((x) => x.id === id)
    if (!p) throw new Error(tr("Profil inexistent"))
    if (isAcp(p.engine) && (patch.secret !== undefined || patch.baseUrl !== undefined || patch.models !== undefined)) throw new Error(tr("Configurează modelul și cheia în {agent}.", { agent: ENGINE_NAMES[p.engine] }))
    if (patch.name !== undefined) p.name = patch.name.trim() || p.name
    if (patch.baseUrl !== undefined) p.baseUrl = patch.baseUrl.trim() || undefined
    if (patch.models !== undefined) p.models = patch.models.map((m) => m.trim()).filter(Boolean)
    if (patch.vision !== undefined) p.vision = patch.vision
    if (patch.price !== undefined) p.price = patch.price || undefined
    if (patch.secret !== undefined) store.setSecret(id, patch.secret.trim() || undefined)
    if (patch.cookie !== undefined) store.setSecret(id + ':cookie', patch.cookie.trim() || undefined)
    store.saveProfiles(all)
    if (p.engine === 'codex') this.codex.reset(id)
    return p
  }

  async removeProfile(id: string): Promise<void> {
    const p = this.profile(id)
    this.removingProfiles.add(id)
    try {
      if (p.engine === 'claude') await this.claude.releaseProfile(id)
      // Close the engine sessions first and wait: the process keeps files open in the config folder until it exits.
      // Saved chats stay (Jolty keeps their transcript, "Continue in" moves them to another account); temporary ones go.
      for (const s of this.temps.values()) if (s.profileId === id) await this.removeSession(s.id)
      for (const s of store.loadSessions()) {
        if (s.profileId !== id) continue
        await this.live.get(s.id)?.close()
        this.live.delete(s.id)
      }
      if (p.engine === 'codex') await this.codex.releaseProfile(id)
      const dir = store.profileDir(p)
      if (dir) {
        // Windows keeps the folder locked while the engine process still has files open in it:
        // close() only ends the stream, the process exits a moment later. Hand-rolled retry because
        // Node's maxRetries does not retry EPERM (measured, Node 25).
        for (let i = 0; ; i++) {
          try {
            removeProfileFiles(dir)
            break
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code
            if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'ENOTEMPTY') throw e
            if (i >= 15) {
              throw new Error(
                tr("Contul nu a putut fi șters: folderul lui de configurare este încă folosit (fereastra de autentificare deschisă sau o conversație care încă rulează pe acest cont). Închide-le și încearcă din nou.")
              )
            }
            await new Promise((r) => setTimeout(r, 250))
          }
        }
      }
      store.setSecret(id, undefined)
      store.setSecret(id + ':cookie', undefined)
      store.saveProfiles(store.loadProfiles().filter((x) => x.id !== id))
    } finally {
      this.removingProfiles.delete(id)
    }
  }

  async status(id: string): Promise<AccountStatus> {
    const p = this.profile(id)
    const s = await this.driver(p.engine).status(p)
    if (p.engine === 'claude') {
      const warn = claudeSettingsOverride(p)
      if (warn) return { ...s, error: warn }
    }
    return s
  }

  /** The user pressed "Check": the engine may open its page to look. */
  async checkAccount(id: string): Promise<AccountStatus> {
    const p = this.profile(id)
    return (await this.driver(p.engine).check?.(p)) ?? this.status(id)
  }

  login(id: string): Promise<AccountStatus> {
    const p = this.profile(id)
    return this.driver(p.engine).login(p)
  }

  logout(id: string): Promise<AccountStatus> {
    const p = this.profile(id)
    return this.driver(p.engine).logout(p)
  }

  async models(id: string): Promise<ModelOption[]> {
    const p = this.profile(id)
    return modelWatch.decorate(p, await this.driver(p.engine).models(p))
  }

  /**
   * What NanoGPT says each route of each model keeps, read here because the renderer's CSP blocks outside requests.
   * A model without an answer has no entry; nothing here throws.
   */
  async privacy(id: string): Promise<Record<string, PrivacySummary>> {
    const p = this.profile(id)
    const out: Record<string, PrivacySummary> = {}
    if (!isNanoGptProfile(p)) return out
    const base = (p.baseUrl || '').replace(/\/+$/, '')
    const key = store.getSecret(p.id)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (key) headers.Authorization = `Bearer ${key}`
    await Promise.all(
      (p.models || []).map(async (model) => {
        try {
          const res = await fetch(`${base}/models/${encodeURIComponent(model)}/providers`, { headers, signal: AbortSignal.timeout(8000) })
          if (!res.ok) return
          const summary = summarizePrivacy(((await res.json()) as { providers?: Parameters<typeof summarizePrivacy>[0] })?.providers)
          // a model NanoGPT lists no routes for runs on a fixed route it does not describe: say so instead of staying silent
          out[model] = summary ?? UNKNOWN_PRIVACY
        } catch {
          // offline or slow: the model simply has no chip
        }
      })
    )
    return out
  }

  // -------------------------------------------------------------------------
  // Events from engines
  // -------------------------------------------------------------------------
  private host(): EngineHost {
    return {
      emit: (e) => this.onEngineEvent(e),
      recordUsage: (u) => this.recordUsage(u),
      recordLimits: (s) => this.recordLimits(s),
      limitHit: (sid, hint) => this.limits.hit(sid, hint),
      askUser: (sid, questions, signal) => this.askUser(sid, questions, signal)
    }
  }

  private recordUsage(u: TurnUsage): TurnUsage {
    const p = store.loadProfiles().find((x) => x.id === u.profileId)
    // what a temporary chat spent counts, which chat it was is nobody's business
    if (u.sessionId && (this.live.get(u.sessionId)?.meta.temporary ?? !this.findMeta(u.sessionId))) u = { ...u, sessionId: undefined }
    if (p?.auth === 'endpoint') u = { ...u, costUsd: endpointCost(u, p, nanoModelNow(p, u.model)?.price) }
    store.appendUsage(u)
    this.send({ type: 'usage', usage: u })
    return u
  }

  /** The tokens of a question asked on the side (a title, ask_model, a review): they are spent on the account like any other. */
  private onTheSide(p: Profile, model?: string): OneShotOpts {
    return { usage: (u) => void this.recordUsage({ ...u, profileId: p.id, engine: p.engine, model: model || p.name, ts: Date.now(), helper: true }) }
  }

  private recordLimits(s: RateLimitSnapshot): RateLimitSnapshot {
    const before = store.loadLimits()[s.profileId]?.windows
    const merged = store.saveLimit(s)
    // a full read that lists a bucket the last one did not have: a model included in the plan, a promotion
    if (s.complete) this.announceExtras(s.profileId, newExtras(before, merged.windows))
    this.power.onLimits(merged)
    this.send({ type: 'limits', snapshot: merged })
    return merged
  }

  private announceExtras(profileId: string, fresh: LimitWindow[]): void {
    if (!fresh.length || process.env.JOLTY_TEST || !Notification.isSupported()) return
    const profile = this.profiles().find((p) => p.id === profileId)
    for (const w of fresh) {
      const vars = { n: Math.round(w.allowance || 0), used: Math.round(w.usedPercent), when: w.resetsAt ? new Date(w.resetsAt).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : tr("ora resetării indisponibilă") }
      const body = w.allowance
        ? tr("Până la {n}% din limita săptămânală. Se numără separat: {used}% folosit, resetare {when}.", vars)
        : tr("Se numără separat de limita planului: {used}% folosit, resetare {when}.", vars)
      new Notification({ title: tr("Nou în contul {profile}: {name}", { profile: profile?.name || 'Claude', name: w.label }), body }).show()
    }
  }

  private transcript(sessionId: string): ChatItem[] {
    let t = this.transcripts.get(sessionId)
    if (!t) {
      // an agent of an earlier run of Jolty ended with it, whatever its card said last
      t = store.loadTranscript(sessionId).map((it) => stopAgent(it))
      this.transcripts.set(sessionId, t)
    }
    return t
  }

  /** The first line of the last answer, kept with the session when a turn ends: the second line of its sidebar row. */
  private noteSnippet(sessionId: string): void {
    const meta = this.findMeta(sessionId)
    if (!meta || meta.sideOf) return
    const lastSnippet = lastSnippetOf(this.transcript(sessionId)) || meta.lastSnippet
    const ctx = this.ctxLast.get(sessionId) ?? meta.ctx
    if (lastSnippet === meta.lastSnippet && ctx?.at === meta.ctx?.at && ctx?.used === meta.ctx?.used) return
    // the engine's own copy of the meta would write the old line back with its next update
    const engine = this.live.get(sessionId)
    if (engine) Object.assign(engine.meta, { lastSnippet, ctx })
    this.saveMeta({ ...meta, lastSnippet, ctx })
    // told before the turn's end: the box must not take a chat that was just read for one with a cold cache
    if (ctx !== meta.ctx) this.send({ type: 'meta', sessionId, meta: this.findMeta(sessionId) ?? meta })
  }

  /** Something Jolty learned about a chat, kept with it: the chat was not used, so it does not move up in the list. */
  private patchMeta(sessionId: string, patch: Partial<SessionMeta>): void {
    const live = this.live.get(sessionId)
    if (live) Object.assign(live.meta, patch)
    const temp = this.temps.get(sessionId)
    if (temp) Object.assign(temp, patch)
    else {
      const all = store.loadSessions()
      const i = all.findIndex((s) => s.id === sessionId)
      if (i < 0) return
      all[i] = { ...all[i], ...patch }
      store.saveSessions(all)
    }
    const meta = this.findMeta(sessionId)
    if (meta) this.send({ type: 'meta', sessionId, meta })
  }

  /** The size of a Claude chat being opened, from Claude Code's own file: chats from before Jolty kept it, or that went on in a terminal. */
  private async refreshCtx(meta: SessionMeta): Promise<void> {
    if (meta.engine !== 'claude' || !meta.engineSessionId || meta.temporary || meta.sideOf || this.live.has(meta.id)) return
    const p = store.loadProfiles().find((x) => x.id === meta.profileId)
    const found = p && (await lastCallOf(claudeHome(p), engineDir(meta), meta.engineSessionId))
    const now = this.findMeta(meta.id)
    // the file dates a call when its answer began; Jolty when it ended
    if (!found || !now || this.live.has(meta.id) || found.at <= (now.ctx?.at ?? 0)) return
    this.patchMeta(meta.id, { ctx: { ...found, window: now.ctx?.window } })
  }

  private scheduleSave(sessionId: string): void {
    if (this.temps.has(sessionId) || this.saveTimers.has(sessionId)) return
    // a long conversation takes longer to write: the next save waits in proportion (to the time it took and to its size), so streaming
    // never keeps the disk busy: at most about 1 MB a second for each chat that works
    const delay = Math.min(15000, Math.max(800, (this.saveCost.get(sessionId) ?? 0) * 8, transcriptSize(sessionId) / 1000))
    this.saveTimers.set(
      sessionId,
      setTimeout(() => {
        this.saveTimers.delete(sessionId)
        void this.saveNow(sessionId)
      }, delay)
    )
  }

  private async saveNow(sessionId: string): Promise<void> {
    if (this.saving.has(sessionId)) return this.scheduleSave(sessionId)
    this.saving.add(sessionId)
    try {
      const ms = await saveTranscriptAsync(sessionId, this.transcript(sessionId))
      if (ms >= 0) this.saveCost.set(sessionId, ms)
    } catch {
      store.saveTranscript(sessionId, this.transcript(sessionId))
    } finally {
      this.saving.delete(sessionId)
    }
  }

  /** A turn ended: its time and output tokens go on the answer it ended with (saved with the chat, shown as a quiet footer), and how it
   *  ended when it did not simply finish (stopped by the user, failed), so the footer shows the matching mark. */
  private stampTurn(sessionId: string, end?: 'stopped' | 'error'): void {
    const c = this.turnClock.get(sessionId)
    this.turnClock.delete(sessionId)
    if (!c) return
    const t = this.transcript(sessionId)
    const i = turnFooterIndex(t)
    const it = t[i]
    if (!it || it.kind !== 'assistant') return
    const next: ChatItem = { ...it, turn: { ms: Math.max(0, Date.now() - c.start), ...(c.out && c.out > 0 ? { out: c.out } : {}), ...(end ? { end } : {}) } }
    t[i] = next
    this.scheduleSave(sessionId)
    this.send({ type: 'item', sessionId, item: next })
  }

  /** What an agent a chat started did, from the engine that ran it (Codex, OpenCode; Claude Code's are read from its files, agents.ts). */
  async agentItems(sessionId: string, key: string): Promise<ChatItem[]> {
    const meta = this.meta(sessionId)
    // only the agents of this chat: the id comes from the window
    if (!this.transcript(sessionId).some((x) => x.kind === 'tool' && (x.agent?.key ?? agentCall(x)?.key) === key)) return []
    const live = this.live.get(sessionId)?.agentItems?.(key)
    const items = live ?? (meta.engine === 'codex' || meta.engine === 'opencode' ? await this.driver(meta.engine).history(this.profile(meta.profileId), key, engineDir(meta)) : [])
    return items.slice(-300)
  }

  private noteOutcome(sessionId: string, how: { stopped?: boolean; error?: string }): void {
    const meta = this.findMeta(sessionId)
    if (meta) this.outcomes.ended(meta, this.transcript(sessionId), { ...how, limit: Boolean(meta.limit) })
  }

  private onEngineEvent(e: ChatEvent): void {
    /** a turn was under way and this event ended it */
    let worked = false
    if ('sessionId' in e && this.wiped.has(e.sessionId)) return
    // before the Stop filter: a turn that was stopped has read the conversation all the same
    if (e.type === 'context') {
      const old = this.ctxLast.get(e.sessionId) ?? this.findMeta(e.sessionId)?.ctx
      this.ctxLast.set(e.sessionId, { used: e.used, window: e.window ?? old?.window, at: e.at ?? Date.now(), ttl: e.ttl ?? old?.ttl })
      // a compaction made ahead of the next message has no turn to end
      if (!this.busy.has(e.sessionId)) this.noteSnippet(e.sessionId)
    }
    // a turn that ended without an engine conversation never took the brief
    if (e.type === 'status' && e.status !== 'running' && this.briefed.has(e.sessionId) && !this.live.get(e.sessionId)?.meta.engineSessionId) this.briefed.delete(e.sessionId)
    if ('sessionId' in e && this.stopped.has(e.sessionId)) {
      if (!afterStop(e, (id) => this.transcript(e.sessionId).find((x) => x.id === id))) return
      if (e.type === 'status') this.stopped.delete(e.sessionId)
    }
    if (e.type === 'delivery') {
      if (e.state === 'read') {
        this.limits.read(e.sessionId, e.itemId)
        this.unread.read(e.sessionId, e.itemId)
      } else this.unread.sent(e.sessionId, e.itemId)
    }
    if (e.type === 'status' && e.status !== 'running') this.unread.ended(e.sessionId)
    if ((e.type === 'delta' || (e.type === 'item' && !e.late && (e.item.kind === 'assistant' || e.item.kind === 'reasoning'))) && 'sessionId' in e) this.limits.progress(e.sessionId)
    if (e.type === 'status' && e.status !== 'running') {
      // engines without a word of their own for it only say so in the error
      if (e.status === 'error' && isLimitError(e.error)) this.limits.hit(e.sessionId)
      // Jolty goes on by itself elsewhere: for everyone the chat still works
      if (this.limits.ended(e, this.stopping.has(e.sessionId))) return
    }
    if (e.type === 'item' && e.late) {
      // the chat may have gone back to before this answer; the mark of its turn stays on it
      const old = this.transcript(e.sessionId).find((x) => x.id === e.item.id)
      if (old?.kind !== 'assistant' || e.item.kind !== 'assistant') return
      if (old.turn) e.item.turn = old.turn
    }
    if (e.type === 'status') {
      const announced = this.announced.delete(e.sessionId)
      // a turn ends once: a second "idle", or the "idle" after an error, ends nothing
      let ended = false
      if (e.status === 'running') {
        if (!this.busy.has(e.sessionId)) this.turnClock.set(e.sessionId, { start: Date.now() - (e.ageMs ?? 0) })
        this.busy.add(e.sessionId)
        this.outcomes.started(e.sessionId)
      } else {
        worked = this.busy.delete(e.sessionId)
        // a turn cut off by a usage limit did not finish, whatever its engine calls it
        this.stampTurn(e.sessionId, e.status === 'error' || (!this.stopping.has(e.sessionId) && this.findMeta(e.sessionId)?.limit) ? 'error' : this.stopping.has(e.sessionId) ? 'stopped' : undefined)
        ended = worked || announced
      }
      this.power.onStatus(e.status, e.error)
      if (e.status !== 'running') for (const w of [...this.idleWaiters]) w(e.sessionId)
      if (e.status !== 'running') this.toolSearch.delete(e.sessionId)
      if (e.status === 'running') this.learnTake(e.sessionId)
      if (e.status === 'idle') this.learnFromGemini(e.sessionId)
      if (e.status !== 'running') nativeBrowser.closeLater(e.sessionId)
      if (e.status !== 'running') nativeComputer.turnEnded(e.sessionId)
      if (e.status !== 'running') this.learnReport(e.sessionId)
      if (ended) {
        this.locksAtTurnEnd(e.sessionId, e.status === 'error')
        this.onTurnEnd(e.sessionId)
      }
    }
    if (e.type === 'compacting') {
      if (!e.active) this.compacting.delete(e.sessionId)
      else if (!this.compacting.has(e.sessionId)) {
        this.compacting.add(e.sessionId)
        e.before ??= this.ctxUsed.get(e.sessionId)
      }
    }
    if (e.type === 'status' && e.status !== 'running') this.compacting.delete(e.sessionId)
    if (e.type === 'compacting' && !e.active && e.failed) for (const w of [...this.compactFailWaiters]) w(e.sessionId)
    if (e.type === 'turnOut') {
      const c = this.turnClock.get(e.sessionId)
      if (c) c.out = e.out
    }
    if (e.type === 'context') this.ctxUsed.set(e.sessionId, e.used)
    if (e.type === 'item') {
      this.noteConnectors(e.sessionId, e.item)
      const t = this.transcript(e.sessionId)
      const i = lastIndexWhere(t, (x) => x.id === e.item.id)
      const old = t[i]
      e.item = stampAgent(old, e.item, Date.now())
      // the engine knows nothing of the other models' answers: they stay when it sends its own again
      if (old?.kind === 'assistant' && old.council && e.item.kind === 'assistant') e.item.council ??= old.council
      if (i >= 0) t[i] = { ...e.item }
      else t.push({ ...e.item })
      if (e.item.kind === 'assistant' && !e.late) this.hear(e.sessionId)
      this.scheduleSave(e.sessionId)
    } else if (e.type === 'delta') {
      const t = this.transcript(e.sessionId)
      const it = t[lastIndexWhere(t, (x) => x.id === e.itemId)]
      if (it && (it.kind === 'assistant' || it.kind === 'reasoning')) it.text += e.delta
      else t.push({ kind: e.kind, id: e.itemId, text: e.delta })
      if (e.kind === 'assistant') this.hear(e.sessionId)
      this.scheduleSave(e.sessionId)
    } else if (e.type === 'meta') {
      this.saveMeta(e.meta)
    }
    if (e.type === 'status' && e.status !== 'running') {
      if (this.heard.delete(e.sessionId)) this.touch(e.sessionId)
      this.noteSnippet(e.sessionId)
      if (worked) this.noteOutcome(e.sessionId, { stopped: this.stopping.has(e.sessionId), ...(e.status === 'error' ? { error: e.error ?? '' } : {}) })
    }
    // the engine is gone with an error: what it ran in the foreground is over too
    if (e.type === 'status' && e.status === 'error')
      for (const it of this.transcript(e.sessionId)) if (it.kind === 'tool' && it.status === 'running' && it.agent?.state === 'running') this.onEngineEvent({ type: 'item', sessionId: e.sessionId, item: stopAgent({ ...it, status: 'error' as const }, Date.now()) })
    this.send(e)
  }

  /** chats whose running turn has brought some answer: their date moves when it ends */
  private heard = new Set<string>()

  private hear(sessionId: string): void {
    if (this.busy.has(sessionId) || this.announced.has(sessionId)) this.heard.add(sessionId)
  }

  /** A message went out or an answer came in: the only thing that moves a chat up the list (settings, switches and notes do not). */
  private touch(sessionId: string): void {
    const meta = this.live.get(sessionId)?.meta ?? this.findMeta(sessionId)
    if (!meta) return
    meta.updatedAt = Date.now()
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId, meta: { ...meta } })
  }

  // -------------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------------
  sessions(): SessionMeta[] {
    return [...store.loadSessions(), ...[...this.temps.values()].filter(listed)].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** A conversation as it is now, also a temporary one. */
  chat(id: string): SessionMeta | undefined {
    return this.live.get(id)?.meta ?? this.findMeta(id)
  }

  isBusy(id: string): boolean {
    return this.busy.has(id)
  }

  private findMeta(id: string): SessionMeta | undefined {
    return this.temps.get(id) ?? store.loadSessions().find((s) => s.id === id)
  }

  private meta(id: string): SessionMeta {
    const m = this.findMeta(id)
    if (!m) throw new Error(tr("Conversație inexistentă"))
    return m
  }

  /** Keeps what a chat is set to. It leaves the date alone: only touch() moves a chat up the list. */
  private saveMeta(meta: SessionMeta): void {
    if (this.temps.has(meta.id)) {
      this.temps.set(meta.id, meta)
      this.trackTemp(meta)
      return
    }
    const all = store.loadSessions()
    const i = all.findIndex((s) => s.id === meta.id)
    if (i < 0) all.push(meta)
    else {
      // a copy kept since before the last message must not take the date back
      meta.updatedAt = Math.max(meta.updatedAt, all[i].updatedAt)
      const next = { ...all[i], ...meta }
      if (JSON.stringify(next) === JSON.stringify(all[i])) return
      all[i] = next
    }
    store.saveSessions(all)
  }

  async externalSessions(profileId: string, cwd?: string): Promise<ExternalSession[]> {
    const p = this.profile(profileId)
    const known = new Set([...store.loadSessions(), ...this.temps.values()].flatMap((s) => [s.engineSessionId, ...(s.pastEngineIds ?? [])]).filter(Boolean))
    const list = await this.driver(p.engine).externalSessions(p, cwd)
    return list.filter((s) => !known.has(s.engineSessionId) && !isHelper(s) && !(s.engine === 'opencode' && isProbe(s)))
  }

  /**
   * `engineCwd`: the engine's folder of a chat this one continues (the general Jolty folder). `unwatched`: started by Jolty or a model,
   * so what it runs on is not "what the user used last". `connectorsOf`: the chat this one comes from; what is off there stays off here.
   */
  async startSession(input: StartSessionInput, from: { engineCwd?: string; unwatched?: boolean; connectorsOf?: SessionMeta } = {}): Promise<SessionMeta> {
    const p = this.profile(input.profileId)
    if (input.autoProject && !autoProjectOn()) throw new Error(tr("Alege întâi folderul proiectului."))
    if (isAcp(p.engine)) {
      if (p.engine !== 'gemini') AGENTS[p.engine as 'hermes' | 'opencode'].modeId(input.permissionMode)
      if (input.browser && !hasJoltyBrowser(p.engine)) throw new Error(tr("Conectarea la browserul Jolty nu este disponibilă pentru {agent}.", { agent: ENGINE_NAMES[p.engine] }))
      if ((input.computer || input.skydive) && !hasJoltyComputer(p.engine)) throw new Error(tr("Controlul PC-ului nu este disponibil pentru {agent}.", { agent: ENGINE_NAMES[p.engine] }))
    }
    if (input.temporary) {
      if (isAcp(p.engine)) throw new Error(tr("Conversația temporară nu este disponibilă pentru {agent}.", { agent: ENGINE_NAMES[p.engine] }))
      if (input.resumeEngineSessionId) throw new Error(tr("O sesiune existentă nu poate deveni temporară."))
    }
    const now = Date.now()
    const parent = from.connectorsOf ?? (input.sideOf ? this.findMeta(input.sideOf) : undefined)
    const general = input.autoProject ? ensureProjectsRoot() : undefined
    const meta: SessionMeta = {
      id: randomUUID(),
      profileId: p.id,
      engine: p.engine,
      cwd: general ?? input.cwd,
      engineCwd: general ?? from.engineCwd,
      title: input.title || tr("Conversație nouă"),
      model: input.model,
      effort: hasEffort(p.engine) ? input.effort : undefined,
      permissionMode: input.permissionMode,
      browser: input.browser || undefined,
      skydive: input.skydive || undefined,
      mcpOff: parent?.mcpOff && [...parent.mcpOff],
      mcpAlways: parent?.mcpAlways && [...parent.mcpAlways],
      // a chat that goes on elsewhere keeps its threshold; a session it starts has the one for those
      autoCompactWindow: from.unwatched ? undefined : parent?.autoCompactWindow,
      temporary: input.temporary || undefined,
      sideOf: (input.temporary && input.sideOf) || undefined,
      engineSessionId: input.resumeEngineSessionId,
      createdAt: now,
      updatedAt: now
    }
    if (input.resumeEngineSessionId) {
      try {
        const items = await this.driver(p.engine).history(p, input.resumeEngineSessionId, input.cwd)
        this.transcripts.set(meta.id, items)
        store.saveTranscript(meta.id, items)
      } catch (err) {
        this.transcripts.set(meta.id, [{ kind: 'notice', id: randomUUID(), text: tr("Nu am putut încărca istoricul: {v0}", { v0: err instanceof Error ? err.message : err }), level: 'warn' }])
      }
    }
    if (meta.temporary) this.temps.set(meta.id, meta)
    this.saveMeta(meta)
    if (!input.resumeEngineSessionId && input.model && !meta.temporary && !from.unwatched) this.remember(p.id, { model: input.model, effort: input.effort || '' })
    if (input.computer || input.skydive) {
      await this.setComputer(meta.id, true, false, !input.skydive).catch((err) => this.onEngineEvent({ type: 'item', sessionId: meta.id, item: { kind: 'notice', id: randomUUID(), level: 'error', text: err instanceof Error ? err.message : String(err) } }))
      meta.computer = this.findMeta(meta.id)?.computer
    }
    return meta
  }

  /** The transcript; a bulk-imported session reads its history from the engine the first time it opens. */
  history(sessionId: string): ChatItem[] {
    return this.council.settle(sessionId, this.transcript(sessionId))
  }

  async loadHistory(sessionId: string): Promise<ChatItem[]> {
    const t = this.council.settle(sessionId, this.transcript(sessionId))
    const meta = this.findMeta(sessionId)
    if (meta) void this.refreshCtx(meta)
    if (t.length || !meta?.engineSessionId || meta.temporary || this.live.has(sessionId)) return t
    try {
      const p = this.profile(meta.profileId)
      const items = await this.driver(p.engine).history(p, meta.engineSessionId, engineDir(meta))
      this.transcripts.set(sessionId, items)
      store.saveTranscript(sessionId, items)
      return items
    } catch (err) {
      return [{ kind: 'notice', id: randomUUID(), text: tr("Nu am putut încărca istoricul: {v0}", { v0: err instanceof Error ? err.message : err }), level: 'warn' }]
    }
  }

  /** Probe sessions imported by earlier versions, unless something was said in them. */
  private withoutProbes(metas: SessionMeta[]): SessionMeta[] {
    return metas.filter((s) => !((isHelper(s) || (s.engine === 'opencode' && isProbe(s))) && !this.live.has(s.id) && !store.loadTranscript(s.id).length))
  }

  /**
   * Brings every Claude Code and Codex conversation on this PC into Jolty, once per login folder,
   * skipping the ones already here. Histories load lazily when a conversation is opened.
   */
  async importAll(): Promise<{ imported: number; failed: string[] }> {
    const metas = this.withoutProbes(store.loadSessions())
    const known = new Set([...metas, ...this.temps.values()].flatMap((s) => [s.engineSessionId, ...(s.pastEngineIds ?? [])]).filter(Boolean))
    const dirs = new Set<string>()
    const failed: string[] = []
    let imported = 0
    // subscription profiles first: API-key and endpoint profiles share the main folder, their sessions belong there
    const profiles = [...store.loadProfiles()].sort((a, b) => Number(b.auth === 'subscription') - Number(a.auth === 'subscription'))
    for (const p of profiles) {
      const dir = `${p.engine}:${store.profileDir(p) || 'main'}`
      if (dirs.has(dir)) continue
      dirs.add(dir)
      let list: ExternalSession[]
      try {
        list = await this.driver(p.engine).externalSessions(p)
      } catch {
        failed.push(p.name)
        continue
      }
      for (const s of list) {
        if (known.has(s.engineSessionId)) continue
        known.add(s.engineSessionId)
        if (isHelper(s) || (s.engine === 'opencode' && isProbe(s))) continue
        metas.push({
          id: randomUUID(),
          profileId: p.id,
          engine: p.engine,
          cwd: s.cwd || os.homedir(),
          title: s.title.replace(/\s+/g, ' ').trim().slice(0, 60) || tr("Sesiune importată"),
          permissionMode: 'autoEdit',
          engineSessionId: s.engineSessionId,
          createdAt: s.updatedAt,
          updatedAt: s.updatedAt
        })
        imported++
      }
    }
    store.saveSessions(metas)
    return { imported, failed }
  }

  private liveSession(sessionId: string): EngineSession {
    let s = this.live.get(sessionId)
    if (!s) {
      const meta = this.meta(sessionId)
      const p = this.profile(meta.profileId)
      const host = this.host()
      // a session replaced under the same chat (account switch, removal) still emits as it shuts down;
      // its late "idle" must not overwrite the new session's state, so only the live one speaks for the chat
      const own: EngineSession = this.driver(p.engine).createSession(p, meta, {
        ...host,
        limitHit: (sid, hint) => {
          if (this.live.get(sessionId) === own) host.limitHit?.(sid, hint)
        },
        emit: (e) => {
          if ('sessionId' in e && e.sessionId === sessionId && this.live.get(sessionId) !== own) return
          host.emit(e)
        }
      })
      s = own
      if (meta.engineSessionId) s.restorePlan?.(this.transcript(sessionId))
      this.live.set(sessionId, s)
    }
    return s
  }

  /** Whether the session's current model can read images itself. */
  private async canSee(meta: SessionMeta): Promise<boolean> {
    const p = this.profile(meta.profileId)
    if (p.engine === 'claude' && p.auth === 'endpoint' && isNanoGptProfile(p)) {
      // NanoGPT says per model whether it reads images; the profile's own switch only covers a model the catalog lacks
      const m = meta.model ? (await nanoCatalog(p)).get(meta.model) : undefined
      return m?.vision ?? Boolean(p.vision)
    }
    if (p.engine === 'claude') return p.auth === 'endpoint' ? Boolean(p.vision) : true
    if (isAcp(p.engine)) return true
    try {
      const models = await this.codex.models(p)
      const m = models.find((x) => x.id === meta.model) || models.find((x) => x.isDefault)
      return m?.vision !== false
    } catch {
      return true
    }
  }

  /** Whether the chat's model takes sound. Only Codex lists it; a list that cannot be read means no. */
  private async canHear(meta: SessionMeta): Promise<boolean> {
    if (meta.engine !== 'codex') return false
    try {
      const p = this.profile(meta.profileId)
      const models = await this.codex.models(p)
      // a chat without a model yet starts on the one of the account's own config, which need not be the default of the list
      const id = meta.model || (await this.codex.configuredModel(p))
      return models.find((x) => (id ? x.id === id : x.isDefault))?.hears === true
    } catch {
      return false
    }
  }

  /** The profile that describes images for models without vision. */
  visionProfile(): Profile | undefined {
    const all = store.loadProfiles()
    const chosen = all.find((p) => p.id === store.loadSettings().visionProfileId)
    if (chosen && !isAcp(chosen.engine)) return chosen
    return (
      all.find((p) => p.engine === 'claude' && p.auth !== 'endpoint') ||
      all.find((p) => p.engine === 'codex') ||
      all.find((p) => p.engine === 'claude' && p.vision)
    )
  }

  /** Gemini through the Jolty browser; undefined when it could not, after telling the user why. */
  private async describeWithGeminiBrowser(sessionId: string, images: Attachment[]): Promise<string | undefined> {
    const notice = (text: string, level: 'info' | 'warn'): void =>
      this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text, level } })
    const agent = store.loadProfiles().find((p) => p.engine === 'claude' && p.auth === 'subscription')
    if (!agent) {
      notice(tr("Gemini prin browserul Jolty are nevoie de un profil Claude cu abonament. Folosesc profilul automat."), 'warn')
      return undefined
    }
    notice(tr("Modelul curent nu vede imagini: le descrie Gemini prin browserul Jolty (durează cam un minut)..."), 'info')
    const r = await describeWithGemini(images, DESCRIBE_PROMPT, (prompt, sid) => this.claude.browseOnce(agent, prompt, sid), (sid) => nativeBrowser.release(sid))
    if (r.ok) return r.text
    notice(
      r.needLogin
        ? tr("Gemini nu e conectat. Deschide https://gemini.google.com în fereastra browserului Jolty și conectează-te o dată cu contul Google. Descriu imaginea cu profilul automat.")
        : tr("Gemini nu a putut descrie imaginea ({reason}). Descriu imaginea cu profilul automat.", { reason: r.reason }),
      'warn'
    )
    return undefined
  }

  private async describeImages(sessionId: string, images: Attachment[]): Promise<string> {
    if (store.loadSettings().visionProfileId === GEMINI_BROWSER) {
      const text = await this.describeWithGeminiBrowser(sessionId, images)
      if (text !== undefined) return this.describedBy(images, 'Gemini', text)
    }
    const vp = this.visionProfile()
    if (!vp) throw new Error(tr("Niciun profil nu poate citi imagini: adaugă un profil Claude sau un model local cu vision."))
    this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("Modelul curent nu vede imagini: le descrie „{name}”...", { name: vp.name }), level: 'info' } })
    const text = await this.driver(vp.engine).describe(vp, images, DESCRIBE_PROMPT, undefined, this.onTheSide(vp, vp.engine === 'claude' && vp.auth !== 'endpoint' ? 'haiku' : vp.models?.[0]))
    return this.describedBy(images, vp.name, text)
  }

  /** For the model, not the user: kept in English whatever the interface language. */
  private describedBy(images: Attachment[], who: string, text: string): string {
    return images.length === 1
      ? `[Attached image: ${images[0].name}. Your model cannot see it, so here is a description of it by ${who}:]\n${text}\n[End of description]`
      : `[${images.length} attached images (${images.map((i) => i.name).join(', ')}). Their description, by ${who}:]\n${text}\n[End of description]`
  }

  /** chats shown as working from the moment of a message on (the promise of that message), whose engine has not said anything yet */
  private announced = new Map<string, Promise<void>>()
  /** how often Stop was pressed in a chat: a message still being prepared then does not go out */
  private stopCount = new Map<string, number>()

  /** per chat, the message being prepared (files copied, images described): the next one is handed to the engine after it */
  private handing = new Map<string, Promise<void>>()

  /** A message to a chat, at any moment: every engine takes it into the turn that runs or sends it itself as soon as it can (EngineSession.send). */
  async sendMessage(sessionId: string, text: string, attachments: Attachment[] = [], display?: string, parallel = false, auto = false, itemId?: unknown): Promise<void> {
    // the chat is being moved to another account: the message goes there, after the word that takes the work over
    const moving = this.limits.settled(sessionId)
    if (moving) await moving.catch(() => undefined)
    return this.accept(sessionId, text, attachments, display, parallel, auto, itemId)
  }

  private async accept(sessionId: string, text: string, attachments: Attachment[], display?: string, parallel = false, auto = false, itemId?: unknown): Promise<void> {
    // the window's own id for the message; one that is already in the chat is a repeat (the answer to it was lost with the phone's line)
    const userId = typeof itemId === 'string' && MESSAGE_ID.test(itemId) ? itemId : randomUUID()
    if (userId === itemId && this.transcript(sessionId).some((i) => i.id === userId)) return
    const earlier = this.handing.get(sessionId)
    let handedOver!: () => void
    const mine = new Promise<void>((r) => (handedOver = r))
    this.handing.set(sessionId, mine)
    // from the first moment, also for a message written as the last turn ended: the chat has no gap in which it looks idle
    if (!this.busy.has(sessionId) && this.findMeta(sessionId)) {
      this.announced.set(sessionId, mine)
      this.send({ type: 'status', sessionId, status: 'running' })
    }
    const silent = (): boolean => this.announced.get(sessionId) === mine && this.announced.delete(sessionId)
    try {
      await this.deliver(earlier, handedOver, sessionId, text, attachments, display, parallel, auto, userId)
      if (silent()) this.send({ type: 'status', sessionId, status: 'idle' })
    } catch (err) {
      this.briefed.delete(sessionId)
      // the engine's conversation never began, so it was told nothing
      const meta = this.live.get(sessionId)?.meta
      if (meta && !meta.engineSessionId) meta.instructions = undefined
      // an engine that failed has said so itself
      if (silent()) {
        const error = err instanceof Error ? err.message : String(err)
        this.noteOutcome(sessionId, { error })
        this.send({ type: 'status', sessionId, status: 'error', error })
      }
      throw err
    } finally {
      handedOver()
      if (this.handing.get(sessionId) === mine) this.handing.delete(sessionId)
    }
  }

  private async deliver(earlier: Promise<void> | undefined, handedOver: () => void, sessionId: string, text: string, attachments: Attachment[], display: string | undefined, parallel: boolean, auto: boolean, userId: string): Promise<void> {
    const stops = this.stopCount.get(sessionId)
    const s = this.liveSession(sessionId)
    // in the chat before anything that takes time (the computer helper, the project's git state, describing pictures, starting the
    // engine): every window and phone sees at once that Jolty has it
    const prepared = prepareAttachments(attachments)
    const queued = this.busy.has(sessionId) || this.compacting.has(sessionId)
    // only a moved chat's first message reads the history as it was before it
    const before = s.meta.handoffPending ? [...this.transcript(sessionId)] : []
    // an answer of another model the user chose to go on from: this chat's own model hears of it now
    // (a slash command must stay the first thing in its message: the choice waits for the next one)
    const chosen = /^\/\w/.test(text) ? undefined : this.council.carry(sessionId, Boolean(s.meta.handoffPending))
    this.stopped.delete(sessionId)
    this.limits.sent(s.meta, { id: userId, ...(display !== undefined && display !== text ? { text } : {}), ...(prepared.files.length ? { files: prepared.files } : {}) })
    this.onEngineEvent({
      type: 'item',
      sessionId,
      item: { kind: 'user', id: userId, text: display ?? text,
        // what Jolty hands to a new model again is already shown on the user's own message
        images: (auto ? [] : prepared.images).map((a) => ({ name: a.name, dataUrl: `data:${a.mime};base64,${a.data}` })),
        files: (auto ? [] : prepared.files).map((f) => ({ name: f.name, mime: f.mime })), ...(auto ? { auto: true } : {}), at: Date.now() }
    })
    this.onEngineEvent({ type: 'delivery', sessionId, itemId: userId, state: queued ? 'queued' : 'received' })
    this.touch(sessionId)
    // the user writes again after a Stop: their started sessions may wake this chat again
    if (!auto) {
      this.leadWake.resume(sessionId)
      this.refusedReach.delete(sessionId)
      this.wroteSinceKill?.add(sessionId)
    }
    nativeComputer.newTurn(sessionId)
    // Stop switched this chat's computer tools off for the turn that was running; its toggle is still on
    if (s.meta.computer) await nativeComputer.setEnabled(sessionId, true).catch(() => undefined)
    if (s.meta.handoffPending) {
      // a moved chat's first message carries the history it came with
      const from = this.cameFrom.get(sessionId) || this.findMeta(s.meta.handoffFrom ?? '') || s.meta
      this.cameFrom.delete(sessionId)
      const fromProfile = store.loadProfiles().find((p) => p.id === from.profileId)
      display ??= text
      const skip = this.limits.leftOut(sessionId)
      text = brief(from, fromProfile, before.filter((i) => !skip.has(i.id)), await gitState(s.meta.cwd), text)
      s.meta.handoffPending = undefined
      this.saveMeta(s.meta)
    }
    // the first message of a chat that points at an earlier one; again if the engine never took it (it failed to start) or it was undone
    if (s.meta.refFrom && !s.meta.engineSessionId && !this.briefed.has(sessionId)) {
      this.briefed.add(sessionId)
      display ??= text
      text = await this.withEarlier(s.meta, text)
    }
    const side = this.sideBriefs.get(sessionId)
    if (side !== undefined) {
      display ??= text
      if (!s.meta.titled) s.meta.title = display.replace(/\s+/g, ' ').trim().slice(0, 60) || s.meta.title
      text = withBrief(side, text)
      this.sideBriefs.delete(sessionId)
    }
    for (const wake of [...(this.steerWaiters.get(sessionId) ?? [])]) wake()
    // the user's own words, not the history a moved chat carries; a greeting alone leaves the neutral name for the next message to replace
    const said = display ?? text
    if ((s.meta.title === tr('Conversație nouă') || s.meta.title === 'Conversație nouă') && (attachments.length || !isGreeting(said))) {
      s.meta.title = said.replace(/\s+/g, ' ').trim().slice(0, 60) || attachments[0]?.name || s.meta.title
      this.saveMeta(s.meta)
      this.send({ type: 'meta', sessionId, meta: s.meta })
      void this.autoTitle(sessionId, said)
    }
    // every few messages the model is reminded to save what it learned (see learning.ts); a temporary chat leaves nothing behind
    const nudge = s.meta.temporary || store.loadSettings().learningLoop === false ? undefined : learningNudge(s.meta.engine, this.transcript(sessionId).filter((i) => i.kind === 'user').length)
    // Gemini cannot open a path on this PC: every file goes up to its page, video and audio included
    const web = s.meta.engine === 'gemini'
    // the engine's conversation starts with this message: it hears where its project goes, or which one it has
    const place = s.meta.engineCwd && !s.meta.engineSessionId && !web ? projectInstruction(s.meta.engineCwd, listProjects(s.meta.engineCwd), s.meta.cwd) : ''
    let prompt = [chosen?.note, text, web ? '' : filePrompt(prepared.files), nudge, place].filter(Boolean).join('\n\n')
    // for the model only: the chat and the title keep the user's words (Hermes has no Jolty tools)
    if (parallel && hasJoltyTools(s.meta.engine) && !toolOff('start_session')) prompt = withParallelInstruction(prompt)
    let images = web ? [...prepared.images, ...prepared.files.map((f, i): Attachment => ({ id: `file-${i}`, name: f.name, mime: f.mime, path: f.path }))] : prepared.images
    // no other engine takes video: it gets frames, and is told what they are and what is missing
    const videos = web ? [] : prepared.files.filter((f) => f.mime.startsWith('video/') || fileKind(f.path).kind === 'video')
    const heard = web ? [] : prepared.files.filter((f) => videos.includes(f) || f.mime.startsWith('audio/') || fileKind(f.path).kind === 'audio')
    if (heard.length && (await this.canHear(s.meta))) {
      const played = await hearAll(heard, images.length, CHAT_HEAR_SECONDS - (s.meta.heard ?? 0))
      images = [...images, ...played.media]
      prompt = `${prompt}\n\n${played.text}`
      if (played.seconds) s.meta.heard = Math.round((s.meta.heard ?? 0) + played.seconds)
      for (const v of played.taken) {
        const text = !v.frames ? tr("{name}: modelul aude înregistrarea.", { name: v.name }) : v.seconds ? tr("{name}: modelul vede cadre din video ({n}) și îi aude sunetul.", { name: v.name, n: v.frames }) : tr("{name}: din video, modelul vede doar cadre ({n}), fără sunet.", { name: v.name, n: v.frames })
        this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text, level: 'info' } })
      }
      for (const v of played.failed) this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("{name}: nu a putut fi pregătit pentru model, care primește doar calea fișierului ({why}).", { name: v.name, why: v.why }), level: 'warn' } })
    } else if (videos.length) {
      const framed = await framesFor(videos, images.length)
      images = [...images, ...framed.images]
      prompt = `${prompt}\n\n${framed.text}`
      for (const v of framed.taken) this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("{name}: din video, modelul vede doar cadre ({n}), fără sunet.", { name: v.name, n: v.frames }), level: 'info' } })
      for (const v of framed.failed) this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("{name}: din video nu s-au putut lua cadre, deci modelul primește doar calea fișierului. Pentru cadre e nevoie de ffmpeg pe acest PC.", { name: v.name }), level: 'warn' } })
    }
    if (images.length && !(await this.canSee(s.meta))) {
      try {
        prompt = `${await this.describeImages(sessionId, images)}\n\n${prompt}`
        images = []
      } catch (err) {
        this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("Nu am putut descrie imaginea: {v0}", { v0: err instanceof Error ? err.message : err }), level: 'error' } })
        this.briefed.delete(sessionId)
        return
      }
    }
    // Claude Code keeps its own file copies per message; for the other engines the folder is saved here, so the message can be undone
    if (!s.meta.temporary && s.meta.engine !== 'claude' && s.meta.engine !== 'gemini' && !awaitsProject(s.meta)) await snapshot(store.dataDir(), sessionId, s.meta.cwd, userId)
    await earlier
    if (this.stopCount.get(sessionId) !== stops) return void this.briefed.delete(sessionId)
    if (chosen?.note) chosen.sent(userId)
    prompt = carryInstructions(s.meta, prompt)
    // a slash command must stay the first thing in its message: the news waits for the next one
    const news = /^\/\w/.test(prompt) ? '' : this.leadNews(sessionId)
    if (news) prompt = `${news}\n\n${prompt}`
    const sent = s.send(prompt || 'Look at the attached image.', images, userId)
    handedOver()
    await sent
    this.saveMeta(s.meta)
  }

  // -------------------------------------------------------------------------
  // Local models (Ollama)
  // -------------------------------------------------------------------------
  async pullLocal(tag: string): Promise<void> {
    await local.pull(tag, (e) => this.send(e))
  }

  async createLocalProfile(tag: string): Promise<Profile> {
    const info = await local.modelInfo(tag)
    if (!info.tools) throw new Error(tr("{tag} nu știe să folosească unelte, deci nu poate lucra ca agent (citit și editat fișiere).", { tag }))
    const big = await local.ensureLargeContext(tag)
    return this.createProfile({
      name: `Local · ${tag.replace(/:latest$/, '')}`,
      engine: 'claude',
      auth: 'endpoint',
      baseUrl: local.OLLAMA_URL,
      models: [big],
      secret: 'ollama',
      vision: info.vision,
      local: true
    })
  }

  /** dryRun: only says what would change, so the UI offers undo only where there is something to undo */
  async rewind(sessionId: string, itemId: string, dryRun = false): Promise<{ files: string[]; insertions: number; deletions: number }> {
    await this.dropAhead(sessionId)
    const r = await this.rewindFiles(sessionId, itemId, dryRun)
    if (dryRun) return r
    const what = r.files.length ? `${r.files.length} ${r.files.length === 1 ? tr("fișier") : tr("fișiere")} (+${r.insertions} -${r.deletions})` : tr("nimic de schimbat")
    this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("Fișierele au revenit la starea de dinainte de acel mesaj: {what}.", { what }), level: 'info' } })
    return r
  }

  private async rewindFiles(sessionId: string, itemId: string, dryRun: boolean): Promise<{ files: string[]; insertions: number; deletions: number }> {
    const s = this.liveSession(sessionId)
    let target = itemId
    if (s.meta.engine === 'claude' && s.meta.engineSessionId) {
      // Claude Code names messages itself: the Nth prompt of Jolty's transcript is its Nth prompt
      const mine = this.transcript(sessionId).filter((i) => i.kind === 'user')
      const n = mine.findIndex((i) => i.id === itemId)
      const ids = await this.claude.promptIds(this.profile(s.meta.profileId), s.meta.engineSessionId, engineDir(s.meta))
      const offset = ids.length - mine.length
      // a chat that went on with a brief on another account: its engine's conversation starts later than the chat, so the ends line up
      target = ids[n + (s.meta.pastEngineIds?.length ? offset : Math.max(0, offset))] || itemId
    }
    return s.meta.engine === 'claude' || s.meta.engine === 'gemini' ? await s.rewind(target, dryRun) : await rewindFolder(store.dataDir(), sessionId, s.meta.cwd, itemId, !dryRun)
  }

  // -------------------------------------------------------------------------
  // Going back to a user message: fork, undo, edit (see shared/branch.ts)
  // -------------------------------------------------------------------------
  private branchable(sessionId: string): SessionMeta {
    const meta = this.meta(sessionId)
    if (meta.temporary) throw new Error(tr("O conversație temporară nu poate reveni la un mesaj."))
    return meta
  }

  async branchPreview(sessionId: string, itemId: string): Promise<BranchPreview> {
    const meta = this.branchable(sessionId)
    const cut = cutBefore(this.transcript(sessionId), itemId)
    const { messages, files } = dropSummary(cut.dropped)
    // the engine's own copies say what would really change (a shell command edits files too); none for that message: undefined
    // (Gemini edits no files; a Claude chat that never reached Claude Code has no copies, so no process is started to ask)
    const none = this.busy.has(sessionId) || meta.engine === 'gemini' || (meta.engine === 'claude' && !meta.engineSessionId)
    const restorable = none ? undefined : await this.rewindFiles(sessionId, itemId, true).then((r) => r.files.length, () => undefined)
    return { messages, edited: files, restorable, exact: !meta.engineSessionId || Boolean(this.driver(meta.engine).forkBefore) }
  }

  /**
   * The engine's conversation cut right before the message: a new engine id (undefined: a fresh one) and whether it is exact.
   * Engines that cannot cut (ACP, Gemini web) or a cut that fails start fresh; the first message then carries a brief of what stayed.
   */
  private async cutEngine(meta: SessionMeta, cut: BranchCut): Promise<{ id?: string; exact: boolean }> {
    if (!meta.engineSessionId || !cut.keepPrompts) return { id: undefined, exact: true }
    const d = this.driver(meta.engine)
    if (d.forkBefore) {
      try {
        const id = await d.forkBefore(this.profile(meta.profileId), meta.engineSessionId, engineDir(meta), cut.keepPrompts, cut.totalPrompts)
        if (id !== undefined) return { id: id || undefined, exact: true }
      } catch (err) {
        console.warn('[branch] engine fork failed, starting over with a brief:', err instanceof Error ? err.message : err)
      }
    }
    return { id: undefined, exact: false }
  }

  /** The chat goes back to right before the user message: what came after is dropped, files too when asked. */
  async undoTo(sessionId: string, itemId: string, files: boolean): Promise<BranchResult> {
    await this.dropAhead(sessionId)
    if (this.branchable(sessionId).limit && !this.busy.has(sessionId)) this.limits.leave(sessionId)
    const meta = this.branchable(sessionId)
    if (this.busy.has(sessionId)) throw new Error(tr("Oprește răspunsul curent înainte să revii la un mesaj."))
    const cut = cutBefore(this.transcript(sessionId), itemId)
    // files first, while the engine still holds its copies; a failure stops here with the chat as it was
    const restored = files ? (await this.rewindFiles(sessionId, itemId, false)).files.length : 0
    const old = meta.engineSessionId
    const r = await this.cutEngine(meta, cut)
    await this.live.get(sessionId)?.close().catch(() => undefined)
    this.live.delete(sessionId)
    meta.engineSessionId = r.id
    // what stayed is smaller, and the chat may now need its earlier one told again
    meta.ctx = undefined
    this.ctxLast.delete(sessionId)
    this.briefed.delete(sessionId)
    meta.handoffFrom = undefined
    meta.handoffPending = !r.exact && cut.keep.some((i) => i.kind === 'user' || i.kind === 'assistant') ? true : undefined
    this.saveMeta(meta)
    this.transcripts.set(sessionId, cut.keep)
    store.saveTranscript(sessionId, cut.keep)
    this.send({ type: 'transcript', sessionId, items: cut.keep })
    this.send({ type: 'meta', sessionId, meta })
    if (old && r.exact && r.id !== old) {
      const d = this.driver(meta.engine)
      void d.retire?.(this.profile(meta.profileId), old, engineDir(meta)).catch((err) => console.warn('[branch] could not archive the old engine conversation:', err instanceof Error ? err.message : err))
    }
    return { text: cut.text, files: restored, exact: r.exact }
  }

  /** A new chat with the conversation up to right before the user message; the original stays as it is. */
  async forkAt(sessionId: string, itemId: string): Promise<BranchResult & { meta: SessionMeta }> {
    await this.dropAhead(sessionId)
    const src = this.branchable(sessionId)
    const cut = cutBefore(this.transcript(sessionId), itemId)
    const r = await this.cutEngine(src, cut)
    const meta = await this.startSession({
      profileId: src.profileId,
      cwd: src.cwd,
      permissionMode: src.permissionMode,
      browser: src.browser,
      model: src.model,
      effort: src.effort,
      title: tr("{title} (ramură)", { title: src.title })
    }, { engineCwd: src.engineCwd, connectorsOf: src })
    meta.engineSessionId = r.id
    meta.refFrom = src.refFrom
    meta.titled = true
    meta.handoffPending = !r.exact && cut.keep.some((i) => i.kind === 'user' || i.kind === 'assistant') ? true : undefined
    this.saveMeta(meta)
    const items = cut.keep.map((x) => ({ ...x }))
    this.transcripts.set(meta.id, items)
    store.saveTranscript(meta.id, items)
    return { meta, text: cut.text, files: 0, exact: r.exact }
  }

  /** chats being compacted now */
  private compacting = new Set<string>()

  /**
   * The compaction the next message would wait for, while the user reads or writes (useCompactAhead). Only for a chat that is talked to:
   * not a temporary or side chat, not a session of a lead or a schedule, not an archived one. The chat stays idle for everything else
   * (no "finished" notification, no lead woken, no power plan held up).
   */
  async compactAhead(sessionId: string): Promise<boolean> {
    const s = this.live.get(sessionId)
    const meta = this.findMeta(sessionId)
    if (!s?.compactAhead || !meta || meta.temporary || meta.sideOf || meta.parentId || meta.scheduled || meta.archived) return false
    if (this.busy.has(sessionId) || this.handing.has(sessionId) || this.announced.has(sessionId) || store.loadSettings().compactAhead === false) return false
    return s.compactAhead()
  }

  /** When this chat's engine compacts by itself: its own answer while it runs, what the settings say otherwise. */
  async autoCompact(sessionId: string): Promise<AutoCompactState> {
    const engine = this.findMeta(sessionId)?.engine
    const control = engine ? autoCompactControl(engine) : 'none'
    const s = store.loadSettings()
    const said = { control, live: false, enabled: control === 'size' || (control === 'all' && s.autoCompact !== false) }
    if (control !== 'all') return said
    const asked = this.live.get(sessionId)?.autoCompactState?.().catch(() => undefined)
    // a process busy with something else must not leave the card empty
    const now = await Promise.race([asked, new Promise<undefined>((r) => setTimeout(r, 3000))])
    return now ? { control, live: true, ...now } : said
  }

  /** A threshold for this chat alone (null: the general one again). A running engine takes it as it takes the general one: nothing is interrupted. */
  async setAutoCompactWindow(sessionId: string, window: unknown): Promise<void> {
    const own = window === null ? undefined : cleanOwnWindow(window)
    if (window !== null && own === undefined) throw new Error('Bad autocompact threshold')
    this.meta(sessionId)
    this.patchMeta(sessionId, { autoCompactWindow: own })
    await this.live.get(sessionId)?.autoCompactChanged?.()
  }

  /** The user changed the autocompact settings: every chat that is open takes them, none is interrupted. */
  async autoCompactChanged(): Promise<void> {
    await Promise.all([...this.live.values()].map((s) => s.autoCompactChanged?.().catch((err) => console.warn('[autocompact]', err instanceof Error ? err.message : err))))
  }

  /** The user writes in a chat: its engine opens what the message would wait for (Gemini: the page). Never more than a head start: nothing is told or sent. */
  async prepare(sessionId: string): Promise<boolean> {
    const meta = this.findMeta(sessionId)
    // the other engines have nothing to open, and are not started for it
    if (meta?.engine !== 'gemini' || meta.archived || this.busy.has(sessionId) || this.announced.has(sessionId)) return false
    return (await this.liveSession(sessionId).prepare?.()) ?? false
  }

  /** Going back, forking or switching works on the conversation as it is: a compaction started ahead ends first and leaves it whole. */
  private async dropAhead(sessionId: string): Promise<void> {
    const s = this.live.get(sessionId)
    if (!s?.ahead?.()) return
    this.onEngineEvent({ type: 'compacting', sessionId, active: false, stopped: true })
    await s.cancelAhead?.()
  }

  /** Shown from the click on, not from the engine's first word: starting Claude Code or Codex again can take seconds. */
  async compact(sessionId: string): Promise<void> {
    const s = this.liveSession(sessionId)
    // already under way
    if (s.ahead?.()) return
    const idle = !this.busy.has(sessionId)
    const mine = Promise.resolve()
    if (idle) {
      this.limits.compactOnly(sessionId)
      this.stopped.delete(sessionId)
      this.announced.set(sessionId, mine)
      this.send({ type: 'status', sessionId, status: 'running' })
      this.onEngineEvent({ type: 'compacting', sessionId, active: true })
    }
    const silent = (): boolean => idle && this.announced.get(sessionId) === mine && this.announced.delete(sessionId)
    try {
      await s.compact()
    } catch (err) {
      if (idle && this.compacting.has(sessionId)) this.onEngineEvent({ type: 'compacting', sessionId, active: false, failed: true })
      throw err
    } finally {
      if (silent()) this.send({ type: 'status', sessionId, status: 'idle' })
    }
  }

  /**
   * Compacts and settles when the engine is done. A new account or model reads the whole context with a
   * cold cache, so what it reads should be the summary, not the conversation: this runs first, on the
   * model that has the context warm. Small contexts are not worth a turn (undefined).
   */
  async compactAndWait(sessionId: string): Promise<{ before: number; after: number; failed?: boolean } | undefined> {
    const meta = this.meta(sessionId)
    const before = this.ctxUsed.get(sessionId) ?? 0
    if (isAcp(meta.engine) || before < COMPACT_MIN) return undefined
    if (this.busy.has(sessionId)) throw new Error(tr("Conversația lucrează deja."))
    const ahead = this.live.get(sessionId)?.ahead?.()
    if (ahead) {
      // what the caller wants is being done: a second one would throw the first away and pay for it again
      await ahead
      const after = this.ctxUsed.get(sessionId) ?? before
      return { before, after, ...(after < before ? {} : { failed: true }) }
    }
    let release = (): void => undefined
    // a compaction the engine reports as failed, or one that is not under way after 2.5 minutes, ends the wait: the caller then switches
    // the other way (a new chat with a short brief). One that is still being written is waited for, up to 10 minutes (the chat shows it
    // with its time, and it can be stopped): giving up half way would pay for the summary and throw it away
    const started = Date.now()
    let failed = false
    const finished = new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.idleWaiters.delete(onIdle)
        this.compactFailWaiters.delete(onFail)
        resolve()
      }
      const onIdle = (id: string): void => {
        if (id === sessionId) done()
      }
      const onFail = (id: string): void => {
        if (id !== sessionId) return
        failed = true
        done()
      }
      const check = (): void => {
        if (this.compacting.has(sessionId) && Date.now() - started < 600e3) {
          timer = setTimeout(check, 5e3)
          return
        }
        failed = true
        done()
      }
      let timer = setTimeout(check, 150e3)
      release = done
      this.idleWaiters.add(onIdle)
      this.compactFailWaiters.add(onFail)
    })
    try {
      await this.compact(sessionId)
    } catch (err) {
      release()
      throw err
    }
    await finished
    return { before, after: this.ctxUsed.get(sessionId) ?? before, ...(failed ? { failed } : {}) }
  }

  /** a lead waiting on its sessions (wait_for_sessions) gives up the wait when the user writes to it, so the message is read now, not after up to 100 s */
  private steerWaiters = new Map<string, Set<() => void>>()

  /**
   * Resolves when none of the conversations has a turn under way (`any`: when the first one ends, at once when one ended and `lead`
   * has not read it), when one of them starts waiting for the user or all that still work do, after `ms`, or when the user writes to `lead`.
   */
  private waitIdle(ids: string[], ms: number, lead?: string, any = false): Promise<void> {
    return new Promise((resolve) => {
      const working = (): string[] => ids.filter((id) => this.atWork(id))
      const first = working().length
      const timer = setTimeout(() => finish(), ms)
      const finish = (): void => {
        clearTimeout(timer)
        this.childWaiters.delete(check)
        if (lead) this.steerWaiters.get(lead)?.delete(finish)
        resolve()
      }
      const check = (e?: ChatEvent): void => {
        const now = working()
        const asked = e?.type === 'permission' && ids.includes(e.sessionId)
        if (asked || now.every((id) => this.asks.has(id)) || (any && now.length < first)) finish()
      }
      this.childWaiters.add(check)
      if (lead) this.steerWaiters.set(lead, (this.steerWaiters.get(lead) ?? new Set()).add(finish))
      if (any && lead && this.leadWake.unread(lead, ids, (id) => this.atWork(id)).length) finish()
      else check()
    })
  }

  /**
   * A turn ended. A session a lead started that stops is noted for its lead; a lead whose own turn is over gets one
   * message with what came in (a few seconds later, so sessions that end together arrive together). A lead still in
   * its turn reads the result with wait_for_sessions, or gets it when its turn ends. Nothing runs while it waits.
   */
  private onTurnEnd(id: string): void {
    this.settleProject(id)
    if (this.leaving) return
    this.reportEnd(id)
    const meta = this.findMeta(id)
    // a moment later: the engine closes its turn after it said so
    if (!meta?.parentId) setTimeout(() => this.compactWaitingLead(id), 500)
  }

  private reportEnd(id: string): void {
    const meta = this.findMeta(id)
    // one that stands in line for a resource goes on by itself: its lead hears of it when it is done
    if (meta?.parentId && this.atWork(id)) return
    // one its lead put away reports to nobody
    const lead = this.leadWake.turnEnded(id, meta?.leadClosed ? undefined : meta?.parentId, (x) => this.working(x))
    if (lead) this.wakeLater(lead, 3000)
  }

  /** The things only one session can use at a time (locks.ts). */
  private locks: ResourceLocks = new ResourceLocks((id, lock) => this.lockGranted(id, lock))
  /** One call waits this long for a resource; engines whose limit for a call is not known get their answer well before the usual minute. */
  private lockWait = { long: 240_000, short: 25_000 }

  /**
   * For a lead, a session that stands in line for something another working session holds is still at its job, though no turn runs: Jolty
   * writes to it when it is its turn. Not when the lead itself is the holder, or one that is idle: then somebody has to do something.
   */
  private atWork(id: string): boolean {
    if (this.working(id)) return true
    if (this.locks.untold(id).length) return true
    const parent = this.findMeta(id)?.parentId
    const held = this.locks.waitsFor(id)
    return Boolean(parent) && held.length > 0 && held.every((l) => l.by !== parent && (this.working(l.by) || l.untold))
  }

  private lockWho(viewer: string, id: string): string {
    if (id === viewer) return 'you'
    if (this.temps.has(id)) return 'a temporary chat'
    const name = `"${this.findMeta(id)?.title ?? '?'}"`
    return this.findMeta(viewer)?.parentId === id ? `your lead, the chat ${name}` : `the ${this.findMeta(id)?.parentId ? 'session' : 'chat'} ${name}`
  }

  /** For the lead's list of its sessions. */
  private lockLine(id: string): string {
    const lead = this.findMeta(id)?.parentId ?? ''
    const names = this.locks.holds(id).map((l) => `"${l.name}"${l.keep ? ' (kept between turns)' : ''}`)
    const waits = this.locks.waitsFor(id).map((l) => heldBy(l, (x) => this.lockWho(lead, x)))
    return [names.length ? `holds ${names.join(', ')}` : '', waits.length ? `stands in line: ${waits.join('; ')}. Jolty writes to it when it is its turn` : ''].filter(Boolean).join('; ')
  }

  private async lock(sid: string, call: LockCall): Promise<string> {
    const who = (id: string): string => this.lockWho(sid, id)
    if (call.action === 'list') return formatLocks(this.locks, who)
    if (call.action === 'release') {
      const done = this.locks.release(sid, call.name)
      return done === 'freed' ? `"${call.name}" is free again.` : done === 'left' ? `You left the line for "${call.name}".` : `You do not hold "${call.name}". ${formatLocks(this.locks, who)}`
    }
    const yours = (l: Lock): string => `"${l.name}" is yours ${l.keep ? 'until you release it, also after your turn ends' : 'until you release it or your turn ends'}. Release it as soon as you are done.`
    const r = this.locks.take(sid, call.name, { reason: call.reason, keep: call.keep, join: call.wait })
    if (r.got) return r.before ? `You have it already. ${yours(r.lock)}` : yours(r.lock)
    if ('loop' in r) return `${heldBy(r.lock, who)}, and it waits for "${r.loop}", which you hold: you would wait for each other for ever. Release "${r.loop}" first, then take both again.`
    if (!call.wait) {
      const others = this.locks.list().filter((l) => l !== r.lock)
      return `Not free: ${heldBy(r.lock, who)}. You are not in line.${others.length ? `\nAlso taken:\n${others.map((l) => `- ${heldBy(l, who)}`).join('\n')}` : ''}`
    }
    const engine = this.findMeta(sid)?.engine
    const wait = this.locks.wait(sid, call.name, engine === 'claude' || engine === 'codex' || engine === 'opencode' ? this.lockWait.long : this.lockWait.short)
    // what the user writes meanwhile is read now, not after the wait
    const wakes = this.steerWaiters.get(sid) ?? new Set<() => void>()
    this.steerWaiters.set(sid, wakes.add(wait.stop))
    await wait.got
    wakes.delete(wait.stop)
    // not taken again here: a session that was stopped meanwhile lost its place and must not get the thing after all
    const now = this.locks.at(call.name)
    if (now?.by === sid) {
      delete now.untold
      return yours(now)
    }
    const place = this.locks.inLine(call.name).indexOf(sid) + 1
    if (!now || !place) return `You are no longer in line for "${call.name}".`
    this.onEngineEvent({ type: 'item', sessionId: sid, item: { kind: 'notice', id: randomUUID(), level: 'info', text: tr("Așteaptă la rând pentru „{v0}”, folosit acum de „{v1}”. Continuă singură când se eliberează.", { v0: now.name, v1: this.temps.has(now.by) ? tr("Conversație temporară") : (this.findMeta(now.by)?.title ?? '?') }) } })
    return `Not free yet: ${heldBy(now, who)}. Your place in line is kept (number ${place}). Do other work that does not need it, or end your turn: Jolty writes to you when it is yours. Do not call this again in a loop; release gives up the place.`
  }

  /** What a turn that ended lets go of. After a failure or at a usage limit nothing is kept: nobody knows when it goes on. */
  private locksAtTurnEnd(id: string, failed: boolean): void {
    if (failed || this.stopping.has(id) || this.findMeta(id)?.limit) this.locks.drop(id)
    else this.locks.turnEnded(id)
    if (this.locks.untold(id).length) this.tellLock(id, 1000)
    // it is idle now and kept something: the ones in line for it are not simply waiting for a session at work any more
    for (const l of this.locks.holds(id)) for (const w of this.locks.inLine(l.name)) this.lineStopped(w)
  }

  /** A session that ended its turn in line and is no longer sure to go on: whoever leads it hears of it. */
  private lineStopped(id: string): void {
    if (this.leaving || this.atWork(id)) return
    this.reportEnd(id)
    // a lead inside wait_for_sessions as well
    for (const w of [...this.childWaiters]) w({ type: 'status', sessionId: id, status: 'idle' })
  }

  private lockGranted(id: string, _lock: Lock): boolean {
    const meta = this.findMeta(id)
    if (this.leaving || !meta || this.wiped.has(id) || meta.leadClosed || this.limits.blockedFor(id)) {
      setTimeout(() => this.lineStopped(id), 0)
      return false
    }
    // one at work hears when its turn ends: its engine may be in the middle of something else
    if (!this.working(id)) this.tellLock(id, 0)
    return true
  }

  private tellLock(id: string, ms: number): void {
    setTimeout(() => void this.sayLock(id), ms)
  }

  private async sayLock(id: string): Promise<void> {
    const got = this.locks.untold(id)
    if (!got.length || this.working(id) || this.leaving) return
    const names = got.map((l) => `"${l.name}"`).join(', ')
    try {
      if (!this.findMeta(id) || this.wiped.has(id)) throw new Error('gone')
      const sent = this.sendMessage(
        id,
        `[Jolty: ${names} is free and yours now: you stood in line for it.]\nIt stays yours until you release it (resource_lock) or this turn ends. Go on with what you needed it for. If you no longer need it, release it and say so in one line.`,
        [],
        tr("„{v0}” e liber: continuă.", { v0: got.map((l) => l.name).join(', ') }),
        false,
        true
      )
      this.locks.heard(id)
      await sent
    } catch (err) {
      this.locks.drop(id)
      if (!this.findMeta(id) || this.wiped.has(id)) return
      this.onEngineEvent({ type: 'item', sessionId: id, item: { kind: 'notice', id: randomUUID(), level: 'warn', text: tr("„{v0}” s-a eliberat, dar conversația nu a putut continua: {v1}", { v0: got.map((l) => l.name).join(', '), v1: err instanceof Error ? err.message : String(err) }) } })
      this.lineStopped(id)
    }
  }

  /**
   * A chat that leads sessions waits for them with nobody reading it, so useCompactAhead never asks. A message is sure to come (the
   * wake-up when one of them ends), so what that message would wait for is done while the lead waits anyway. The engine's own limit
   * decides, as everywhere: under it nothing happens, and the summary is the one it would write.
   */
  private compactWaitingLead(lead: string): void {
    if (this.wiped.has(lead) || this.working(lead) || this.leadWake.isPaused(lead) || this.limits.blockedFor(lead)) return
    // one that waits for the user may wait for days: no message is sure to come from it
    const comes = store.loadSessions().some((k) => k.parentId === lead && !k.leadClosed && this.working(k.id) && !this.asks.has(k.id))
    if (comes) void this.compactAhead(lead).catch((err) => console.warn('[compact ahead]', err instanceof Error ? err.message : err))
  }

  private wakeLater(lead: string, ms: number): void {
    clearTimeout(this.wakeTimers.get(lead))
    this.wakeTimers.set(
      lead,
      setTimeout(() => {
        this.wakeTimers.delete(lead)
        void this.wakeLead(lead)
      }, ms)
    )
  }

  /** A turn under way, or a message still on its way to the engine: the chat is not waiting for anything. */
  private working(sessionId: string): boolean {
    return this.busy.has(sessionId) || this.announced.has(sessionId)
  }

  private turnEndOf(sessionId: string): TurnEnd {
    const job = [...this.transcript(sessionId)].reverse().find((i) => i.kind === 'user')?.id ?? ''
    return { job, said: `${this.lastAnswer(sessionId)}\n${this.lastProblem(sessionId)}` }
  }

  /** list_sessions and wait_for_sessions told the lead how these sessions stand: no wake-up repeats it. */
  private readByLead(lead: string, ids: string[]): void {
    for (const id of ids) if (!this.working(id)) this.leadWake.heard(id, this.turnEndOf(id))
    this.leadWake.seen(lead, ids, (id) => this.working(id))
  }

  private async wakeLead(lead: string): Promise<void> {
    const busy = (x: string): boolean => this.working(x)
    const meta = this.findMeta(lead)
    if (!meta || this.wiped.has(lead) || !this.leadWake.ready(lead, busy)) return
    // its account is out of usage: the word would only hit the limit again, so it is kept until the reset (or until the lead goes on)
    const wait = this.limits.blockedFor(lead)
    if (wait) {
      clearTimeout(this.wakeTimers.get(lead))
      this.wakeTimers.set(lead, setTimeout(() => (this.wakeTimers.delete(lead), void this.wakeLead(lead)), Math.min(wait, 2 ** 31 - 1)))
      return
    }
    const ids = this.leadWake.take(lead, busy)
    const kids = store.loadSessions().filter((k) => k.parentId === lead)
    const done: KidReport[] = []
    for (const k of kids) {
      if (!ids.includes(k.id)) continue
      const end = this.turnEndOf(k.id)
      const news = this.leadWake.news(k.id, end)
      if (!news) continue
      this.leadWake.heard(k.id, end)
      done.push({ id: k.id, title: k.title, branch: k.worktree?.branch, folder: k.worktree?.path, answer: this.lastAnswer(k.id), problem: this.lastProblem(k.id) || undefined, again: news === 'more' })
    }
    if (!done.length) return
    const running = kids.filter((k) => this.atWork(k.id) && !k.leadClosed).map((k) => (this.asks.has(k.id) ? `${k.title}: WAITING FOR THE USER, for ${this.asks.of(k.id)}` : k.title))
    try {
      await this.sendMessage(lead, wakePrompt(done, running), [], wakeDisplay(done.map((k) => k.title), running.length), false, true)
    } catch (err) {
      this.onEngineEvent({ type: 'item', sessionId: lead, item: { kind: 'notice', id: randomUUID(), text: tr("Nu am putut anunța conversația că o sesiune a terminat: {v0}", { v0: err instanceof Error ? err.message : err }), level: 'warn' } })
    }
  }

  /** The end of what a conversation last said, for a lead that follows the sessions it started. */
  private lastAnswer(sessionId: string, max = NEWS_ANSWER): string {
    const last = [...this.transcript(sessionId)].reverse().find((i) => i.kind === 'assistant' && i.text.trim())
    return last && last.kind === 'assistant' ? tail(last.text, max) : ''
  }

  /** A session whose last item is a warning or an error did not finish its job (Claude Code stops one that keeps refilling its context). */
  private lastProblem(sessionId: string): string {
    const stop = this.findMeta(sessionId)?.limit
    if (stop) {
      const at = (t: number): string => new Date(t).toString().slice(0, 21)
      return [
        `Stopped at the usage limit of its account${stop.resetsAt ? `, which resets at ${at(stop.resetsAt)}` : ''}; its job is not finished.`,
        stop.resumeAt ? `Jolty goes on with it by itself at ${at(stop.resumeAt)}: do not do its job yourself and do not start it again.` : 'The user can go on with it on another account from its chat; tell them. Do not start the same job twice.'
      ].join(' ')
    }
    const held = this.locks.waitsFor(sessionId)
    if (held.length && !this.working(sessionId))
      return `Not finished: it stands in line for ${held.map((l) => `"${l.name}", held by ${this.lockWho(this.findMeta(sessionId)?.parentId ?? '', l.by)}`).join('; ')}. Jolty writes to it when it is its turn.`
    const t = this.transcript(sessionId)
    const last = t[t.length - 1]
    return last && last.kind === 'notice' && last.level !== 'info' ? last.text.slice(0, 400) : ''
  }

  /**
   * One job of a lead session, in a session of its own that starts working at once. In a git repository it gets
   * a worktree and a branch, so the sessions never write the same files. Same account, model and effort as the
   * lead; nobody approves its steps one by one, so it starts in the mode from Settings (new installs: Auto; unset: no permissions), with the browser.
   */
  private async startChild(leadId: string, input: { title: string; brief: string; isolate: boolean; complexity?: string; pick?: ChildPickInput; computer?: boolean; cwd?: string; from?: string; uncommitted?: boolean }): Promise<{ meta: SessionMeta; note: string }> {
    const lead = this.meta(leadId)
    if (lead.parentId) throw new Error('A session started by another session cannot start sessions of its own.')
    if (lead.temporary) throw new Error('A temporary chat leaves nothing behind, so it cannot start sessions.')
    const mine = store.loadSessions().filter((s) => s.parentId === leadId && !s.leadClosed)
    if (mine.length >= MAX_CHILDREN) throw new Error(`This chat already has ${MAX_CHILDREN} open sessions: put the finished ones away with close_session first.`)
    const running = [...this.busy].filter((id) => this.findMeta(id)?.parentId).length
    if (running >= MAX_RUNNING_CHILDREN) throw new Error(`${running} started sessions are working already (the limit is ${MAX_RUNNING_CHILDREN}): use wait_for_sessions, then start the next one.`)
    if (input.computer) this.needsPcToGive(leadId, 'No session was started.')
    // a model the lead named: checked first, so a wrong name leaves no worktree behind
    const named = input.pick && wantsOwnModel(input.pick) ? resolveChildPick(await this.askProfiles(), input.pick, { profileId: lead.profileId, model: lead.model, effort: lead.effort, engine: lead.engine }) : undefined
    const folder = input.cwd === undefined ? lead.cwd : await checkCwd(input.cwd, { home: os.homedir(), data: store.dataDir() })
    const apart = path.relative(folder, lead.cwd) !== ''
    const shared = apart ? `works in the folder ${folder} itself` : 'works in the same folder as you, so do not give it files you are editing yourself'
    let cwd = folder
    let tree: Awaited<ReturnType<typeof addWorktree>>
    let note = `It ${shared}.`
    // read before the worktree is made: the answer says how the folder stood when the session was cut from it
    const repo = await gitRoot(folder)
    if (!repo && (input.from || input.uncommitted)) throw new Error('No session was started: from and uncommitted need a git repository, and this folder is not in one.')
    const state = repo ? await folderState(repo) : undefined
    if (input.isolate) {
      tree = await addWorktree(folder, randomUUID().slice(0, 8), input.title, input)
      if (tree) {
        cwd = tree.cwd
        note = `Its own worktree: branch ${tree.info.branch}, folder ${tree.info.path}, cut from ${input.from ? `${input.from}, ` : ''}commit ${tree.info.base.slice(0, 8)}. Merge the branch when it is done.`
      } else note = `The folder is not a git repository with a commit, so it ${shared}.`
    }
    const cut = state && cutNote(state, { from: input.from, snap: tree?.snap, asked: input.uncommitted, isolated: Boolean(tree) })
    if (cut) note += ` ${cut}`
    const st = store.loadSettings()
    // a model chosen in Settings for simple or hard jobs; anything else keeps the model of the lead
    const kind = input.complexity === 'simple' || input.complexity === 'hard' ? input.complexity : undefined
    let pick: { profileId: string; model: string; label?: string; effort?: string } | undefined = kind ? st.childModels?.[kind] : undefined
    if (kind === 'hard' && st.childOpus) {
      const opus = await this.opusModel(lead.profileId)
      if (opus) pick = { ...opus, effort: st.childOpusEffort || 'high' }
      else note += ' Opus is not available now (not signed in, or at its limit): this one uses the other model settings.'
    }
    if (kind && !pick && st.childAutoModel) pick = await this.autoModel(kind)
    let own = pick && store.loadProfiles().some((p) => p.id === pick.profileId) ? pick : undefined
    if (named) {
      // the lead's own choice beats the settings for simple and hard jobs
      own = { profileId: named.profileId, model: named.model as string, effort: named.effort, label: named.label }
      note += ` Model chosen by you: ${named.label}.`
    } else if (own?.label) note += ` Model chosen by Jolty for a ${kind} job: ${own.label}.`
    const engine = own ? this.profile(own.profileId).engine : lead.engine
    const meta = await this.startSession({
      profileId: own?.profileId ?? lead.profileId,
      cwd,
      model: own ? own.model : lead.model,
      effort: own ? own.effort : lead.effort,
      permissionMode: childModeFor(st.childMode, engine),
      browser: st.childBrowser !== false && hasJoltyBrowser(engine),
      title: input.title
    }, { unwatched: true, connectorsOf: lead }).catch((err) => {
      // the engine refused the start: the worktree made for it must not stay behind
      if (tree) void removeWorktree(tree.info)
      throw err
    })
    meta.parentId = leadId
    meta.worktree = tree?.info
    meta.titled = true
    this.saveMeta(meta)
    // asked again now: the kill key may have been pressed while the engine started
    if (input.computer !== false && this.pcToGive(leadId) && hasJoltyComputer(engine)) {
      await this.setComputer(meta.id, true, true).catch((err) => this.onEngineEvent({ type: 'item', sessionId: meta.id, item: { kind: 'notice', id: randomUUID(), level: 'error', text: err instanceof Error ? err.message : String(err) } }))
      Object.assign(meta, this.findMeta(meta.id))
      if (meta.computer) note += ' It can use the PC (computer tools), with at least as many questions as you.'
    }
    if (input.computer && !meta.computer) note += ` It has NO computer tools${hasJoltyComputer(engine) ? '' : `: ${ENGINE_NAMES[engine]} cannot use them`}.`
    this.send({ type: 'meta', sessionId: meta.id, meta })
    // for the model only: the chat shows the brief as written
    const where = tree
      ? `You work in your own git worktree (${tree.info.path}) on branch ${tree.info.branch}, cut from commit ${tree.info.base.slice(0, 8)}. ${tree.snap?.taken.length ? "That commit holds the lead's uncommitted changes as they were; ignored files and secrets (node_modules, .env) are not in it" : "The lead's uncommitted changes and untracked files (node_modules, .env) are not in it"}: install or copy what you need. Commit your work on this branch when it is done; do not merge it, the lead does.`
      : `You work in ${apart ? 'the folder' : "the lead's folder"} (${cwd}), at the same time as ${apart ? 'maybe' : 'the lead and maybe'} other sessions: touch only the files your job needs.`
    const head = `[Session started by Jolty for the lead session "${lead.title}". You have one job, below. ${where} The project ledger (ledger_read, ledger_write) holds what every session learned: read it before you explore, and write there what a later session would need. End with a short summary for the lead: what you did, what is left, anything surprising.]`
    await this.sendMessage(meta.id, `${head}\n\n${input.brief}`, [], input.brief)
    return { meta, note }
  }

  /** The best model for a simple or hard job among the usable accounts and providers (logged in, key set, not at its limit). */
  private async autoModel(kind: 'simple' | 'hard'): Promise<Candidate | undefined> {
    return pickAuto(kind, await this.usableModels())
  }

  /** The newest Opus on the lead's own account when it has one, else on any other usable account. */
  private async opusModel(leadProfileId: string): Promise<Candidate | undefined> {
    return newestOpus(await this.usableModels(), leadProfileId)
  }

  /** The welcome screen's last step: routing by job size starts on when the models found give a real choice, and a choice the user already made is kept. */
  async setupPresets(): Promise<boolean> {
    if (store.loadSettings().childAutoModel !== undefined) return store.loadSettings().childAutoModel === true
    const on = worthRouting(await this.usableModels())
    if (on) store.saveSettings({ childAutoModel: true })
    return on
  }

  /** The welcome screen's "do it for me": a chat in the no-permissions mode that gets this PC ready for Jolty. The person was told so before this runs. */
  async startSetupHelper(profileId: unknown, model: unknown): Promise<SessionMeta> {
    const profile = store.loadProfiles().find((p) => p.id === profileId)
    if (!profile || !canHelpSetup(profile.engine)) throw new Error('This account cannot run the setup helper.')
    const start = (cwd: string): Promise<SessionMeta> =>
      this.startSession({ profileId: profile.id, cwd, autoProject: !cwd, model: typeof model === 'string' ? model : undefined, permissionMode: 'full', title: tr("Configurare Jolty") })
    const home = (): Promise<SessionMeta> => {
      fs.mkdirSync(oldHelperDir(), { recursive: true })
      return start(oldHelperDir())
    }
    // the general Jolty folder, so what the person asks for next gets its project there too; ~/Jolty when that is off or Windows
    // keeps programs out of Documents: the helper is what fixes a PC, so it must start
    const meta = autoProjectOn() ? await start('').catch(home) : await home()
    meta.titled = true
    this.saveMeta(meta)
    void this.sendMessage(meta.id, setupHelperBrief(LANG_ENGLISH_NAME[getLang()]), [], tr("Pregătește-mi PC-ul pentru Jolty.")).catch((err) =>
      this.send({ type: 'status', sessionId: meta.id, status: 'error', error: err instanceof Error ? err.message : String(err) })
    )
    return meta
  }

  private async usableModels(): Promise<Candidate[]> {
    const limits = store.loadLimits()
    const lists = await Promise.all(
      store
        .loadProfiles()
        // Hermes brings one model of its own; OpenCode lists its free models, which only small jobs go to (see pickAuto)
        .filter((p) => !p.local && p.engine !== 'hermes' && p.engine !== 'gemini' && (p.auth !== 'endpoint' || store.getSecret(p.id)) && !limits[p.id]?.windows.some((w) => w.usedPercent >= FULL_PERCENT))
        .map(async (p) => {
          try {
            const d = this.driver(p.engine)
            if (p.auth === 'subscription' && !(await d.status(p)).loggedIn) return []
            const models = await Promise.race([d.models(p), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 8000))])
            return candidates(p, models)
          } catch {
            return []
          }
        })
    )
    return lists.flat()
  }

  /**
   * Profiles that can answer a question now, for list_models and ask_model: signed in, key set, not at their limit.
   * Unlike the helpers this keeps local models and Gemini, because here the caller or the user picks, nothing is ranked.
   */
  private async askProfiles(full?: (p: Profile) => boolean): Promise<{ profile: Profile; models: ModelOption[] }[]> {
    const limits = store.loadLimits()
    const atLimit = full ?? ((p: Profile): boolean => Boolean(limits[p.id]?.windows.some((w) => w.usedPercent >= FULL_PERCENT)))
    const found = await Promise.all(
      store
        .loadProfiles()
        .filter((p) => p.engine !== 'hermes' && (p.auth !== 'endpoint' || store.getSecret(p.id)) && !atLimit(p))
        .map(async (profile) => {
          try {
            const d = this.driver(profile.engine)
            if (profile.auth === 'subscription' && profile.engine !== 'opencode' && !(await d.status(profile)).loggedIn) return []
            const models = await Promise.race([d.models(profile), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 8000))])
            return [{ profile, models: models.filter((m) => !m.id.includes('[')) }]
          } catch {
            return []
          }
        })
    )
    return found.flat()
  }

  private async askable(): Promise<AskProfile[]> {
    const frames = (await ffmpegs()).length > 0
    return Promise.all((await this.askProfiles()).map(async ({ profile: p, models }) => ({
      id: p.id,
      name: p.name,
      engine: p.engine,
      files: fileKindsOf(p),
      plays: frames,
      framesVideo: frames && accepts(p, undefined, 'image') && !accepts(p, undefined, 'video'),
      state: p.engine === 'gemini' ? browserSignIn(await this.gemini.status(p)) : undefined,
      models: models.map((m) => {
        const s = modelScore(p, m)
        return { id: m.id, label: m.label, isDefault: m.isDefault, vision: m.vision, hears: m.hears, iq: s?.iq, tps: s?.tps, speed: s?.speed, efforts: hasEffort(p.engine) ? m.efforts : undefined }
      })
    })))
  }

  /** The model the user picked for "Ask another model", when it can answer now. Never another one in its place. */
  private async councilTarget(pick: { profileId: string; model?: string }): Promise<CouncilTarget> {
    const p = store.loadProfiles().find((x) => x.id === pick.profileId)
    if (!p) throw new Error(tr("Contul ales nu mai există. Alege alt model."))
    const hit = (await this.askProfiles()).find((x) => x.profile.id === p.id)
    if (!hit) throw new Error(tr("{name} nu poate răspunde acum: nu e conectat sau și-a atins limita.", { name: p.name }))
    const model = hit.models.find((m) => m.id === pick.model) ?? hit.models.find((m) => pick.model && m.alias === pick.model)
    // Gemini has no list until its page was read once: the page then answers with the model it is on
    if (!model && !(p.engine === 'gemini' && !hit.models.length)) throw new Error(tr("{name} nu mai are modelul {model}. Alege altul.", { name: p.name, model: pick.model || '?' }))
    return { profile: hit.profile, model }
  }

  /** One question to one model of a profile the caller named: no tools, no chat of ours, the answer as text. */
  private async askModel(input: AskInput): Promise<{ who: string; answer: string }> {
    const all = await this.askProfiles()
    const wanted = input.profile.toLowerCase()
    const hits = all.filter((x) => x.profile.id === input.profile)
    const named = hits.length ? hits : all.filter((x) => x.profile.name.toLowerCase() === wanted)
    if (named.length !== 1) {
      throw new Error(
        named.length
          ? `Several profiles are called "${input.profile}": use the profile id.`
          : `No profile "${input.profile}" can answer now. ${all.length ? `You can ask: ${all.map((x) => `${x.profile.name} (id ${x.profile.id})`).join(', ')}.` : 'None is signed in or below its limit.'}`
      )
    }
    const { profile: p, models } = named[0]
    // Gemini may have no list yet (the Jolty browser is closed): the page then answers with the model it is on
    const free = p.engine === 'gemini' && !models.length
    let chosen: ModelOption | undefined
    if (input.model) {
      const m = input.model.toLowerCase()
      chosen = models.find((x) => x.id === input.model) ?? models.find((x) => x.id.toLowerCase() === m || x.label.toLowerCase() === m)
      if (!chosen && !free) throw new Error(`${p.name} has no model "${input.model}". Its models: ${models.map((x) => x.id).join(', ') || 'none'}.`)
    } else if (!free) {
      chosen = models.find((x) => x.isDefault) ?? models[0]
    }
    const model = chosen?.id ?? (free ? input.model : undefined)
    if (!model && p.engine !== 'gemini') throw new Error(`${p.name} has no model to ask.`)
    if (input.effort) checkEffort(p, chosen, input.effort)
    const who = `${p.name}${model ? ` (${chosen?.label ?? model})` : ''}${input.effort ? ` ${input.effort}` : ''}`
    const files = readAskFiles(input.files, (kind) => accepts(p, chosen, kind) || (kind === 'video' && accepts(p, chosen, 'image')), who)
    let prompt = input.question + files.inlined
    const videos = accepts(p, chosen, 'video') ? [] : files.attachments.filter((a) => a.mime.startsWith('video/'))
    const heard = p.engine !== 'gemini' && chosen?.hears ? files.attachments.filter((a) => /^(video|audio)\//.test(a.mime)) : []
    if (heard.length) {
      const rest = files.attachments.filter((a) => !heard.includes(a))
      const played = await hearAll(heard.map((v) => ({ name: v.name, path: v.path! })), rest.length)
      if (played.failed.length) throw new Error(`${played.failed[0].name}: Jolty could not prepare it for ${who} (${played.failed[0].why})`)
      files.attachments = [...rest, ...played.media]
      prompt += `\n\n${played.text}`
    } else if (videos.length) {
      const rest = files.attachments.filter((a) => !videos.includes(a))
      const framed = await framesFor(videos.map((v) => ({ name: v.name, path: v.path! })), rest.length)
      if (framed.failed.length) throw new Error(`${framed.failed[0].name}: ${who} cannot take video files, and Jolty could not take frames from it (${framed.failed[0].why})`)
      files.attachments = [...rest, ...framed.images]
      prompt += `\n\n${framed.text}`
    }
    const d = this.driver(p.engine)
    // a model that thinks hard over a long question needs minutes; Codex gives a tool of ours 11 (browser-mcp.ts)
    const opts = { ...this.onTheSide(p, model), effort: input.effort, timeoutMs: ASK_MS }
    const answer = p.engine === 'opencode' ? await opencodeOnce(prompt, model!, opts) : await d.describe(p, files.attachments, prompt, model, opts)
    if (!answer.trim()) throw new Error(`${who} gave no answer.`)
    return { who, answer: answer.trim() }
  }

  /** Whether the sessions of this lead may have computer control: its own Computer button is on, or the setting says so. Not past the kill key. */
  private pcToGive(leadId: string): boolean {
    if ((this.live.get(leadId)?.meta ?? this.findMeta(leadId))?.computer) return true
    return store.loadSettings().childComputer === true && (!this.wroteSinceKill || this.wroteSinceKill.has(leadId))
  }

  private needsPcToGive(leadId: string, so: string): void {
    if (this.pcToGive(leadId)) return
    throw new Error(
      store.loadSettings().childComputer === true
        ? `The user stopped computer control with the kill key, so you cannot give it to a session until they write to this chat again. ${so}`
        : `You cannot give computer control: the Computer button of this chat is off, and so is computer control for started sessions in the Jolty settings (Sessions started by a chat). Only the user can switch one of them on. ${so}`
    )
  }

  /** chats the user said no to about a session, until they write there again: the same question does not come back by itself */
  private refusedReach = new Map<string, Set<string>>()

  /**
   * The started session `id`, for a chat that wants to do something with it. Its own lead just gets it. Another chat may reach it only when
   * the user asked for that: they confirm it with a click, once for each chat and session, whatever the permission mode of the chat.
   */
  private async reach(leadId: string, id: string, why: 'write' | 'take'): Promise<SessionMeta> {
    const find = (): SessionMeta | undefined => store.loadSessions().find((s) => s.id === id && s.parentId)
    const kid = find()
    if (kid?.parentId === leadId) return kid
    const me = this.meta(leadId)
    if (!kid || me.parentId) throw new Error(`No session of yours with id ${id}.`)
    if (me.scheduled || me.sideOf || me.temporary) throw new Error(NOT_YOURS_TO_LEAD)
    if (kid.allowed?.includes(leadId)) return kid
    const no = 'The user did not allow it: leave that session alone and do not ask again.'
    if (this.refusedReach.get(leadId)?.has(id)) throw new Error(no)
    const from = this.findMeta(kid.parentId!)?.title ?? '?'
    const said = await this.askComputer(leadId, {
      title: why === 'take' ? tr("Muți sesiunea „{title}” sub această conversație?", { title: kid.title }) : tr("Lași această conversație să scrie sesiunii „{title}”?", { title: kid.title }),
      detail: `${tr("Sesiunea a fost pornită de conversația „{lead}”.", { lead: from })}\n${why === 'take' ? tr("De acum răspunde aici: grupul din Live, trezirile și notificările vin cu ea, iar conversația veche află că nu mai e a ei.") : tr("Rămâne la conversația ei. Nu mai întreb a doua oară pentru aceste două conversații.")}`
    }, undefined, 'mcp__jolty__sessions')
    if (said === 'deny') {
      this.refusedReach.set(leadId, (this.refusedReach.get(leadId) ?? new Set()).add(id))
      throw new Error(no)
    }
    // the card may have waited: the session is looked at again
    const now = find()
    if (!now) throw new Error('That session is gone.')
    const meta = this.live.get(id)?.meta ?? now
    meta.allowed = [...new Set([...(meta.allowed ?? []), leadId])]
    this.saveMeta(meta)
    return find() ?? now
  }

  /** A session of another chat moves under this one: one lead at a time, so the group in Live, the wake-ups and the notifications go with it. */
  private async takeOver(leadId: string, id: string): Promise<string> {
    let kid = await this.reach(leadId, id, 'take')
    if (kid.parentId === leadId) return `"${kid.title}" is yours already.`
    if (store.loadSessions().filter((s) => s.parentId === leadId && !s.leadClosed).length >= MAX_CHILDREN) throw new Error(`This chat already has ${MAX_CHILDREN} open sessions: put the finished ones away with close_session first.`)
    const old = kid.parentId!
    const meta = this.live.get(id)?.meta ?? this.meta(id)
    meta.parentId = leadId
    meta.leadClosed = undefined
    this.saveMeta(meta)
    // what its old lead had not heard yet is no news for it any more; the new one reads it now
    this.leadWake.forget(id)
    // the PC was lent by the old lead: the new one may not have it to give
    if (meta.computerFromLead && !this.pcToGive(leadId)) await this.setComputer(id, false, true)
    this.send({ type: 'meta', sessionId: id, meta: { ...(this.live.get(id)?.meta ?? this.meta(id)) } })
    const me = this.meta(leadId)
    const lost = this.live.get(old)?.meta ?? this.findMeta(old)
    if (lost) {
      lost.leadNews = [...(lost.leadNews ?? []), `The user moved your session "${kid.title}" (id: ${id}) to the chat "${me.title}". It is not yours any more: do not wait for it, write to it or count on its result.`]
      this.saveMeta(lost)
      this.onEngineEvent({ type: 'item', sessionId: old, item: { kind: 'notice', id: randomUUID(), level: 'info', text: tr("Sesiunea „{title}” a trecut la conversația „{lead}”.", { title: kid.title, lead: me.title }) } })
    }
    kid = this.meta(id)
    return `"${kid.title}" (id: ${id}) is yours now${this.working(id) ? ' and it is working: Jolty wakes you when it ends a turn' : ''}${kid.worktree ? `. Branch ${kid.worktree.branch}, folder ${kid.worktree.path}` : ''}. Its last answer:\n${this.lastAnswer(id) || '(none yet)'}`
  }

  /** Said once: with the next message to the chat, or with the next answer about its sessions. */
  private leadNews(id: string): string {
    const meta = this.live.get(id)?.meta ?? this.findMeta(id)
    if (!meta?.leadNews?.length) return ''
    const text = `[Jolty: ${meta.leadNews.join(' ')}]`
    meta.leadNews = undefined
    this.saveMeta(meta)
    return text
  }

  private async sendToChild(leadId: string, id: string, text: string, computer?: boolean): Promise<string> {
    if (!text.trim()) throw new Error('message is empty')
    const kid = await this.reach(leadId, id, 'write')
    if (kid.parentId !== leadId) {
      if (computer !== undefined) throw new Error('Only the chat that leads a session gives it the PC or takes it back: call take_over_session first, if the user wants that.')
      const me = this.meta(leadId)
      await this.sendMessage(id, `[Sent on the user's request by another chat, "${me.title}". Your lead stays the one you had.]\n\n${text.trim()}`, [], text.trim())
      return `The session stays with the chat "${this.findMeta(kid.parentId!)?.title ?? '?'}", which is told when it ends; list_sessions with others: true shows you its answer.`
    }
    const note = computer === undefined ? '' : await this.givePc(leadId, id, computer)
    if (kid.leadClosed) this.putAway(id, false)
    await this.sendMessage(id, text.trim())
    return note
  }

  private putAway(id: string, closed: boolean): void {
    const meta = this.live.get(id)?.meta ?? this.meta(id)
    meta.leadClosed = closed || undefined
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId: id, meta: { ...meta } })
  }

  /** The lead is done with a session it started. Its engine is let go (the next message starts it again); its chat, worktree and branch stay. */
  private async closeChild(leadId: string, id: string, stop: boolean): Promise<string> {
    const kid = store.loadSessions().find((s) => s.id === id)
    if (!kid || kid.parentId !== leadId) throw new Error(`No session of yours with id ${id}.${kid?.parentId && !this.meta(leadId).parentId ? ' It belongs to another chat, and only its own lead puts it away: take_over_session first, if the user asked for that.' : ''}`)
    if (kid.leadClosed) return `"${kid.title}" is closed already.`
    const open = this.asks.has(id) ? `waits for the user, for ${this.asks.of(id)}` : this.working(id) ? 'is still working' : this.limits.goesOn(id) ? 'stopped at a usage limit and goes on by itself when it resets' : ''
    if (open && !stop) throw new Error(`"${kid.title}" ${open}, so it was not closed. Wait for it, or call close_session with stop: true to stop it now.`)
    // before it is stopped: the end of that turn is no news for the lead
    this.putAway(id, true)
    this.locks.drop(id)
    if (open) {
      if (kid.limit?.resumeAt) this.limits.resumeAtReset(id, false)
      await this.interrupt(id)
    }
    this.leadWake.forget(id)
    const s = this.live.get(id)
    // without a conversation on the engine's side there is nothing it could be picked up from; and the user may have written to it just now
    if (s?.meta.engineSessionId && !this.working(id)) {
      this.live.delete(id)
      await s.close().catch(() => undefined)
    }
    return `${open ? 'Stopped and closed' : 'Closed'} "${kid.title}". Its conversation${kid.worktree ? `, its worktree ${kid.worktree.path} and its branch ${kid.worktree.branch} are` : ' is'} kept.`
  }

  /** The lead gives computer control to a session it started, or takes back what it gave. */
  private async givePc(leadId: string, id: string, on: boolean): Promise<string> {
    const kid = this.live.get(id)?.meta ?? this.meta(id)
    if (on) {
      if (kid.computer) return 'It already has the computer tools.'
      if (kid.computerRefused) throw new Error('The user switched the Computer button of that session off, so you cannot give it back. The message was not sent.')
      this.needsPcToGive(leadId, 'The message was not sent.')
      if (!hasJoltyComputer(kid.engine)) throw new Error(`${ENGINE_NAMES[kid.engine]} cannot use the computer tools. The message was not sent.`)
    } else {
      if (!kid.computer) return 'It has no computer tools.'
      if (!kid.computerFromLead) return 'The user switched its Computer button on, so it keeps the computer tools.'
    }
    await this.setComputer(id, on, true)
    const meta = this.live.get(id)?.meta ?? this.meta(id)
    this.send({ type: 'meta', sessionId: id, meta: { ...meta } })
    return on ? 'It has the computer tools now (from its next turn at the latest), with at least as many questions as you.' : 'It no longer has the computer tools.'
  }

  /**
   * Stop: the chat shows "idle" at once, what the engine still says is dropped (stop-gate.ts), the question the computer
   * server waits on is answered no, and the tools in flight lose their footing: the tabs are let go and the
   * computer tools refuse until the next message. Only then is the engine asked to abort the turn.
   */
  async interrupt(sessionId: string, takeBack = false): Promise<void> {
    const s = this.live.get(sessionId)
    const working = this.busy.has(sessionId)
    // a lead the user stopped stays stopped: its sessions do not wake it until the user writes
    this.leadWake.pause(sessionId)
    this.locks.drop(sessionId)
    this.denyComputerAsks(sessionId)
    if (this.compacting.has(sessionId)) this.onEngineEvent({ type: 'compacting', sessionId, active: false, stopped: true })
    if (this.announced.delete(sessionId) && !working) this.send({ type: 'status', sessionId, status: 'idle' })
    if (working) {
      for (const it of this.transcript(sessionId)) {
        if (it.kind === 'tool' && it.status === 'running') this.onEngineEvent({ type: 'item', sessionId, item: stopAgent({ ...it, status: 'error' as const }, Date.now()) })
      }
      this.stopping.add(sessionId)
      try {
        this.onEngineEvent({ type: 'status', sessionId, status: 'idle' })
      } finally {
        this.stopping.delete(sessionId)
      }
      this.stopped.add(sessionId)
      void nativeBrowser.release(sessionId)
      nativeComputer.interrupt(sessionId)
    }
    this.stopCount.set(sessionId, (this.stopCount.get(sessionId) ?? 0) + 1)
    if (takeBack) s?.takeBack?.()
    await s?.interrupt()
  }

  async setModel(sessionId: string, model: string): Promise<void> {
    await this.dropAhead(sessionId)
    const s = this.live.get(sessionId)
    if (s) await s.setModel(model)
    const meta = s?.meta || this.meta(sessionId)
    meta.model = model
    this.saveMeta(meta)
    this.remember(meta.profileId, { model }, !meta.sideOf)
  }

  async setEffort(sessionId: string, effort: string): Promise<void> {
    if (effort && !hasEffort(this.meta(sessionId).engine)) throw new Error(tr("{agent} folosește efortul din configurația proprie.", { agent: ENGINE_NAMES[this.meta(sessionId).engine] }))
    const s = this.live.get(sessionId)
    if (s) await s.setEffort(effort)
    const meta = s?.meta || this.meta(sessionId)
    meta.effort = effort || undefined
    this.saveMeta(meta)
    // with the model it belongs to: another chat of this account may have used a different one since
    this.remember(meta.profileId, { model: meta.model, effort }, !meta.sideOf)
  }

  /** The mode and the Browser / Computer switches the user set last, for the next new chat (a new chat opens on them, whatever happened since). */
  private rememberComposer(patch: NonNullable<AppSettings['lastComposer']>): void {
    store.saveSettings({ lastComposer: { ...store.loadSettings().lastComposer, ...patch } })
  }

  /** What a profile used last, for the next new chat, which also opens on that profile (`last`: not after a side question). */
  private remember(profileId: string, patch: { model?: string; effort?: string }, last = true): void {
    const all = store.loadSettings().lastModels || {}
    const prev = all[profileId]
    all[profileId] = { model: patch.model ?? prev?.model ?? '', effort: patch.effort ?? prev?.effort }
    store.saveSettings({ lastModels: all, ...(last ? { lastProfileId: profileId } : {}) })
  }

  async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
    const engine = this.meta(sessionId).engine
    if (engine === 'hermes' || engine === 'opencode') AGENTS[engine].modeId(mode)
    const s = this.live.get(sessionId)
    if (s) await s.setPermissionMode(mode)
    const meta = s?.meta || this.meta(sessionId)
    meta.permissionMode = mode
    this.saveMeta(meta)
    this.rememberComposer({ mode })
  }

  async setBrowser(sessionId: string, on: boolean): Promise<void> {
    if (on && !hasJoltyBrowser(this.meta(sessionId).engine)) throw new Error(tr("Conectarea la browserul Jolty nu este disponibilă pentru {agent}.", { agent: ENGINE_NAMES[this.meta(sessionId).engine] }))
    // Gemini works in the Jolty browser window whatever the mode is for the others, so its tools always use that one
    const web = this.meta(sessionId).engine === 'gemini'
    if (on && !web && browserMode() === 'own' && !browsers().active) throw new Error(tr("Nu găsesc niciun browser Chromium (Chrome, Vivaldi, Edge sau Brave) pentru fereastra Jolty."))
    if (on && (web || browserMode() === 'jolty')) await this.prepareNativeBrowser()
    // the separate Jolty window needs no extension at all
    if (on && !web && (browserMode() === 'auto' || browserMode() === 'pick') && (browserMode() === 'pick' || !store.getSecret(BROWSER_TOKEN_KEY))) {
      // first use: no extension yet means the page of the right browser, not a 30 s wait that ends in a timeout
      const info = browsers()
      if (!info.extension) {
        const b = activeBrowser()
        if (b) b.open(BROWSER_EXTENSION_URL)
        throw new Error(tr("Instalează extensia Playwright în {v0} (am deschis pagina), apoi apasă din nou Browser.", { v0: b?.name || 'browser' }))
      }
    }
    const s = this.live.get(sessionId)
    if (s) await s.setBrowser(on)
    const meta = s?.meta || this.meta(sessionId)
    meta.browser = on || undefined
    this.saveMeta(meta)
    this.rememberComposer({ browser: on })
    if (!on) void nativeBrowser.release(sessionId)
  }

  /** The chat's own list of connectors that are off; null goes back to the default from the settings. `enable`: one the user switches on although Claude Code has it off. */
  async setMcpOff(sessionId: string, names: string[] | null, enable?: string): Promise<void> {
    const s = this.live.get(sessionId)
    const meta = s?.meta || this.meta(sessionId)
    meta.mcpOff = names === null ? undefined : cleanNames(names)
    if (names === null) meta.mcpAlways = undefined
    const lift = [...(meta.mcpEnable || []), ...(enable ? [enable] : [])].filter((n) => !offFor(meta).includes(n))
    meta.mcpEnable = lift.length ? [...new Set(lift)] : undefined
    this.saveMeta(meta)
    await s?.connectorsChanged?.()
    this.saveMeta(meta)
  }

  /** The connectors whose tools are in the context of this chat from the first message. */
  async setMcpAlways(sessionId: string, names: string[]): Promise<void> {
    const s = this.live.get(sessionId)
    const meta = s?.meta || this.meta(sessionId)
    meta.mcpAlways = cleanNames(names)
    this.saveMeta(meta)
    await s?.connectorsChanged?.()
  }

  /** The names of the chat's connectors, from the files only: asked at every tool call. */
  private connectorNames(meta: SessionMeta): string[] {
    if (meta.engine === 'claude') return claudeConnectors(store.loadProfiles().find((p) => p.id === meta.profileId), engineDir(meta)).map((c) => c.name)
    return meta.engine === 'opencode' || meta.engine === 'hermes' ? acpConnectors(meta.engine, engineDir(meta), hermesHome()).map((c) => c.name) : []
  }

  /** what the model last searched its tools for, in the turn under way */
  private toolSearch = new Map<string, string>()

  /** The first time the model uses a connector in a chat, the chat says that it was switched on, and why. */
  private noteConnectors(sessionId: string, item: ChatItem): void {
    if (item.kind !== 'tool') return
    const query = searchOf(item)
    if (query) this.toolSearch.set(sessionId, query)
    // only a call that could be one: this runs for every tool item, also each time its output grows
    if (item.status !== 'running' && item.status !== 'done') return
    const meta = this.live.get(sessionId)?.meta ?? this.findMeta(sessionId)
    if (!meta || !(meta.engine === 'opencode' ? item.title === 'execute' : /mcp_|\//.test(meta.engine === 'hermes' ? item.title : item.name))) return
    // told already, or one of Jolty's own: nearly every call, so no file is looked at for it
    const known = [...(meta.mcpUsed || []), ...JOLTY_OWN_SERVERS]
    if (meta.engine !== 'opencode' && usesOf(meta.engine, item, known).some((u) => known.includes(u.connector))) return
    for (const { connector, tool } of usesOf(meta.engine, item, this.connectorNames(meta))) {
      if (meta.mcpUsed?.includes(connector) || JOLTY_OWN_SERVERS.includes(connector)) continue
      // a chat from before this was noted: what it already used is no news
      const before = this.transcript(sessionId).some((x) => x.id !== item.id && usesOf(meta.engine, x, [connector]).some((u) => u.connector === connector))
      meta.mcpUsed = [...(meta.mcpUsed || []), connector]
      this.saveMeta(meta)
      this.send({ type: 'meta', sessionId, meta })
      if (before || alwaysFor(meta).includes(connector)) continue
      const name = spokenName(connector)
      // a search explains the call it led to, not every later one
      const why = this.toolSearch.get(sessionId)
      this.toolSearch.delete(sessionId)
      const text = why ? tr("Conectorul {name} a pornit automat: modelul a căutat „{query}”.", { name, query: why }) : tr("Conectorul {name} a pornit automat: modelul avea nevoie de {tool}.", { name, tool })
      this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text, level: 'info' } })
    }
  }

  /** Every connector this chat has (as its engine reports it, or from the files) and which are off. */
  async connectors(sessionId: string): Promise<ChatConnectors> {
    const defaults = cleanNames(store.loadSettings().mcpOffDefault)
    const s = this.live.get(sessionId)
    const meta = s?.meta ?? this.findMeta(sessionId)
    const profile = meta && store.loadProfiles().find((p) => p.id === meta.profileId)
    const alwaysDefaults = alwaysFor({})
    if (!meta || !profile) return { items: [], off: [], custom: false, defaults, always: [], alwaysDefaults }
    const [live, files] = await Promise.all([s?.connectorStatus?.(), this.driver(profile.engine).connectors?.(profile, engineDir(meta)).catch(() => []) ?? []])
    if (live) rememberSeen(profile.id, live)
    const off = offFor(meta)
    // names of claude.ai and Claude Code plugin connectors mean nothing to the other engines
    const items = mergeConnectors(live, files, profile.engine === 'claude' ? off : off.filter((n) => guessSource(n) === 'other'), JOLTY_OWN_SERVERS)
    // switched on by the user, lifted in Claude Code with the next start
    for (const c of items) if (c.status === 'disabled' && meta.mcpEnable?.includes(c.name)) c.status = 'unknown'
    const always = alwaysFor(meta)
    this.markAlways(items, always, profile.engine === 'claude')
    for (const c of items) if (meta.mcpUsed?.includes(c.name)) c.used = true
    return { items, off, custom: Boolean(meta.mcpOff || meta.mcpAlways), defaults, always, alwaysDefaults }
  }

  /** Only Claude Code takes the choice, and only for the servers Jolty hands to it itself: the entries of all others are not Jolty's to change. */
  private markAlways(items: ConnectorInfo[], always: string[], can: boolean): void {
    const shared = can ? sharedNames() : []
    for (const c of items) if (shared.includes(c.name)) Object.assign(c, { canAlways: true, always: always.includes(c.name) })
  }

  /** For the Settings card: every connector known on this PC (all profiles, the folders of recent chats). */
  async knownConnectors(): Promise<ChatConnectors> {
    const defaults = cleanNames(store.loadSettings().mcpOffDefault)
    const recent = [...store.loadSessions()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    const profiles = store.loadProfiles()
    const items = allKnownConnectors(profiles, [...new Set(recent.map((m) => m.cwd))].slice(0, 40))
    // Codex answers only through its own process: asked when one runs or can start, never waited for long
    for (const p of profiles.filter((x) => x.engine === 'codex')) {
      const own = await Promise.race([this.driver('codex').connectors!(p, os.homedir()).catch(() => []), new Promise<ConnectorInfo[]>((r) => setTimeout(() => r([]), 6000))])
      for (const c of own) if (!items.some((x) => x.name === c.name)) items.push(c)
    }
    const all = mergeConnectors(undefined, items, defaults, JOLTY_OWN_SERVERS)
    const always = alwaysFor({})
    this.markAlways(all, always, profiles.some((p) => p.engine === 'claude'))
    return { items: all, off: defaults, custom: false, defaults, always, alwaysDefaults: always }
  }

  /** The default list changed in the settings: chats that follow it take it over. */
  async connectorDefaultsChanged(): Promise<void> {
    for (const s of this.live.values()) if (!s.meta.mcpOff || !s.meta.mcpAlways) await s.connectorsChanged?.().catch(() => undefined)
  }

  /** The PC in a session that got it from its lead: never with fewer questions than the lead itself is asked. */
  private computerCap(sessionId: string): { mode: PermissionMode; askEach: boolean } | undefined {
    const own = this.live.get(sessionId)?.meta ?? this.findMeta(sessionId)
    if (!own?.computerFromLead) return undefined
    const lead = own.parentId ? (this.live.get(own.parentId)?.meta ?? this.findMeta(own.parentId)) : undefined
    return capComputerMode(own.permissionMode, lead?.permissionMode)
  }

  /** `fromLead`: a started session takes over its lead's switch; that says nothing about what the user wants in new chats */
  async setComputer(sessionId: string, on: boolean, fromLead = false, remember = !fromLead): Promise<void> {
    const engine = this.meta(sessionId).engine
    if (on && !hasJoltyComputer(engine)) throw new Error(tr("Controlul PC-ului nu este disponibil pentru {agent}.", { agent: ENGINE_NAMES[engine] }))
    if (on && process.platform !== 'win32') throw new Error(tr("Controlul PC-ului funcționează doar pe Windows."))
    if (on) {
      // the local server has to be up before an engine is given its address; the helper starts (and compiles, once) now so a failure shows here
      await nativeBrowser.start()
      await nativeComputer.setEnabled(sessionId, true)
    }
    const s = this.live.get(sessionId)
    if (s) await s.setComputer(on)
    const meta = s?.meta || this.meta(sessionId)
    meta.computer = on || undefined
    meta.computerFromLead = (on && fromLead) || undefined
    if (!fromLead) meta.computerRefused = (!on && Boolean(meta.parentId)) || undefined
    this.saveMeta(meta)
    if (remember) this.rememberComposer({ computer: on })
    if (!on) {
      this.denyComputerAsks(sessionId)
      nativeComputer.release(sessionId)
    }
  }

  /**
   * The kill key: every chat that had computer use on loses it at once, and the ones waiting for a yes are answered no. It is not
   * activity of any chat, so no date moves and the list is written once, however many chats there are. The note goes only to the
   * chats that were at work: a turn running, a question waiting, or the PC used moments ago.
   */
  private computerKilled(using: string[] = []): void {
    this.wroteSinceKill = new Set()
    const off = { computer: undefined, computerFromLead: undefined }
    const ids = new Set(
      [...store.loadSessions(), ...this.temps.values()].filter((m) => m.computer || this.live.get(m.id)?.meta.computer).map((m) => m.id)
    )
    if (!ids.size) return
    const atWork = new Set([...ids].filter((id) => this.busy.has(id) || using.includes(id) || [...this.computerAsks.values()].some((a) => a.sessionId === id)))
    for (const id of ids) {
      this.denyComputerAsks(id)
      nativeComputer.release(id)
      // before the flag is cleared: an engine that already reads "off" would keep its tools loaded
      const s = this.live.get(id)
      void s?.setComputer(false).catch((err) => console.warn('[computer] could not take the tools from a chat:', err instanceof Error ? err.message : err))
      for (const m of [s?.meta, this.temps.get(id)]) if (m) Object.assign(m, off)
    }
    store.saveSessions(store.loadSessions().map((m) => (ids.has(m.id) ? { ...m, ...off } : m)))
    // the kill key also means new chats do not start with the PC under control again
    this.rememberComposer({ computer: false })
    for (const id of ids) {
      const meta = this.live.get(id)?.meta ?? this.findMeta(id)
      if (meta) this.send({ type: 'meta', sessionId: id, meta: { ...meta, ...off } })
      if (atWork.has(id)) this.onEngineEvent({ type: 'item', sessionId: id, item: { kind: 'notice', id: randomUUID(), level: 'warn', text: tr("Controlul PC-ului a fost oprit (Ctrl+Alt+Esc). Pornește-l din nou din butonul Computer.") } })
    }
  }

  /** A question of the computer server to the user, shown like any permission request of the chat. */
  private askComputer(sessionId: string, q: { title: string; detail?: string; app?: string }, also?: (answer: (d: PermissionDecision) => void) => void, toolName = 'mcp__jolty-computer'): Promise<PermissionDecision> {
    const id = randomUUID()
    this.send({
      type: 'permission',
      sessionId,
      request: {
        id,
        toolName,
        title: q.title,
        detail: q.detail,
        canAllowForSession: Boolean(q.app),
        sessionLabel: q.app ? tr("Mereu în {app}", { app: q.app }) : undefined
      }
    })
    also?.((d) => this.respond(sessionId, id, d))
    return new Promise((resolve) => this.computerAsks.set(id, { sessionId, resolve }))
  }

  /** Questions with choices, shown as a card in the chat; undefined when the user dismisses them or the turn stops. */
  private askUser(sessionId: string, questions: AskQuestion[], signal?: AbortSignal): Promise<Record<string, string> | undefined> {
    const id = randomUUID()
    this.send({
      type: 'permission',
      sessionId,
      request: { id, toolName: 'AskUserQuestion', title: questions[0].question, canAllowForSession: false, questions }
    })
    return new Promise((resolve) => {
      this.questionAsks.set(id, { sessionId, questions, resolve })
      signal?.addEventListener('abort', () => this.answerQuestion(id, undefined))
    })
  }

  private answerQuestion(requestId: string, answers: unknown): boolean {
    const q = this.questionAsks.get(requestId)
    if (!q) return false
    this.questionAsks.delete(requestId)
    this.send({ type: 'permissionResolved', sessionId: q.sessionId, requestId })
    const clean = cleanAnswers(q.questions, answers)
    // what was chosen stays in the conversation; a question that comes back (explain, other options) leaves nothing
    const kept = q.questions.filter((x) => clean?.[x.question] && !isWish(clean[x.question]))
    if (clean && kept.length) {
      const text = kept.map((x) => `${x.question}\n${clean[x.question]}`).join('\n\n')
      this.onEngineEvent({ type: 'item', sessionId: q.sessionId, item: { kind: 'notice', id: `asked-${requestId}`, text, level: 'info', card: 'asked', asked: { questions: kept, answers: Object.fromEntries(kept.map((x) => [x.question, clean[x.question]])) } } })
    }
    q.resolve(clean)
    return true
  }

  /** A change of Jolty or of an engine's file a model asks for (model-changes.ts): only the user's click on this card is a yes. */
  approveChange(sessionId: string, change: ChangeAsk): Promise<boolean> {
    const id = randomUUID()
    this.send({ type: 'permission', sessionId, request: { id, toolName: 'mcp__jolty__change', title: change.kind === 'setting' && isSettingKey(change.key) ? SETTINGS[change.key].label() : (change.name ?? change.key), canAllowForSession: false, change } })
    return new Promise((resolve) => this.computerAsks.set(id, { sessionId, resolve: (d) => resolve(d === 'allow'), pcOnly: change.pcOnly }))
  }

  /** The line in the chat for a change a model made, with its undo. */
  changeCard(sessionId: string, changeId: string, text: string): void {
    this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: `change-${changeId}`, text, level: 'info', card: 'change', change: changeId } })
  }

  private denyComputerAsks(sessionId: string): void {
    for (const [id, q] of this.questionAsks) if (q.sessionId === sessionId) this.answerQuestion(id, undefined)
    for (const [id, a] of this.computerAsks) {
      if (a.sessionId !== sessionId) continue
      this.computerAsks.delete(id)
      this.send({ type: 'permissionResolved', sessionId, requestId: id })
      a.resolve('deny')
    }
  }

  /** First use of Jolty's own extension: put its files in place and show the user where to load them. */
  private async prepareNativeBrowser(): Promise<void> {
    await nativeBrowser.start()
    const st = nativeBrowser.status()
    if (st.connected || st.installed) return
    const dir = nativeBrowser.install()
    const b = activeBrowser()
    b?.open(b.extensionsUrl)
    void shell.openPath(dir)
    throw new Error(
      tr("Am pregătit extensia Jolty. În {name}: pornește „Mod dezvoltator” pe pagina de extensii (am deschis-o), apasă „Încarcă nepachetată” și alege folderul {dir} (l-am deschis în Explorer). Apoi apasă din nou Browser.", { name: b?.name || 'browser', dir })
    )
  }

  /** New token or browser settings: chats with the browser on swap their server now, no off/on needed. */
  async reconnectBrowser(): Promise<void> {
    for (const s of this.live.values()) {
      if (!s.meta.browser) continue
      await s.setBrowser(false)
      await s.setBrowser(true)
    }
  }

  respond(sessionId: string, requestId: string, decision: PermissionDecision, answers?: Record<string, string>, fromPhone = false): void {
    if (this.answerQuestion(requestId, decision === 'deny' ? undefined : answers)) return
    const ask = this.computerAsks.get(requestId)
    if (ask) {
      // a no is fine from anywhere
      if (ask.pcOnly && fromPhone && decision !== 'deny') throw new Error(tr("Această aprobare se dă doar de la PC."))
      this.computerAsks.delete(requestId)
      this.send({ type: 'permissionResolved', sessionId, requestId })
      ask.resolve(decision)
      return
    }
    this.live.get(sessionId)?.respond(requestId, decision)
  }

  /**
   * Moves a conversation to another profile. Nothing is sent: the history rides along with the
   * user's next message, so there is time to pick another model first.
   * - same provider on Claude Code (two Anthropic accounts, two profiles on one endpoint): the same
   *   chat continues on the other account with its full context (compact it first to keep the switch cheap),
   *   unless `fresh`: then a new chat that carries only the compact brief, like any other switch
   * - a moved chat that has not sent anything yet: simply points at the new profile
   * - anything else: a new chat that carries the visible history over
   */
  async handoff(sessionId: string, targetProfileId: string, model?: string, effort?: string, fresh = false): Promise<SessionMeta> {
    await this.dropAhead(sessionId)
    if (this.meta(sessionId).limit && !this.busy.has(sessionId)) this.limits.leave(sessionId)
    const src = this.meta(sessionId)
    if (src.temporary) throw new Error(tr("O conversație temporară nu poate fi mutată pe alt cont: nu se salvează nimic din ea."))
    const srcProfile = store.loadProfiles().find((p) => p.id === src.profileId)
    const target = this.profile(targetProfileId)
    if (((src.handoffPending || src.refFrom) && !src.engineSessionId) || (!fresh && srcProfile && sameProvider(srcProfile, target))) {
      return this.retarget(src, srcProfile, target, model, effort)
    }
    const targetHermes = isAcp(target.engine)
    const meta = await this.startSession({
      profileId: targetProfileId,
      cwd: src.cwd,
      permissionMode: targetHermes && (src.permissionMode === 'auto' || (src.permissionMode === 'plan' && target.engine === 'hermes')) ? 'ask' : src.permissionMode,
      browser: hasJoltyBrowser(target.engine) ? src.browser : undefined,
      model,
      // effort names differ between models; a picked model starts on its own default
      effort: model ? effort : src.effort,
      title: `${src.title} (continuare)`
      // a new engine conversation starts right in the project, once there is one
    }, { ...(awaitsProject(src) ? { engineCwd: src.engineCwd } : {}), connectorsOf: src })
    meta.handoffFrom = src.id
    meta.handoffPending = true
    meta.refFrom = src.refFrom
    this.saveMeta(meta)
    // Carry the visible conversation over so the text persists when switching models.
    const carried = this.transcript(sessionId).map((x) => ({ ...x }))
    const cost = roughTokens(brief(src, srcProfile, carried, ''))
    carried.push({
      kind: 'notice',
      id: randomUUID(),
      level: 'info',
      text: tr("Conversația continuă în {name}. Poți schimba modelul acum; un rezumat compact al istoricului (~{v1}k tokeni) pleacă odată cu primul tău mesaj.", { name: target.name, v1: Math.round(cost / 100) / 10 })
    })
    this.transcripts.set(meta.id, carried)
    store.saveTranscript(meta.id, carried)
    return meta
  }

  /**
   * A new chat that points at this one, for when going on here would make the model read a big conversation again at full price. No model
   * is asked for a summary (that would read it all, which is the cost being avoided): the brief is built from the saved chat when the
   * first message goes out (withEarlier). This chat is not touched.
   */
  async continueFresh(sessionId: string): Promise<SessionMeta> {
    await this.dropAhead(sessionId)
    const src = this.meta(sessionId)
    if (src.temporary || src.sideOf) throw new Error(tr("Dintr-o conversație temporară nu se poate porni una nouă: nu se salvează nimic din ea."))
    writeReference(store.dataDir(), src, await this.loadHistory(sessionId))
    // a chat that itself goes on from another keeps one mark, not a row of them
    const mark = tr("{title} (continuare)", { title: '' })
    const meta = await this.startSession({
      profileId: src.profileId,
      cwd: src.cwd,
      permissionMode: src.permissionMode,
      browser: src.browser,
      computer: src.computer,
      model: src.model,
      effort: src.effort,
      title: tr("{title} (continuare)", { title: src.title.endsWith(mark) ? src.title.slice(0, -mark.length) : src.title })
      // as in handoff: right in the project, once there is one
    }, { ...(awaitsProject(src) ? { engineCwd: src.engineCwd } : {}), connectorsOf: src })
    // also on the engine session that switching the computer on has already made
    this.patchMeta(meta.id, { refFrom: src.id, mcpOff: src.mcpOff })
    return this.meta(meta.id)
  }

  /** The user's message with the brief of the earlier chat ahead of it. The file is written again: that chat may have gone on since. */
  private async withEarlier(meta: SessionMeta, text: string): Promise<string> {
    const src = this.findMeta(meta.refFrom!)
    // removed since: its file still says what was said
    if (!src) {
      const kept = referencePath(store.dataDir(), meta.refFrom!)
      return fs.existsSync(kept) ? `This chat goes on from an earlier one, saved in ${kept} (Markdown). Search it for what the message below needs, do not read it all.\n\n${text}` : text
    }
    const items = await this.loadHistory(src.id)
    const file = writeReference(store.dataDir(), src, items)
    const older = src.refFrom ? referencePath(store.dataDir(), src.refFrom) : undefined
    return referencePrompt(
      {
        id: src.id,
        title: src.title,
        engine: ENGINE_NAMES[src.engine],
        profile: store.loadProfiles().find((p) => p.id === src.profileId)?.name,
        cwd: src.cwd,
        file,
        lines: fs.readFileSync(file, 'utf8').split('\n').length,
        older: older && fs.existsSync(older) ? older : undefined,
        steps: new TaskBoard().replay(items).steps()
      },
      items,
      await gitState(meta.cwd),
      text,
      fs.existsSync(path.join(src.cwd, 'graphify-out', 'GRAPH_REPORT.md')),
      hasJoltyTools(meta.engine)
    )
  }

  /** The answer to "this chat is expensive to resume", kept with the chat so a phone does not ask again what the PC was told. */
  resumeChoice(sessionId: string, choice: 'continue' | 'mute'): void {
    const meta = this.meta(sessionId)
    this.patchMeta(sessionId, { resumeAsk: { ...meta.resumeAsk, ...(choice === 'mute' ? { muted: true } : { continuedAt: Date.now() }) } })
  }

  /** A read-only review of the current changes by a model from the other family; the verdict lands in the chat. */
  async review(sessionId: string): Promise<void> {
    const meta = this.meta(sessionId)
    const reviewer = reviewerFor(meta.engine, store.loadProfiles())
    if (!reviewer) throw new Error(tr("Pentru o a doua părere ai nevoie de un profil din altă familie (Codex pentru Claude sau invers)."))
    const diff = (await gitDiff(meta.cwd)) || transcriptDiff(this.transcript(sessionId))
    if (!diff.trim()) throw new Error(tr("Nu există modificări de verificat."))
    const note = (text: string, level: 'info' | 'error'): void =>
      this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text, level } })
    note(tr("{name} verifică modificările (doar citire)…", { name: reviewer.name }), 'info')
    try {
      const verdict = await this.driver(reviewer.engine).describe(reviewer, [], reviewPrompt(diff), reviewer.engine === 'claude' ? 'sonnet' : undefined, this.onTheSide(reviewer, reviewer.engine === 'claude' ? 'sonnet' : undefined))
      this.touch(sessionId)
      this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'assistant', id: randomUUID(), text: tr("**Review de la {name}**\n\n{verdict}", { name: reviewer.name, verdict }) } })
    } catch (err) {
      note(tr("Review-ul nu a mers: {v0}", { v0: err instanceof Error ? err.message : err }), 'error')
    }
  }

  /** Where a chat stopped by a usage limit can go on right now (shared/limit-stop.ts has the order and the rules). */
  async limitTargets(sessionId: string): Promise<LimitTarget[]> {
    const meta = this.meta(sessionId)
    const st = store.loadSettings()
    const from = store.loadProfiles().find((p) => p.id === meta.profileId)
    if (!from || meta.temporary) return []
    const limits = store.loadLimits()
    const now = Date.now()
    const scope = meta.limit?.scope
    const all = await this.askProfiles((p) => (p.id === meta.limit?.profileId && !scope) || this.limits.isEmpty(p.id, now) || isFull(limits[p.id], now))
    const iq = meta.model ? modelScore(from, { id: meta.model, label: meta.model })?.iq : undefined
    const list: LimitTarget[] = []
    for (const { profile: p, models } of all) {
      const spent = limits[p.id]?.windows.filter((w) => w.scope && w.usedPercent >= 99 && (!w.resetsAt || w.resetsAt > now)).map((w) => w.scope!) ?? []
      const same = p.id === from.id
      const out = same && scope ? [...spent, scope] : spent
      const free = models.filter((m) => !out.some((s) => m.label.toLowerCase().startsWith(s.toLowerCase()) || m.id.toLowerCase().includes(s.toLowerCase())))
      const kin = same || sameProvider(from, p)
      const m = pickModel(free, { model: kin ? meta.model : undefined, iq }, (x) => modelScore(p, x)?.iq, st.lastModels?.[p.id]?.model)
      if (!m && p.engine !== 'gemini') continue
      // the long-context variant of the same model is not in the list, but an account of the same provider has it
      const long = kin && m && meta.model?.startsWith(`${m.id}[`) ? meta.model : undefined
      const stays = Boolean(meta.model && m && (m.id === meta.model || m.alias === meta.model || long))
      const used = Math.max(0, ...(limits[p.id]?.windows ?? []).filter((w) => !w.scope && !w.extra && (!w.resetsAt || w.resetsAt > now)).map((w) => w.usedPercent))
      list.push({
        profileId: p.id,
        profileName: p.name,
        engine: p.engine,
        model: long ?? m?.id,
        modelLabel: m?.label,
        effort: hasEffort(p.engine) ? (stays ? meta.effort : chosenEffort(st.modelEfforts, p.engine, m)) : undefined,
        keeps: kin && meta.engineSessionId ? 'full' : 'brief',
        otherProvider: !staysWithProvider(from, p),
        paid: isPaid(p),
        auto: autoAllowed(from, p, st.limitAutoProfiles),
        ...(limits[p.id]?.windows.length ? { usedPercent: used } : {})
      })
    }
    const local = new Set(all.filter((x) => x.profile.local).map((x) => x.profile.id))
    return rankTargets(list, (t) => t.model === meta.model, (t) => local.has(t.profileId))
  }

  /** what the card of a chat offered last: a click takes it from here, without asking every account again */
  private offered = new Map<string, { at: number; list: LimitTarget[] }>()

  async offerTargets(sessionId: string): Promise<LimitTarget[]> {
    const list = await this.limitTargets(sessionId)
    this.offered.set(sessionId, { at: Date.now(), list })
    return list
  }

  /** One click in the card. The window only names the place: whether it is one, and what it means, is worked out here. */
  async limitContinue(sessionId: string, pick?: { profileId?: unknown; model?: unknown; keeps?: unknown }): Promise<void> {
    if (!pick) return this.limits.continueNow(sessionId)
    const wanted = (x: LimitTarget): boolean => x.profileId === pick.profileId && (pick.model === undefined || x.model === pick.model)
    const shown = this.offered.get(sessionId)
    this.offered.delete(sessionId)
    const fresh = shown && Date.now() - shown.at < 120_000 ? shown.list.find(wanted) : undefined
    const still = fresh && !this.limits.isEmpty(fresh.profileId) && !isFull(store.loadLimits()[fresh.profileId], Date.now()) && store.loadProfiles().some((p) => p.id === fresh.profileId)
    const t = still ? fresh : (await this.limitTargets(sessionId)).find(wanted)
    if (!t) throw new Error(tr("Contul ales nu mai e liber. Alege altul din listă."))
    return this.limits.continueNow(sessionId, pick.keeps === 'brief' ? { ...t, keeps: 'brief' } : t)
  }

  /** The same chat, pointed at the account and model it goes on with; its id, folder, worktree, lead and schedule stay. */
  private async moveForLimit(sessionId: string, to: LimitTarget): Promise<'full' | 'brief'> {
    const meta = this.live.get(sessionId)?.meta ?? this.meta(sessionId)
    const from = store.loadProfiles().find((p) => p.id === meta.profileId)
    const target = this.profile(to.profileId)
    // the engine writes the last lines of its history a moment after the turn; nothing of it may be missing in the copy
    await this.live.get(sessionId)?.close().catch(() => undefined)
    this.live.delete(sessionId)
    await new Promise((r) => setTimeout(r, 500))
    const kin = from && (from.id === target.id || sameProvider(from, target))
    let full = Boolean(to.keeps === 'full' && kin && meta.engineSessionId)
    if (full && from!.id !== target.id && target.engine === 'claude') full = copyClaudeSession(from!, target, meta.engineSessionId!)
    if (!full) {
      if (meta.engineSessionId) meta.pastEngineIds = [...(meta.pastEngineIds ?? []), meta.engineSessionId]
      if (from) this.cameFrom.set(sessionId, { ...meta })
      meta.engineSessionId = undefined
      meta.instructions = undefined
      meta.handoffFrom = undefined
      meta.handoffPending = true
      // like any new engine conversation: right in the project, once there is one
      if (!awaitsProject(meta)) meta.engineCwd = undefined
    }
    this.pointAt(meta, target, to.model, to.effort)
    // nobody approves the steps of a started session or a scheduled run
    if (isAcp(target.engine) && meta.permissionMode === 'ask' && (meta.parentId || meta.scheduled) && this.cameFrom.get(sessionId)?.permissionMode === 'auto') meta.permissionMode = 'autoEdit'
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId, meta })
    return full ? 'full' : 'brief'
  }

  /** chats moved with a brief: the record they had before, for the brief to name */
  private cameFrom = new Map<string, SessionMeta>()

  private pointAt(meta: SessionMeta, to: Profile, model?: string, effort?: string): void {
    meta.profileId = to.id
    meta.engine = to.engine
    meta.model = model
    meta.effort = !hasEffort(to.engine) ? undefined : model ? effort : meta.effort
    if (isAcp(to.engine)) {
      if (meta.permissionMode === 'auto' || (meta.permissionMode === 'plan' && to.engine === 'hermes')) meta.permissionMode = 'ask'
      if (!hasJoltyBrowser(to.engine)) meta.browser = undefined
      if (!hasJoltyComputer(to.engine)) meta.computer = undefined
    }
  }

  /** The same chat, on another profile: the engine picks the conversation up from its own files. */
  private async retarget(meta: SessionMeta, from: Profile | undefined, to: Profile, model?: string, effort?: string): Promise<SessionMeta> {
    if (this.busy.has(meta.id)) throw new Error(tr("Oprește răspunsul curent înainte să schimbi contul."))
    if (meta.engineSessionId && from && to.engine === 'claude') copyClaudeSession(from, to, meta.engineSessionId)
    await this.live.get(meta.id)?.close()
    this.live.delete(meta.id)
    this.pointAt(meta, to, model, effort)
    if (model) this.remember(to.id, { model, effort: meta.effort || '' })
    this.saveMeta(meta)
    this.onEngineEvent({ type: 'item', sessionId: meta.id, item: { kind: 'notice', id: randomUUID(), level: 'info', text: tr("Continuă în {name}.", { name: to.name }) } })
    this.send({ type: 'meta', sessionId: meta.id, meta })
    return meta
  }

  /** Remembers the engine file of a temporary Claude chat, so a crash cannot leave it behind. */
  private trackTemp(meta: SessionMeta): void {
    if (meta.engine !== 'claude' || !meta.engineSessionId || this.trackedTemps.has(meta.engineSessionId)) return
    this.trackedTemps.add(meta.engineSessionId)
    const list = store.loadTempLeftovers()
    if (list.some((x) => x.engineSessionId === meta.engineSessionId)) return
    store.saveTempLeftovers([...list, { profileId: meta.profileId, engineSessionId: meta.engineSessionId, cwd: engineDir(meta) }])
  }

  private async wipeTemp(sessionId: string): Promise<void> {
    const meta = this.temps.get(sessionId)
    if (!meta) return
    this.locks.drop(sessionId)
    await this.live.get(sessionId)?.close().catch(() => undefined)
    this.live.delete(sessionId)
    this.transcripts.delete(sessionId)
    this.temps.delete(sessionId)
    this.sideBriefs.delete(sessionId)
    this.wiped.add(sessionId)
    this.outcomes.forget(sessionId)
    const p = store.loadProfiles().find((x) => x.id === meta.profileId)
    if (p && meta.engine === 'claude' && meta.engineSessionId) {
      // the engine process exits a moment after close(): give it time to let go of its files
      await new Promise((r) => setTimeout(r, 400))
      await this.claude.wipeSession(p, meta.engineSessionId, engineDir(meta))
      store.saveTempLeftovers(store.loadTempLeftovers().filter((x) => x.engineSessionId !== meta.engineSessionId))
    }
  }

  /** A side chat beside mainId (see side-chat.ts); the brief is returned so the panel can show what it carries. */
  async sideChat(mainId: string, pick: { profileId?: string; model?: string; effort?: string } = {}): Promise<{ meta: SessionMeta; brief: string; tokens: number }> {
    const main = this.findMeta(mainId)
    if (!main || main.sideOf) throw new Error(tr("Conversația nu mai există."))
    const meta = await this.startSession(sideStart(main, store.loadProfiles(), pick))
    const { text, tokens } = sideBrief(main, await this.loadHistory(mainId))
    this.sideBriefs.set(meta.id, text)
    return { meta, brief: text, tokens }
  }

  /** The side chat becomes a normal conversation: saved, listed, no longer read-only. */
  promoteSide(sideId: string): SessionMeta {
    const meta = this.temps.get(sideId)
    if (!meta?.sideOf) throw new Error(tr("Conversația nu mai există."))
    // the running engine reads the same flags: from now on it is an ordinary chat
    for (const m of new Set([meta, this.live.get(sideId)?.meta])) if (m) Object.assign(m, { sideOf: undefined, temporary: undefined })
    this.temps.delete(sideId)
    this.sideBriefs.delete(sideId)
    if (meta.engineSessionId) {
      this.trackedTemps.delete(meta.engineSessionId)
      store.saveTempLeftovers(store.loadTempLeftovers().filter((x) => x.engineSessionId !== meta.engineSessionId))
    }
    this.saveMeta(meta)
    store.saveTranscript(sideId, this.transcript(sideId))
    this.send({ type: 'meta', sessionId: sideId, meta })
    return meta
  }

  /** Engine files of temporary chats that were still open when Jolty last stopped. */
  async sweepTemps(): Promise<void> {
    const live = new Set([...this.temps.values()].map((m) => m.engineSessionId))
    const swept = new Set<string>()
    for (const l of store.loadTempLeftovers()) {
      if (live.has(l.engineSessionId)) continue
      const p = store.loadProfiles().find((x) => x.id === l.profileId)
      if (p) await this.claude.wipeSession(p, l.engineSessionId, l.cwd)
      swept.add(l.engineSessionId)
    }
    store.saveTempLeftovers(store.loadTempLeftovers().filter((l) => !swept.has(l.engineSessionId)))
  }

  /** the title in the sidebar and in the search tool: the user's own words win over the auto-namer */
  /** Another conversation as a Markdown file, for "reference in conversation": the model opens it when it needs it. */
  referenceFile(sessionId: string): { path: string; title: string } {
    const meta = this.meta(sessionId)
    return { path: writeReference(store.dataDir(), meta, this.transcript(sessionId)), title: meta.title }
  }

  renameSession(sessionId: string, title: string): void {
    const t = title.replace(/\s+/g, ' ').trim().slice(0, 80)
    if (t) this.setTitle(sessionId, t)
  }

  /** the merge assistant removed this session's worktree and branch: the chat stays, without them */
  forgetWorktree(sessionId: string): void {
    const meta = this.live.get(sessionId)?.meta ?? this.meta(sessionId)
    // undefined, not delete: saveMeta spreads over the stored record
    meta.worktree = undefined
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId, meta })
  }

  private setTitle(sessionId: string, title: string): void {
    const meta = this.live.get(sessionId)?.meta ?? this.meta(sessionId)
    meta.title = title
    meta.titled = true
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId, meta })
  }

  /** The first words of a message make a poor title; a cheap model names the chat after what it is about, so it is easy to find later. */
  private async autoTitle(sessionId: string, text: string): Promise<void> {
    const meta = this.live.get(sessionId)?.meta
    if (!meta || meta.temporary || process.env.JOLTY_TEST) return
    const first = meta.title
    const prompt = titlePrompt(text, path.basename(meta.cwd))
    // fastest model first; one out of usage hands over to the next
    const runners = await this.helperRunners()
    for (const { key, run } of runners.slice(0, 4)) {
      let timer: NodeJS.Timeout | undefined
      const asked = run(prompt)
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 60000) })
      try {
        const out = await Promise.race([asked, late])
        const title = readTitle(out)
        if (title === undefined) {
          // nothing asked yet: back to the neutral name, so the next message names the conversation
          const now = this.live.get(sessionId)?.meta
          if (now && !now.titled && now.title === first) {
            now.title = tr("Conversație nouă")
            this.saveMeta(now)
            this.send({ type: 'meta', sessionId, meta: now })
          }
          return
        }
        // a helper that is not logged in or is out of usage answers with its error text, which is no title
        const failed = HELPER_ERROR.test(out)
        if (!title || failed) {
          this.helperFailed(key, out)
          continue
        }
        if (!this.live.get(sessionId)?.meta.titled) this.setTitle(sessionId, title)
        return
      } catch (err) {
        this.helperFailed(key, err)
      } finally {
        clearTimeout(timer)
        asked.catch(() => undefined)
      }
    }
  }

  /** What the learning loop wrote is read off the disk after each turn, so the notice cannot claim a save that did not happen. */
  private learnBefore = new Map<string, Map<string, number>>()
  private learnTake(sessionId: string): void {
    const meta = this.live.get(sessionId)?.meta
    if (!meta || meta.temporary || (meta.engine !== 'claude' && meta.engine !== 'codex') || store.loadSettings().learningLoop === false || this.learnBefore.has(sessionId)) return
    this.learnBefore.set(sessionId, learnedFiles(meta.engine))
  }
  private learnReport(sessionId: string): void {
    const before = this.learnBefore.get(sessionId)
    const meta = this.live.get(sessionId)?.meta
    this.learnBefore.delete(sessionId)
    if (!before || !meta) return
    const saved = learnedSince(before, learnedFiles(meta.engine))
    if (saved.length) this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("Am salvat în memorie: {names}.", { names: saved.join(', ') }), level: 'info' } })
  }

  /** Gemini has no file tools, so Jolty runs its learning loop (gemini-learning.ts) in the background after a turn; a temporary chat leaves nothing behind. */
  private learnFromGemini(sessionId: string): void {
    const meta = this.live.get(sessionId)?.meta
    if (meta?.engine !== 'gemini' || meta.temporary) return
    void reviewChat(sessionId, this.transcript(sessionId), path.join(store.dataDir(), 'gemini-learning.json')).then((saved) => {
      if (saved.length) this.onEngineEvent({ type: 'item', sessionId, item: { kind: 'notice', id: randomUUID(), text: tr("Am salvat în memorie: {names}.", { names: saved.join(', ') }), level: 'info' } })
    })
  }

  /** One prompt to the first helper model that answers (a model out of usage or logged out is skipped); throws when none does. */
  private async helperAsk(prompt: string): Promise<string> {
    for (const { key, run } of (await this.helperRunners()).slice(0, 3)) {
      let timer: NodeJS.Timeout | undefined
      const asked = run(prompt)
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 120000) })
      try {
        const out = await Promise.race([asked, late])
        // an error text is short; a long reply may mention "quota" or "limit" because the user did
        if (out.trim() && !(out.length < 300 && HELPER_ERROR.test(out))) return out
        this.helperFailed(key, out)
      } catch (err) {
        this.helperFailed(key, err)
      } finally {
        clearTimeout(timer)
        asked.catch(() => undefined)
      }
    }
    throw new Error('no helper model answered')
  }

  /** models that just failed (out of usage, no funds, no answer): left out for a while, so the next call does not wait on them again */
  private helperDown = new Map<string, number>()

  private helperFailed(key: string, why: unknown): void {
    const usage = /limit|quota|usage|credit|insufficient|balance|resets?\b|unauthori[sz]ed|login/i.test(why instanceof Error ? why.message : String(why))
    this.helperDown.set(key, Date.now() + (usage ? 30 : 5) * 60000)
  }

  /**
   * The models for small jobs (chat titles, "Improve message"), fastest first, from every account that works right now:
   * logged in, key set, not at its limit, not just failed. The same for everyone, whatever mix of Claude, Codex,
   * API keys and OpenCode models they have connected.
   */
  private async helperRunners(): Promise<{ key: string; run: (prompt: string) => Promise<string> }[]> {
    const limits = store.loadLimits()
    const usable = store
      .loadProfiles()
      .filter((p) => !p.local && p.engine !== 'hermes' && p.engine !== 'gemini' && (p.auth !== 'endpoint' || store.getSecret(p.id)) && !limits[p.id]?.windows.some((w) => w.usedPercent >= FULL_PERCENT))
    const found = await Promise.all(
      usable.map(async (p) => {
        try {
          const d = this.driver(p.engine)
          const look = async (): Promise<ModelOption[]> => {
            if (p.auth === 'subscription' && p.engine !== 'opencode' && !(await d.status(p)).loggedIn) return []
            return d.models(p)
          }
          const models = await Promise.race([look(), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 8000))])
          return models.filter((m) => !m.id.includes('[')).map((m) => {
            const score = modelScore(p, m)
            const run = (prompt: string): Promise<string> =>
              p.engine === 'opencode' ? opencodeOnce(prompt, m.id, this.onTheSide(p, m.id)) : (d as ClaudeDriver | CodexDriver).describe(p, [], prompt, m.id, this.onTheSide(p, m.id))
            return { entry: { key: `${p.id}|${m.id}`, engine: p.engine, model: m.id, iq: score?.iq, tps: score?.tps }, run }
          })
        } catch {
          return []
        }
      })
    )
    const all = found.flat()
    const ranked = rankHelpers(all.map((x) => x.entry), (key) => (this.helperDown.get(key) ?? 0) > Date.now())
    return ranked.map((e) => ({ key: e.key, run: all.find((x) => x.entry.key === e.key)!.run }))
  }

  /**
   * The composer's text rewritten once by the cheapest model this Jolty has. The model sees the user's last messages of the chat
   * and the titles of the latest chats in the same folder, to know what the message is about. Throws when nothing can be trusted;
   * `question` comes back instead of `text` when the model cannot tell what the message is about.
   */
  async improvePrompt(text: string, _profileId?: string, _model?: string, cwd?: string, sessionId?: string): Promise<{ text?: string; question?: string }> {
    const runners = await this.helperRunners()
    if (!runners.length) throw new Error(tr("Niciun profil nu poate îmbunătăți mesajul: adaugă un profil Claude sau Codex."))
    const recent = sessionId
      ? this.transcript(sessionId).filter((i) => i.kind === 'user').slice(-3).map((i) => clipForContext((i as { text: string }).text))
      : []
    const titles = cwd
      ? store.loadSessions().filter((x) => x.cwd === cwd && x.id !== sessionId).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3).map((x) => clipForContext(x.title, 80))
      : []
    const prompt = improvePrompt(text, { recent, titles, language: LANG_ENGLISH_NAME[getLang()] })
    const unusable = tr("Modelul nu a dat o variantă folosibilă. Mesajul rămâne cum era.")
    const attempt = async ({ key, run }: { key: string; run: (prompt: string) => Promise<string> }): Promise<{ text?: string; question?: string }> => {
      let timer: NodeJS.Timeout | undefined
      const asked = run(prompt)
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(tr("Modelul nu a răspuns la timp."))), 60000) })
      try {
        const reply = await Promise.race([asked, late])
        if (HELPER_ERROR.test(reply)) throw new Error(reply)
        const question = improveQuestion(reply)
        if (question) return { question }
        const out = cleanImproved(text, reply)
        if (!out) throw new Error(unusable)
        return { text: out }
      } catch (err) {
        if (!(err instanceof Error && err.message === unusable)) this.helperFailed(key, err)
        throw err
      } finally {
        clearTimeout(timer)
        asked.catch(() => undefined)
      }
    }
    const first = attempt(runners[0])
    if (!runners[1]) return first
    // the second model starts when the first fails or is slow (free models can take 20 s), and the first usable answer wins
    let settled = false
    let wake: () => void = () => undefined
    const hedge = new Promise<void>((go) => { wake = go })
    const timer = setTimeout(wake, 12000)
    first.then(() => { settled = true }, wake)
    const second = hedge.then(() => (settled ? Promise.reject(new Error('not needed')) : attempt(runners[1])))
    second.catch(() => undefined)
    try {
      return await Promise.any([first, second])
    } catch (err) {
      throw (err as AggregateError).errors?.[0] ?? err
    } finally {
      clearTimeout(timer)
    }
  }

  async removeSession(sessionId: string): Promise<void> {
    this.council.drop(sessionId)
    this.leadWake.forget(sessionId)
    this.locks.drop(sessionId)
    this.asks.forget(sessionId)
    this.scheduler.dropResume(sessionId)
    clearTimeout(this.wakeTimers.get(sessionId))
    this.wakeTimers.delete(sessionId)
    void nativeBrowser.release(sessionId)
    this.denyComputerAsks(sessionId)
    nativeComputer.release(sessionId)
    for (const t of [...this.temps.values()]) if (t.sideOf === sessionId) await this.wipeTemp(t.id)
    if (this.temps.has(sessionId)) return this.wipeTemp(sessionId)
    await this.live.get(sessionId)?.close()
    this.live.delete(sessionId)
    clearTimeout(this.saveTimers.get(sessionId))
    this.saveTimers.delete(sessionId)
    const gone = store.loadSessions().find((s) => s.id === sessionId)
    // kept in the trash until Jolty closes (trash.ts) so it can be reopened; its worktree goes when it falls out of the trash
    if (gone) {
      for (const old of trash.stash(gone, this.transcript(sessionId))) {
        if (old.worktree) void removeWorktree(old.worktree)
        void drop(store.dataDir(), old.id)
      }
    }
    this.transcripts.delete(sessionId)
    store.removeTranscript(sessionId)
    forgetTranscript(sessionId)
    store.saveSessions(store.loadSessions().filter((s) => s.id !== sessionId))
    this.outcomes.forget(sessionId)
  }

  /** Removed conversations from the last start of the app are gone for good: only their worktrees are left to clean. */
  sweepTrash(): void {
    for (const m of trash.purge()) if (m.worktree) void removeWorktree(m.worktree)
  }

  closedSessions(): ClosedSession[] {
    return trash.closed()
  }

  /** Brings a removed conversation back into the list; its engine session resumes as before. */
  restoreSession(sessionId?: string): SessionMeta {
    const meta = trash.restore(sessionId)
    this.send({ type: 'meta', sessionId: meta.id, meta })
    return meta
  }

  /** Pins / archives conversations; like every setting, without touching their last-activity time. */
  setFlags(ids: string[], flags: { pinned?: boolean; archived?: boolean }): void {
    const patch: Pick<SessionMeta, 'pinned' | 'archived'> = {}
    if (typeof flags.pinned === 'boolean') patch.pinned = flags.pinned
    if (typeof flags.archived === 'boolean') patch.archived = flags.archived
    const want = new Set(ids)
    for (const id of want) {
      const temp = this.temps.get(id)
      if (temp) Object.assign(temp, patch)
      // the live copy is what a later saveMeta writes back
      const live = this.live.get(id)?.meta
      if (live) Object.assign(live, patch)
    }
    store.saveSessions(store.loadSessions().map((m) => (want.has(m.id) ? { ...m, ...patch } : m)))
    for (const id of want) {
      const meta = this.findMeta(id)
      if (meta) this.send({ type: 'meta', sessionId: id, meta })
    }
  }

  /** The model picked the project of a chat that started without one (the project_folder tool); the text is its answer. */
  private async setProject(sessionId: string, name: unknown, create: boolean): Promise<{ text: string; ok: boolean }> {
    const meta = this.live.get(sessionId)?.meta ?? this.meta(sessionId)
    if (!meta.engineCwd) return { ok: false, text: `The user chose the project folder of this chat: ${meta.cwd}. Work there.` }
    if (create && meta.permissionMode === 'plan') return { ok: false, text: 'This chat is in plan mode, so no folder is made yet: name the new project folder in your plan and call this again once the plan is approved. An existing folder can be picked now (without create).' }
    const picked = pickProject(meta.engineCwd, name, create)
    if ('error' in picked) return { ok: false, text: picked.error }
    if (picked.dir !== meta.cwd) {
      // the copy for undo, taken here: the general folder is never copied, it holds the work of other chats
      const asked = [...this.transcript(sessionId)].reverse().find((i) => i.kind === 'user')
      if (asked && !meta.temporary && meta.engine !== 'claude' && meta.engine !== 'gemini') await snapshot(store.dataDir(), sessionId, picked.dir, asked.id)
      this.moveToProject(meta, picked.dir)
    }
    return { ok: true, text: projectReply(picked.dir, picked.created) }
  }

  /** A model that edited files in one project folder and never said so: the chat goes under that project when the turn ends. */
  private settleProject(sessionId: string): void {
    const meta = this.live.get(sessionId)?.meta ?? this.findMeta(sessionId)
    if (!meta?.engineCwd || !awaitsProject(meta)) return
    const files = this.transcript(sessionId).flatMap((i) => (i.kind === 'tool' ? (i.diffs ?? []).map((d) => d.path) : []))
    const dir = files.length ? projectOfEdits(meta.engineCwd, files) : undefined
    if (dir) this.moveToProject(meta, dir)
  }

  private moveToProject(meta: SessionMeta, dir: string): void {
    meta.cwd = dir
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId: meta.id, meta })
  }

  /** One run of a scheduled task: a new conversation that gets the task's prompt, as if the user had sent it. */
  private async runTask(t: ScheduledTask): Promise<string> {
    if (t.resumes) {
      await this.limits.resume(t.resumes)
      return t.resumes
    }
    const meta = await this.startSession({ profileId: t.profileId, cwd: t.cwd, model: t.model, effort: t.effort, permissionMode: t.permissionMode, title: t.name }, { unwatched: true })
    meta.scheduled = true
    this.saveMeta(meta)
    this.send({ type: 'meta', sessionId: meta.id, meta })
    // for the model only: the chat shows the prompt as written
    const head = `[Scheduled task "${t.name}", started by Jolty on ${new Date().toString()}. Nobody is watching this run live: do the task, then end with a short summary of the result.]`
    await this.sendMessage(meta.id, `${head}\n\n${t.prompt}`, [], t.prompt)
    return meta.id
  }

  // -------------------------------------------------------------------------
  // Usage
  // -------------------------------------------------------------------------
  usageSummary(): UsageSummary[] {
    const now = Date.now()
    const day = 24 * 3600 * 1000
    const usage = store.loadUsage(now - 30 * day)
    const limits = store.loadLimits()
    return store.loadProfiles().map((p) => {
      const mine = usage.filter((u) => u.profileId === p.id)
      const window = (ms: number): { tokens: number; costUsd: number; turns: number } => {
        const list = mine.filter((u) => u.ts >= now - ms)
        return {
          tokens: list.reduce((a, u) => a + u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens, 0),
          costUsd: list.reduce((a, u) => a + (u.costUsd || 0), 0),
          turns: list.filter((u) => !u.helper).length
        }
      }
      return {
        profileId: p.id,
        last24h: window(day),
        last7d: window(7 * day),
        last30d: window(30 * day),
        limits: limits[p.id]
      }
    })
  }

  async balance(profileId: string): Promise<ProviderBalance | undefined> {
    const p = this.profile(profileId)
    const secret = store.getSecret(p.id)
    const cookie = store.getSecret(p.id + ':cookie')
    if (!secret && !cookie) return undefined
    return fetchBalance(p, secret, cookie)
  }

  async refreshLimits(profileId: string): Promise<RateLimitSnapshot | undefined> {
    const p = this.profile(profileId)
    const snap = await this.driver(p.engine).limits(p)
    return snap ? this.recordLimits(snap) : undefined
  }

  /** What a restart of Jolty would cut right now, or make late: "update when it is done" waits until there is nothing here. */
  holds(now = Date.now()): UpdateHold[] {
    const title = (id: string): string => (this.live.get(id)?.meta ?? this.findMeta(id))?.title || tr("Conversație")
    const out: UpdateHold[] = []
    const chats = new Set([...this.busy, ...this.announced.keys(), ...this.handing.keys(), ...this.compacting, ...this.council.running()])
    for (const id of chats) {
      const b = this.live.get(id)?.beside?.(now)
      out.push({ kind: this.asks.has(id) ? 'waiting' : b && !b.turn && b.background ? 'background' : 'working', sessionId: id, title: title(id) })
    }
    for (const [id, s] of this.live) {
      const b = s.beside?.(now)
      if (!b || chats.has(id)) continue
      if (b.turn || b.background) out.push({ kind: b.turn ? 'working' : 'background', sessionId: id, title: title(id) })
      // one line per chat: a timer that never ends says more than the ones that do
      const t = b.timers.find((x) => x.endless) ?? b.timers[0]
      if (t) out.push({ kind: 'timer', sessionId: id, title: title(id), ...t })
    }
    for (const id of this.leadWake.leads())
      if (this.wakeTimers.has(id) && this.leadWake.ready(id, (x) => this.working(x)) && !this.limits.blockedFor(id)) out.push({ kind: 'lead', sessionId: id, title: title(id) })
    for (const t of this.scheduler.list()) {
      const at = nextRun(t)
      // one that is late waits for something else (its last run goes on at the reset of its account): it starts after the restart as well
      if (at && at < now + TASK_SOON_MS && at > now - TASK_SOON_MS) out.push({ kind: 'task', title: t.name, until: at })
    }
    return out
  }

  enginesOpen(): boolean {
    return this.live.size > 0
  }

  /** Before the engines are closed: what only memory knows goes to resume.json. */
  suspend(restart: boolean): void {
    if (this.leaving) return
    this.leaving = true
    for (const t of this.wakeTimers.values()) clearTimeout(t)
    const kept = (id: string): boolean => !this.temps.has(id) && Boolean(this.findMeta(id))
    const now = Date.now()
    const r: Resume = {
      v: 1,
      at: now,
      restart,
      leads: this.leadWake.dump(),
      cut: [...new Set([...this.busy, ...this.announced.keys()])].filter(kept),
      unread: this.unread.dump(kept),
      untouched: [...this.busy].filter((id) => kept(id) && this.unread.untouched(id)),
      timers: [...this.live].filter(([id, s]) => kept(id) && s.beside?.(now).timers.length).map(([id]) => id),
      lines: this.locks.waiting().concat(this.locks.list().filter((l) => l.untold).map((l) => l.by)).filter((id) => kept(id) && !this.working(id))
    }
    store.saveResume(r)
  }

  /** The other half of suspend(), at the next start. */
  private resume(): void {
    const r = readResume(store.takeResume())
    if (!r) return
    this.resumed = r.restart
    this.leadWake.load(r.leads)
    const note = (id: string, text: string, level: 'info' | 'warn'): void => this.onEngineEvent({ type: 'item', sessionId: id, item: { kind: 'notice', id: randomUUID(), text, level } })
    for (const id of r.timers)
      if (this.findMeta(id)) note(id, tr("Modelul își pusese aici un ceas ca să continue singur, iar ceasul s-a pierdut când s-a închis Jolty. Scrie-i ca să continue."), 'info')
    for (const [id, items] of Object.entries(r.unread))
      if (this.findMeta(id) && this.transcript(id).some((i) => i.kind === 'user' && items.includes(i.id)))
        note(id, tr("Ce ai scris la urmă nu a mai ajuns la model înainte să se închidă Jolty. Trimite din nou mesajul."), 'warn')
    for (const id of r.lines) {
      const meta = this.findMeta(id)
      if (!meta) continue
      // a warning for the same reason as below
      note(id, tr("Aștepta la rând pentru ceva ce folosea altă sesiune, iar rândul s-a pierdut când s-a închis Jolty. Scrie „continuă” ca să meargă mai departe."), 'warn')
      if (meta.parentId && !meta.leadClosed) this.leadWake.turnEnded(id, meta.parentId, () => true)
    }
    for (const id of r.cut) {
      const meta = this.findMeta(id)
      if (!meta) continue
      // last, and a warning: the lead reads it as the reason this session did not finish (lastProblem)
      if (!r.untouched.includes(id)) note(id, tr("Jolty s-a închis în timp ce se lucra aici, așa că răspunsul a rămas la jumătate. Scrie „continuă” ca să meargă mai departe."), 'warn')
      if (meta.parentId && !meta.leadClosed) this.leadWake.turnEnded(id, meta.parentId, () => true)
    }
    if (!r.restart) return
    // Jolty closed by itself, so it also goes on by itself; a lead that was cut in its own turn waits for the user, like any chat
    for (const id of this.leadWake.leads()) if (!r.cut.includes(id)) this.wakeLater(id, 8000)
  }

  async shutdown(): Promise<void> {
    this.suspend(false)
    this.outcomes.close()
    this.scheduler.stop()
    this.claudeWeb.stop()
    for (const s of this.live.values()) await s.close().catch(() => undefined)
    // a save still being written counts too: the process ends before it does
    for (const id of new Set([...this.saveTimers.keys(), ...this.saving])) {
      clearTimeout(this.saveTimers.get(id))
      store.saveTranscript(id, this.transcript(id))
    }
    for (const id of [...this.temps.keys()]) await this.wipeTemp(id)
    trash.purge(true)
    // the last chance for what a full disk kept in memory
    retryUnsaved()
    await this.claude.shutdown()
    await this.codex.shutdown()
    await this.hermes.shutdown()
    await this.opencode.shutdown()
    await this.gemini.shutdown()
  }
}
