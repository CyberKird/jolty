// What a lead reads about the sessions it started: a short list by default (a lead with six sessions for a whole day must not
// reread kilobytes of finished answers on every call), the state each one is in, what one of them waits on the user for (the
// lead cannot answer it, it tells the user), and the checks on a folder a new session is asked to work in.
import fs from 'fs'
import path from 'path'
import type { ChatEvent, PermissionRequest, SessionMeta } from '@shared/types'

export type SessionState = 'running' | 'waiting' | 'idle' | 'problem'
export type StateFilter = SessionState | 'all' | 'closed'
const FILTERS: StateFilter[] = ['all', 'running', 'waiting', 'idle', 'problem', 'closed']

/** characters of the last answer in the list */
export const SHORT_ANSWER = 300
/** of a session that ended a turn the lead has not read yet: its report, so no second call is needed */
export const NEWS_ANSWER = 1200
/** with full=true, for each session */
export const FULL_ANSWER = 20000
const ASK_LINE = 220

const IDS = { type: 'array', items: { type: 'string' }, description: 'only these sessions (ids), all of yours when left out' }

export const SESSION_TOOLS = [
  {
    name: 'list_sessions',
    description:
      'Lists the sessions you started, short: title, id, state, branch or folder, how long since it last did something, and the end of its last answer (300 characters; 1200 for a result you have not read yet). States: RUNNING; WAITING FOR THE USER (it asked for an approval or an answer, shown in one line: only the user can give it, in that session, so tell them); idle (its turn is over); idle with a problem (it stopped on an error or a limit, with the reason). Sessions you closed are left out.',
    inputSchema: {
      type: 'object',
      properties: {
        state: { type: 'string', enum: FILTERS, description: 'only the sessions in this state (default all: every one not closed)' },
        ids: IDS,
        full: { type: 'boolean', description: 'true: the whole last answer instead of its end; name the sessions with ids, whole answers are long' },
        limit: { type: 'number', description: 'at most this many, the last active first' },
        others: { type: 'boolean', description: 'true: the sessions started by the other chats of the user instead of yours, each with the chat that leads it. Only when the user asked you about them' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'wait_for_sessions',
    description:
      'Waits until the sessions you started have ended their turn (all of them, or the ids given), or with any: true until the first one ends, for at most 100 seconds per call, then lists them like list_sessions. It returns sooner when the user writes to this chat or when a session starts waiting for the user. Use it when the next step needs their result soon; for a long wait end your turn instead: Jolty wakes this chat when one of them ends, which costs nothing meanwhile.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: IDS,
        any: { type: 'boolean', description: 'true: return as soon as one of them ends (at once when one has ended and you have not read it), so you can take in results as they come. Default false: wait for all' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'take_over_session',
    description:
      'Moves a session another chat started under this chat: from then on it is yours (list_sessions, send_to_session, close_session, the wake-ups), and the chat that led it is told that it no longer is. Only when the user asked for it. To just say something to such a session, send_to_session is enough and leaves it where it is. The first time, the user confirms with a click.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'session id, from list_sessions with others: true' } }, required: ['id'] }
  },
  {
    name: 'close_session',
    description:
      'Closes a session you started, once you have its result and need nothing more from it: it leaves your lists and no longer wakes you, and its engine process ends (with anything it left running in the background). Nothing is deleted: the conversation, the worktree and the branch stay, and send_to_session opens it again. A session that is not finished is refused unless stop is true.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'session id' },
        stop: { type: 'boolean', description: 'true: stop it first when it is still working or waiting. Its unfinished work stays as it is in its folder' }
      },
      required: ['id']
    }
  }
]

export interface ListOptions {
  state: StateFilter
  full: boolean
  limit?: number
  /** the sessions of the other chats instead of the caller's own */
  others?: boolean
}

export function parseListArgs(a: Record<string, unknown>): ListOptions {
  const state = a.state === undefined || a.state === null || a.state === '' ? 'all' : String(a.state).toLowerCase()
  if (!FILTERS.includes(state as StateFilter)) throw new Error(`state must be one of ${FILTERS.join(', ')}`)
  const n = Math.round(Number(a.limit))
  return { state: state as StateFilter, full: a.full === true, limit: n > 0 ? n : undefined, ...(a.others === true ? { others: true } : {}) }
}

/** What the list needs to know about a session, besides its meta. */
export interface SessionView {
  busy(id: string): boolean
  /** the end of the last answer, at most `max` characters */
  lastAnswer(id: string, max?: number): string
  problem(id: string): string
  /** one line saying what the session waits on the user for, undefined when it waits for nobody */
  waiting?(id: string): string | undefined
  /** what it holds of the things only one session can use, and what it stands in line for */
  locks?(id: string): string
  /** when the session last did anything, undefined when unknown */
  lastActivity?(id: string): number | undefined
  /** the chat that leads it, by its title: only when the sessions of other chats are listed */
  leadOf?(k: SessionMeta): string
}

export function stateOf(v: SessionView, id: string): SessionState {
  if (v.waiting?.(id)) return 'waiting'
  if (v.busy(id)) return 'running'
  return v.problem(id) ? 'problem' : 'idle'
}

const LABEL: Record<SessionState, string> = { running: 'RUNNING', waiting: 'WAITING FOR THE USER', idle: 'idle', problem: 'idle with a problem' }

function ago(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60000))
  if (min < 1) return 'active just now'
  return min < 120 ? `last active ${min} min ago` : `last active ${Math.floor(min / 60)} h ago`
}

