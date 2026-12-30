import { create } from 'zustand'
import type { Clock } from '@shared/eta'
import { TaskBoard } from '@shared/tasks'
import { planAnchor } from '@shared/plan-marks'
import type {
  ChatEvent,
  ChatItem,
  JoltyApi,
  PermissionRequest,
  PlanStep,
  PowerState,
  Profile,
  ProviderBalance,
  RateLimitSnapshot,
  UpdateStatus,
  SessionMeta
} from '@shared/types'
import { dateLocale, tr } from '@shared/i18n'
import { DEFAULT_PLAN } from '@shared/power'
import { preloadPage } from './pageLoaders'
import { showSettingsTab } from './components/PageTabs'
import { exitMs } from './usePresence'
import { lastIndexWhere } from '@shared/last-index'
import { addRef, dropRef, type MsgRef } from '@shared/msg-ref'
import type { BackupEntry } from '@shared/backup'
import type { DeliveryState, OutMessage } from '@shared/outbox'
import { reduceCompaction, settleCompaction, type CompactState } from '@shared/compaction'
import type { ClaudeResets, ClaudeWebInfo } from '@shared/claude-resets'
import { seenWith, type TurnOutcome } from '@shared/inbox'
import { noteStamp } from './turn-stamps'
import { isWhole, keepTranscripts, markWhole, noteOpened } from './transcript-keep'

export const api = (window as unknown as { jolty: JoltyApi }).jolty

export type Page = 'chat' | 'inbox' | 'library' | 'import' | 'accounts' | 'local' | 'usage' | 'schedules' | 'skills' | 'system' | 'settings'

export interface Draft {
  toolId: string
  name: string
  path?: string
  content: string
  done: boolean
  at: number
}

export interface PullState {
  status: string
  completed?: number
  total?: number
  done?: boolean
  error?: string
}

interface Toast {
  id: number
  text: string
  error?: boolean
  /** playing its exit */
  closing?: boolean
  /** a button on the toast (Undo): it closes the toast and runs */
  action?: { label: string; run: () => void }
}

interface State {
  page: Page
  profiles: Profile[]
  /** false until the first list came back: an empty list before that does not mean a new user */
  profilesLoaded: boolean
  sessions: SessionMeta[]
  activeId?: string
  transcripts: Record<string, ChatItem[]>
  status: Record<string, 'idle' | 'running' | 'error'>
  permissions: Record<string, PermissionRequest[]>
  /** conversations that finished while the user was elsewhere, until opened or dismissed */
  unseen: Record<string, true>
  dismissUnseen(id: string): void
  /** how the conversations nobody has looked at yet ended, kept by the main process across restarts */
  outcomes: Record<string, TurnOutcome>
  loadOutcomes(): Promise<void>
  drafts: Record<string, Record<string, Draft>>
  plans: Record<string, PlanStep[]>
  /** the item a list without calls in the transcript (Codex, ACP) is shown under, in the conversation */
  planAt: Record<string, string | undefined>
  /** when the current turn started, and when its task list started and last ticked a step off */
  clocks: Record<string, Clock>
  browserLive: { frame?: string; url?: string; title?: string; note?: string }
  /** text the next message replies to, per conversation */
  quotes: Record<string, string>
  setQuote(sessionId: string, text: string | undefined): void
  /** earlier messages the next message refers to (mentions), per conversation */
  mentions: Record<string, MsgRef[]>
  addMention(sessionId: string, ref: MsgRef): void
  /** without an id: all of them (the message went out) */
  dropMention(sessionId: string, id?: string): void
  limits: Record<string, RateLimitSnapshot>
  /** tokens and cost per profile over the last 24 h, kept live from usage events */
  spend: Record<string, { tokens: number; costUsd: number; turns: number }>
  spend7d: Record<string, { tokens: number; costUsd: number; turns: number }>
  balances: Record<string, ProviderBalance>
  contexts: Record<string, { used: number; window?: number }>
  /** limit resets and promotions per Claude profile, and where each one's claude.ai sign-in stands */
  resets: Record<string, ClaudeResets>
  claudeWeb: Record<string, ClaudeWebInfo>
  loadClaudeWeb(): Promise<void>
  /** conversations being compacted, and the result of the last compaction for a few seconds */
  compactions: Record<string, CompactState>
  /** messages this window sent that are not confirmed yet, or could not be delivered (outbox.ts) */
  outbox: OutMessage[]
  /** where the messages of the running turns are, per conversation and message */
  delivery: Record<string, Record<string, DeliveryState>>
  /** the line to the PC is up (always so in the desktop window) */
  online: boolean
  update?: UpdateStatus
  pulls: Record<string, PullState>
  toasts: Toast[]
  liveOpen: boolean
  sidebarOpen: boolean
  /** "turn the PC off when the work is done" */
  power: PowerState
  /** skills that need attention, for the badge on the sidebar; undefined until the list was read */
  skillsAttention?: number
  /** paired phones cannot reach this PC and it does not repair itself: a mark on Settings until it is solved */
  phoneTrouble?: boolean
  setSkillsAttention(n: number | undefined): void
  /** ids of too-big skills whose alert the user hid (kept in localStorage) */
  hiddenSkills: string[]
  hideSkill(id: string, hide: boolean): void
  /** the backup storages and their accounts, for the sidebar and the Account tab */
  backups?: BackupEntry[]
  setBackups(b: BackupEntry[]): void

