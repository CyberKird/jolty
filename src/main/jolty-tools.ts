// Jolty's own tools for the model, served as an MCP server next to the browser one (same local hub, same
// token, one URL per chat): search and read earlier conversations, schedule work for later, and run
// several sessions at once (start_session, worktrees, a shared ledger). Like Hermes' session_search
// and cronjob tools, for Claude Code and Codex.
import { parseChildPick, type ChildPickInput } from './child-pick'
import type { AppSettings, AskQuestion, ChatItem, PermissionMode, SessionMeta } from '@shared/types'
import { accessOn, groupOf, type AccessGroup } from '@shared/model-access'
import type { ScheduledTask } from '@shared/schedule'
import { pageOf, turnsOf } from './recall'
import { savedTurns, searchConversations } from './transcript-query'
import type { Scheduler } from './scheduler'
import { projectOf, readArchive, showLedger, writeLedger } from './ledger'
import { formatAskable, parseAskInput, type AskInput, type AskProfile } from './ask-model'
import { formatFinds, hubSearch, localMatches, type HubSkill } from './skill-finder'
import { list as listSkills } from './skills'
import { loadSettings } from './store'
import { MODEL_TOOLS, modelToolsPrompt, runModelTool, SELF_TOOLS } from './model-tools'
import { formatSessions, parseListArgs, SESSION_TOOLS, type ListOptions } from './session-tools'
import { PC_STATUS_TOOL } from './pc-status'
import { LOCK_TOOL, parseLockArgs, type LockCall } from './locks'
import { ASK_USER_SCHEMA, ASK_USER_TOOL, formatAnswers, NOBODY_WATCHING, parseQuestions } from './ask-user'

export const JOLTY_SERVER = 'jolty'

/** Tools that only read, or only touch Jolty's own notes and folder (project_folder makes one empty folder there): they run without asking, except in Manual mode. */
export const JOLTY_READ_TOOLS = ['search_conversations', 'read_conversation', 'list_scheduled_tasks', 'list_sessions', 'wait_for_sessions', 'ledger_read', 'ledger_write', 'list_models', 'find_skills', 'project_folder', 'show_phone_link', 'pc_status', 'resource_lock']

/** Tools no engine asks about, in any mode: they are the question (ask_user) or put their own card in the chat (model-changes.ts, taking over a session). */
export const JOLTY_SELF_TOOLS = [ASK_USER_TOOL, 'take_over_session', ...SELF_TOOLS]

/** Offered only to a chat that started without a project (main/projects.ts). */
const PROJECT_TOOL = 'project_folder'

/** The QR code that opens Jolty on a phone, as a card. */
const PHONE_TOOL = 'show_phone_link'

/** What the model is told about the tools, by the group the user can switch off (Settings, "Model access"). */
const PROMPT: [AccessGroup | undefined, string][] = [
  [undefined, 'Jolty tools (MCP server "jolty"):'],
  ['recall', 'search_conversations and read_conversation find and read the user\'s earlier conversations in Jolty on this PC; use them on your own, without asking, when the user refers to earlier work, a past decision or "what we talked about", or continues a project and you lack its context: search before asking the user to repeat it, and not on every message.'],
  ['schedule', 'schedule_task runs a prompt later or on a repeat, each run in a new conversation, while Jolty is open; list_scheduled_tasks and cancel_scheduled_task manage them. Schedule only when the user asks for it.'],
  ['sessions', 'Several jobs at once: start_session gives each job its own session (own git worktree and branch when the project is a repository) with a short brief that stands on its own; wait_for_sessions returns when they end (any: true: when the first one ends), list_sessions shows their state and the end of their last answer, send_to_session talks to one, close_session puts away one whose result you have taken in. A session WAITING FOR THE USER stands still until the user answers in it: tell them what it asks. You stay in charge while they run: work on your own part meanwhile; when only waiting is left, tell the user in a line what runs and end your turn (do not loop on wait_for_sessions or sleep to wait: each return costs a model call). Jolty wakes you with the result each time one of them ends, and the chat shows that you are waiting. Then check it, merge their branches and tell the user what came in.'],
  ['ledger', 'ledger_read and ledger_write keep one shared notes file for the project: read it first when you start, and write decisions, state and open work there instead of re-exploring the codebase.'],
  ['models', 'list_models shows the other profiles and models you can ask or start sessions on, with their intelligence and speed (start_session takes a profile, model and effort from it); ask_model sends one question (and files) to the profile and model you or the user chose and returns its answer, with no tools: use it for a second opinion or when the user names a model, and never pick a model for them.'],
  ['sessions', 'Start sessions only when the user asked for parallel work or the task clearly splits into independent jobs. Sessions other chats started are not yours: only when the user asks you to deal with one, list_sessions with others: true finds it, send_to_session talks to it where it is, take_over_session makes it yours.'],
  ['sessions', 'resource_lock takes a thing only one session can use at a time (an open Unity, Blender or Roblox Studio project, a port, a test device) and gives it back: take it before you use one that another session may be using, and do not touch what another one holds.'],
  ['pc', 'pc_status shows how loaded this PC is (memory, CPU, disks, GPU, programs): look before heavy builds, renders or several sessions at once.'],
  ['app', 'When the user wants to open Jolty on their phone (the link, the QR code), call show_phone_link: it shows a card, and the code stays out of this conversation.']
]