const CUT = '…'
/** The end of an answer: where a session says what it did and what is left. */
export function tail(text: string, max: number): string {
  const t = text.trim()
  return t.length > max ? CUT + t.slice(-max) : t
}

/** `unread`: sessions that ended a turn the lead has not read yet; they come first, with more of their answer. */
export function formatSessions(v: SessionView, kids: SessionMeta[], opts: ListOptions, unread: string[] = [], now = Date.now()): string {
  const active = (k: SessionMeta): number => v.lastActivity?.(k.id) ?? k.updatedAt
  const fresh = new Set(unread)
  const rows = kids
    .filter((k) => Boolean(k.leadClosed) === (opts.state === 'closed'))
    .map((k) => ({ k, state: stateOf(v, k.id) }))
    .filter((r) => opts.state === 'all' || opts.state === 'closed' || r.state === opts.state)
    .sort((a, b) => Number(fresh.has(b.k.id)) - Number(fresh.has(a.k.id)) || active(b.k) - active(a.k))
  const closed = kids.filter((k) => k.leadClosed).length
  const shown = opts.limit ? rows.slice(0, opts.limit) : rows
  const foot: string[] = []
  if (shown.length < rows.length) foot.push(`${rows.length - shown.length} more not shown (limit ${opts.limit}).`)
  if (closed && opts.state === 'all') foot.push(`${closed} closed not shown (state: closed lists them).`)
  if (!shown.length) return [opts.state === 'all' ? 'No open session.' : `None of your sessions is in the state "${opts.state}".`, ...foot].join(' ')
  let cut = false
  const lines = shown.map(({ k, state }) => {
    const where = k.worktree ? `branch ${k.worktree.branch}, folder ${k.worktree.path}` : `folder ${k.cwd}`
    const out = [`- ${k.title} (id: ${k.id}) ${k.leadClosed ? 'CLOSED, ' : ''}${LABEL[state]}, ${where}, ${ago(now - active(k))}${v.leadOf ? `, started by the chat ${JSON.stringify(v.leadOf(k))}` : ''}`]
    if (state === 'waiting') out.push(`  asks the user for ${v.waiting?.(k.id)}`)
    const locks = v.locks?.(k.id)
    if (locks) out.push(`  ${locks}`)
    const long = opts.full || fresh.has(k.id)
    const answer = v.lastAnswer(k.id, opts.full ? FULL_ANSWER : long ? NEWS_ANSWER : SHORT_ANSWER)
    if (answer.startsWith(CUT)) cut = true
    // one line in the short form: a table or a list cut in the middle says nothing by its layout
    out.push(`  last answer: ${(long ? answer : answer.replace(/\s+/g, ' ')) || '(none yet)'}`)
    const problem = state === 'problem' ? v.problem(k.id) : ''
    // a session that failed looks idle with no answer: say why, and that a bigger model is the way out
    if (problem.startsWith('Stopped at the usage limit')) out.push(`  NOT FINISHED: ${problem}`)
    else if (problem) out.push(`  ENDED WITH A PROBLEM: ${problem}`, '  If the model could not carry this job, start it again with complexity normal (the model of this chat).')
    return out.join('\n')
  })
  if (cut) foot.push(`Answers that begin with ${CUT} are cut: ${opts.full ? 'read_conversation has all of it' : 'list_sessions with ids and full: true gives all of it'}.`)
  return lines.join('\n') + (foot.length ? `\n\n${foot.join(' ')}` : '')
}

const clip = (s: string): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > ASK_LINE ? `${t.slice(0, ASK_LINE - 3)}...` : t
}

/** What a request asks the user for, in one line. */
export function askSummary(r: PermissionRequest): string {
  if (r.questions?.length) {
    const q = r.questions[0]
    const more = r.questions.length > 1 ? ` (and ${r.questions.length - 1} more)` : ''
    return clip(`an answer: "${q.question}"${more}, choices: ${q.options.map((o) => o.label).join(' / ')}`)
  }
  if (r.plan !== undefined) return clip(`approval of its plan: ${r.plan.split('\n').find((l) => l.trim()) ?? r.title}`)
  // the raw input of a tool says nothing in its first line
  const detail = r.detail?.trim().split('\n')[0] ?? ''
  return clip(`approval of ${r.toolName === 'mcp__jolty-computer' ? 'computer control' : r.toolName}: ${r.title}${detail && !/^[[{]/.test(detail) ? `: ${detail}` : ''}`)
}