  setPage(p: Page): void
  toast(text: string, error?: boolean, action?: Toast['action']): void
  dismissToast(id: number): void
  loadProfiles(): Promise<void>
  /** puts `from` where `to` is (after it when moving down) and saves the order */
  moveProfile(from: string, to: string): Promise<void>
  loadSessions(): Promise<void>
  loadUsage(): Promise<void>
  openSession(id: string | undefined): Promise<void>
  /** reads a chat that runs, without opening it: what Live shows under it comes from its messages */
  readSession(id: string): Promise<void>
  activateSession(meta: SessionMeta): void
  onEvent(e: ChatEvent): void
  setLiveOpen(v: boolean): void
  setSidebarOpen(v: boolean): void
}

let toastId = 0
/** counts the switches to a page or a conversation: one that was waiting for its content gives way to a later click */
let switches = 0

export { liveRows } from '@shared/live'
export type { LiveRow, LiveState } from '@shared/live'

function upsert(list: ChatItem[], item: ChatItem): ChatItem[] {
  const i = lastIndexWhere(list, (x) => x.id === item.id)
  if (i < 0) {
    const dup = item.kind === 'assistant' || item.kind === 'reasoning' ?
      list.find(x => x.kind === item.kind && 'text' in x && x.text === item.text) : null
    if (dup) return list
    return [...list, item]
  }
  const next = list.slice()
  next[i] = item
  return next
}

const HIDDEN_SKILLS = 'jolty:hiddenSkillAlerts'
function readHiddenSkills(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_SKILLS) || '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Lets go of conversations nobody looks at (transcript-keep.ts); side chats live only in their panel and stay with it. */
function dropOldTranscripts(): void {
  useStore.setState((s) => {
    const listed = new Set(s.sessions.map((x) => x.id))
    const transcripts = keepTranscripts(s.transcripts, (id) => s.activeId === id || s.status[id] === 'running' || Boolean(s.permissions[id]?.length) || !listed.has(id))
    return transcripts === s.transcripts ? s : { transcripts }
  })
}

/** A conversation as it was read from disk, with the task list it saved (one opened again after a restart or a reload). */
function withHistory(s: State, id: string, h: ChatItem[]): Partial<State> {
  markWhole(id)
  const steps = s.plans[id] ? undefined : new TaskBoard().replay(h).steps()
  return { transcripts: { ...s.transcripts, [id]: h }, plans: steps?.length ? { ...s.plans, [id]: steps } : s.plans }
}