export const joltyToolsPrompt = (): string => {
  const s = settings()
  // with parallel sessions off, the models are only there to be asked
  const alone = (t: string): string => (accessOn(s, 'sessions') ? t : t.replace(' or start sessions on', '').replace(/ \(start_session [^)]*\)/, ''))
  return PROMPT.filter(([g]) => !g || accessOn(s, g)).map(([, t]) => alone(t)).concat(modelToolsPrompt((g) => accessOn(s, g))).filter(Boolean).join(' ')
}

function settings(): Pick<AppSettings, 'modelAccess'> {
  try {
    return loadSettings()
  } catch {
    return {}
  }
}

/** Off in the settings: neither listed nor run. */
export const toolOff = (name: string): boolean => {
  const g = groupOf(name)
  return Boolean(g && !accessOn(settings(), g))
}

export interface ToolHost {
  /** saved conversations (never temporary ones) */
  sessions(): SessionMeta[]
  meta(sessionId: string): SessionMeta | undefined
  /** the full history, read from the engine when Jolty has no copy yet */
  history(sessionId: string): Promise<ChatItem[]>
  scheduler: Scheduler
  /** a new session for one job of a lead session */
  startChild(leadId: string, input: { title: string; brief: string; isolate: boolean; complexity?: string; pick?: ChildPickInput; computer?: boolean; cwd?: string; from?: string; uncommitted?: boolean }): Promise<{ meta: SessionMeta; note: string }>
  children(leadId: string): SessionMeta[]
  /** moves a session of another chat under this one, after the user's click */
  takeOver?(leadId: string, id: string): Promise<string>
  /** what the chat has to hear about its sessions before it goes on; said once */
  news?(leadId: string): string
  busy(sessionId: string): boolean
  /** the end of the last answer of a session, at most `max` characters */
  lastAnswer(sessionId: string, max?: number): string
  /** the warning or error a session ended on (a model that ran out of context, a stop, a failure), empty when it ended normally */
  problem(sessionId: string): string
  /** what a session waits on the user for, in one line; undefined when for nothing */
  waiting?(sessionId: string): string | undefined
  /** when a session last did anything in this run of Jolty */
  lastActivity?(sessionId: string): number | undefined
  /** resolves when none of `ids` has a turn under way (`any`: when one ends), when one starts waiting for the user, after `ms`, or when the user writes to `lead` */
  waitIdle(ids: string[], ms: number, lead?: string, any?: boolean): Promise<void>
  /** the ones among `ids` that ended a turn the lead has not read yet */
  unread?(lead: string, ids: string[]): string[]
  /** puts a session of this lead away (stopped first only when `stop`); deletes nothing. The answer says what was done */
  closeChild(leadId: string, id: string, stop: boolean): Promise<string>
  /** takes or gives back a thing only one session can use at a time, or says who has what (locks.ts) */
  lock?(sessionId: string, call: LockCall): Promise<string>
  /** what a session holds and stands in line for, in one line; empty for nothing */
  locks?(sessionId: string): string
  /** how loaded the PC is, for pc_status */
  pcStatus(leadId: string): Promise<string>
  /** the lead has read these sessions: the ones idle need no wake-up message */
  seen?(lead: string, ids: string[]): void
  /** `computer` gives or takes computer control; the answer says what became of it */
  sendTo(leadId: string, id: string, text: string, computer?: boolean): Promise<string | void>
  /** every profile that can answer a question right now (signed in, not at its limit), with its models */
  askable(): Promise<AskProfile[]>
  /** one question to one model of one profile: no tools, one answer */
  ask(input: AskInput): Promise<{ who: string; answer: string }>
  /** questions with choices, as a card in the chat; undefined when the user dismisses them */
  askUser(sessionId: string, questions: AskQuestion[], signal?: AbortSignal): Promise<Record<string, string> | undefined>
  /** puts the card that opens Jolty on a phone in the chat; the code is made by the window and is not known here */
  showPhoneLink(sessionId: string): Promise<{ on: boolean; address: boolean }>
  /** picks or makes the project folder of a chat that started in the general Jolty folder */
  project(sessionId: string, name: unknown, create: boolean): Promise<{ text: string; ok: boolean }>
}