/**
 * The approvals and questions each conversation waits on, kept from the events Jolty sends to its window: the engines' own,
 * question cards and computer approvals all go out as 'permission' and end with 'permissionResolved' or with the turn.
 * Also when each conversation last did anything.
 */
export class PendingAsks {
  private asks = new Map<string, Map<string, PermissionRequest>>()
  private active = new Map<string, number>()

  track(e: ChatEvent, now = Date.now()): void {
    if (!('sessionId' in e) || typeof e.sessionId !== 'string') return
    const id = e.sessionId
    if (e.type === 'item' || e.type === 'delta' || e.type === 'status' || e.type === 'permission') this.active.set(id, now)
    if (e.type === 'permission') this.asks.set(id, (this.asks.get(id) ?? new Map<string, PermissionRequest>()).set(e.request.id, e.request))
    else if (e.type === 'permissionResolved') {
      const m = this.asks.get(id)
      m?.delete(e.requestId)
      if (!m?.size) this.asks.delete(id)
    } else if (e.type === 'status' && e.status !== 'running') this.asks.delete(id)
  }

  has(id: string): boolean {
    return this.asks.has(id)
  }

  /** the oldest request still open, in one line */
  of(id: string): string | undefined {
    const all = [...(this.asks.get(id)?.values() ?? [])]
    return all.length ? askSummary(all[0]) + (all.length > 1 ? ` (and ${all.length - 1} more waiting)` : '') : undefined
  }

  lastActivity(id: string): number | undefined {
    return this.active.get(id)
  }

  forget(id: string): void {
    this.asks.delete(id)
    this.active.delete(id)
  }
}

/** Windows runs what lies here when the user signs in, or when a PowerShell opens. */
const RUNS_BY_ITSELF = /[\\/](start menu[\\/]programs|documents[\\/](windows)?powershell)([\\/]|$)/i

/** In a folder that starts with a dot (.git, .claude, .vscode, .ssh): hooks, settings and keys programs read by themselves. A repository further down in one is a project. */
function inSettings(dir: string): boolean {
  for (let d = dir; path.dirname(d) !== d; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return false
    if (path.basename(d).startsWith('.')) return true
  }
  return false
}

/**
 * The folder a lead names for a new session, resolved. A started session may work without asking anybody, in this folder and all
 * under it, so a whole drive, the user's home or Jolty's own data is too much (the worktrees and projects Jolty keeps there are fine).
 */
export async function checkCwd(value: unknown, own: { home: string; data: string }): Promise<string> {
  const no = (why: string): Error => new Error(`${why} No session was started.`)
  const win = process.platform === 'win32'
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.includes('\0')) throw no('cwd must be the absolute path of a folder.')
  // a network path would be looked up over the network before anybody agreed to it
  if (/^[\\/]{2}/.test(raw)) throw no('cwd cannot be a network or device path: use a folder on a drive of this PC.')
  if (win ? !/^[a-z]:[\\/]/i.test(raw) : !path.isAbsolute(raw)) throw no(`cwd must be an absolute path${win ? ' with its drive letter (C:/work/app)' : ''}, not "${raw.slice(0, 200)}".`)
  const full = path.resolve(raw)
  const st = await fs.promises.stat(full).catch(() => undefined)
  if (!st) throw no(`The folder ${full} does not exist.`)
  if (!st.isDirectory()) throw no(`${full} is a file, not a folder.`)
  const realOf = (p: string): Promise<string> => fs.promises.realpath(p).catch(() => path.resolve(p))
  const [real, home, data] = await Promise.all([realOf(full), realOf(own.home), realOf(own.data)])
  const holds = (outer: string, inner: string): boolean => {
    const rel = path.relative(outer, inner)
    return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  }
  const kept = ['worktrees', 'projects'].map((d) => path.join(data, d)).some((d) => holds(d, real) && !holds(real, d))
  if (real === path.parse(real).root || holds(real, home) || holds(real, data) || (holds(data, real) && !kept))
    throw no(`${full} is not a project folder (a whole drive, the user's home folder and Jolty's own data are refused): name the folder of the project.`)
  if (!kept && (inSettings(real) || RUNS_BY_ITSELF.test(real) || holds(path.resolve(process.env.SystemRoot || 'C:\\Windows'), real)))
    throw no(`${full} holds settings, or things that run by themselves (hooks, keys, start-up programs): name the folder of the project itself.`)
  // git names a repository by its real path; a mapped network drive keeps its letter
  return /^\\\\/.test(real) ? full : real
}