export const useStore = create<State>((set, get) => ({
  page: 'chat',
  profiles: [],
  profilesLoaded: false,
  sessions: [],
  transcripts: {},
  status: {},
  permissions: {},
  unseen: {},
  dismissUnseen: (id) => set((s) => (s.unseen[id] ? { unseen: Object.fromEntries(Object.entries(s.unseen).filter(([k]) => k !== id)) as Record<string, true> } : s)),
  outcomes: {},
  loadOutcomes: async () => {
    const outcomes = await api.sessions.outcomes().catch(() => undefined)
    if (outcomes) set({ outcomes })
  },
  drafts: {},
  plans: {},
  planAt: {},
  clocks: {},
  browserLive: {},
  quotes: {},
  setQuote: (sessionId, text) => set((s) => ({ quotes: { ...s.quotes, [sessionId]: text?.trim() || '' } })),
  mentions: {},
  addMention: (sessionId, ref) => set((s) => ({ mentions: { ...s.mentions, [sessionId]: addRef(s.mentions[sessionId], ref) } })),
  dropMention: (sessionId, id) => set((s) => ({ mentions: { ...s.mentions, [sessionId]: id ? dropRef(s.mentions[sessionId], id) : [] } })),
  limits: {},
  spend: {},
  spend7d: {},
  balances: {},
  contexts: {},
  resets: {},
  claudeWeb: {},
  compactions: {},
  outbox: [],
  delivery: {},
  online: true,
  pulls: {},
  toasts: [],
  // on a narrow window the live panel floats over the chat, so it starts closed there
  power: { armed: false, plan: DEFAULT_PLAN },
  // the same test as the CSS that turns the panel into a drawer (max-width: 1180px): at exactly 1180 px it opened as a drawer over the home screen
  liveOpen: !window.matchMedia('(max-width: 1180px)').matches,
  sidebarOpen: true,

  // The new page or conversation is there at once and comes in with its own entrance (transitions.css). A View Transition used to
  // cross-fade them: it lays a picture of the window over the window, and for 0.3 to 0.5 s after every switch (longer on a busy PC)
  // each click landed on that picture and was lost.
  setPage: (page) => {
    const mine = ++switches
    if (get().page !== page) void preloadPage(page).then(() => mine === switches && set({ page }))
  },
  setLiveOpen: (liveOpen) => set({ liveOpen }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setSkillsAttention: (skillsAttention) => set({ skillsAttention }),
  setBackups: (backups) => set({ backups }),
  hiddenSkills: readHiddenSkills(),
  hideSkill: (id, hide) =>
    set((s) => {
      const hiddenSkills = hide ? [...new Set([...s.hiddenSkills, id])] : s.hiddenSkills.filter((x) => x !== id)
      try {
        localStorage.setItem(HIDDEN_SKILLS, JSON.stringify(hiddenSkills))
      } catch {
        // the choice lasts until the window closes
      }
      return { hiddenSkills }
    }),

  toast: (text, error, action) => {
    const id = ++toastId
    set((s) => ({ toasts: [...s.toasts, { id, text, error, action }] }))
    // it leaves with its exit motion, then goes; one with a button stays long enough to be used
    setTimeout(() => get().dismissToast(id), error ? 7000 : action ? 9000 : 3500)
  },

  dismissToast: (id) => {
    if (get().toasts.find((t) => t.id === id)?.closing) return
    set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, closing: true } : t)) }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), exitMs() + 20)
  },

  loadProfiles: async () => {
    set({ profiles: await api.profiles.list(), profilesLoaded: true })
  },

  loadClaudeWeb: async () => {
    const { infos, resets } = await api.claudeWeb.list().catch(() => ({ infos: [], resets: [] }))
    set({ claudeWeb: Object.fromEntries(infos.map((i) => [i.profileId, i])), resets: Object.fromEntries(resets.map((r) => [r.profileId, r])) })
  },

  moveProfile: async (from, to) => {
    const list = [...get().profiles]
    const i = list.findIndex((p) => p.id === from)
    const j = list.findIndex((p) => p.id === to)
    if (i < 0 || j < 0 || i === j) return
    list.splice(j, 0, list.splice(i, 1)[0])
    set({ profiles: list })
    try {
      await api.profiles.reorder(list.map((p) => p.id))
    } catch (err) {
      get().toast(String(err), true)
      await get().loadProfiles()
    }
  },

  loadSessions: async () => {
    set({ sessions: await api.sessions.list() })
  },

  loadUsage: async () => {
    const list = await api.usage.summary()
    set((s) => ({
      spend: Object.fromEntries(list.map((u) => [u.profileId, { tokens: u.last24h.tokens, costUsd: u.last24h.costUsd, turns: u.last24h.turns }])),
      spend7d: Object.fromEntries(list.map((u) => [u.profileId, { tokens: u.last7d.tokens, costUsd: u.last7d.costUsd, turns: u.last7d.turns }])),
      limits: { ...s.limits, ...Object.fromEntries(list.filter((u) => u.limits && (!s.limits[u.profileId] || u.limits.updatedAt >= s.limits[u.profileId].updatedAt)).map((u) => [u.profileId, u.limits!])) }
    }))
  },

  openSession: async (id) => {
    const mine = ++switches
    // the history comes first (briefly), so the conversation fades in with its messages instead of filling in afterwards
    // (a conversation known only from the events of a turn it ran in the background is read in full too)
    const history = id && !(get().transcripts[id] && isWhole(id)) ? api.sessions.history(id) : undefined
    let items: ChatItem[] | undefined
    if (history) await Promise.race([history.then((h) => void (items = h), () => undefined), new Promise((r) => setTimeout(r, 150))])
    // something else was clicked while this one was being read
    if (mine !== switches) return
    // in one step with the switch: a chat that runs would first be drawn with only the pieces its events brought
    const ready = items
    if (ready) set((s) => ({ ...withHistory(s, id!, ready), activeId: id, page: 'chat' }))
    else if (get().activeId !== id || get().page !== 'chat') set({ activeId: id, page: 'chat' })
    if (id && (get().unseen[id] || seenWith(id, get().sessions, get().outcomes).length)) void api.sessions.seen(id).catch(() => undefined)
    if (id) get().dismissUnseen(id)
    if (id) noteOpened(id)
    if (id && history && !ready) {
      const late = await history
      set((s) => withHistory(s, id, late))
    }
    dropOldTranscripts()
  },

  readSession: async (id) => {
    if (get().transcripts[id] && isWhole(id)) return
    const h = await api.sessions.history(id)
    set((s) => withHistory(s, id, h))
  },

  activateSession: (meta) => {
    switches++
    noteOpened(meta.id)
    // a conversation just made has nothing older to read
    if (Date.now() - meta.createdAt < 10_000) markWhole(meta.id)
    // a short turn may have changed the conversation, or ended, by the time this is called: what its events said stays
    set((s) => ({
      sessions: [{ ...meta, ...s.sessions.find((session) => session.id === meta.id) }, ...s.sessions.filter((session) => session.id !== meta.id)],
      activeId: meta.id,
      page: 'chat',
      status: { ...s.status, [meta.id]: s.status[meta.id] ?? 'running' },
      clocks: { ...s.clocks, [meta.id]: s.clocks[meta.id] ?? { turn: Date.now() } },
      transcripts: { ...s.transcripts, [meta.id]: s.transcripts[meta.id] || [] }
    }))
    // it ended before it was on screen: it is on screen now
    if (!get().unseen[meta.id]) return
    void api.sessions.seen(meta.id).catch(() => undefined)
    get().dismissUnseen(meta.id)
  },

  onEvent: (e) => {
    switch (e.type) {
      case 'item':
        if (e.item.kind === 'assistant') {
          const id = e.item.id
          const was = e.item.council ? get().transcripts[e.sessionId]?.find((x) => x.id === id) : undefined
          // other models' answers arrive on a message whose turn ended long ago: its footer does not play its end again
          if (was?.kind === 'assistant' && was.turn) e.item.turn = was.turn
          else noteStamp(e.item.turn)
        }
        set((s) => ({
          transcripts: { ...s.transcripts, [e.sessionId]: upsert(s.transcripts[e.sessionId] || [], e.item) },
          // the main process has the message: its own copy takes the place of the one shown until now
          ...(e.item.kind === 'user' && s.outbox.some((m) => m.id === e.item.id) ? { outbox: s.outbox.filter((m) => m.id !== e.item.id) } : {})
        }))
        return
      case 'delivery':
        set((s) => ({ delivery: { ...s.delivery, [e.sessionId]: { ...s.delivery[e.sessionId], [e.itemId]: e.state } } }))
        return
      case 'transcript':
        set((s) => ({ transcripts: { ...s.transcripts, [e.sessionId]: e.items } }))
        return
      case 'delta':
        set((s) => {
          const list = s.transcripts[e.sessionId] || []
          const i = lastIndexWhere(list, (x) => x.id === e.itemId)
          const next = list.slice()
          if (i >= 0) {
            const it = next[i]
            if (it.kind === 'assistant' || it.kind === 'reasoning') next[i] = { ...it, text: it.text + e.delta }
          } else {
            next.push({ kind: e.kind, id: e.itemId, text: e.delta })
          }
          return { transcripts: { ...s.transcripts, [e.sessionId]: next } }
        })
        return
      case 'status': {
        const prev = get().status[e.sessionId]
        set((s) => ({
          status: { ...s.status, [e.sessionId]: e.status },
          clocks: e.status === 'running' && s.status[e.sessionId] !== 'running' ? { ...s.clocks, [e.sessionId]: { turn: Date.now() - (e.ageMs ?? 0) } } : s.clocks
        }))
        if (e.status !== 'running') {
          dropOldTranscripts()
          const settled = settleCompaction(get().compactions[e.sessionId])
          if (settled) set((s) => ({ compactions: { ...s.compactions, [e.sessionId]: settled } }))
          if (get().delivery[e.sessionId])
            set((s) => {
              const { [e.sessionId]: _over, ...delivery } = s.delivery
              return { delivery }
            })
          // a finished turn has no pending approvals left
          set((s) => ({ permissions: { ...s.permissions, [e.sessionId]: [] } }))
          // finished while the user looks at something else: it stays in the Live list until opened
          if (prev === 'running' && (get().activeId !== e.sessionId || get().page !== 'chat')) set((s) => ({ unseen: { ...s.unseen, [e.sessionId]: true } }))
          // finished while this device shows it: the other devices (PC, phones) do not keep it as "not seen" either
          else if (prev === 'running' && !document.hidden) void api.sessions.seen(e.sessionId, !document.documentElement.classList.contains('remote')).catch(() => undefined)
          void get().loadSessions()
          const profile = get().profiles.find((p) => p.id === get().sessions.find((x) => x.id === e.sessionId)?.profileId)
          if (profile) refreshLimitsSoon(profile)
        }
        return
      }
      // another device (or this one) looked at the result: it leaves Live here too
      case 'seen':
        get().dismissUnseen(e.sessionId)
        return
      case 'outcomes':
        set((s) => ({ outcomes: Object.fromEntries(Object.entries({ ...s.outcomes, ...e.set }).filter((x): x is [string, TurnOutcome] => Boolean(x[1]))) }))
        return
      case 'focus':
        void get().openSession(e.open)
        return
      case 'openPage':
        if (e.page === 'settings') void import('./phone-trouble').then((m) => m.openPhoneSettings())
        else get().setPage(e.page)
        return
      case 'show':
        // only the window or phone that has the asking chat on screen follows
        if (get().page !== 'chat' || get().activeId !== e.sessionId) return
        if (e.chat) void get().openSession(e.chat)
        else {
          if (e.tab) showSettingsTab(e.tab)
          get().setPage(e.page)
        }
        return
      case 'modelChanges':
        window.dispatchEvent(new Event('jolty:model-changes'))
        return
      case 'phoneTrouble':
        set({ phoneTrouble: Boolean(e.problem) })
        if (e.problem && e.first) {
          const { problem, port } = e
          void import('./phone-trouble').then((m) => m.tellTrouble(problem, port))
        }
        return
      case 'sessionsChanged':
        void get().loadSessions()
        return
      // a preference changed on the PC or on a phone: App.tsx reads the settings again
      case 'diskProblem':
        get().toast(
          e.full
            ? tr("Discul e plin, așa că Jolty nu poate salva. Conversațiile rămân în memorie și se salvează singure după ce eliberezi spațiu; până atunci nu închide Jolty.")
            : tr("Jolty nu poate scrie în folderul lui de date. Conversațiile rămân în memorie și se salvează singure când folderul merge din nou; până atunci nu închide Jolty."),
          true
        )
        return
      case 'settingsChanged':
        window.dispatchEvent(new Event('jolty:settings'))
        return
      case 'power':
        set({ power: { armed: e.armed, plan: e.plan, due: e.due, seconds: e.seconds, reason: e.reason } })
        return
      case 'meta':
        // a side chat lives in its panel, never in the list
        if (e.meta.sideOf) return
        set((s) => {
          const exists = s.sessions.some((x) => x.id === e.meta.id)
          return { sessions: exists ? s.sessions.map((x) => (x.id === e.meta.id ? { ...x, ...e.meta } : x)) : [e.meta, ...s.sessions] }
        })
        return
      case 'permission':
        // told again after a reconnect or by a late subscriber: the same question is not shown twice
        set((s) => (s.permissions[e.sessionId]?.some((r) => r.id === e.request.id) ? s : { permissions: { ...s.permissions, [e.sessionId]: [...(s.permissions[e.sessionId] || []), e.request] } }))
        return
      case 'permissionResolved':
        set((s) => ({ permissions: { ...s.permissions, [e.sessionId]: (s.permissions[e.sessionId] || []).filter((r) => r.id !== e.requestId) } }))
        return
      case 'plan':
        set((s) => ({ plans: { ...s.plans, [e.sessionId]: e.steps }, planAt: { ...s.planAt, [e.sessionId]: planAnchor(s.transcripts[e.sessionId], s.planAt[e.sessionId]) } }))
        return
      case 'browserLive':
        set((s) => ({ browserLive: e.note ? { note: e.note } : { frame: e.frame ?? s.browserLive.frame, url: e.url, title: e.title } }))
        return
      case 'draft':
        set((s) => ({
          drafts: {
            ...s.drafts,
            [e.sessionId]: { ...(s.drafts[e.sessionId] || {}), [e.toolId]: { toolId: e.toolId, name: e.name, path: e.path, content: e.content, done: e.done, at: Date.now() } }
          }
        }))
        return
      case 'limits':
        set((s) => ({ limits: { ...s.limits, [e.snapshot.profileId]: e.snapshot } }))
        return
      case 'resets':
        set((s) => ({ resets: { ...s.resets, [e.resets.profileId]: e.resets } }))
        return
      case 'claudeWeb':
        set((s) => ({ claudeWeb: { ...s.claudeWeb, [e.info.profileId]: e.info } }))
        return
      case 'pull':
        set((s) => ({ pulls: { ...s.pulls, [e.tag]: { status: e.status, completed: e.completed, total: e.total, done: e.done, error: e.error } } }))
        return
      case 'update':
        set({ update: e.status })
        return
      case 'updateAsk':
        void import('./components/UpdateDialog').then((m) => m.askUpdate('quit'))
        return
      case 'compacting':
        set((s) => ({ compactions: { ...s.compactions, [e.sessionId]: reduceCompaction(s.compactions[e.sessionId], e) } }))
        return
      case 'turnOut':
        set((s) => ({ clocks: { ...s.clocks, [e.sessionId]: { ...s.clocks[e.sessionId], out: e.out } } }))
        return
      case 'context':
        set((s) => ({ contexts: { ...s.contexts, [e.sessionId]: { used: e.used, window: e.window ?? s.contexts[e.sessionId]?.window } } }))
        return
      case 'usage': {
        const u = e.usage
        const tokens = u.inputTokens + u.outputTokens + u.cacheReadTokens + u.cacheWriteTokens
        set((s) => {
          const cur = s.spend[u.profileId] || { tokens: 0, costUsd: 0, turns: 0 }
          const week = s.spend7d[u.profileId] || { tokens: 0, costUsd: 0, turns: 0 }
          return {
            spend: { ...s.spend, [u.profileId]: { tokens: cur.tokens + tokens, costUsd: cur.costUsd + (u.costUsd || 0), turns: cur.turns + (u.helper ? 0 : 1) } },
            spend7d: { ...s.spend7d, [u.profileId]: { tokens: week.tokens + tokens, costUsd: week.costUsd + (u.costUsd || 0), turns: week.turns + (u.helper ? 0 : 1) } }
          }
        })
        return
      }
    }
  }
}))