let host: ToolHost | undefined

export function bindJoltyTools(h: ToolHost): void {
  host = h
}

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }
const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true })

const SCHEDULE_SCHEMA = {
  type: 'object',
  description:
    'One of: {"kind":"once","at":"2026-10-20T09:00"} (local time), {"kind":"every","minutes":60} (at least 10), {"kind":"daily","time":"08:30","days":[1,2,3,4,5]} (days 0 = Sunday to 6, every day when left out).',
  properties: {
    kind: { type: 'string', enum: ['once', 'every', 'daily'] },
    at: { type: 'string', description: 'once: local date and time, ISO 8601' },
    minutes: { type: 'number', description: 'every: minutes between runs' },
    time: { type: 'string', description: 'daily: HH:MM, 24 h, local time' },
    days: { type: 'array', items: { type: 'number' }, description: 'daily: weekdays, 0 = Sunday' }
  },
  required: ['kind']
}

const TOOLS = [
  ASK_USER_SCHEMA,
  ...MODEL_TOOLS,
  LOCK_TOOL,
  {
    name: 'search_conversations',
    description:
      'Searches the user\'s earlier Jolty conversations (titles, project folders and what was said, not tool output). Returns the best matches with their id, date, folder, what was asked first, how the last answer began, and short excerpts of the match. Often that is enough; otherwise read one with read_conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'words to look for; every word counts, diacritics and case are ignored' },
        limit: { type: 'number', description: 'how many conversations, 1 to 20 (default 8)' }
      },
      required: ['query']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'read_conversation',
    description: 'Reads one earlier conversation as text (user and assistant messages), in pages of 20,000 characters. The answer says which offset continues it. A negative offset reads from the end: -6000 is the last 6000 characters, where a long chat usually says what was done and what is left.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'conversation id from search_conversations' }, offset: { type: 'number', description: 'character offset, 0 for the start' } },
      required: ['id']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'list_scheduled_tasks',
    description: 'Lists the scheduled tasks with their id, schedule, state, last run and next run.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'schedule_task',
    description:
      'Schedules a prompt to run later or on a repeat. Each run starts a new conversation with the same account, model and project folder as this chat, in Auto mode if this chat uses it and "accept edits" otherwise (other commands still ask the user), and Jolty notifies when it ends. Runs happen only while Jolty is open; a run missed while it was closed happens once at the next start. Write the prompt so it stands on its own: the run does not see this conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'short name shown to the user' },
        prompt: { type: 'string', description: 'the full instructions for each run' },
        schedule: SCHEDULE_SCHEMA,
        cwd: { type: 'string', description: 'project folder for the runs (default: this chat\'s folder)' }
      },
      required: ['name', 'prompt', 'schedule']
    }
  },
  {
    name: 'start_session',
    description:
      'Starts a new session for one job and returns at once; the session works on its own, with the same account, model and effort as this chat unless you name another profile, model or effort (any usable one from list_models), with the permission mode chosen in the Jolty settings (no permissions unless the user changed it), the Jolty browser, and the computer tools when this chat has them or the settings give them to started sessions. In a git repository it gets its own worktree and branch cut from the last commit (your uncommitted changes and untracked files such as node_modules are not in it; the answer says when there are some, or when the folder is behind the remote), so sessions never write the same files; it commits its work on that branch. The session does not see this conversation: the brief must hold everything it needs (goal, the files and decisions that matter, what done looks like). Up to 8 sessions work at once. Then use wait_for_sessions, and merge the branches yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'short name shown to the user in the sidebar' },
        brief: { type: 'string', description: 'the full, self-contained instructions for the job' },
        complexity: { type: 'string', enum: ['simple', 'normal', 'hard'], description: 'how demanding the job is: simple (mechanical, clear steps, small files: renames, tests after an existing pattern, translations, running commands) or hard (needs the strongest model); the user may have set a different model for each in the settings. Simple may go to a small fast model with a short context, so never use it for judgment work: security audits, code review, debugging, design or reading a large codebase are normal or hard. Default normal: the model of this chat' },
        isolate: { type: 'boolean', description: "false: work in the folder itself instead of a worktree (default true when the folder is a git repository)" },
        cwd: { type: 'string', description: "optional: absolute path of an existing project folder for the session, when the job is in another project (default: this chat's folder). It works with that folder's own instructions, connectors and ledger, and its worktree is cut from that repository" },
        from: { type: 'string', description: 'optional: the branch, tag or commit its worktree is cut from, such as origin/main as last fetched (default: the current commit of the folder)' },
        uncommitted: { type: 'boolean', description: "optional: true takes the folder's uncommitted changes along, new files too, as the first commit of the session's branch. Ignored files, files that may hold secrets and files over 5 MB stay out and are named in the answer. The folder itself is not changed. Not together with from" },
        profile: { type: 'string', description: 'optional: the profile (id or name from list_models) this session runs on. Any profile that list_models shows can run a session: Claude Code, Codex, OpenCode, Gemini, a local model. Leave out to use the profile of this chat' },
        model: { type: 'string', description: 'optional: a model id from list_models. With a profile it must belong to it; without one it is looked for on the profile of this chat first, then on the other profiles (name the profile when two have it). Your choice beats the models set in the settings for simple and hard jobs. Choose another model only when the user asked for it or when the job clearly fits it (needs vision, a large context, a cheaper model for a mechanical job); never give judgment work (review, security, debugging, design) to a weaker model than this chat. Leave out to use the model of this chat' },
        effort: { type: 'string', description: 'optional: the effort level of the model (low, medium, high, xhigh, max, as the model accepts). Leave out for the default of the model' },
        computer: { type: 'boolean', description: 'optional: computer control (the mouse, keyboard and screen of this PC). true: the job needs it, refused when neither this chat nor the settings allow it. false: without it. Leave out for the usual. One session drives at a time, the others wait their turn' }
      },
      required: ['title', 'brief']
    }
  },
  ...SESSION_TOOLS,
  {
    name: 'send_to_session',
    description: 'Sends a follow-up message to a session you started (a correction, the next step). A session that is still working takes it in at its next step. It also reaches a session another chat started, only when the user asked you to: the user confirms the first time, the session stays with the chat that leads it, and what it answers goes there (read it with list_sessions, others: true).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, message: { type: 'string' }, computer: { type: 'boolean', description: 'optional: true gives it computer control, under the same rules as in start_session; false takes back what you gave' } }, required: ['id', 'message'] }
  },
  {
    name: 'ledger_read',
    description: 'Reads the shared ledger of this project: notes written by every session working on it (decisions, state, open work). Read it when you start, without arguments. Older notes are in an archive: read it only when you look for something the ledger does not say, with query rather than page by page.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'optional: words to look for; gives only the notes, new and archived, that have all of them' },
        archive: { type: 'boolean', description: 'optional: true reads the archived notes, newest first, a page at a time' },
        page: { type: 'integer', minimum: 1, description: 'optional: the page, with query or archive (default 1)' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'ledger_write',
    description:
      "Writes to the project ledger. mode \"append\" (default) adds a dated entry under your session's name; \"replace\" rewrites the whole file, to keep it short and true. Nothing is lost: when it grows over 30,000 characters the oldest entries move to the archive, and so does what a rewrite leaves out. Write what a new session would otherwise have to find out again: decisions and why, current state, what is done, what is open, traps found.",
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' }, mode: { type: 'string', enum: ['append', 'replace'] } },
      required: ['text']
    }
  },
  {
    name: 'list_models',
    description:
      'Lists every profile you can ask a question with ask_model, or run a session on with start_session (profile, model and effort), right now (signed in, not at its usage limit), with the engine, the models, the intelligence, speed and efforts of each model, and which files the profile can read. Nothing is chosen for you: the user or you pick the profile and the model.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'ask_model',
    description:
      'Asks one question to a model of another profile and returns its answer: one question, one answer, no tools, no memory of this conversation, so the question must hold everything it needs. Uses that profile\'s own account and usage. Files are read from disk and sent with the question: images, PDF, audio and video go as attachments to the profiles that take them (see list_models), text files are added to the question; files that hold secrets are refused. Use it when the user asks for a second opinion or names a model; do not send anything the user would not want to leave this account.',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string', description: 'profile id or name, from list_models' },
        question: { type: 'string', description: 'the full, self-contained question' },
        model: { type: 'string', description: 'a model id from list_models (default: the default model of the profile)' },
        effort: { type: 'string', description: 'how hard it thinks: one of the efforts list_models shows for that model (default: the model\'s own)' },
        files: { type: 'array', items: { type: 'string' }, description: 'absolute paths of files to send with the question (at most 8)' }
      },
      required: ['profile', 'question']
    }
  },
  {
    name: 'find_skills',
    description:
      'Looks for a skill that fits a task: first among the skills installed on this PC, then in the skills.sh directory (only the search words leave this PC, so use generic topic words, never private details). Read-only: installing a skill from the directory is the user\'s decision, ask first.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'what the skill should do, in a few words' }, limit: { type: 'number', description: 'results per source, 1 to 10 (default 5)' } },
      required: ['query']
    },
    annotations: { readOnlyHint: true }
  },
  PC_STATUS_TOOL,
  {
    name: PROJECT_TOOL,
    description:
      'Sets the project folder of this chat, which started in the general Jolty folder because the user chose no project. Call it once, before you create or edit files or start sessions: with the name of an existing project folder when the request belongs to it, or with create: true and a short descriptive name for a new one (it fails when that name is taken). The chat then shows under that project. Call it again only if the first choice was wrong.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'the name of one folder directly in the general Jolty folder, not a path. For a new project: 1 to 4 words that say what it is, lowercase with dashes ("recipe-website")' },
        create: { type: 'boolean', description: 'true: make a new, empty project folder with this name' }
      },
      required: ['name']
    }
  },
  {
    name: PHONE_TOOL,
    description:
      'Shows the user a card in this chat with the QR code that opens Jolty on their phone. Call it when they ask for the phone link, the QR code, or how to open or pair Jolty on a phone. It returns no link and no code, on purpose: the pairing code is only for the eyes of the user. Never write an address or a code yourself, and do not try to read it from the screen.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'cancel_scheduled_task',
    description: 'Deletes a scheduled task. Conversations of runs that already happened stay.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
  }
]