// After a turn, ask the account for its current 5 h / 7 d limits so the sidebar stays live.
// one probe per profile per minute at most; Codex also pushes limits by itself
const lastProbe = new Map<string, number>()

function balanceNote(err: unknown): string {
  return `Sold indisponibil (${errMsg(err)})`
}
/** Settles when the read is done (at once when nothing is read), so a refresh button can spin until then. */
export function refreshLimitsSoon(p: Profile, force = false, gap = 60e3): Promise<void> {
  if (p.local || (!force && Date.now() - (lastProbe.get(p.id) || 0) < gap)) return Promise.resolve()
  if (p.auth === 'endpoint') {
    // pay-as-you-go providers: what is left on the account instead of 5 h / 7 d windows
    if (!p.hasSecret && !p.hasCookie) return Promise.resolve()
    lastProbe.set(p.id, Date.now())
    return api.usage
      .balance(p.id)
      .then((b) => void (b && useStore.setState((s) => ({ balances: { ...s.balances, [p.id]: b } }))))
      // Other providers keep an error note; MiMo shows local usage when its console cookie expires.
      .catch((err) => useStore.setState((s) => ({ balances: {
        ...s.balances,
        [p.id]: { profileId: p.id, note: balanceNote(err), updatedAt: Date.now() }
      } })))
  }
  if (p.auth !== 'subscription') return Promise.resolve()
  lastProbe.set(p.id, Date.now())
  return api.usage
    .refreshLimits(p.id)
    .then((snap) => void (snap && useStore.getState().onEvent({ type: 'limits', snapshot: snap })))
    .catch(() => undefined)
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
export const ENGINE_LABEL = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes', opencode: 'OpenCode', gemini: 'Gemini' } as const

export function fmtTokens(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + tr(' mld')
  if (n >= 1e6) return (n / 1e6).toFixed(1) + tr(' mil')
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
  return String(Math.round(n))
}

export function fmtUsd(n: number): string {
  return n >= 100 ? `$${n.toFixed(0)}` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`
}

export function timeAgo(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return tr('acum')
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  return tr("{n} z", { n: Math.floor(s / 86400) })
}

export function resetIn(ms?: number): string {
  if (!ms) return ''
  const min = Math.ceil((ms - Date.now()) / 60000)
  if (min <= 0) return tr("se resetează acum")
  if (min < 60) return tr("se resetează în {min} min", { min })
  if (min < 24 * 60) return tr("se resetează în {floor} h {v1} min", { floor: Math.floor(min / 60), v1: min % 60 })
  const hours = Math.round(min / 60)
  return tr("se resetează în {floor} z {v1} h", { floor: Math.floor(hours / 24), v1: hours % 24 })
}

export function resetAt(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return tr("ora resetării indisponibilă")
  return new Date(ms).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** Status color for a usage percentage (never a series color). */
export function levelColor(pct: number): string {
  if (pct >= 90) return 'var(--critical)'
  if (pct >= 75) return 'var(--serious)'
  if (pct >= 50) return 'var(--warning)'
  return 'var(--good)'
}

const COMPACT_KEY = 'jolty.compactFirst'
/** below this many tokens a compaction costs more than it saves (same number as in main) */
const COMPACT_MIN = 20000

/** Compact before moving a conversation to another account or model: on by default. */
export function compactFirst(): boolean {
  try {
    return localStorage.getItem(COMPACT_KEY) !== '0'
  } catch {
    return true
  }
}

export function setCompactFirst(on: boolean): void {
  try {
    localStorage.setItem(COMPACT_KEY, on ? '1' : '0')
  } catch {
    // a convenience only
  }
}

/**
 * A new account or model reads the whole context with a cold cache, which is the usage spike of a switch.
 * Compacting first, on the model that has the context warm, leaves it a summary to read.
 */
export async function compactBefore(sessionId: string): Promise<boolean> {
  const { contexts, toast } = useStore.getState()
  if (!compactFirst() || (contexts[sessionId]?.used ?? 0) < COMPACT_MIN) return true
  toast(tr("Compactez conversația înainte, ca să nu o recitească tot noul cont sau model."))
  const r = await api.sessions.compactAndWait(sessionId)
  if (r?.failed) {
    // the switch must not read the whole conversation cold: it goes on in a new chat with a short brief instead
    toast(tr("Compactarea nu a reușit. Continui într-un chat nou cu un rezumat scurt, ca să nu recitească tot."), true)
    return false
  }
  if (r && r.after < r.before) toast(tr("Compactat: de la {before}k la {after}k tokeni.", { before: Math.round(r.before / 1000), after: Math.round(r.after / 1000) }))
  return true
}

/**
 * "Reference in conversation": the open conversation gets a note pointing at another one, which goes out in front of the next message.
 * The other conversation is a file the model reads only if it needs to, so pointing at a long one costs a line, not its whole text.
 */
export async function referenceConversation(otherId: string): Promise<void> {
  const { activeId, page, toast, setQuote } = useStore.getState()
  if (!activeId || page !== 'chat' || activeId === otherId) return toast(tr("Deschide întâi conversația în care vrei s-o folosești."), true)
  try {
    const r = await api.sessions.referenceFile(otherId)
    setQuote(activeId, `Reference: the conversation "${r.title}". Read ${r.path} (Markdown) for what was said there, only as far as the request needs it.`)
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
  } catch (e) {
    toast(errMsg(e), true)
  }
}

export function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() || p
}

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