/** local time, the way the user reads it on the PC */
function day(t: number): string {
  const d = new Date(t)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function describeSchedule(t: ScheduledTask): string {
  const s = t.schedule
  if (s.kind === 'once') return `once at ${day(s.at)}`
  if (s.kind === 'every') return `every ${s.minutes} minutes`
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `daily at ${s.time}${s.days?.length ? ` on ${s.days.map((d) => names[d]).join(', ')}` : ''}`
}

/** Runs nobody watches: a model never sets them up with more freedom than Auto or "accept edits". */
export function taskMode(mode: PermissionMode): PermissionMode {
  return mode === 'auto' ? 'auto' : 'autoEdit'
}

/** An optional yes or no; a word in its place is refused, not guessed. */
function flag(v: unknown, name: string): boolean | undefined {
  if (v === undefined || v === null || typeof v === 'boolean') return v ?? undefined
  throw new Error(`${name} must be true or false`)
}

/** The folder named for a session; whether it can be used is checked where the session starts. */
function folderArg(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string') throw new Error('cwd must be a text: the absolute path of a folder')
  return v
}

async function run(h: ToolHost, sid: string, name: string, a: Record<string, unknown>): Promise<ToolResult> {
  if (toolOff(name)) return fail('The user switched this off in Settings, Model access. Go on without it.')
  if (SELF_TOOLS.includes(name)) return ok(await runModelTool(sid, name, a))
  if (name === ASK_USER_TOOL) {
    if (unattended(sid)) return fail(NOBODY_WATCHING)
    const questions = parseQuestions(a)
    if (!questions) return fail('Each question needs a question text and at least 2 options with a label.')
    return ok(formatAnswers(questions, await h.askUser(sid, questions)))
  }
  if (name === 'search_conversations') {
    const query = String(a.query || '').trim()
    if (!query) return fail('query is empty')
    const limit = Math.max(1, Math.min(20, Math.round(Number(a.limit) || 8)))
    const hits = await searchConversations(h.sessions().filter((s) => s.id !== sid), query, limit)
    if (!hits.length) return ok(`No earlier conversation matches "${query}".`)
    const lines = hits.map((x, i) =>
      [
        `${i + 1}. ${x.meta.title} (id: ${x.meta.id})`,
        `   ${day(x.meta.updatedAt)} · ${x.meta.cwd} · ${x.meta.engine}${x.indexed ? '' : ' · history not loaded yet, only the title matched (read_conversation loads it)'}`,
        ...(x.digest?.ask ? [`   Asked: ${x.digest.ask}`] : []),
        ...(x.digest?.end ? [`   Ended: ${x.digest.end}`] : []),
        ...x.snippets.map((s) => `   ${s}`)
      ].join('\n')
    )
    return ok(`${hits.length} conversation(s) for "${query}", best first:\n\n${lines.join('\n\n')}`)
  }
  if (name === 'read_conversation') {
    const id = String(a.id || '')
    const meta = h.sessions().find((s) => s.id === id)
    if (!meta) return fail(`No saved conversation with id ${id}.`)
    const turns = (await savedTurns(id)) ?? turnsOf(await h.history(id))
    if (!turns.length) return ok(`"${meta.title}" has no messages.`)
    const page = pageOf(turns, Math.round(Number(a.offset) || 0))
    const head = `# ${meta.title}\n${day(meta.createdAt)} to ${day(meta.updatedAt)} · ${meta.cwd} · ${meta.engine}\n\n`
    const tail = page.next !== undefined ? `\n\n[${page.total - page.next} more characters: read_conversation with offset ${page.next}]` : ''
    return ok(head + page.text + tail)
  }
  if (name === 'list_scheduled_tasks') {
    const tasks = h.scheduler.list()
    if (!tasks.length) return ok('No scheduled tasks.')
    return ok(
      tasks
        .map((t) =>
          [
            `- ${t.name} (id: ${t.id}) ${t.enabled ? 'on' : 'off'}, ${describeSchedule(t)}, folder ${t.cwd}`,
            t.lastRunAt ? `  last run ${day(t.lastRunAt)}${t.lastError ? `, failed: ${t.lastError}` : ''}` : '  not run yet',
            `  prompt: ${t.prompt.length > 300 ? `${t.prompt.slice(0, 300)}...` : t.prompt}`
          ].join('\n')
        )
        .join('\n')
    )
  }
  if (name === 'schedule_task') {
    const meta = h.meta(sid)
    if (!meta) return fail('This conversation is not known to Jolty.')
    const task = h.scheduler.add({
      name: String(a.name || ''),
      prompt: String(a.prompt || ''),
      schedule: a.schedule as never,
      cwd: typeof a.cwd === 'string' && a.cwd ? a.cwd : meta.cwd,
      profileId: meta.profileId,
      model: meta.model,
      effort: meta.effort,
      permissionMode: taskMode(meta.permissionMode)
    })
    return ok(`Scheduled "${task.name}" (id: ${task.id}), ${describeSchedule(task)}. The user can change or stop it on the Scheduled page in Jolty.`)
  }
  if (name === 'cancel_scheduled_task') {
    const id = String(a.id || '')
    const task = h.scheduler.list().find((t) => t.id === id)
    if (!task) return fail(`No scheduled task with id ${id}.`)
    h.scheduler.remove(id)
    return ok(`Deleted the scheduled task "${task.name}".`)
  }
  if (name === 'start_session') {
    const title = String(a.title || '').replace(/\s+/g, ' ').trim().slice(0, 80)
    const brief = String(a.brief || '').trim()
    if (!title || !brief) return fail('title and brief are both needed')
    let pick: ChildPickInput
    let computer: boolean | undefined
    let cwd: string | undefined
    let uncommitted: boolean | undefined
    const from = typeof a.from === 'string' ? a.from.trim() : ''
    try {
      uncommitted = flag(a.uncommitted, 'uncommitted')
      pick = parseChildPick(a)
      computer = flag(a.computer, 'computer')
      cwd = folderArg(a.cwd)
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
    if (from && uncommitted) return fail('from and uncommitted do not go together: the changes belong on top of the current commit of the folder.')
    if (a.isolate === false && (from || uncommitted)) return fail('from and uncommitted are for a session with its own worktree: leave out isolate: false.')
    let started: Awaited<ReturnType<ToolHost['startChild']>>
    try {
      started = await h.startChild(sid, { title, brief, isolate: a.isolate !== false, complexity: String(a.complexity || ''), pick, ...(computer === undefined ? {} : { computer }), ...(cwd ? { cwd } : {}), ...(from ? { from } : {}), ...(uncommitted ? { uncommitted } : {}) })
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err))
    }
    const { meta, note } = started
    return ok(`Started "${meta.title}" (id: ${meta.id}). ${note} It is working now. Jolty wakes you when it ends a turn; wait_for_sessions waits for it inside this turn.`)
  }
  if (name === 'list_sessions' || name === 'wait_for_sessions') {
    const waits = name === 'wait_for_sessions'
    const opts: ListOptions = waits ? { state: 'all', full: false } : parseListArgs(a)
    const any = waits && flag(a.any, 'any') === true
    const ids = Array.isArray(a.ids) ? a.ids.map(String) : []
    if (opts.others) {
      if (unattended(sid)) return fail(NOT_YOURS_TO_LEAD)
      const titles = new Map(h.sessions().map((s) => [s.id, s.title]))
      const theirs = h.sessions().filter((s) => s.parentId && s.parentId !== sid && !s.archived && (!ids.length || ids.includes(s.id)))
      return ok(theirs.length ? formatSessions({ ...h, busy: h.busy, leadOf: (k) => titles.get(k.parentId!) ?? 'a removed chat' }, theirs, { ...opts, limit: opts.limit ?? 20 }) : 'No other chat has started a session.')
    }
    const mine = (): SessionMeta[] => h.children(sid).filter((k) => !ids.length || ids.includes(k.id))
    if (!mine().length) return ok(`You have not started any session${ids.length ? ' with these ids' : ''}.`)
    if (waits) await h.waitIdle(mine().filter((k) => !k.leadClosed).map((k) => k.id), 100000, sid, any)
    const kids = mine()
    const text = formatSessions(h, kids, opts, h.unread?.(sid, kids.map((k) => k.id)))
    // only what this list showed counts as read: a filter or a limit must not swallow a result
    h.seen?.(sid, kids.map((k) => k.id).filter((id) => text.includes(`(id: ${id})`)))
    return ok(text)
  }
  if (name === 'take_over_session') return h.takeOver ? ok(await h.takeOver(sid, String(a.id || ''))) : fail('Not available.')
  if (name === 'close_session') return ok(await h.closeChild(sid, String(a.id || ''), flag(a.stop, 'stop') === true))
  if (name === LOCK_TOOL.name) return h.lock ? ok(await h.lock(sid, parseLockArgs(a))) : fail('Not available.')
  if (name === 'pc_status') return ok(await h.pcStatus(sid))
  if (name === 'send_to_session') {
    const note = await h.sendTo(sid, String(a.id || ''), String(a.message || ''), flag(a.computer, 'computer'))
    return ok(note ? `Sent. ${note}` : 'Sent.')
  }
  if (name === 'ledger_read') {
    const meta = h.meta(sid)
    if (!meta) return fail('This conversation is not known to Jolty.')
    const query = typeof a.query === 'string' ? a.query.trim() : ''
    if (query || flag(a.archive, 'archive') || a.page !== undefined) return ok(readArchive(projectOf(meta), { query, page: Number(a.page) || 1 }))
    return ok(showLedger(projectOf(meta)) || 'The ledger of this project is empty.')
  }
  if (name === 'ledger_write') {
    const meta = h.meta(sid)
    if (!meta) return fail('This conversation is not known to Jolty.')
    const text = String(a.text || '').trim()
    if (!text) return fail('text is empty')
    const replace = a.mode === 'replace'
    const { archived } = writeLedger(projectOf(meta), text, replace ? 'replace' : 'append', meta.title)
    if (!archived) return ok('Written to the ledger.')
    return ok(`Written to the ledger. ${replace ? 'What you left out' : `It was getting long, so its ${archived === 1 ? 'oldest entry' : `${archived} oldest entries`}`} went to the archive (ledger_read with query finds it).${replace ? '' : ' If something there still holds, write it again in a short form.'}`)
  }
  if (name === PHONE_TOOL) {
    if (unattended(sid)) return fail(NOBODY_WATCHING)
    const { on, address } = await h.showPhoneLink(sid)
    return ok(
      `The card is in the chat. ${
        !on
          ? 'Using Jolty from the phone is switched off: the card has the button that turns it on.'
          : address
            ? 'On the PC it shows the QR code to scan with the phone (Tailscale has to be on there); the code works once and for a few minutes.'
            : 'The address for the phone is not ready: the card says what is missing.'
      } You cannot see the link or the code, and you do not need them. Say in one short line that the card is there.`
    )
  }
  if (name === PROJECT_TOOL) {
    const r = await h.project(sid, a.name, a.create === true)
    return r.ok ? ok(r.text) : fail(r.text)
  }
  if (name === 'find_skills') {
    const query = String(a.query || '').trim()
    if (!query) return fail('query is empty')
    const limit = Math.max(1, Math.min(10, Math.round(Number(a.limit) || 5)))
    const local = localMatches(await listSkills(), query, limit)
    let hub: HubSkill[] = []
    let hubError: string | undefined
    try {
      hub = await hubSearch(query, limit)
    } catch (e) {
      hubError = e instanceof Error ? e.message : String(e)
    }
    return ok(formatFinds(query, local, hub, hubError))
  }
  if (name === 'list_models') return ok(formatAskable(await h.askable()))
  if (name === 'ask_model') {
    let input: AskInput
    try {
      input = parseAskInput(a)
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    const { who, answer } = await h.ask(input)
    return ok(`Answer from ${who}:\n\n${answer}`)
  }
  return fail(`Unknown tool ${name}`)
}

export const NOT_YOURS_TO_LEAD = 'Only a chat the user talks to may look after the sessions of other chats, not a started session or a scheduled run.'

function unattended(sid: string): boolean {
  const m = host?.meta(sid)
  return Boolean(m?.parentId || m?.scheduled)
}

/** One JSON-RPC message of the MCP protocol; undefined for notifications. */
export async function handleJoltyTools(sid: string, msg: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  const id = msg.id
  const method = String(msg.method || '')
  const reply = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id, result })
  if (id === undefined || id === null) return undefined
  if (method === 'initialize') {
    const params = (msg.params || {}) as { protocolVersion?: string }
    return reply({ protocolVersion: params.protocolVersion || '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: JOLTY_SERVER, version: '1.0.0' } })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') {
    // a session started by a lead does not start sessions of its own: no tree of sessions nobody can follow
    const child = Boolean(host?.meta(sid)?.parentId)
    // Claude Code asks with its own AskUserQuestion; nobody answers a scheduled run or a job of a lead
    const noAsk = unattended(sid) || host?.meta(sid)?.engine === 'claude'
    const tools = TOOLS.filter((t) => !toolOff(t.name) && !(child && ['start_session', 'send_to_session', 'close_session', 'take_over_session'].includes(t.name)) && !(noAsk && t.name === ASK_USER_TOOL) && !(t.name === PHONE_TOOL && unattended(sid)) && !(t.name === PROJECT_TOOL && !(host?.meta(sid)?.engineCwd && host.meta(sid)?.engine !== 'gemini')))
    return reply({ tools })
  }
  if (method === 'tools/call') {
    const params = (msg.params || {}) as { name?: string; arguments?: Record<string, unknown> }
    if (!host) return reply(fail('Jolty is still starting.'))
    try {
      const name = String(params.name || '')
      const done = await run(host, sid, name, params.arguments || {})
      // a chat that lost a session hears it with the next thing it asks about its sessions
      const news = groupOf(name) === 'sessions' ? host.news?.(sid) : ''
      return reply(news ? { ...done, content: [{ type: 'text' as const, text: news }, ...done.content] } : done)
    } catch (e) {
      return reply(fail(e instanceof Error ? e.message : String(e)))
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
}
